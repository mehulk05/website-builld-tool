// Checks for the parent-task push comment. Pure, offline, no keys.
// Run: node test-ted-push-comment.js
//
// The point of most of these is NOT that the comment is pretty — it is that the
// feature cannot damage a build. The push has already merged to a client's
// repository by the time this code runs, so every failure mode here has to be a
// log line, never an exception and never a second comment.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const SRC = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log("  ok   " + name); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

// buildPushComment is a pure function of the job — lift it out of server.js and
// run the real source rather than a copy.
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const m = /function buildPushComment\(job\) \{[\s\S]*?\n\}/.exec(SRC);
assert.ok(m, "buildPushComment not found in server.js");
const buildPushComment = eval("(" + m[0] + ")");

const JOB = {
  draftId: "d-1", businessName: "NUVO Aesthetics Clinic",
  prUrl: "https://github.com/G99agency/nuvo.gogroth.com/pull/174",
  pushed: {
    repo: "G99agency/nuvo.gogroth.com",
    branch: "g99/gitops-nuvo-20260908-ab12",
    commit: "50efcf5",
    siteZip: "artifacts/nuvo.gogroth.com-site.zip",
    files: ["artifacts/nuvo.gogroth.com-site.zip", "resources/pages/home/elementor.json"],
  },
};

console.log("\nbuildPushComment");

t("says the changes were pushed, and reports repo/branch/commit/PR", () => {
  const h = buildPushComment(JOB);
  for (const want of ["Changes have been pushed to GitHub", "G99agency/nuvo.gogroth.com",
    "g99/gitops-nuvo-20260908-ab12", "50efcf5", "2 file(s) committed", JOB.prUrl]) {
    assert.ok(h.includes(want), "missing " + want);
  }
});

t("links the repository", () => {
  assert.ok(buildPushComment(JOB).includes('href="https://github.com/G99agency/nuvo.gogroth.com"'),
    "no repo link");
});

t("gives a downloadable link to the ZIP and to its folder", () => {
  const h = buildPushComment(JOB);
  assert.ok(h.includes('href="https://github.com/G99agency/nuvo.gogroth.com/blob/50efcf5/artifacts/nuvo.gogroth.com-site.zip"'),
    "no download link to the zip itself");
  assert.ok(h.includes('href="https://github.com/G99agency/nuvo.gogroth.com/tree/50efcf5/artifacts"'),
    "no link to the artifacts folder");
  assert.ok(/Download the site ZIP/.test(h), "download is not labelled for a reader");
});

t("pins deep links to the commit, never the branch", () => {
  // The branch is deleted on merge; a branch link would be dead within the hour.
  const h = buildPushComment(JOB);
  assert.ok(!/\/(blob|tree)\/g99%2Fgitops|\/(blob|tree)\/g99\/gitops/.test(h),
    "a deep link is pinned to the branch");
  assert.ok(h.includes("/blob/50efcf5/"), "zip link is not pinned to the commit");
});

t("falls back to the branch ref when there is no commit", () => {
  const h = buildPushComment({ ...JOB, pushed: { ...JOB.pushed, commit: "" } });
  assert.ok(h.includes("/blob/g99%2Fgitops-nuvo-20260908-ab12/"), "no ref fallback: " + h);
});

t("states the path plainly when the repo is unknown", () => {
  const h = buildPushComment({ ...JOB, pushed: { ...JOB.pushed, repo: "" } });
  assert.ok(h.includes("artifacts/nuvo.gogroth.com-site.zip"), "lost the archive path");
  assert.ok(!h.includes("href=\"/blob"), "emitted a link with no origin");
});

t("derives the folder from the archive path, not a hardcoded name", () => {
  const h = buildPushComment({ ...JOB, pushed: { ...JOB.pushed, siteZip: "dist/x-site.zip" } });
  assert.ok(h.includes("/tree/50efcf5/dist"), "folder link ignored the real path");
  assert.ok(!h.includes("/tree/50efcf5/artifacts"), "hardcoded artifacts/ despite a dist/ path");
});

t("emits only tags TED's sanitizer keeps", () => {
  const allowed = new Set(["p", "strong", "em", "ul", "li", "a", "br"]);
  const tags = [...buildPushComment(JOB).matchAll(/<\/?([a-z]+)/g)].map((x) => x[1]);
  const bad = [...new Set(tags)].filter((x) => !allowed.has(x));
  assert.deepStrictEqual(bad, [], "TED strips these: " + bad.join(", "));
});

