// Can a stored generation be served back as a walkable website?
//
// The pieces that decide this are pure, so they are tested directly rather than
// through a live server and a live database:
//
//   clientKey()   — two spellings of one beta URL must be one client, or a
//                   client's history silently splits in two and V2 starts over.
//   slugForPath() — the preview has to answer to both the slug we link to and
//                   the site-shaped path someone types or a nav link carries.
//   rewriteNav()  — the ONE thing that stops a preview being browsable. It has
//                   to catch the four site-root links and, just as importantly,
//                   leave everything else byte-identical: this is an archive.
//
// The database half (versioning, gzip storage) is proven by the live run
// recorded in PLAN.md; it needs the RDS and cannot run here.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const DB = require("./lib/history/db");
const PREVIEW = require("./lib/history/preview");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

console.log("\nclient key");

t("one client, however the beta URL is spelled", () => {
  const want = "nuvoaestheticsclinic.gogroth.com";
  for (const spelling of [
    "https://nuvoaestheticsclinic.gogroth.com",
    "https://nuvoaestheticsclinic.gogroth.com/",
    "http://www.NuvoAestheticsClinic.gogroth.com/",
    "nuvoaestheticsclinic.gogroth.com",
  ]) assert.strictEqual(DB.clientKey(spelling), want, spelling);
});

t("a path keeps two clients on one host apart", () => {
  assert.strictEqual(DB.clientKey("https://x.gogroth.com/a"), "x.gogroth.com/a");
  assert.notStrictEqual(DB.clientKey("https://x.gogroth.com/a"), DB.clientKey("https://x.gogroth.com/b"));
});

t("no URL, no key", () => {
  assert.strictEqual(DB.clientKey(""), "");
  assert.strictEqual(DB.clientKey(null), "");
});

console.log("\npreview paths");

t("the root is the home page", () => {
  assert.strictEqual(PREVIEW.slugForPath(""), "home");
  assert.strictEqual(PREVIEW.slugForPath("/"), "home");
  assert.strictEqual(PREVIEW.slugForPath("/index.html"), "home");
});

t("a page answers to its slug and to its site path", () => {
  for (const spelling of ["services", "/services", "/services/", "/services.html"]) {
    assert.strictEqual(PREVIEW.slugForPath(spelling), "services", spelling);
  }
});

t("home's preview URL ends in a slash, a page's does not", () => {
  assert.strictEqual(PREVIEW.previewUrl("a.com", 3, "home"), "/preview/a.com/v3/");
  assert.strictEqual(PREVIEW.previewUrl("a.com", 3, "about"), "/preview/a.com/v3/about");
});

t("nothing that is not a page name resolves", () => {
  assert.strictEqual(PREVIEW.slugForPath("/../../etc/passwd"), "");
  assert.strictEqual(PREVIEW.slugForPath("/services/dysport/latham"), "");
});

console.log("\nnav rewrite");

const ALL = ["home", "services", "about", "contact"];
const PAGE = [
  "<!doctype html><html><head><style>.u-wrap{max-width:70rem}</style></head><body>",
  '<a href="/"><img src="https://ruma.com/logo.svg" alt="RUMA"></a>',
  '<a href="/services/">Services</a><a href="/about/">About</a><a href="/contact/">Contact</a>',
  '<a href="tel:+18015147650">call</a><a href="mailto:info@ruma.com">mail</a>',
  '<a href="#book">book</a><a href="https://instagram.com/">Instagram</a>',
  '<a href="/services/dysport-injections">a real service page</a>',
  "<script>var x=1;</script></body></html>",
].join("");

t("the four site-root links point at this version", () => {
  const { html, rewrote } = PREVIEW.rewriteNav(PAGE, "a.com", 8, ALL);
  assert.strictEqual(rewrote, 4);
  for (const slug of ALL) {
    assert.ok(html.includes('href="' + PREVIEW.previewUrl("a.com", 8, slug) + '"'), slug + " not rewritten");
  }
});

