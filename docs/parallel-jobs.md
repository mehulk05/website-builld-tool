# Parallel jobs: audit and scheduler

**Why:** on 15 Oct 2026 the team wrote: "we are running almost everything there — pre-release, QA checks
and beta-site changes all the time. I saw only 1 running and the other queued. Can we do 5?"
Before this change, every job type other than a full build ran alone in the build lane.

**Limit:** prod is one ECS task with 1 vCPU and 3 GB of RAM, and the memory cannot be raised. So the job
count is not the only limit. A job also starts only if its estimated memory fits a budget (see below).

## Audit (server.js line numbers at commit a18cb86, origin/main 15 Oct 2026)

**How it was done:**
- A script built the call graph of every top-level function in server.js, starting from each RUNNER entry
  (server.js:9958).
- It flagged any reachable line that touches shared state: `GEN/site`, GEN dot-files, `onboarding.json`,
  module-level variables, `process.chdir` / env writes, fixed temp names, `git clone`, Chromium launches
  and `lockSharedSite`.
- The helpers in lib/ that the runners call were then read by hand.

**Shared by every type (not a blocker):**
- `COST_SINK = job.cost` / `= null` (pre-release :19618/:19867, perform-pr :27610/:28401, QA :26999/:27102,
  edit :14680/:15552). `bumpUsage` (:503) uses the job's own `JOB_CTX` first, so the global is only a fallback.
- Claude call logging uses `JOB_CTX` before `CURRENT_JOB` (:423).
- `localApi()` calls carry `x-job-id`.
- `lib/llm/claude-call.js` `WORK_DIR` is a shared empty cwd. It is already used by parallel builds and by up to
  8 Elementor conversions at once.

**Fixed for all types:**
- Temp clone folders and PR-body files were named `<prefix>-${Date.now()}`.
- The queue now starts several jobs in the same tick, so two runs could clone into one folder.
- They now use `uniqueStamp()` (Date.now + 3 random bytes). This covers all 15 sites in server.js, including
  `/api/push-wordpress`'s `g99gitops-` folder, which builds and restyle-ship both use.

| Type | Shared state it touches (evidence) | Verdict |
|---|---|---|
| build | `onboarding.json` write (:12555) with a per-job snapshot `job._onb` (readOnboarding :500); `GEN/site` only under `lockSharedSite` (:12661); `GEN_PROGRESS` (:13084); curated image cursors (:2359) | **SAFE-PARALLEL** (already ran 2 at once; capped by MAX_PARALLEL_BUILDS) |
| pre-release | tmp clone `g99pr-*` (:19621); body file (:19783); artifacts `GEN/pre-release/<draftId>/…` (:19765, :19373); remote Browserless screenshots | **SAFE after fix** (unique tmp) |
| perform-pr | tmp clone `g99ppr-*` (:27623); body file (:28221); report `GEN/reports/<draftId>` (:24840) | **SAFE after fix** |
| onboarding-qa | tmp `g99qa-*` (:27002); reports `GEN/onboarding-qa/<draftId>` (:27067); Playwright via `lib/browser/inspector.js` (one shared browser, never closed by a job, pages limited by BROWSER_CONCURRENCY=3) | **SAFE after fix** |
| edit | tmp `g99edit-*` (:14696); report `GEN/reports/<draftId>` (:16025). With `EDIT_LOCAL_REPO` or `payload.localApply`, it works in one fixed checkout | **SAFE after fix**. The local-checkout modes stay **serial** |
| content-plan | `os.tmpdir()/g99-content-<draftId>` and `g99-content-agent/<draftId>` (lib/ted/content-agent/index.js:233-234); guideline cache is content-addressed with atomic writes (guidelines.js:136-160) | **SAFE-PARALLEL** |
| seo | tmp `g99seo-*` (:18918); body file (:19131). A dry run uses `GEN/seo-preview/<themeSlug>` (:18930), shared per theme | **SAFE after fix**. Dry runs stay **serial** |
| restore | tmp `g99restore-*` (:15660); same PR flow as edit | **SAFE after fix** |
| restyle-ship | `GEN/exports/<draftId>/site` (:10508); Elementor docs per siteDir (agentDocsFile :12447); push-wordpress with that siteDir (its `g99gitops-` tmp is now unique) | **SAFE after fix** |
| enrich | sets module-level `STITCH_KEY_OVERRIDE` (:17826); snapshots and rewrites `GEN/.stitch-metadata.json` (:17824); Stitch `PROJECT`/`DESIGN_SYSTEM`/`SCREENS_MADE` globals via buildStitchSite (:1398-1458) | **MUST-STAY-SERIAL** |
| enhancement | `rm -rf GEN/site` then copies over it (:11301); `/api/cro-audit-url` writes the shared `GEN/.cro-beta.json` (:32238) | **MUST-STAY-SERIAL** |
| blog-migrate / product-migrate | per-job `GEN/exports/<draftId>`, but reads the previous run's exports folder (:10678, :10973) | **serial** (low traffic; not needed for this request) |
| pre-release-videos | own Chromium per run (lib/qa/phone-video.js:60), ~1 GB peak | **serial** (memory) |
| mockup-capture | launches Chromium per capture (:1066, :8697) | **serial** (memory; low traffic) |
| wireframe-audit | no hazard found by the scan; not read in depth | **serial** (not audited enough to change) |
| services / restyle / build-pages | side lane, one at a time, unchanged. Counted by the memory guard | unchanged |

