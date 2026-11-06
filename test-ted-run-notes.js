// Pre-release and onboarding QA on the parent TED task (lib/ted/run-notes.js, user
// 29 Oct 2026): a comment the moment a run is picked up, and when it does not run
// or stops, why in plain words and what to do.
"use strict";
const assert = require("assert");
const fs = require("fs");
const N = require("./lib/ted/run-notes");
const E = require("./lib/ted/estimate");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log("  ok   " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + "\n       " + String(e.message).split("\n").join("\n       ")); }
};
const PRE = N.KINDS["perform-pr"].again, QA = N.KINDS["onboarding-qa"].again;
const why = (msg, facts = {}) => N.fromError(msg, { again: PRE, ...facts });

console.log("1. picked up");
t("pre-release: the job link on the first line, where results go, the estimate", () => {
  const html = N.pickedUpComment({ kind: "perform-pr", business: "Beauty Co", jobUrl: "https://buildtool.gogroth.com/job?id=perform-pr-1", eta: "20 to 40 mins" });
  assert.strictEqual(html,
    '<p>Hi, the pre-release checks for <strong>Beauty Co</strong> have been picked up by Growth99 Studio. Watch the progress here: <a href="https://buildtool.gogroth.com/job?id=perform-pr-1">Open job</a></p>'
    + "<p>Each check will post its result on its own subtask. No action needed from you.</p>"
    + "<p>Estimated time: 20 to 40 mins, depending on the queue. Please check back after some time.</p>");
});
t("onboarding QA: 'has', and results here and on each QA subtask; no mark", () => {
  const html = N.pickedUpComment({ kind: "onboarding-qa", business: "Beauty Co", jobUrl: "u", eta: "15 to 30 mins" });
  assert.match(html, /the onboarding QA for <strong>Beauty Co<\/strong> has been picked up/);
  assert.match(html, /The results will be posted here and on each QA subtask/);
  assert.doesNotMatch(html, /automated/);
});
t("no estimate, no estimate line; names are escaped", () => {
  const html = N.pickedUpComment({ kind: "perform-pr", business: "<b>X</b>", jobUrl: "u" });
  assert.doesNotMatch(html, /Estimated/);
  assert.match(html, /&lt;b&gt;X&lt;\/b&gt;/);
});