t("everything else is left exactly as archived", () => {
  const { html } = PREVIEW.rewriteNav(PAGE, "a.com", 8, ALL);
  for (const untouched of [
    'href="tel:+18015147650"', 'href="mailto:info@ruma.com"', 'href="#book"',
    'href="https://instagram.com/"', 'href="/services/dysport-injections"',
    "<style>.u-wrap{max-width:70rem}</style>", "<script>var x=1;</script>",
    'src="https://ruma.com/logo.svg"',
  ]) assert.ok(html.includes(untouched), "changed: " + untouched);
});

t("only the hrefs move — nothing else about the bytes", () => {
  const { html } = PREVIEW.rewriteNav(PAGE, "a.com", 8, ALL);
  const strip = (s) => s.replace(/\shref="[^"]*"/g, " href");
  assert.strictEqual(strip(html), strip(PAGE));
});

t("a page this version never stored becomes a dead link, not a trip to the live site", () => {
  const { html } = PREVIEW.rewriteNav(PAGE, "a.com", 8, ["home", "services"]);
  assert.ok(html.includes('href="' + PREVIEW.previewUrl("a.com", 8, "services") + '"'));
  assert.ok(!html.includes('href="/about/"'), "still points at the live site");
  assert.ok(html.includes('href="#"'), "about/contact should be inert");
});

t("single quotes are rewritten too", () => {
  const { html, rewrote } = PREVIEW.rewriteNav("<a href='/about/'>x</a>", "a.com", 2, ALL);
  assert.strictEqual(rewrote, 1);
  assert.ok(html.includes("/preview/a.com/v2/about"));
});

t("an empty or absent page does not throw", () => {
  assert.strictEqual(PREVIEW.rewriteNav("", "a.com", 1, ALL).rewrote, 0);
  assert.strictEqual(PREVIEW.rewriteNav(null, "a.com", 1, ALL).html, "");
});


// ---- an empty answer must not mean "you have nothing" ---------------------
// Every read in db.js answers a failure with an empty array, deliberately:
// history is a record OF a build and must never break one. But a SCREEN whose
// whole job is to show history cannot tell an empty history from a dropped
// connection, and it showed "No generations recorded yet" to a client with
// fifteen stored versions because an SSH tunnel had died.

t("the db module can say whether it is reachable at all", () => {
  const DB = require("./lib/history/db");
  assert.strictEqual(typeof DB.reachable, "function", "reachable() is not exported");
});

t("reachable() is false when history is switched off", async () => {
  const DB = require("./lib/history/db");
  if (DB.enabled()) { console.log("       (skipped — a database IS configured here)"); return; }
  // Callers want one question answered: can this screen trust an empty result?
  // Off and unreachable are both "no".
  assert.strictEqual(await DB.reachable(), false);
});

t("the screens that can only show history refuse to fake an empty one", () => {
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  // Each of these answered success-with-nothing while the database was down.
  const guards = [
    ["/api/history/clients", /!clients\.length && !\(await HISTORY_DB\.reachable\(\)\)/],
    ["/api/jobs", /!list\.length && !\(await HISTORY_DB\.reachable\(\)\)/],
    ["/api/history/client (paged)", /!vtotal && !\(await HISTORY_DB\.reachable\(\)\)/],
    ["/history/<key>", /!versions\.length && !\(await HISTORY_DB\.reachable\(\)\)/],
  ];
  for (const [name, re] of guards) {
    assert.ok(re.test(src), name + " still reports an unreachable database as an empty history");
  }
});

t("the check is only paid when there is nothing to show", () => {
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  // Every guard is an && behind an emptiness test, so a normal page never runs
  // the extra query. A bare reachable() call would tax every request.
  const calls = src.match(/await HISTORY_DB\.reachable\(\)/g) || [];
  const guarded = src.match(/!\w+\.?\w*(\.length)? && !\(await HISTORY_DB\.reachable\(\)\)/g) || [];
  assert.strictEqual(calls.length, guarded.length,
    "a reachable() call is not behind an emptiness test — that would query on every request");
});

