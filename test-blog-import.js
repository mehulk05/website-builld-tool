// WordPress export (WXR) -> blog migration records, and the post reader refusing Cloudflare pages.
// Run: node test-blog-import.js

const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { parseWxr } = require("./lib/blog/wxr");
const BLOG = require("./lib/blog/migrate");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const WXR = `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wp="http://wordpress.org/export/1.2/">
<channel><title>White Orchid Spa</title><link>https://www.whiteorchidspa.info</link><wp:wxr_version>1.2</wp:wxr_version>
<item><title><![CDATA[Benefits of Hydrafacial]]></title><link>https://www.whiteorchidspa.info/blog/benefits-of-hydrafacial/</link>
<content:encoded><![CDATA[<p>Hydrafacial cleans, extracts and hydrates.</p><p>Five words here for count.</p>]]></content:encoded>
<excerpt:encoded><![CDATA[Short excerpt]]></excerpt:encoded>
<wp:post_id>11</wp:post_id><wp:post_date>2025-03-01 10:00:00</wp:post_date><wp:post_date_gmt>2025-03-01 15:00:00</wp:post_date_gmt>
<wp:post_name><![CDATA[benefits-of-hydrafacial]]></wp:post_name><wp:status><![CDATA[publish]]></wp:status><wp:post_type><![CDATA[post]]></wp:post_type>
<category domain="category" nicename="skin-care"><![CDATA[Skin Care]]></category><category domain="post_tag" nicename="facial"><![CDATA[Facial]]></category>
<wp:postmeta><wp:meta_key><![CDATA[_thumbnail_id]]></wp:meta_key><wp:meta_value><![CDATA[90]]></wp:meta_value></wp:postmeta>
<wp:postmeta><wp:meta_key><![CDATA[_yoast_wpseo_metadesc]]></wp:meta_key><wp:meta_value><![CDATA[All about Hydrafacial]]></wp:meta_value></wp:postmeta>
</item>
<item><title>Draft post</title><link>https://www.whiteorchidspa.info/?p=12</link><wp:post_id>12</wp:post_id><wp:post_name>draft-post</wp:post_name><wp:status>draft</wp:status><wp:post_type>post</wp:post_type></item>
<item><title>About</title><link>https://www.whiteorchidspa.info/about/</link><wp:post_id>13</wp:post_id><wp:post_name>about</wp:post_name><wp:status>publish</wp:status><wp:post_type>page</wp:post_type></item>
<item><title>hero.jpg</title><wp:post_id>90</wp:post_id><wp:post_type>attachment</wp:post_type><wp:attachment_url>https://www.whiteorchidspa.info/wp-content/uploads/hero.jpg</wp:attachment_url></item>
</channel></rss>`;

const CF_PAGE = `<html><head><title>Just a moment...</title></head><body><script>window._cf_chl_opt={}</script></body></html>`;

(async () => {
  console.log("parseWxr");
  await t("published posts only, with categories, tags, image, SEO and date", () => {
    const { site, posts, skipped } = parseWxr(WXR);
    assert.strictEqual(site, "https://www.whiteorchidspa.info");
    assert.strictEqual(posts.length, 1);
    assert.deepStrictEqual(skipped, { drafts: 1, other: 1 });
    const r = posts[0].record;
    assert.strictEqual(posts[0].slug, "benefits-of-hydrafacial");
    assert.strictEqual(r.title, "Benefits of Hydrafacial");
    assert.ok(/Hydrafacial cleans/.test(r.content));
    assert.deepStrictEqual(r.categories, [{ slug: "skin-care", name: "Skin Care" }]);
    assert.deepStrictEqual(r.tags, [{ slug: "facial", name: "Facial" }]);
    assert.strictEqual(r.featured_image.url, "https://www.whiteorchidspa.info/wp-content/uploads/hero.jpg");
    assert.strictEqual(r.seo.description, "All about Hydrafacial");
    assert.strictEqual(r.date, "2025-03-01T15:00:00");
  });
  await t("a file that is not a WordPress export is refused with a clear message", () => {
    assert.throws(() => parseWxr("<html>nope</html>"), /not a WordPress export/);
    assert.throws(() => parseWxr(CF_PAGE), /not a WordPress export/);
  });

  console.log("readPosts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blogimp-"));
  await t("an export record is saved as JSON without any network call", async () => {
    const { posts } = parseWxr(WXR);
    let calls = 0;
    const out = await BLOG.readPosts(posts, { srcDir: dir, fetchText: async () => { calls++; return ""; } });
    assert.strictEqual(calls, 0);
    assert.strictEqual(out[0].from, "export");
    assert.ok(out[0].words >= 8);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, "benefits-of-hydrafacial.json"), "utf8"));
    assert.strictEqual(saved.slug, "benefits-of-hydrafacial");
  });
  await t("a Cloudflare page is never saved as a post; the row says it was blocked", async () => {
    const out = await BLOG.readPosts([{ url: "https://live.test/blog/a-post/", slug: "a-post" }],
      { srcDir: dir, fetchText: async () => CF_PAGE });
    assert.strictEqual(out[0].from, "none");
    assert.ok(/Cloudflare/.test(out[0].error));
    assert.ok(!fs.existsSync(path.join(dir, "a-post.html")));
  });
  await t("a readable page is still saved as before", async () => {
    const out = await BLOG.readPosts([{ url: "https://live.test/blog/ok-post/", slug: "ok-post" }],
      { srcDir: dir, fetchText: async (u) => (u.includes("wp-json") ? "" : "<html><title>OK post</title><article>Words</article></html>") });
    assert.strictEqual(out[0].from, "html");
  });
  fs.rmSync(dir, { recursive: true, force: true });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