t("escapes values instead of letting them inject markup", () => {
  const h = buildPushComment({ ...JOB, pushed: { ...JOB.pushed, branch: '<img src=x onerror=1>"' } });
  assert.ok(!h.includes("<img"), "raw markup survived into the comment");
  assert.ok(h.includes("&lt;img"), "branch was not escaped");
});

t("degrades to a bare heading when the push snapshot is empty", () => {
  // Old jobs, and the theme (non-gitops) format, have no job.pushed at all.
  for (const j of [{}, { pushed: {} }, { pushed: null }]) {
    const h = buildPushComment(j);
    assert.ok(h.includes("Changes have been pushed to GitHub"), "lost the heading for " + JSON.stringify(j));
    assert.ok(!h.includes("undefined"), "leaked undefined for " + JSON.stringify(j));
    assert.ok(!/<ul><\/ul>/.test(h), "emitted an empty list for " + JSON.stringify(j));
  }
});

console.log("\nno-regression guarantees (asserted against server.js source)");

console.log("\ncross-client safety");

t("resolves the client by HubSpot company id, never by name", () => {
  // tedNorm strips parenthesised text, so "Acme Clinic" and "Acme Clinic (clone)"
  // normalise identically. Where TED holds the clone but not the original, a name
  // fallback returns exactly one match — the WRONG client — and the comment lands
  // on someone else's board.
  const fn = /async function tedBuildClientId\(job\) \{[\s\S]*?\n\}/.exec(SRC);
  assert.ok(fn, "tedBuildClientId not found");
  assert.ok(/String\(c\.hubspotId \|\| ""\) === String\(companyId\)/.test(fn[0]),
    "does not match on hubspotId");
  assert.ok(!/tedNorm|businessName/.test(fn[0]), "still resolves by name somewhere");
  assert.ok(!/tedClientIdFor/.test(fn[0]), "still delegates to the name-matching resolver");
});

t("tedBuildParentTask no longer calls the name-matching resolver", () => {
  const fn = /async function tedBuildParentTask\(job\) \{[\s\S]*?\n\}/.exec(SRC);
  assert.ok(fn, "tedBuildParentTask not found");
  assert.ok(/tedBuildClientId\(job\)/.test(fn[0]), "not using the id-only resolver");
  assert.ok(!/tedClientIdFor/.test(fn[0]), "still calls tedClientIdFor");
});

t("skips the comment (loudly) when the company id is missing or ambiguous", () => {
  const fn = /async function tedBuildClientId\(job\) \{[\s\S]*?\n\}/.exec(SRC);
  assert.ok(/if \(!companyId\)/.test(fn[0]), "no missing-id guard");
  assert.ok(/hit\.length !== 1/.test(fn[0]), "no ambiguity guard");
  assert.strictEqual((fn[0].match(/console\.warn/g) || []).length, 2,
    "both skip paths must log — a silently missing comment is undebuggable");
});

t("the archive name comes from the job, not the shared onboarding.json", () => {
  // zipBaseName reads `body.liveUrl || onb.betaSiteUrl`. onboarding.json is one
  // shared file the job never updates, so without liveUrl the zip is named after
  // whichever client submitted the form last.
  assert.ok(/liveUrl: job\.liveUrl/.test(SRC),
    "push-wordpress call does not pass this job's liveUrl");
});

t("posts the HTML raw, so tedHtml cannot double-escape the anchors", () => {
  // The build path runs comments through tedAiComment -> tedHtml, which escapes
  // < > &. buildPushComment already emits HTML, so without rawHtml the anchors
  // render as visible &lt;a&gt; text (observed on the c0513e4 test comment).
  assert.ok(/\{ *rawHtml: *true *\}/.test(SRC), "call site does not pass { rawHtml: true }");
  assert.ok(/opts\.rawHtml \? text : tedHtml\(text\)/.test(SRC),
    "tedAiComment does not honour opts.rawHtml");
});