## Scheduler (lib/job-scheduler.js, wired in server.js `fillLane`)

**Rules for the build lane, in order:**
1. If a job that must run alone is running, nothing else starts.
2. A job that is not parallel-safe starts only when the lane is empty. Jobs queued after it do not jump
   ahead of it, so it cannot wait forever.
3. At most `MAX_PARALLEL_JOBS` jobs run in the lane (default **3**).
4. At most `MAX_PARALLEL_BUILDS` of them are full builds (default **2**, as before).

**Rules for the side lane:** one job at a time, unchanged. A services job still waits for its parent build.

**Rules across both lanes:**
- **Same repo:** two jobs never run on the same repo at once. The repo now comes from `job.repo`,
  `payload.githubRepo`, `betaSiteRepo`, `repo` or `wave.repo`, or the TED `siteId`. Before, edit, QA and
  pre-release jobs had no `job.repo` at all.
- **Same client:** two builds of one TED client never run at once (unchanged). New: a job of the same TED
  client does not run beside that client's build, because the build may not know its repo yet.

**Memory guard:**
- The first job always starts.
- Any job beside it must satisfy: `max(measured, BASE + Σ running estimates) + estimate(job) ≤ JOB_MEMORY_BUDGET_MB`.
- "Measured" is the container's cgroup usage (`memory.current` minus `inactive_file`, or the cgroup v1
  equivalent), which counts child processes such as Chromium, git and claude. Where no cgroup can be read,
  it falls back to the Node process's rss.
- A job held back for memory is checked again every 15 seconds, and whenever any job finishes.

**Where the waiting reason shows:**
- `job.waitReason` is set on every queued job and cleared when it starts.
- It appears on the Activity "In progress" row (public/jobs.js) and as a banner on the run page (public/job.js).

**Settings and defaults:**

| Setting | Default | Meaning |
|---|---|---|
| `MAX_PARALLEL_JOBS` | 3 | total jobs in the build lane |
| `MAX_PARALLEL_BUILDS` | 2 | full builds among them |
| `JOB_MEMORY_BUDGET_MB` | 2600 | for a 3 GB task |
| `JOB_MEMORY_BASE_MB` | 350 | idle server |
| `JOB_MEMORY_COST_MB` | — | per-type overrides, e.g. `build=900,onboarding-qa=700` |

**Built-in estimates (MB):**
- build 900
- onboarding-qa 700
- services 700
- pre-release / perform-pr / restyle-ship 500
- restore 350
- edit / content-plan / seo 300
- unknown types 700, and they run alone

**Test-only:**
- `WBT_TEST_JOBS=1` enables `POST /api/test/sleep-job`, which queues a `test-sleep` job that only waits.
- It exists to show the scheduler working locally. The runner for it is always registered, so a leftover
  test job never falls through to a build.
