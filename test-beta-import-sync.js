// node test-beta-import-sync.js
// TED "Sync pages" on a beta the build tool did not build: import its published pages (PLAN.md S1–S10, 17 Nov 2026).
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { importBeta, readBetaPages } = require("./lib/history/beta-import");

const page = (title) => `<!doctype html><html><head><title>${title}</title></head><body><main><h1>${title}</h1><p>${"Real clinic copy. ".repeat(60)}</p></main></body></html>`;
const stub = `<!doctype html><html><body><main><h1>Coming soon</h1><p>We're preparing this page.</p>${" ".repeat(600)}</main></body></html>`;

function fakeDb() {
  const calls = { clients: [], gens: [], pages: [], finished: [] };
  return {
    calls,
    upsertClient: async (o) => { calls.clients.push(o); return 41; },
    startGeneration: async (o) => { calls.gens.push(o); return { id: 7, version: 1 }; },
    savePage: async (genId, slug, html) => { calls.pages.push({ genId, slug, len: html.length }); },
    finishGeneration: async (genId, o) => { calls.finished.push({ genId, ...o }); },
  };
}
const beta = "https://revitalizemedispa.gogroth.com";

test("S1: unknown site, 12 published pages → client row, one beta-import version with 12 pages", async () => {
  const slugs = ["", "about-us", "contact-us", "services", "botox", "fillers", "laser", "facials", "team", "faq", "reviews", "specials"];
  const db = fakeDb();
  const r = await importBeta({
    betaUrl: beta, tedClientId: 1602, db,
    betaPageList: async () => ({ ok: true, pages: slugs.map((s) => ({ path: "/" + (s ? s + "/" : ""), title: s || "Home" })) }),
    fetchText: async (u) => page(u),
  });
  assert.strictEqual(r.imported.length, 12);
  assert.deepStrictEqual(db.calls.clients, [{ betaSiteUrl: beta, tedClientId: 1602 }]);
  assert.strictEqual(db.calls.gens.length, 1);
  assert.strictEqual(db.calls.gens[0].engine, "beta-import");
  assert.strictEqual(db.calls.pages.length, 12);
  assert.ok(r.imported.includes("home"), "the front page is stored as home");
  assert.strictEqual(db.calls.finished[0].status, "done");
});

test("S3: only what betaPageList returns is read (it drops drafts/private: status !== publish)", () => {
  const src = fs.readFileSync(path.join(__dirname, "lib/coverage/scan.js"), "utf8");
  assert.match(src, /if \(r\.status && r\.status !== "publish"\) continue;/);
});

test("S4: an empty placeholder page is skipped and named", async () => {
  const db = fakeDb();
  const r = await importBeta({
    betaUrl: beta, db,
    betaPageList: async () => ({ ok: true, pages: [{ path: "/" }, { path: "/coming/" }] }),
    fetchText: async (u) => (u.endsWith("/coming/") ? stub : page("Home")),
  });
  assert.deepStrictEqual(r.imported, ["home"]);
  assert.deepStrictEqual(r.skipped, ["coming"]);
});

test("S5: WordPress REST does not answer → 502, nothing written", async () => {
  const db = fakeDb();
  await assert.rejects(importBeta({ betaUrl: beta, db, betaPageList: async () => ({ ok: false, pages: [] }), fetchText: async () => "" }),
    (e) => e.status === 502 && /did not list its pages/.test(e.message));
  assert.strictEqual(db.calls.clients.length, 0);
});

test("S6: no published pages → 409, nothing written", async () => {
  const db = fakeDb();
  await assert.rejects(importBeta({ betaUrl: beta, db, betaPageList: async () => ({ ok: true, pages: [] }), fetchText: async () => "" }),
    (e) => e.status === 409 && /no published pages/.test(e.message));
  assert.strictEqual(db.calls.clients.length, 0);
});

test("S7 (a): one unreadable page is named; the others are imported", async () => {
  const db = fakeDb();
  const r = await importBeta({
    betaUrl: beta, db,
    betaPageList: async () => ({ ok: true, pages: [{ path: "/" }, { path: "/about/" }, { path: "/broken/" }] }),
    fetchText: async (u) => (u.endsWith("/broken/") ? "<html>500</html>" : page(u)),
  });
  assert.deepStrictEqual(r.imported.sort(), ["about", "home"]);
  assert.deepStrictEqual(r.failed, ["broken"]);
});

test("S7: every page unreadable → 409, nothing written", async () => {
  const db = fakeDb();
  await assert.rejects(importBeta({ betaUrl: beta, db, betaPageList: async () => ({ ok: true, pages: [{ path: "/" }] }), fetchText: async () => "" }),
    (e) => e.status === 409 && /could not read: home/.test(e.message));
  assert.strictEqual(db.calls.clients.length, 0);
});

test("S2/S8/S9: sync endpoint imports only when the site is unknown; guards stay before it", () => {
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  const ep = src.slice(src.indexOf('p === "/api/webhook/ted-content-sync"'), src.indexOf("await HISTORY_DB.registry.reconcile(key, fetchLiveHtml"));
  const guard = ep.indexOf('a.action !== "sync"');
  const other = ep.indexOf("is for another client");
  const noBeta = ep.indexOf("TED has no beta site URL for this client");
  const imp = ep.indexOf("importBeta(");
  assert.ok(guard > 0 && other > 0 && noBeta > 0 && imp > 0, "all present");
  assert.ok(guard < imp && other < imp && noBeta < imp, "every guard runs before the import");
  assert.match(ep, /if \(!\(await HISTORY_DB\.clientIdOf\(key\)\)\) \{\s*\n\s*imported = await require\("\.\/lib\/history\/beta-import"\)\.importBeta\(/,
    "import only when the history has no client (a known site syncs as before; a second press finds the row)");
  assert.doesNotMatch(ep, /no pages have been built for/, "the dead-end 404 is gone");
});

test("S10: theme migration reads beta pages through the same reader and still refuses on any unreadable page", async () => {
  const src = fs.readFileSync(path.join(__dirname, "lib/theme-migration/index.js"), "utf8");
  assert.match(src, /const \{ got, bad, stubs \} = await readBetaPages\(list, betaUrl, d\.fetchText\);\s*\n\s*if \(bad\.length\) throw/);
  const r = await readBetaPages([{ path: "/a/" }, { path: "/a/" }], beta, async () => page("A"));
  assert.strictEqual(r.got.length, 1, "a page listed twice is read once");
});

test("legal / system pages are left out (TED's 'other' list), and named", async () => {
  const db = fakeDb();
  const r = await importBeta({
    betaUrl: beta, db,
    betaPageList: async () => ({ ok: true, pages: ["/", "/about/", "/privacy-policy/", "/terms-of-use/", "/thank-you/", "/custom-404/"].map((p) => ({ path: p })) }),
    fetchText: async (u) => page(u),
  });
  assert.deepStrictEqual(r.imported.sort(), ["about", "home"]);
  assert.deepStrictEqual(r.utility.sort(), ["custom-404", "privacy-policy", "terms-of-use", "thank-you"]);
});
