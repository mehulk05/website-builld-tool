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

test("S2/S8/S9: every sync imports the beta's missing pages (a built site too); guards stay before it", () => {
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  const ep = src.slice(src.indexOf('p === "/api/webhook/ted-content-sync"'), src.indexOf("await HISTORY_DB.registry.reconcile(key, fetchLiveHtml"));
  const guard = ep.indexOf('a.action !== "sync"');
  const other = ep.indexOf("is for another client");
  const noBeta = ep.indexOf("TED has no beta site URL for this client");
  const imp = ep.indexOf("importBeta(");
  assert.ok(guard > 0 && other > 0 && noBeta > 0 && imp > 0, "all present");
  assert.ok(guard < imp && other < imp && noBeta < imp, "every guard runs before the import");
  // Every sync adds the beta's pages the history lacks, a built site included (Contour, rebuilt outside the tool 23-26 Nov
  // 2026: about 30 pages TED never showed). Only missing pages: a known site passes the slugs it already has.
  assert.doesNotMatch(ep, /firstEngineOf|reImport/, "no longer limited to sites whose history began with a beta import");
  assert.match(ep, /existing: known \? await HISTORY_DB\.latestSlugs\(key\) : null,/, "a re-sync imports only missing pages");
  // A known site still syncs (removed / edited / matching) when the import cannot run; only a first import is fatal.
  assert.match(ep, /\} catch \(e\) \{\s*\n\s*if \(!known\) throw e;\s*\n\s*importError = e\.message;/, "a known site's import failure is not fatal");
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
    // rox-appointment-dashboard: a booking plugin's account screen on Contour's beta (Dec 2026), not content to approve.
    betaPageList: async () => ({ ok: true, pages: ["/", "/about/", "/privacy-policy/", "/terms-of-use/", "/thank-you/", "/custom-404/", "/rox-appointment-dashboard/"].map((p) => ({ path: p })) }),
    fetchText: async (u) => page(u),
  });
  assert.deepStrictEqual(r.imported.sort(), ["about", "home"]);
  assert.deepStrictEqual(r.utility.sort(), ["custom-404", "privacy-policy", "rox-appointment-dashboard", "terms-of-use", "thank-you"]);
});

test("portfolio: published Astra Portfolio items are imported with the pages (Goldman: 19 service pages)", async () => {
  const db = fakeDb();
  const r = await importBeta({
    betaUrl: beta, db,
    betaPageList: async () => ({ ok: true, pages: [{ path: "/" }, { path: "/about/" }] }),
    fetchText: async (u) => (u.includes("/wp-json/wp/v2/astra-portfolio")
      ? JSON.stringify([{ link: beta + "/botox-in-miami-fl/", title: { rendered: "Botox<sup>®</sup> in Miami" }, status: "publish" },
          { link: beta + "/draft-thing/", title: { rendered: "Draft" }, status: "draft" }])
      : page(u)),
  });
  assert.deepStrictEqual(r.imported.sort(), ["about", "botox-in-miami-fl", "home"]);
  assert.strictEqual(r.listed, 3, "the draft portfolio item is not listed");
});

test("portfolio: a site without the post type (404/HTML) is not an error", async () => {
  const db = fakeDb();
  const r = await importBeta({ betaUrl: beta, db, betaPageList: async () => ({ ok: true, pages: [{ path: "/" }] }),
    fetchText: async (u) => (u.includes("astra-portfolio") ? "<html>404</html>" : page(u)) });
  assert.deepStrictEqual(r.imported, ["home"]);
});

test("re-sync: only pages missing from the history are imported, in a new version", async () => {
  const db = fakeDb();
  const r = await importBeta({
    betaUrl: beta, db, existing: ["home", "about"],
    betaPageList: async () => ({ ok: true, pages: [{ path: "/" }, { path: "/about/" }] }),
    fetchText: async (u) => (u.includes("astra-portfolio") ? JSON.stringify([{ link: beta + "/fillers-in-miami-fl/", title: { rendered: "Fillers" }, status: "publish" }]) : page(u)),
  });
  assert.deepStrictEqual(r.imported, ["fillers-in-miami-fl"]);
  assert.deepStrictEqual(db.calls.pages.map((x) => x.slug), ["fillers-in-miami-fl"], "existing pages are not re-imported");
});

test("re-sync with nothing new: no version written, no error", async () => {
  const db = fakeDb();
  const r = await importBeta({ betaUrl: beta, db, existing: ["home"], betaPageList: async () => ({ ok: true, pages: [{ path: "/" }] }),
    fetchText: async (u) => (u.includes("astra-portfolio") ? "[]" : page(u)) });
  assert.deepStrictEqual(r.imported, []);
  assert.strictEqual(db.calls.gens.length, 0);
  assert.strictEqual(db.calls.clients.length, 0);
});
