// The parts of a page coverage scan that are code, not Claude: what is sent,
// what is kept whatever comes back, the hub rule, and the counting.
//
// Claude and the network are stubbed. The URLs are Elevate's real ones, where
// the scan was first run: blog posts and the home page share the post sitemap,
// and Claude gave treatments to the hub pages against its own instructions.

const assert = require("assert");
const { scanSite, totalsOf } = require("./lib/coverage/scan");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const BETA = [
  { link: "https://beta.test/", title: { rendered: "Home" }, status: "publish" },
  { link: "https://beta.test/aesthetics/", title: { rendered: "Aesthetics" }, status: "publish" },
  { link: "https://beta.test/hormone-replacement-therapy/", title: { rendered: "Hormone Replacement Therapy" }, status: "publish" },
  { link: "https://beta.test/draft/", title: { rendered: "Draft" }, status: "draft" },
];
global.fetch = async (url) => {
  const u = String(url);
  if (u.includes("/wp-json/wp/v2/pages")) return { ok: true, text: async () => (u.includes("page=1") ? JSON.stringify(BETA) : "[]") };
  return { ok: true, text: async () => `<title>${u.split("/").filter(Boolean).pop()} &#8211; Elevate</title>` };
};

const crawl = async () => ({
  origin: "https://live.test", discoveredVia: "sitemap",
  pages: [
    { path: "/", source: "post" },                      // the posts page is the home page
    { path: "/some-blog-post/", source: "post" },
    { path: "/another-post/", source: "post" },
    { path: "/aesthetic-services/", source: "page" },
    { path: "/face-treatments/hydrafacial/", source: "page" },
    { path: "/mens-hormone-therapy/", source: "page" },
    { path: "/faq/hydrafacial/", source: "faq_category" },
    { path: "/shop/serum/", source: "product" },
  ],
});

const row = (path, o) => ({ path, title: path, kind: "page", category: "Treatments", group: "", status: "missing", betaPath: "", note: "", ...o });

