// The three moments a build touches its history, packaged so server.js adds
// three one-line calls instead of a page of database code.
//
// Every function here returns fast and never throws: history is a record OF
// the build, not a participant in it. A build with the database down is a
// build, full stop.
"use strict";
const fs = require("fs");
const path = require("path");
const DB = require("./db");
const REV = require("./revisions");

// The slugs a generation produces today, and where their finished HTML lands.
// Read from disk at the END of the run rather than captured mid-pipeline,
// because the queue is single-file: while this job is finishing, GEN/site is
// still this job's output.
const SLUGS = { home: "index.html", services: "services.html", about: "about.html", contact: "contact.html" };

/**
 * Callback arrived: remember the client, open a generation, allocate V<n>.
 * Stows ids on the job so the later calls need nothing else.
 */
async function onJobStart(job, GEN) {
  try {
    if (!DB.enabled()) return;
    const P = job.payload || {};
    // job.liveUrl FIRST, not the payload. By the time this runs the job has been
    // through resolveBuildTarget(), so job.liveUrl is TED's verified beta site (or
    // the one derived from the client's own domain). The payload's value is only
    // what product-service guessed, and is routinely empty.
    const clientId = await DB.upsertClient({
      betaSiteUrl: job.liveUrl || P.betaSiteUrl || "",
      existingSite: P.existingWebsite || "",
      onboarding: P.answers || {},
      tedClientId: require("../ted-client-id").tedClientIdOf(job),
    });
    if (!clientId) return;
    const gen = await DB.startGeneration({
      clientId,
      engine: P.engine || "editorial",
      jobDraftId: job.draftId,
    });
    if (gen) {
      job._histGenId = gen.id;
      job._histVersion = gen.version;
      console.log(`[history] ${job.draftId} -> ${DB.clientKey(job.liveUrl || P.betaSiteUrl)} V${gen.version}`);
    }
  } catch (e) { console.error("[history] start failed:", e.message); }
}

/**
 * The run is over, either way: store whatever pages exist and close the row.
 *
 * Pages are saved on failure too — "how many times did we generate" counts
 * attempts, and a failed run's pages are exactly what someone debugging it
 * wants to see.
 */
async function onJobFinish(job, GEN) {
  try {
    if (!DB.enabled() || !job._histGenId) return;
    // A build that ran beside another one wrote into its own folder
    // (job.buildDir, set by runJob's agent path), not the shared GEN/site —
    // which at this point may hold the OTHER build's pages.
    const siteDir = job.buildDir || path.join(GEN, "site");
    let saved = 0;
    // A one-shot build (lib/oneshot) writes its service pages in the same run — there is no services job
    // to store them later.
    const extra = Object.fromEntries((job.oneshotPushPages || []).filter((p) => !SLUGS[p.slug]).map((p) => [p.slug, p.file]));
    // A page the push kept because it is approved in TED is not what the site shows: storing it would
    // make it the registry's new (unapproved) version and reset the approval (NUVO, 2026-10-09).
    const keptApproved = new Set((job.keptApproved || []).map((x) => x.slug === "index" ? "home" : x.slug));
    for (const [slug, file] of Object.entries({ ...SLUGS, ...extra })) {
      if (keptApproved.has(slug)) continue;
      const f = path.join(siteDir, file);
      try {
        if (!fs.existsSync(f)) continue;
        const html = fs.readFileSync(f, "utf8");
        if (!html.trim()) continue;
        await DB.savePage(job._histGenId, slug, html);
        saved++;
      } catch (e) { /* one unreadable page must not cost the rest */ }
    }
    await DB.finishGeneration(job._histGenId, {
      status: job.status === "done" ? "done" : "failed",
      brand: job.brandKit || {},
      error: job.error || "",
    });
    console.log(`[history] ${job.draftId} V${job._histVersion} closed (${job.status}, ${saved} page(s) stored)`);
  } catch (e) { console.error("[history] finish failed:", e.message); }
}

/**
 * The Activity list: stored runs as the base, live ones laid over the top.
 *
 * The precedence only works one way round. Memory is authoritative for a job
 * that is moving right now — it changes on every step, while the write behind
 * it is debounced and unawaited, so the stored copy is always slightly stale.
 * But memory is empty after a deploy, which is the bug job_runs exists to fix.
 * So the durable list supplies breadth and the live map supplies freshness.
 *
 * Newest first, by createdAt. A record with no createdAt sorts last rather than
 * first: an undated row is almost certainly malformed, and putting it at the top
 * of the screen would bury the run somebody is actually watching.
 *
 * @param {object[]} stored  records from job_runs
 * @param {Map|object[]} live  the in-memory JOBS map (or its values)
 * @returns {object[]}
 */