t("an upload that could not be recorded is not reported as accepted", () => {
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  const m = /if \(p === "\/api\/artifact\/upload"[\s\S]*?\n    \}/.exec(src);
  assert.ok(m, "the upload route is missing");
  const route = m[0];
  // It used to answer 200 with status "validated" and artifactId null: accepted,
  // with no id to approve and no preview to open.
  assert.match(route, /if \(!row\) \{/, "no guard for a failed artifact insert");
  assert.match(route, /could not be recorded/, "the failure is not explained to the designer");
  // And it must not leave the unpacked folder behind, since nothing references it.
  const guard = /if \(!row\) \{[\s\S]*?\n      \}/.exec(route);
  assert.match(guard[0], /fs\.rmSync\(dir/, "the orphaned unpack directory is not cleaned up");
});

console.log("\nthe beta site a build is filed under");

// Pulled out of server.js rather than imported: requiring server.js starts a
// server, and this function is pure.
const SERVER_SRC = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
const betaUrlFromExistingSite = new Function(
  "return " + /function betaUrlFromExistingSite[\s\S]*?\r?\n\}\r?\n/.exec(SERVER_SRC)[0])();

t("a client's own domain becomes their beta site", () => {
  assert.strictEqual(betaUrlFromExistingSite("ruma.com"), "https://ruma.gogroth.com/");
  assert.strictEqual(betaUrlFromExistingSite("https://www.ruma.com/"), "https://ruma.gogroth.com/");
  assert.strictEqual(betaUrlFromExistingSite("https://www.contourmedicalaesthetics.com/"),
    "https://contourmedicalaesthetics.gogroth.com/");
});

t("a beta URL that already arrived is not re-derived", () => {
  assert.strictEqual(betaUrlFromExistingSite("https://contourmedicalaesthetics.gogroth.com/"),
    "https://contourmedicalaesthetics.gogroth.com/");
});

t("nothing to derive from invents nothing", () => {
  for (const empty of ["", "   ", null, undefined, "not a url at all"]) {
    assert.strictEqual(betaUrlFromExistingSite(empty), "");
  }
});

t("no build is ever filed under the shared default site", () => {
  // The regression this change exists for: thirty versions of five different
  // businesses sat under prodteam.gogroth.com, because an absent betaSiteUrl
  // fell back to one real, shared site.
  const newJob = /function newJob\(payload\) \{[\s\S]*?\r?\n\}/.exec(SERVER_SRC)[0];
  const liveUrlLine = /liveUrl: payload\.betaSiteUrl[^\r\n]*/.exec(newJob)[0];
  assert.doesNotMatch(liveUrlLine, /LIVE_URL/,
    "newJob fell back to the shared LIVE_URL again - that merges unrelated clients into one history");
  assert.match(liveUrlLine, /betaUrlFromExistingSite/);
});

t("history opens only after the build target is resolved", () => {
  // onJobStart keys the client on job.liveUrl. Before resolveBuildTarget that is
  // only the webhook's guess, so opening the row first filed the version against
  // the wrong client whenever TED knew better.
  const runJob = /async function runJob\(job\) \{[\s\S]*?\r?\n  try \{/.exec(SERVER_SRC)[0];
  assert.ok(runJob.indexOf("resolveBuildTarget(job)") < runJob.indexOf("HISTORY.onJobStart"),
    "HISTORY.onJobStart runs before resolveBuildTarget again");
});

t("both history writers key on the same field, in the same order", () => {
  // record.js (versions) and db.js (job runs) disagreeing splits one client
  // across two keys: its runs under one, its versions under another.
  const rec = fs.readFileSync(path.join(__dirname, "lib/history/record.js"), "utf8");
  const db = fs.readFileSync(path.join(__dirname, "lib/history/db.js"), "utf8");
  assert.match(rec, /betaSiteUrl: job\.liveUrl \|\| P\.betaSiteUrl/);
  assert.match(db, /clientKey\(job\.liveUrl \|\|/);
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
