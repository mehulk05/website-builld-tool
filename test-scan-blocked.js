// A live site that blocks the build tool is not a site with no posts.
// Covers: what counts as a refusal (Cloudflare challenge sent with 200 or 403, 403, 429, timeout),
// and what the coverage scan keeps and reports when the live site was refused.
// Network and Claude are stubbed. Run: node test-scan-blocked.js

const assert = require("assert");
const ACCESS = require("./lib/coverage/access");
const { scanSite } = require("./lib/coverage/scan");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

// The page White Orchid's live site sends our server (trimmed).
const CF_PAGE = `<!DOCTYPE html><html lang="en-US"><head><title>Just a moment...</title></head>
<body><script>window._cf_chl_opt={cvId:'3'}</script><noscript>Enable JavaScript and cookies to continue</noscript></body></html>`;
const SITEMAP = `<?xml version="1.0"?><urlset><url><loc>https://live.test/a-post/</loc></url></urlset>`;
const NO_POSTS_SITEMAP = `<?xml version="1.0"?><urlset></urlset>`;

(async () => {
  console.log("access.classify");
  await t("Cloudflare challenge sent with HTTP 200 is a refusal", () => {
    assert.deepStrictEqual(ACCESS.classify(200, {}, CF_PAGE), { blocked: true, reason: "challenge" });
  });
  await t("Cloudflare challenge sent with HTTP 403 is a challenge, not just 403", () => {
    assert.strictEqual(ACCESS.classify(403, {}, CF_PAGE).reason, "challenge");
  });
  await t("cf-mitigated: challenge header alone is a refusal", () => {
    assert.strictEqual(ACCESS.classify(403, { "cf-mitigated": "challenge" }, "").reason, "challenge");
    const h = new Map([["cf-mitigated", "challenge"]]);
    assert.strictEqual(ACCESS.classify(200, { get: (k) => h.get(k) }, "").reason, "challenge");
  });
  await t("plain 403 / 429 / 503 are refusals with their own reason", () => {
    assert.strictEqual(ACCESS.classify(403, {}, "<h1>Forbidden</h1>").reason, "forbidden");
    assert.strictEqual(ACCESS.classify(429, {}, "").reason, "rate-limited");
    assert.strictEqual(ACCESS.classify(503, {}, "").reason, "unavailable");
  });
  await t("a real sitemap, an empty sitemap and a 404 are NOT refusals", () => {
    assert.strictEqual(ACCESS.classify(200, {}, SITEMAP).blocked, false);
    assert.strictEqual(ACCESS.classify(200, {}, NO_POSTS_SITEMAP).blocked, false);
    assert.strictEqual(ACCESS.classify(404, {}, "Not found").blocked, false);
  });
  await t("a blog post that merely mentions Cloudflare is not a challenge", () => {
    assert.strictEqual(ACCESS.isChallengeBody("<title>Why we use Cloudflare</title><p>Just a moment of calm</p>"), false);
  });
  await t("worstReason prefers challenge, explain() gives title + fix", () => {
    assert.strictEqual(ACCESS.worstReason(["timeout", "forbidden", "challenge"]), "challenge");
    assert.strictEqual(ACCESS.worstReason(["timeout"]), "timeout");
    const e = ACCESS.explain("challenge");
    assert.ok(/Cloudflare/.test(e.title) && /WAF rule/.test(e.fix) && /Export/.test(e.fix));
  });

  // scanSite with the network stubbed: beta has no posts and two pages.
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/wp-json/wp/v2/pages")) return { ok: true, text: async () => (u.includes("page=1") ? JSON.stringify([{ link: "https://beta.test/", title: { rendered: "Home" }, status: "publish" }]) : "[]") };
    if (u.includes("/wp-json/wp/v2/posts")) return { ok: true, text: async () => "[]" };
    return { ok: true, text: async () => "<title>Page</title>" };
  };
  const callJSON = async () => ({ pages: [{ path: "/", title: "Home", kind: "page", category: "Core", group: "", status: "built", betaPath: "/", note: "" }], betaOnly: [], notes: [] });
  const blockedCrawl = async () => ({ origin: "https://live.test", discoveredVia: "homepage links", pages: [], refused: 4, blocked: true,
    access: { blocked: true, reason: "challenge", urls: ["https://live.test/sitemap.xml"], postsUnread: true } });
  const previous = { at: "2026-11-10T08:00:00Z", result: { rows: [
    { path: "/blog/first-post/", title: "First Post", kind: "blog", category: "Blog", group: "Posts", source: "post", status: "missing", betaPath: "", note: "" },
    { path: "/blog/second-post/", title: "Second Post", kind: "blog", category: "Blog", group: "Posts", source: "post", status: "missing", betaPath: "", note: "" },
    { path: "/about/", title: "About", kind: "page", category: "Core", group: "", source: "page", status: "built", betaPath: "/about/", note: "" },
  ] } };

  console.log("scanSite");
  await t("blocked scan reports access (reason, title, fix) instead of nothing", async () => {
    const { result, totals } = await scanSite({ liveUrl: "https://live.test", betaUrl: "https://beta.test/", crawl: blockedCrawl, callJSON });
    assert.ok(result.access && result.access.blocked, "access missing");
    assert.strictEqual(result.access.reason, "challenge");
    assert.ok(/Cloudflare/.test(result.access.title));
    assert.strictEqual(totals.incomplete, true);
  });
  await t("blocked scan keeps the earlier scan's posts, dated, re-checked against the beta", async () => {
    const { result } = await scanSite({ liveUrl: "https://live.test", betaUrl: "https://beta.test/", crawl: blockedCrawl, callJSON, previous });
    const posts = result.rows.filter((r) => r.kind === "blog" && r.source === "post");
    assert.strictEqual(posts.length, 2);
    assert.ok(posts.every((p) => p.carried === "2026-11-10" && p.status === "missing"));
    assert.strictEqual(result.access.carriedPosts, 2);
    assert.ok(result.notes.some((n) => /earlier scan/.test(n)));
    assert.ok(!result.rows.some((r) => r.path === "/about/" && r.carried), "only posts are carried, not pages");
  });
  await t("a second blocked scan keeps the ORIGINAL date, not its own", async () => {
    const first = await scanSite({ liveUrl: "https://live.test", betaUrl: "https://beta.test/", crawl: blockedCrawl, callJSON, previous });
    const again = await scanSite({ liveUrl: "https://live.test", betaUrl: "https://beta.test/", crawl: blockedCrawl, callJSON,
      previous: { at: "2026-11-18T08:00:00Z", result: first.result } });
    assert.ok(again.result.rows.filter((r) => r.source === "post").every((p) => p.carried === "2026-11-10"));
  });
  await t("a readable site with really no posts: no access warning, nothing carried", async () => {
    const okCrawl = async () => ({ origin: "https://live.test", discoveredVia: "sitemap", pages: [{ path: "/", source: "page" }], refused: 0, blocked: false,
      access: { blocked: false, reason: "", urls: [], postsUnread: false } });
    const { result, totals } = await scanSite({ liveUrl: "https://live.test", betaUrl: "https://beta.test/", crawl: okCrawl, callJSON, previous });
    assert.strictEqual(result.access, null);
    assert.strictEqual(result.rows.filter((r) => r.source === "post").length, 0);
    assert.ok(!totals.incomplete);
  });
  await t("posts read this time win over the earlier scan", async () => {
    const partCrawl = async () => ({ origin: "https://live.test", discoveredVia: "sitemap", pages: [{ path: "/", source: "page" }, { path: "/blog/new-post/", source: "post" }],
      refused: 1, blocked: true, access: { blocked: true, reason: "forbidden", urls: ["https://live.test/page-sitemap.xml"], postsUnread: false } });
    const { result } = await scanSite({ liveUrl: "https://live.test", betaUrl: "https://beta.test/", crawl: partCrawl, callJSON, previous });
    const posts = result.rows.filter((r) => r.source === "post");
    assert.deepStrictEqual(posts.map((p) => p.path), ["/blog/new-post/"]);
    assert.ok(!posts[0].carried);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