function mergeJobRuns(stored, live) {
  const byId = new Map();
  for (const j of stored || []) {
    // Stored rows come straight from SQL without the category slimJob adds to live
    // ones; without it the screens fall back to the type and file a Content Agent
    // edit under Revisions.
    // The revision channel too, or a stored revision cannot say "via TED" the way a live one does.
    if (j && j.draftId) {
      const src = j.revisionSource || REV.revisionSource(j);
      // Always from the type: a category stored with an older run (pre-release
      // and QA runs were filed under Revisions) must not outlive the mapping.
      byId.set(j.draftId, { ...j, category: categoryOfJob(j), ...(src && !j.revisionSource ? { revisionSource: src } : {}) });
    }
  }
  const liveList = live instanceof Map ? [...live.values()] : (live || []);
  for (const j of liveList) {
    if (j && j.draftId) byId.set(j.draftId, j);
  }
  return [...byId.values()].sort((a, b) => {
    const A = a.createdAt || "", B = b.createdAt || "";
    if (!A && !B) return 0;
    if (!A) return 1;
    if (!B) return -1;
    return B.localeCompare(A);
  });
}

/**
 * One job, without the fields only its detail page reads.
 *
 * The stored half of the Activity list is already stripped in SQL; the live
 * half comes out of memory whole. Without this the payload would be small
 * except for whichever jobs happen to be running, which is the worst of both:
 * fast most of the time and eight seconds exactly when someone is watching a
 * build.
 *
 * Shallow copy — the caller must not mutate the job it was given.
 *
 * @param {object} job
 * @param {string[]} omit  field names to drop
 * @param {string[]} [payloadOmit]  keys to drop from job.payload
 */
// The four kinds of work people name, mapped from the engine's job types.
//
// One definition, on the server, because two screens deriving it separately is
// exactly how Activity ended up with filter chips for types nothing is created
// with ("enrich", "pre-release") while a third of all runs had no chip at all.
// A type missing here is not an error: it falls through to "other", shows up as
// such, and gets added when somebody notices.
const CATEGORY_OF = {
  build: "beta",
  services: "service-pages", enrich: "service-pages",
  "content-plan": "content", feedback: "content",
  edit: "revision", restore: "revision", enhancement: "revision",
  // Their own tabs on Activity (user, 2026-10-14): checks run on a finished beta
  // site are not revisions to it.
  "perform-pr": "pre-release", "pre-release": "pre-release", "pre-release-videos": "pre-release",
  "onboarding-qa": "onboarding-qa",
  seo: "revision", "mockup-capture": "revision", "wireframe-audit": "revision",
  // A new design from a mockup and its ship are a redesign, not a revision (user, 2026-10-19).
  restyle: "redesign", "restyle-ship": "redesign", "build-pages": "service-pages", "blog-migrate": "content", "blog-page": "content",
};
const categoryOf = (type) => CATEGORY_OF[type] || "other";
// The Content Agent applies its changes as an edit job; it is content work, so it is
// listed under Content next to its plan run, not under Revisions.
const categoryOfJob = (job) =>
  job && job.type === "edit" && job.payload && job.payload.source === "ted-content" ? "content" : categoryOf(job && job.type);

function slimJob(job, omit, payloadOmit) {
  if (!job || typeof job !== "object") return job;
  const out = {};
  const drop = new Set(omit || []);
  for (const k of Object.keys(job)) if (!drop.has(k)) out[k] = job[k];
  // Carried on every listed run so no screen has to work it out for itself:
  // `category` is the kind of work, `revisionSource` the channel a revision
  // arrived through. Activity shows the second only while Revisions is selected,
  // which is what let that view stop being a menu item of its own.
  out.category = categoryOfJob(job);
  const src = REV.revisionSource(job);
  if (src) out.revisionSource = src;
  // `steps` is dropped for size, but the Activity list's progress bar is
  // computed from it (nav.js jobProgress) and read 0% for every running job.
  // Carry the one number it needs instead of the whole timeline.
  if (drop.has("steps") && Array.isArray(job.steps) && job.steps.length) {
    out.progressPct = Math.round((job.steps.filter((s) => s && s.status === "done").length / job.steps.length) * 100);
  }
  if (drop.has("claudeCalls") && Array.isArray(job.claudeCalls)) out.claudeCallCount = job.claudeCalls.length;
  // payload survives (the list reads prompt and repo out of it) but its two
  // heaviest keys do not. Copied, not edited: this is the LIVE job object, and
  // deleting a key here would delete it from the running build.
  const pd = new Set(payloadOmit || []);
  if (pd.size && out.payload && typeof out.payload === "object" && !Array.isArray(out.payload)) {
    const p = {};
    for (const k of Object.keys(out.payload)) if (!pd.has(k)) p[k] = out.payload[k];
    out.payload = p;
  }
  return out;
}

module.exports = { onJobStart, onJobFinish, mergeJobRuns, slimJob, categoryOf, CATEGORY_OF, SLUGS };
