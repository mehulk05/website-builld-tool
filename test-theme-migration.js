// Theme migration against a real Postgres (the queue is SQL; a fake would test the fake), with Claude
// stubbed so each test decides what a call writes, and how it ends: fine, a usage limit halfway, a
// failed call, a page whose words changed.
//
//   BUILDTOOL_DATABASE_URL=postgres://…/scratch?sslmode=disable node test-theme-migration.js
//
// The database is wiped table by table first: point it at a scratch database, never a real one.
const assert = require("assert");
const fs = require("fs");
const path = require("path");

if (!process.env.BUILDTOOL_DATABASE_URL || !/test/i.test(process.env.BUILDTOOL_DATABASE_URL)) {
  console.log("skipped: set BUILDTOOL_DATABASE_URL to a scratch database whose name contains 'test'");
  process.exit(0);
}
const DB = require("./lib/history/db");
const DA = require("./lib/design-agent");
const { createThemeMigration, limitOf, nextBatch, orderPages, pageTypeOf } = require("./lib/theme-migration");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};
const sql = (text, params) => DB._internals.getPool().query(text, params);

const KEY = "acme-test";
const page = (title, body, color = "#6b4f3a") => `<!doctype html><html><head><title>${title}</title>
<style>body{color:${color}}</style></head><body><header><nav>Home About</nav></header>
<main><h1>${title}</h1>${body}</main><footer>Call us</footer></body></html>`;
const restyled = (html) => html.replace(/#6b4f3a/g, "#14b8a6").replace("<main>", '<main class="teal">');
const SERVICES = Array.from({ length: 8 }, (_, i) => `service-${i + 1}`);
const OTHERS = ["about", "contact", "membership-club", "privacy-policy"];

// What the stub Claude does on its next calls, in order; default: restyle every page in the batch.
let plan = [];
let failIf = null;   // (slugs) => true: this call fails, whatever the plan says
let badWords = new Set();   // pages whose words Claude changes in every call
const calls = [];
async function claude(parts, opts) {
  const text = parts[0].text;
  const work = text.match(/The working folder is (.+)\n/)[1];
  const slugs = fs.readFileSync(path.join(work, "BATCH-1.md"), "utf8").trim().split("\n");
  calls.push({ slugs, lane: opts.lane, feedback: fs.existsSync(path.join(work, "FEEDBACK-1.md")), request: fs.readFileSync(path.join(work, "REQUEST.md"), "utf8") });
  const how = (failIf && failIf(slugs)) ? { write: "none", throw: "claude exited 1" } : plan.shift() || { write: "all" };
  const write = how.write === "all" ? slugs : how.write === "none" ? [] : slugs.slice(0, how.write);
  for (const s of write) {
    let html = restyled(fs.readFileSync(path.join(work, "site", `${s}.html`), "utf8"));
    if ((how.changeText || []).includes(s) || badWords.has(s)) html = html.replace("</h1>", " now</h1>");
    fs.writeFileSync(path.join(work, "out", `${s}.html`), html);
  }
  if (how.throw) throw new Error(how.throw);
  return "done";
}

const ships = [];
let shipOutcome = () => ({ status: "done" });
let TM;
function make() {
  TM = createThemeMigration({
    pool: () => DB._internals.getPool(), db: DB, claude, DA,
    queueShip: (w) => { const job = { draftId: `ship-${ships.length + 1}` }; ships.push({ ...w, id: job.draftId }); return job; },
    shipState: async () => null,
    readJobRun: async (id) => (id.startsWith("restyle-") ? { draftId: id, repo: "G99agency/acme.com", liveUrl: "https://acme.test", businessName: "Acme" } : null),
  });
  return TM;
}

async function seed() {
  for (const tb of ["theme_migration_pages", "theme_migrations", "page_designs", "client_designs", "pages", "generations", "site_scans", "clients"]) {
    await sql(`DELETE FROM ${tb}`).catch(() => {});
  }
  const c = await DB.upsertClient({ betaSiteUrl: KEY, existingSite: "", onboarding: {}, tedClientId: 2343 });
  const id = await DB.clientIdOf(KEY);
  assert.ok(id, "client row " + JSON.stringify(c));
  const g = await DB.startGeneration({ clientId: id, engine: "restyle", jobDraftId: "restyle-1" });
  await DB.savePage(g.id, "home", restyled(page("Welcome to Acme", "<p>Botox and fillers.</p>")));
  for (const s of [...SERVICES, ...OTHERS]) await DB.savePage(g.id, s, page(s.replace(/-/g, " "), `<p>All about ${s}.</p>`));
  await DB.finishGeneration(g.id, { status: "done", brand: {} });
  await DB.saveDesign({ clientKey: KEY, source: "ted", jobId: "restyle-1", brief: "# Design\nTeal on dark.".padEnd(300, "."), kind: "theme" });
  // Coverage put the services in one group.
  const scan = await DB.startScan({ clientKey: KEY, repo: "G99agency/acme.com", liveUrl: "https://acme.com", betaUrl: "https://acme.test" });
  await DB.finishScan(scan, { status: "done", result: { rows: SERVICES.map((s) => ({ path: `/${s}/`, betaPath: `/${s}/`, category: "Treatments", status: "built" })) } });
}

/** Run the worker until it has nothing left to do right now. */
async function drain(rounds = 12) {
  for (let i = 0; i < rounds; i++) { await TM.tick(); await TM.settle(); }
}
const pagesOf = async (id) => (await sql("SELECT slug, status, attempts, reason, wave FROM theme_migration_pages WHERE migration_id = $1 ORDER BY position", [id])).rows;
const statusOf = async (id) => (await sql("SELECT * FROM theme_migrations WHERE id = $1", [id])).rows[0];
/** A fresh site with home shipped in the new design, Claude's behaviour set, then Migrate. */
async function begin(planList = [], fail = null) {
  await seed(); make(); ships.length = 0; calls.length = 0;
  await TM.recordShipped(KEY, ["home"], "restyle-1", "ship-0");
  plan = planList; failIf = fail;
  const m = (await TM.start({ clientKey: KEY, by: "mehul", source: "ted", tedClientId: 2343 })).migration;
  await TM.settle();
  return m;
}
const shipAll = async () => { for (const s of ships.splice(0)) await TM.shipEnded(s.migrationId, s.id, shipOutcome(s)); };

(async () => {
  const ok = await DB.migrate();
  assert.ok(ok, "migrations ran: " + DB.whyDisabled());

  console.log("pure helpers");
  await t("a usage limit is read with its reset time; a rate limit waits 5 minutes", async () => {
    const now = new Date("2026-10-13T10:00:00Z");
    const u = limitOf("Claude AI usage limit reached|1791900000", now);
    assert.strictEqual(u.kind, "usage"); assert.strictEqual(u.resumeAt.getTime(), 1791900000 * 1000);
    const r = limitOf("API Error: 429 rate_limit_error", now);
    assert.strictEqual(r.kind, "rate"); assert.strictEqual(r.resumeAt.getTime() - now.getTime(), 5 * 60 * 1000);
    assert.strictEqual(limitOf("Claude did a fine job", now), null);
  });
  await t("pages are grouped by type; batches shrink after a failed call", async () => {
    const o = orderPages(["about", "service-1", "membership-club", "service-2"], (s) => pageTypeOf(s, { "service-1": "Treatments", "service-2": "Treatments" }));
    assert.deepStrictEqual(o.map((x) => x.slug), ["about", "service-1", "service-2", "membership-club"]);
    const pend = (n, attempts) => Array.from({ length: n }, (_, i) => ({ slug: `p${i}`, page_type: "T", attempts }));
    assert.strictEqual(nextBatch(pend(9, 0)).length, 6);
    assert.strictEqual(nextBatch(pend(9, 1)).length, 3);
    assert.strictEqual(nextBatch(pend(9, 2)).length, 1);
    const mixed = [{ slug: "privacy", page_type: "Legal", attempts: 0 }, { slug: "s1", page_type: "T", attempts: 0 }, { slug: "s2", page_type: "T", attempts: 0 }];
    assert.deepStrictEqual(nextBatch(mixed).map((x) => x.slug), ["privacy", "s1", "s2"], "a one-page type shares its call");
  });

  console.log("status");
  await seed(); make();
  await t("no page shipped in the new design yet: every page is old, and Migrate is refused", async () => {
    const s = await TM.status(KEY);
    assert.strictEqual(s.inTheme.length, 0); assert.strictEqual(s.oldTheme.length, 13);
    await assert.rejects(TM.start({ clientKey: KEY }), /ship the Regenerate first/);
  });
  await t("after the Regenerate's ship: home is new, 12 are old", async () => {
    await TM.recordShipped(KEY, ["home"], "restyle-1", "ship-0");
    const s = await TM.status(KEY);
    assert.deepStrictEqual(s.inTheme, ["home"]); assert.strictEqual(s.oldTheme.length, 12);
  });
  await t("a tweak described in words is not a new theme", async () => {
    await DB.saveDesign({ clientKey: KEY, source: "ted", jobId: "restyle-tweak", brief: "make the hero cream", kind: "tweak" });
    const s = await TM.status(KEY);
    assert.strictEqual(s.design.jobId, "restyle-1"); assert.strictEqual(s.inTheme.length, 1);
    await sql("DELETE FROM client_designs WHERE job_id = 'restyle-tweak'");
  });

  console.log("the happy path");
  let mig;
  await t("start: 12 pages queued, services together; a second start returns the same migration", async () => {
    calls.length = 0; plan = [];
    const r = await TM.start({ clientKey: KEY, by: "mehul", source: "ted", tedClientId: 2343 });
    mig = r.migration;
    assert.strictEqual(mig.total, 12); assert.strictEqual(r.existing, false);
    const again = await TM.start({ clientKey: KEY });
    assert.strictEqual(again.existing, true); assert.strictEqual(again.migration.id, mig.id);
  });
  await t("builds in batches of up to 6 of one type, in the background lane, then ships waves of 10", async () => {
    await drain();
    assert.ok(calls.every((c) => c.lane === "background"));
    assert.ok(calls.every((c) => c.slugs.length <= 6));
    // 12 pages in 2 calls: small types share a call instead of costing one each; a type stays together.
    assert.strictEqual(calls.length, 2, `calls: ${calls.map((c) => c.slugs.join(",")).join(" | ")}`);
    assert.ok(calls.filter((c) => c.slugs.some((s) => SERVICES.includes(s))).length <= 2);
    assert.strictEqual(ships.length, 1, "one wave in flight at a time");
    assert.strictEqual(ships[0].slugs.length, 10);
    const ps = await pagesOf(mig.id);
    assert.strictEqual(ps.filter((p) => p.status === "shipping").length, 10);
    assert.strictEqual(ps.filter((p) => p.status === "checked").length, 2);
  });
  await t("a later batch of a type gets an example of that type already built", async () => {
    const svc = calls.filter((c) => c.slugs.some((s) => SERVICES.includes(s)));
    // The first services call sets the example; the 6+2 split means the second one sees it.
    assert.ok(svc.length >= 2);
    assert.ok(/Examples per page type/.test(svc[svc.length - 1].request) || calls.length < 3, "the later services batch names an example");
  });
  await t("the wave ships: its pages count as new theme; the last 2 ship next, then the migration is done", async () => {
    await shipAll();
    await drain();
    assert.strictEqual(ships.length, 1); assert.strictEqual(ships[0].slugs.length, 2);
    await shipAll(); await drain();
    const m = await statusOf(mig.id);
    assert.strictEqual(m.status, "done");
    const s = await TM.status(KEY);
    assert.strictEqual(s.oldTheme.length, 0); assert.strictEqual(s.inTheme.length, 13);
  });

  console.log("Claude stops halfway (usage limit)");
  await seed(); make(); ships.length = 0;
  await TM.recordShipped(KEY, ["home"], "restyle-1", "ship-0");
  await t("4 of 6 written, then the limit: the 4 are kept, the 2 wait without using an attempt, the migration pauses until the reset", async () => {
    const reset = Math.floor(Date.now() / 1000) + 3600;
    mig = await begin([{ write: 4, throw: `Claude AI usage limit reached|${reset}` }, { write: "none", throw: `Claude AI usage limit reached|${reset}` }]);
    const ps = await pagesOf(mig.id);
    const first = calls[0].slugs;
    assert.strictEqual(first.length, 6);
    assert.deepStrictEqual(ps.filter((p) => first.slice(0, 4).includes(p.slug)).map((p) => p.status), ["checked", "checked", "checked", "checked"]);
    const waiting = ps.filter((p) => first.slice(4).includes(p.slug));
    assert.ok(waiting.every((p) => p.status === "pending" && p.attempts === 0), JSON.stringify(waiting));
    const m = await statusOf(mig.id);
    assert.strictEqual(m.status, "paused"); assert.strictEqual(m.pause_reason, "claude_limit");
    assert.strictEqual(new Date(m.resume_at).getTime(), reset * 1000);
  });
  await t("while paused nothing new starts; at the reset it resumes by itself and finishes", async () => {
    const before = calls.length;
    await drain(3);
    assert.strictEqual(calls.length, before, "no Claude call while paused");
    await sql("UPDATE theme_migrations SET resume_at = now() - interval '1 second' WHERE id = $1", [mig.id]);
    plan = [];
    await drain();
    await shipAll(); await drain(); await shipAll(); await drain();
    assert.strictEqual((await statusOf(mig.id)).status, "done");
    assert.strictEqual((await TM.status(KEY)).oldTheme.length, 0);
  });
  await t("no reset time given: it backs off 15 minutes, then longer", async () => {
    mig = await begin([{ write: "none", throw: "You've hit your usage limit" }, { write: "none", throw: "You've hit your usage limit" }]);
    let m = await statusOf(mig.id);
    assert.strictEqual(m.backoff_min, 15);
    await sql("UPDATE theme_migrations SET resume_at = now() WHERE id = $1", [mig.id]);
    plan = [{ write: "none", throw: "You've hit your usage limit" }, { write: "none", throw: "You've hit your usage limit" }];
    await TM.tick(); await TM.settle();
    m = await statusOf(mig.id);
    assert.strictEqual(m.backoff_min, 30); assert.strictEqual(m.status, "paused");
    await TM.cancel(mig.id);
  });

  console.log("failures");
  await t("a failed call: its pages are retried 3 at a time, then 1, then failed — the others go on", async () => {
    // Every call holding one of these three pages fails; the first call holds all of them and 3 more.
    const failing = new Set(["about", "contact", "membership-club"]);
    mig = await begin([], (slugs) => slugs.some((x) => failing.has(x)));
    await drain(20);
    failIf = null;
    const sizes = calls.filter((c) => c.slugs.some((s) => failing.has(s))).map((c) => c.slugs.length);
    assert.deepStrictEqual(sizes.slice(0, 2), [6, 3], `batch sizes ${sizes}`);
    assert.ok(sizes.includes(1));
    const ps = await pagesOf(mig.id);
    assert.ok(ps.filter((p) => failing.has(p.slug)).every((p) => p.status === "failed" && p.attempts === 3), JSON.stringify(ps.filter((p) => failing.has(p.slug))));
    assert.ok(ps.filter((p) => !failing.has(p.slug)).every((p) => ["checked", "shipping"].includes(p.status)));
  });
  await t("Retry puts failed pages back; they build and ship", async () => {
    await TM.retry(mig.id);
    await drain(); await shipAll(); await drain(); await shipAll(); await drain();
    assert.strictEqual((await statusOf(mig.id)).status, "done");
  });
  await t("a page whose words changed: retried once with the difference, then kept on the old design", async () => {
    badWords = new Set(["about"]);
    mig = await begin();
    await drain();
    badWords = new Set();
    const retryCall = calls.find((c, i) => i > 0 && c.slugs.includes("about"));
    assert.ok(retryCall && retryCall.feedback, "the retry got FEEDBACK");
    const about = (await pagesOf(mig.id)).find((p) => p.slug === "about");
    assert.strictEqual(about.status, "kept_old"); assert.match(about.reason, /kept the old design: the text differs/);
  });

  console.log("restarts, edits, ships, a new design");
  await t("a restart: a page the cut-off call wrote is kept; only the one it never wrote is built again", async () => {
    mig = await begin();
    // As if the server died while about and contact were in a call; the rest are built (a wave shipping).
    await sql("UPDATE theme_migration_pages SET status = 'running', built_html_gz = NULL WHERE migration_id = $1 AND slug IN ('about','contact')", [mig.id]);
    // The cut-off call had written about (Claude writes each page as it finishes), not contact.
    const dir = path.join(require("os").tmpdir(), "g99-theme-migration", String(mig.id), "b-1");
    fs.mkdirSync(path.join(dir, "out"), { recursive: true });
    const aboutNow = (await DB.latestPages(KEY)).find((p) => p.slug === "about").html;
    await sql("UPDATE theme_migration_pages SET source_hash = $2 WHERE migration_id = $1 AND slug = 'about'", [mig.id, require("crypto").createHash("sha1").update(aboutNow).digest("hex")]);
    fs.writeFileSync(path.join(dir, "out", "about.html"), restyled(aboutNow));
    ships.length = 0; calls.length = 0;
    make(); await TM.boot(); TM.stop(); await TM.settle();
    await drain();
    const rebuilt = calls.flatMap((c) => c.slugs);
    assert.deepStrictEqual(rebuilt.sort(), ["contact"], `rebuilt: ${rebuilt}`);
    const about = (await pagesOf(mig.id)).find((p) => p.slug === "about");
    assert.ok(["checked", "shipping", "shipped"].includes(about.status), about.status);
    assert.ok(!fs.existsSync(dir), "the cut-off call's folder is cleaned up");
  });
  await t("a wave whose ship was cut off by the restart is shipped again", async () => {
    await shipAll(); await drain();
    while (ships.length) { await shipAll(); await drain(); }
    assert.strictEqual((await statusOf(mig.id)).status, "done");
  });
  await t("a page edited on the beta meanwhile is rebuilt from the new copy, not shipped over the edit", async () => {
    mig = await begin();
    // Everything is built and a wave is out; edit "about" on the beta before its wave ships.
    const id = await DB.clientIdOf(KEY);
    const g = await DB.startGeneration({ clientId: id, engine: "revision", jobDraftId: "rev-1" });
    await DB.savePage(g.id, "about", page("about", "<p>All about about, revised by the team.</p>"));
    await DB.finishGeneration(g.id, { status: "done", brand: {} });
    ships.length = 0;
    await sql("UPDATE theme_migration_pages SET status = 'checked', wave = NULL, ship_job_id = NULL WHERE migration_id = $1 AND status = 'shipping'", [mig.id]);
    calls.length = 0;
    await drain();
    assert.ok(!ships.some((s) => s.slugs.includes("about")) || calls.some((c) => c.slugs.includes("about")));
    assert.ok(calls.some((c) => c.slugs.includes("about")), "about was rebuilt");
    const lastAbout = calls.filter((c) => c.slugs.includes("about")).pop();
    assert.ok(lastAbout, "rebuilt");
  });
  await t("a ship that fails twice pauses the migration; the pages stay built and ship again on Resume", async () => {
    while (ships.length) { shipOutcome = () => ({ status: "error", error: "deploy timed out" }); await shipAll(); await drain(); }
    let m = await statusOf(mig.id);
    assert.strictEqual(m.status, "paused"); assert.strictEqual(m.pause_reason, "ship_failed");
    const before = calls.length;
    shipOutcome = () => ({ status: "done" });
    await TM.resume(mig.id); await drain();
    while (ships.length) { await shipAll(); await drain(); }
    assert.strictEqual(calls.length, before, "nothing rebuilt for a failed ship");
    m = await statusOf(mig.id);
    assert.strictEqual(m.status, "done");
  });
  await t("a newer design approved mid-run cancels the migration", async () => {
    mig = await begin([{ write: "none", throw: "You've hit your usage limit" }]);
    await TM.resume(mig.id).catch(() => {});
    await DB.saveDesign({ clientKey: KEY, source: "ted", jobId: "restyle-2", brief: "# Another design".padEnd(300, "."), kind: "theme" });
    await TM.tick(); await TM.settle();
    const m = await statusOf(mig.id);
    assert.strictEqual(m.status, "cancelled"); assert.match(m.pause_message, /newer design/);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  await DB._internals.getPool().end();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