console.log("\n2. why it did not run, from what the run reports");
t("the beta site and the repo (site-connection check)", () => {
  const r1 = N.fromConnection({ ok: false, site: { host: "btyco.gogroth.com", state: "none" } }, { repo: "G99agency/btyco", branch: "beta", again: PRE });
  assert.strictEqual(r1.code, "no-plugin");
  assert.strictEqual(r1.why, "The beta site (btyco.gogroth.com) doesn't have the Growth99 plugin installed, so we can't tell which code it runs.");
  const r2 = N.fromConnection({ ok: false, site: { host: "prodteam.gogroth.com", state: "connected", repo: "G99agency/prodteam", branch: "beta" } }, { repo: "G99agency/btyco", branch: "beta", again: PRE });
  assert.strictEqual(r2.code, "other-repo");
  assert.match(r2.why, /\(prodteam\.gogroth\.com\) runs code from a different repo \(G99agency\/prodteam\), not this client's \(G99agency\/btyco\)/);
  const r3 = N.fromConnection({ ok: false, site: { host: "x.gogroth.com", state: "connected", repo: "G99agency/x", branch: "beta" } }, { repo: "G99agency/x", branch: "main", again: PRE });
  assert.strictEqual(r3.code, "no-beta-branch");
  assert.match(r3.why, /has no beta branch/);
  const r4 = N.fromConnection({ ok: false, site: { host: "x.gogroth.com", state: "connected", repo: "G99agency/x", branch: "main" } }, { repo: "G99agency/x", branch: "beta", again: PRE });
  assert.strictEqual(r4.code, "wrong-branch");
  assert.match(r4.why, /deploys the main branch, not beta/);
});
t("the same, from the check's sentence when that is all there is", () => {
  assert.strictEqual(why("Stopped before checking: x.gogroth.com (TED's beta site) has no G99 GitOps plugin, so it is not the site connected to G99agency/x.").code, "no-plugin");
  const r = why("Stopped before checking: x.gogroth.com (TED's beta site) deploys from G99agency/y, not G99agency/x. Correct the beta site URL in TED");
  assert.strictEqual(r.code, "other-repo");
  assert.match(r.why, /\(G99agency\/y\)/);
});
t("the repo: not set up, no pages, cannot be opened, the team's test site", () => {
  assert.strictEqual(why("Couldn't determine which theme to edit for Beauty Co. The live domain (x) didn't reveal an active theme, and the repo has 0 theme(s).").code, "no-site-json");
  assert.match(why("resources/ not found: resources", { repo: "G99agency/x" }).why, /isn't set up for the tool yet: it has no site\.json file/);
  assert.strictEqual(why("no published pages found in resources/pages").code, "no-pages");
  assert.strictEqual(why("clone of beta failed: fatal: Repository not found.").code, "repo-unreadable");
  assert.strictEqual(why("could not read G99agency/x's branches to pick the deploy branch: fatal").code, "repo-unreadable");
  assert.strictEqual(why("G99agency/prodteam is the team's own beta site, not Glow's. Set Glow's own GitHub repository in TED").code, "team-repo");
});
t("publishing: tests failed, a conflict, GitHub refused, the site refused or did not update", () => {
  assert.strictEqual(why("CI still failing after 3 auto-fix attempts - https://github.com/x/y/pull/1").code, "checks-failed");
  assert.strictEqual(why("auto-fix could not resolve CI: nothing").code, "checks-failed");
  assert.strictEqual(why("merge failed: Pull request is not mergeable").code, "merge-conflict");
  assert.strictEqual(why("push failed: remote: Permission denied").code, "push-failed");
  assert.strictEqual(why("PR create failed: GraphQL error").code, "push-failed");
  const r = why("the control plugin rejected d2191f80: Access denied.");
  assert.strictEqual(r.code, "deploy-rejected");
  assert.match(r.why, /refused the update \(Access denied\), so none of them are live yet/);
  assert.strictEqual(why("WordPress did not report d2191f80 deployed within 10 minute(s): pending").code, "not-deployed");
});
t("the beta site did not load; QA waiting for pre-release", () => {
  assert.strictEqual(why("fetch failed: getaddrinfo ENOTFOUND x.gogroth.com").code, "site-down");
  const r = N.reasonFor("prerelease-open", { open: 3, total: 13, again: QA });
  assert.strictEqual(r.why, "3 of 13 pre-release tasks are not Completed yet.");
  assert.strictEqual(r.fix, "Mark every pre-release task Completed, then move this task back to Not Started, then to In Progress again.");
});
t("anything else: one plain line - no tokens, paths or stack", () => {
  const r = why("Unexpected token < in JSON at position 0 while reading https://x-access-token:ghs_SECRET@github.com/G99agency/x.git from /tmp/g99ppr-123/resources/site.json\n    at JSON.parse");
  assert.strictEqual(r.code, "unknown");
  assert.doesNotMatch(r.why, /ghs_SECRET|x-access-token|\/tmp|at JSON/);
  assert.match(r.why, /^Something went wrong on our side: Unexpected token/);
  assert.match(r.fix, /^Try once more: mark this task Completed again to re-run the checks. If it fails again/);
});
t("no code words in any reason", () => {
  for (const code of ["ted-missing", "ted-client", "no-plugin", "other-repo", "no-beta-branch", "wrong-branch", "team-repo", "no-site-json", "no-pages",
    "repo-unreadable", "site-down", "checks-failed", "merge-conflict", "push-failed", "deploy-rejected", "not-deployed", "prerelease-open"]) {
    const r = N.reasonFor(code, { again: PRE, missing: ["GitHub repo"], repo: "G99agency/x", host: "x.gogroth.com" });
    assert.strictEqual(r.code, code);
    assert.doesNotMatch(r.why + r.fix, /\bCI\b|clone|rest_no_route|GitOps|undefined|null/, code);
  }
});

console.log("\n3. the comment");
t("did not run: heading, Why, To fix, the job link", () => {
  const reason = N.reasonFor("no-plugin", { host: "btyco.gogroth.com", again: PRE });
  assert.strictEqual(N.notRunComment({ kind: "perform-pr", business: "Beauty Co", reason, jobUrl: "https://t/job?id=1" }),
    "<p><strong>Pre-release checks for Beauty Co did not run.</strong></p>"
    + "<p><strong>Why:</strong> The beta site (btyco.gogroth.com) doesn&#39;t have the Growth99 plugin installed, so we can&#39;t tell which code it runs.</p>".replace(/&#39;/g, "'")
    + "<p><strong>To fix:</strong> Install and connect the Growth99 plugin on the beta site, or correct the beta site URL in TED, then mark this task Completed again to re-run the checks.</p>"
    + '<p>Details: <a href="https://t/job?id=1">Open job</a></p>');
});
t("stopped partway; no job: a dated line instead (TED drops identical comments)", () => {
  const reason = N.reasonFor("site-down", { again: QA });
  assert.match(N.notRunComment({ kind: "onboarding-qa", business: "Glow", reason, jobUrl: "u", stopped: true }), /^<p><strong>Onboarding QA for Glow stopped before finishing\.<\/strong>/);
  assert.match(N.notRunComment({ kind: "perform-pr", reason, when: new Date("2026-10-29T08:05:00Z") }), /<p>Checked 2026-10-29 08:05 UTC<\/p>$/);
});

console.log("\n4. the estimate, per kind");
const run = (type, min, extra = {}) => ({ type, status: "done", payload: {}, startedAt: "2026-10-29T08:00:00Z", finishedAt: new Date(Date.parse("2026-10-29T08:00:00Z") + min * 60000).toISOString(), ...extra });
t("only full, real runs of that kind count - not test runs or a re-run of a few checks", () => {
  const jobs = [run("perform-pr", 30), run("perform-pr", 5, { payload: { dryRun: true } }), run("perform-pr", 3, { scopedTo: ["links"] }),
    run("perform-pr", 2, { payload: { only: ["links"] } }), run("onboarding-qa", 20), run("edit", 8, { payload: { source: "ted-subtask" } })];
  assert.deepStrictEqual(E.pastRuns(jobs, "perform-pr").map((r) => Math.round(r.minutes)), [30]);
  assert.deepStrictEqual(E.pastRuns(jobs, "onboarding-qa").map((r) => Math.round(r.minutes)), [20]);
  assert.deepStrictEqual(E.pastRuns(jobs).map((r) => Math.round(r.minutes)), [8]);
});
t("from that kind's own history; its default until there are three", () => {
  const jobs = [24, 28, 30, 34, 36].map((m) => run("perform-pr", m));
  assert.deepStrictEqual(E.estimate({ jobs, job: { status: "running" }, kind: "perform-pr" }), { low: 25, high: 35 });
  assert.deepStrictEqual(E.estimate({ jobs: [], job: { status: "running" }, kind: "onboarding-qa", fallback: { low: 15, high: 30 } }), { low: 15, high: 30 });
});

console.log("\n5. wired in server.js");
const src = fs.readFileSync(require.resolve("./server.js"), "utf8");
t("posted the moment a pre-release or QA run is queued", () => {
  for (const fn of ["enqueuePerformPrJob", "enqueueOnboardingQaJob"]) {
    const body = src.slice(src.indexOf(`function ${fn}(`), src.indexOf("\n}\n", src.indexOf(`function ${fn}(`)));
    assert.ok(body.indexOf("tedRunPickedUp(job)") > 0 && body.indexOf("tedRunPickedUp(job)") < body.indexOf("processJobQueue()"), fn);
  }
});
t("no '[automated: Growth99 Studio]' left on the pre-release or QA 'did not run' comments", () => {
  assert.doesNotMatch(src, /did not (?:run|start)[^\n]*\[automated: Growth99 Studio\]/);
});

console.log("\n6. the server's browser cannot start (Nov 2026: Playwright 1.65 in the 1.64 image)");
t("Playwright's launch error reads as no-browser, not 'something went wrong'", () => {
  const live = "The browser could not start: browserType.launch: Executable doesn't exist at /ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-linux-arm64/chrome-headless-shell";
  const r = N.fromError(live, { again: N.KINDS["onboarding-qa"].again });
  assert.strictEqual(r.code, "no-browser");
  assert.match(r.why, /browser on our server could not start/);
  assert.match(r.fix, /move this task back to Not Started/);
  assert.strictEqual(N.fromError("browserType.launch: Executable doesn't exist at /x").code, "no-browser");
});
t("QA checks the browser can start before it runs any check", () => {
  const body = src.slice(src.indexOf("async function runOnboardingQaJob("), src.indexOf("\n}\n", src.indexOf("async function runOnboardingQaJob(")));
  assert.ok(/function qaBrowserPreflight\(/.test(src), "qaBrowserPreflight defined");
  const pre = body.indexOf("await qaBrowserPreflight()");
  assert.ok(pre > 0 && pre < body.indexOf("createOnboardingQaSubtasks(") && pre < body.indexOf("R.go()"), "preflight before subtasks and checks");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
