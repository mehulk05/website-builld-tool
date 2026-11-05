// node test-page-presence.js — after a ship, the registry records which pages are on the beta site.
const assert = require("assert");
const { createRegistry } = require("./lib/content/registry");

(async () => {
  // dripdocx-like registry: 3 pages. home is up; about was shipped (seen) and is now deleted; botox was never seen and 404s.
  const rows = [
    { id: 1, slug: "home", url: "https://b/", status: "pending_review", live_seen_at: null, ted_client_id: 2330 },
    { id: 2, slug: "about", url: "https://b/about/", status: "pending_review", live_seen_at: "2026-11-03", ted_client_id: 2330 },
    { id: 3, slug: "botox", url: "https://b/botox/", status: "pending_review", live_seen_at: null, ted_client_id: 2330 },
    { id: 4, slug: "faq", url: "https://b/faq/", status: "removed", live_seen_at: "2026-11-01", ted_client_id: 2330 },
  ];
  const writes = [], events = [];
  const q = async (sql, args) => {
    if (/^\s*SELECT/i.test(sql)) return { rows };
    writes.push([sql.replace(/\s+/g, " ").slice(0, 60), args[0]]); return { rows: [] };
  };
  const reg = createRegistry({ q, onEvent: async (e) => events.push(e) });
  const site = { "https://b/": 200, "https://b/about/": 404, "https://b/botox/": 404, "https://b/faq/": 200 };
  const r = await reg.presence("b", async (u) => (site[u] === 200 ? { status: 200, html: "<p>x</p>" } : { status: site[u] }));

  console.log(JSON.stringify(r));
  assert.deepStrictEqual(r.seen.map((p) => p.slug), ["home"], "home marked seen");
  assert.deepStrictEqual(r.removed.map((p) => p.slug), ["about"], "a shipped page now 404 is removed");
  assert.deepStrictEqual(r.notLive.map((p) => p.slug), ["botox"], "a never-seen 404 page is not marked removed");
  assert.deepStrictEqual(r.back.map((p) => p.slug), ["faq"], "a removed page answering again is back in review");
  assert.strictEqual(events.length, 1); assert.strictEqual(events[0].event, "pages.removed"); assert.strictEqual(events[0].tedClientId, 2330);
  assert(!writes.some(([s]) => /outside_edit/.test(s)), "words are never compared here");
  console.log("PASS");
})().catch((e) => { console.error(e); process.exit(1); });