(async () => {
  let sent = "";
  const reply = {
    pages: [
      row("/", { category: "Core", status: "built", betaPath: "/" }),
      row("/aesthetic-services/", { category: "Service hubs", status: "built", betaPath: "/aesthetics/" }),
      row("/face-treatments/hydrafacial/", { status: "partial", betaPath: "/aesthetics/", group: "Face" }),
      row("/mens-hormone-therapy/", { status: "partial", betaPath: "/hormone-replacement-therapy/", group: "Hormones" }),
      row("/faq/hydrafacial/", { kind: "archive", category: "Other", status: "not-needed" }),
      row("/invented-by-the-model/", { status: "built", betaPath: "/" }),
    ],
    betaOnly: [{ path: "/aesthetics/", note: "claimed beta-only" }, { path: "/sample-page/", note: "leftover" }], notes: ["a note"],
  };
  const { result, totals } = await scanSite({
    liveUrl: "https://live.test", betaUrl: "https://beta.test/", crawl,
    callJSON: async (parts) => { sent = parts[0].text; return reply; },
  });
  const by = (p) => result.rows.find((r) => r.path === p);

  console.log("\nwhat Claude is sent");
  await t("blog posts and products are counted, not sent", () => {
    assert.ok(!sent.includes("/some-blog-post/"));
    assert.ok(!sent.includes("/shop/serum/"));
    assert.strictEqual(totals.excluded.blogPosts, 2);
    assert.strictEqual(totals.excluded.products, 1);
  });
  await t("the home page is sent even though it sat in the post sitemap, and as a page", () => {
    assert.ok(/^\/ \| page \|/m.test(sent), "home should be listed with source page");
  });
  await t("page titles are read and sent", () => assert.ok(sent.includes("hydrafacial - Elevate")));
  await t("only published beta pages are sent", () => {
    assert.ok(sent.includes("/hormone-replacement-therapy/ | Hormone Replacement Therapy"));
    assert.ok(!sent.includes("/draft/"));
  });

  console.log("\nwhat is kept, whatever comes back");
  await t("a row Claude invented is dropped", () => assert.ok(!by("/invented-by-the-model/")));
  await t("every URL sent comes back exactly once", () => {
    const sentRows = result.rows.filter((r) => r.group !== "Posts" && r.kind !== "product");
    assert.strictEqual(sentRows.length, 5);
    assert.strictEqual(new Set(sentRows.map((r) => r.path)).size, 5);
  });
  await t("blog posts are listed under Blog, so the whole sitemap is on screen", () => {
    const posts = result.rows.filter((r) => r.group === "Posts");
    assert.deepStrictEqual(posts.map((r) => r.path), ["/some-blog-post/", "/another-post/"]);
    assert.ok(posts.every((r) => r.category === "Blog" && r.status === "missing" && r.title));
    assert.strictEqual(totals.urls, 8);
  });

  await t("products are listed as rows; a beta site without WooCommerce reads them all missing, with a note", () => {
    const p = result.rows.filter((r) => r.kind === "product");
    assert.deepStrictEqual(p.map((r) => [r.path, r.category, r.status, r.title]), [["/shop/serum/", "Products", "missing", "Serum"]]);
    assert.ok(result.notes.some((n) => /no WooCommerce shop/.test(n)));
  });
  await t("a product the beta shop already has is built", async () => {
    const real = global.fetch;
    global.fetch = async (u) => (String(u).includes("/wp-json/wp/v2/product?") ? { ok: true, text: async () => JSON.stringify([{ slug: "serum", link: "https://beta.test/product/serum/" }]) } : real(u));
    const r = await scanSite({ liveUrl: "https://live.test", betaUrl: "https://beta.test/", crawl,
      callJSON: async () => ({ pages: [], betaOnly: [], notes: [] }) });
    global.fetch = real;
    const p = r.result.rows.find((x) => x.kind === "product");
    assert.deepStrictEqual([p.status, p.betaPath], ["built", "/shop/serum/"]);
    assert.ok(!r.result.notes.some((n) => /WooCommerce/.test(n)));
    assert.strictEqual(r.totals.excluded.products, 1);   // kept for the clients list, which still reads it
  });
  await t("a beta page that covers a live page is never beta-only", () => {
    assert.deepStrictEqual(result.betaOnly.map((x) => x.path), ["/sample-page/"]);
  });

  console.log("\nthe hub rule");
  await t("a treatment given to a hub page is missing, with the reason", () => {
    assert.strictEqual(by("/face-treatments/hydrafacial/").status, "missing");
    assert.strictEqual(by("/face-treatments/hydrafacial/").betaPath, "");
    assert.ok(/hub page/.test(by("/face-treatments/hydrafacial/").note));
  });
  await t("a treatment inside a broader treatment page stays partial", () => {
    assert.strictEqual(by("/mens-hormone-therapy/").status, "partial");
  });

  await t("a partial whose beta page never names it is missing", async () => {
    const r = await scanSite({ liveUrl: "https://live.test", betaUrl: "https://beta.test/", crawl,
      callJSON: async () => ({ betaOnly: [], notes: [], pages: [
        row("/mens-hormone-therapy/", { title: "Sculptra", status: "partial", betaPath: "/hormone-replacement-therapy/" }),
      ] }) });
    const x = r.result.rows.find((y) => y.path === "/mens-hormone-therapy/");
    assert.strictEqual(x.status, "missing");
    assert.ok(/does not name Sculptra/.test(x.note));
  });

  console.log("\ncounting");
  await t("real pages are counted without the blog", () => {
    assert.strictEqual(totals.realPages, 4);
    assert.deepStrictEqual([totals.real.built, totals.real.partial, totals.real.missing], [2, 1, 1]);
    assert.strictEqual(totals.real.coveragePct, 63);   // (2 + 1/2) / 4
  });
  await t("the total counts blog posts and products too, archives left out", () => {
    assert.strictEqual(totals.total, 7);                // 4 pages + 2 posts + 1 product
    assert.strictEqual(totals.blog, 2);
    assert.strictEqual(totals.products, 1);
    assert.deepStrictEqual([totals.built, totals.partial, totals.missing], [2, 1, 4]);
    assert.strictEqual(totals.coveragePct, 36);        // (2 + 1/2) / 7
    assert.deepStrictEqual(totals.byCategory.Products, { pages: 1, built: 0, partial: 0, missing: 1 });
    assert.strictEqual(totals.excluded.archives, 1);
    assert.deepStrictEqual(totals.byCategory.Blog, { pages: 2, built: 0, partial: 0, missing: 2 });
    assert.deepStrictEqual(totals.byCategory.Treatments, { pages: 2, built: 0, partial: 1, missing: 1 });
  });
  await t("a row Claude never returned reads as missing, not dropped", async () => {
    const r = await scanSite({ liveUrl: "https://live.test", betaUrl: "https://beta.test/", crawl,
      callJSON: async () => ({ pages: [], betaOnly: [], notes: [] }) });
    assert.strictEqual(r.totals.realPages, 5);
    assert.ok(r.result.rows.filter((x) => x.group !== "Posts" && x.kind !== "product").every((x) => x.status === "missing" && /no row/.test(x.note)));
  });
  await t("an unreadable beta site says so instead of reading as zero built", async () => {
    const real = global.fetch;
    global.fetch = async (u) => (String(u).includes("wp-json") ? { ok: false, text: async () => "" } : real(u));
    const r = await scanSite({ liveUrl: "https://live.test", betaUrl: "https://beta.test/", crawl,
      callJSON: async () => ({ pages: [], betaOnly: [], notes: [] }) });
    global.fetch = real;
    assert.ok(/could not be read/.test(r.result.notes[0]));
  });
  await t("a live site that blocked the crawl is marked incomplete, not 100%", async () => {
    // ruma.com: every request from the server got 403, the crawl kept only "/", and the scan said 100%.
    const blockedCrawl = async () => ({ origin: "https://live.test", discoveredVia: "homepage links",
      pages: [], refused: 3, blocked: true });
    const r = await scanSite({ liveUrl: "https://live.test", betaUrl: "https://beta.test/", crawl: blockedCrawl,
      callJSON: async () => ({ pages: [row("/", { category: "Core", status: "built", betaPath: "/" })], betaOnly: [], notes: [] }) });
    assert.strictEqual(r.totals.incomplete, true);
    assert.ok(/refused 3 of the scan's requests/.test(r.result.notes[0]), r.result.notes[0]);
  });
  await t("a crawl the browser got through is a normal scan", async () => {
    const r = await scanSite({ liveUrl: "https://live.test", betaUrl: "https://beta.test/",
      crawl: async () => ({ ...(await crawl()), refused: 2, blocked: false }),
      callJSON: async () => ({ pages: [], betaOnly: [], notes: [] }) });
    assert.strictEqual(r.totals.incomplete, undefined);
  });
  await t("an empty site counts to zero without dividing by it", () => {
    assert.strictEqual(totalsOf([], { blogPosts: 0, products: 0 }).coveragePct, 0);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