t("rawHtml defaults off, so existing plain-text callers are unchanged", () => {
  assert.ok(/async function tedAiComment\(taskId, text, eventKey, opts = \{\}\)/.test(SRC),
    "tedAiComment signature changed shape");
  assert.ok(/async function tedSayAsAi\(taskId, text, eventKey, opts = \{\}\)/.test(SRC),
    "tedSayAsAi signature changed shape");
  // The pre-existing caller passes no opts, so it keeps the tedHtml path. There
  // were two; the other posted a content-review link onto a TED task and went
  // with the content-review feature itself.
  assert.ok(/content-review:\$\{P\.tedTaskId\}:outcome/.test(SRC), "outcome caller vanished");
});

t("logs the task id and author it landed as", () => {
  // "Where did the comment go?" must be answerable from the log, not only the DB.
  assert.ok(/\[ted-push-comment\] task \$\{parentTaskId\}/.test(SRC),
    "no [ted-push-comment] log line at the call site");
});

t("the comment is fired, never awaited", () => {
  // An await here would put TED's latency — and its outages — on the build's
  // critical path, after the code has already merged.
  const call = /tedBuildParentTask\(job\)\.then\(/.exec(SRC);
  assert.ok(call, "expected tedBuildParentTask(job).then(...)");
  assert.ok(!/await tedBuildParentTask\(/.test(SRC), "must not be awaited");
});

t("it has a .catch, so a TED failure cannot reject into the job", () => {
  const block = SRC.slice(SRC.indexOf("tedBuildParentTask(job).then("));
  assert.ok(/\}\)\.catch\(/.test(block.slice(0, 800)), "no .catch on the fire-and-forget chain");
});

t("the existing subtask push is untouched and still fires first", () => {
  const sub = SRC.indexOf('pushSubtaskStep(job, "wp_theme_pr", "done", { detail: job.prUrl })');
  const parent = SRC.indexOf("tedBuildParentTask(job).then(");
  assert.ok(sub > 0, "the subtask-step push was removed or altered");
  assert.ok(parent > sub, "the parent comment must not displace the subtask push");
});

t("the event key carries the commit, not just the draft", () => {
  // TED's Automation_Event_ID index is global; a key repeated across builds is
  // silently swallowed and the second push is never reported.
  assert.ok(/`build-push:\$\{job\.draftId\}:\$\{\(job\.pushed \|\| \{\}\)\.commit/.test(SRC),
    "event key does not include the commit");
  assert.ok(!/`build-push:\$\{job\.draftId\}`/.test(SRC), "event key is draft-only");
});

t("it does not reuse the subtask's step: key namespace", () => {
  const block = SRC.slice(SRC.indexOf("tedBuildParentTask(job).then("), SRC.indexOf("tedBuildParentTask(job).then(") + 800);
  assert.ok(!/["'`]step:/.test(block), "reusing the subtask key namespace would collide");
});

t("resolver never throws and never fires without a token", () => {
  const fn = /async function tedBuildParentTask\(job\) \{[\s\S]*?\n\}/.exec(SRC);
  assert.ok(fn, "tedBuildParentTask not found");
  assert.ok(/if \(!TED_API_TOKEN \|\| !job\) return null;/.test(fn[0]), "missing the token guard");
  assert.ok(/catch \(e\) \{[\s\S]*return null;/.test(fn[0]), "resolver can throw");
  assert.ok(/!step \|\| !step\.taskId/.test(fn[0]), "does not handle a Missing step with no task");
});

t("targets a template key that neither auto-closes nor advances the workflow", () => {
  // TED closes beta_site.env / basecamp.project outright on an AI comment, and
  // advances past content.approval / mockup.approval / the revision-cycle keys.
  const dflt = /TED_BUILD_PARENT_KEY = process\.env\.TED_BUILD_PARENT_KEY \|\| "([^"]+)"/.exec(SRC);
  assert.ok(dflt, "TED_BUILD_PARENT_KEY default not found");
  const unsafe = ["beta_site.env", "basecamp.project", "onboarding.prep", "koc.call",
    "onboarding.transition", "content.approval", "mockup.approval",
    "beta_site.revision_cycle", "beta_site.revisions_implement"];
  assert.ok(!unsafe.includes(dflt[1]), `${dflt[1]} has side effects beyond commenting`);
  assert.strictEqual(dflt[1], "beta_site.develop");
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
