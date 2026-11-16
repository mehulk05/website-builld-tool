// "Build blog page" (lib/blog/page.js): the blog listing page alone, without migrating posts.
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const BP = require("./lib/blog/page");

const el = (id, extra = {}) => ({ id, elType: "container", settings: {}, elements: [], ...extra });
const home = { document_settings: { hide_title: "yes" }, elements: [
  el("0804846", { settings: { _title: "Page CSS" }, elements: [{ id: "e1", elType: "widget", widgetType: "html", settings: { html: "<div hidden><style>.x{}</style></div>" }, elements: [] }] }),
  el("c000001", { elements: [{ id: "w3", elType: "widget", widgetType: "icon-list", settings: { icon_list: [{ link: { url: "/" } }, { link: { url: "/about/" } }, { link: { url: "/contact/" } }] }, elements: [] }] }),
  el("c000010"), el("c000140"),
] };

function site({ posts = [], blogPage = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blogpage-"));
  const w = (rel, obj) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), JSON.stringify(obj, null, 4)); };
  w("resources/site.json", { front_page_git_id: "page-home" });
  w("resources/pages/home/resource.json", { git_id: "page-home", slug: "home" });
  w("resources/pages/home/elementor.json", home);
  for (const p of posts) w(`resources/posts/${p.slug}/resource.json`, { slug: p.slug, title: p.title || p.slug, date: p.date, status: "publish",
    excerpt: p.excerpt || "A short excerpt about " + p.slug, content: "<p>body</p>", featured_image: p.img || null });
  if (blogPage) w(`resources/pages/${blogPage.dir}/resource.json`, { git_id: "page-blog-existing", slug: blogPage.slug, title: "Our Blog", status: "publish" });
  return { dir, w, read: (rel) => JSON.parse(fs.readFileSync(path.join(dir, rel), "utf8")) };
}
const POSTS = [
  { slug: "old-post", date: "2024-01-05T10:00:00", img: "media:old-featured" },
  { slug: "new-post", date: "2025-06-01T10:00:00", img: "media:new-featured" },
  { slug: "mid-post", date: "2024-09-15T10:00:00" },
];
const widgets = (doc) => { const out = []; const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === "object") { if (v.elType === "widget") out.push(v); Object.values(v).forEach(walk); } }; walk(doc); return out; };

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};

t("builds the blog page alone: no post file is touched", () => {
  const s = site({ posts: POSTS });
  const before = fs.readFileSync(path.join(s.dir, "resources/posts/new-post/resource.json"), "utf8");
  const r = BP.buildBlogPage({ repoDir: s.dir, pro: false });
  assert.ok(r.ok, r.problems.join("; "));
  assert.ok(r.changed.every((f) => f.startsWith("resources/pages/blog/")), r.changed.join(","));
  assert.strictEqual(fs.readFileSync(path.join(s.dir, "resources/posts/new-post/resource.json"), "utf8"), before);
  assert.ok(!fs.existsSync(path.join(s.dir, "resources/posts/new-post/elementor.json")));
});

t("creates the page when the beta has none (canvas, Elementor)", () => {
  const s = site({ posts: POSTS });
  const r = BP.buildBlogPage({ repoDir: s.dir, pro: false });
  assert.strictEqual(r.created, true); assert.strictEqual(r.path, "/blog/");
  const res = s.read("resources/pages/blog/resource.json");
  assert.strictEqual(res.slug, "blog"); assert.strictEqual(res.page_template, "elementor_canvas"); assert.strictEqual(res.builder, "elementor");
  assert.deepStrictEqual(r.changed.sort(), ["resources/pages/blog/elementor.json", "resources/pages/blog/resource.json"]);
});

t("uses an existing page with the blog slug, whatever its folder", () => {
  const s = site({ posts: POSTS, blogPage: { dir: "our-blog-page", slug: "blog" } });
  const r = BP.buildBlogPage({ repoDir: s.dir, pro: false });
  assert.strictEqual(r.created, false); assert.strictEqual(r.dir, "our-blog-page");
  assert.ok(!fs.existsSync(path.join(s.dir, "resources/pages/blog")));
  assert.strictEqual(s.read("resources/pages/our-blog-page/resource.json").git_id, "page-blog-existing");
});

t("frame: starts with the front page's CSS + header, ends with its footer", () => {
  const s = site({ posts: POSTS });
  BP.buildBlogPage({ repoDir: s.dir, pro: true });
  const doc = s.read("resources/pages/blog/elementor.json");
  const ids = doc.elements.map((e) => e.id);
  assert.deepStrictEqual([ids[0], ids[1], ids[ids.length - 1]], ["0804846", "c000001", "c000140"]);
  assert.strictEqual(ids.length, 4);
  assert.deepStrictEqual(doc.document_settings, { hide_title: "yes" });
});

t("Pro: a Posts widget, latest posts, 3/2/1 columns, pagination", () => {
  const s = site({ posts: POSTS });
  const r = BP.buildBlogPage({ repoDir: s.dir, pro: true });
  assert.ok(r.ok);
  const w = widgets(s.read("resources/pages/blog/elementor.json")).find((x) => x.widgetType === "posts");
  assert.ok(w, "posts widget");
  assert.deepStrictEqual([w.settings.cards_columns, w.settings.cards_columns_tablet, w.settings.cards_columns_mobile], ["3", "2", "1"]);
  assert.ok(w.settings.pagination_type);
  assert.strictEqual(w.settings.posts_orderby, "post_date"); assert.strictEqual(w.settings.posts_order, "desc");
  assert.strictEqual(w.settings.cards_read_more_text, "Read more"); assert.deepStrictEqual(w.settings.cards_meta_data, ["date"]);
  assert.ok(!widgets(s.read("resources/pages/blog/elementor.json")).some((x) => x.widgetType === "button"), "no static cards with Pro");
});

t("no Pro: one card per beta post, newest first, linking to the post path", () => {
  const s = site({ posts: POSTS });
  const r = BP.buildBlogPage({ repoDir: s.dir, pro: false });
  assert.ok(r.ok);
  const ws = widgets(s.read("resources/pages/blog/elementor.json"));
  assert.deepStrictEqual(ws.filter((w) => w.widgetType === "heading" && w.settings.header_size === "h3").map((w) => w.settings.link.url), ["/new-post/", "/mid-post/", "/old-post/"]);
  assert.deepStrictEqual(ws.filter((w) => w.widgetType === "button").map((w) => [w.settings.text, w.settings.link.url]), [["Read more", "/new-post/"], ["Read more", "/mid-post/"], ["Read more", "/old-post/"]]);
  const imgs = ws.filter((w) => w.widgetType === "image");
  assert.deepStrictEqual(imgs.map((w) => w.settings.image.id), ["media:new-featured", "media:old-featured"]);
  const css = ws.find((w) => w.widgetType === "html" && /g99-blog-grid/.test(w.settings.html)).settings.html;
  assert.ok(/repeat\(3,/.test(css) && /max-width:1024px\)\{\.g99-blog-grid\{grid-template-columns:repeat\(2,/.test(css) && /max-width:767px\)\{\.g99-blog-grid\{grid-template-columns:1fr/.test(css), "3/2/1 columns");
  assert.ok(!/<script/i.test(JSON.stringify(ws)), "no script (the push strips it)");
});

t("no Pro: more than a page of posts is paginated", () => {
  const many = Array.from({ length: 14 }, (_, i) => ({ slug: `p${String(i).padStart(2, "0")}`, date: `2025-01-${String(i + 1).padStart(2, "0")}` }));
  const s = site({ posts: many });
  BP.buildBlogPage({ repoDir: s.dir, pro: false });
  const ws = widgets(s.read("resources/pages/blog/elementor.json"));
  const navs = ws.filter((w) => w.widgetType === "html" && /g99-blog-nav/.test(w.settings.html) && /<nav/.test(w.settings.html));
  assert.strictEqual(navs.length, 2);
  assert.ok(/href="#blog-page-2"/.test(navs[0].settings.html));
});

t("REST posts the repo does not have get cards too (posts added by other means)", () => {
  const s = site({ posts: [POSTS[0]] });
  const rest = [{ slug: "from-wp", status: "publish", date: "2026-01-01T00:00:00", link: "https://beta.example.com/from-wp/", title: { rendered: "From WP &#8217;s" }, excerpt: { rendered: "<p>Hello there</p>" },
    _embedded: { "wp:featuredmedia": [{ source_url: "https://beta.example.com/wp-content/uploads/x.jpg", alt_text: "x" }] } }];
  const posts = BP.betaPosts(s.dir, rest);
  assert.deepStrictEqual(posts.map((p) => [p.slug, p.from]), [["from-wp", "rest"], ["old-post", "repo"]]);
  assert.strictEqual(posts[0].title, "From WP 's");
});

t("live heading and intro copied word for word when readable", () => {
  const html = `<html><body><header><nav><a href="/">Home</a></nav></header><main><h1>Our  Journal</h1><p>Tips, news and stories from our spa team every month.</p>
    <article class="post"><h2>Post one</h2><p>This is a post card excerpt that must not be the intro.</p></article></main></body></html>`;
  const live = BP.liveHeading(html);
  assert.deepStrictEqual(live, { heading: "Our Journal", intro: ["Tips, news and stories from our spa team every month."] });
  const s = site({ posts: POSTS });
  const r = BP.buildBlogPage({ repoDir: s.dir, pro: true, live });
  assert.strictEqual(r.headingFrom, "live");
  const ws = widgets(s.read("resources/pages/blog/elementor.json"));
  assert.strictEqual(ws.find((w) => w.settings.header_size === "h1").settings.title, "Our Journal");
  assert.ok(ws.some((w) => w.widgetType === "text-editor" && w.settings.editor === "<p>Tips, news and stories from our spa team every month.</p>"));
});

t("live page titled with an h2 (no h1): that heading is used, not a post card's", () => {
  const html = `<header><h2>Menu</h2></header><main><section><h2 class="kv-ee-section-title">Articles</h2></section>
    <article><h2>A post title</h2><p>Card excerpt words that are long enough here.</p></article></main>`;
  assert.deepStrictEqual(BP.liveHeading(html), { heading: "Articles", intro: [] });
});

t("the existing blog page served at another address is reused, not duplicated (public_url / permalinks.json)", () => {
  const s = site({ posts: POSTS, blogPage: { dir: "blog", slug: "blog" } });
  const r0 = s.read("resources/pages/blog/resource.json");
  s.w("resources/pages/blog/resource.json", { ...r0, public_url: "{{SITE_URL}}/articles/" });
  s.w("resources/permalinks.json", { posts: { "post:page-blog-existing": "articles" } });
  const r = BP.buildBlogPage({ repoDir: s.dir, slug: "articles", pro: true });
  assert.strictEqual(r.created, false); assert.strictEqual(r.dir, "blog"); assert.strictEqual(r.path, "/articles/");
  assert.deepStrictEqual(fs.readdirSync(path.join(s.dir, "resources/pages")).sort(), ["blog", "home"]);
  // asked for "blog" (its slug), it is the same page, reported at the address it is served on
  const again = BP.buildBlogPage({ repoDir: s.dir, slug: "blog", pro: true });
  assert.strictEqual(again.dir, "blog"); assert.strictEqual(again.path, "/articles/"); assert.deepStrictEqual(again.changed, []);
});

t("Pro with Theme Builder header/footer: body only (Pro renders them), default template, page-title banner kept", () => {
  const s = site({ posts: POSTS, blogPage: { dir: "blog", slug: "blog" } });
  for (const [slug, type] of [["g99-header", "header"], ["g99-footer", "footer"]]) {
    s.w(`resources/templates/${slug}/resource.json`, { slug, elementor_template_type: type, conditions: ["include/general"] });
    s.w(`resources/templates/${slug}/elementor.json`, { elements: [] });
  }
  const banner = el("ba47b62", { elements: [{ id: "a0b50f8", elType: "widget", widgetType: "template", settings: { template_id: "278" }, elements: [] }] });
  s.w("resources/pages/blog/elementor.json", { document_settings: { hide_title: "yes" }, elements: [banner, el("g99bl00")] });
  s.w("resources/pages/blog/resource.json", { ...s.read("resources/pages/blog/resource.json"), page_template: "elementor_canvas" });
  const r = BP.buildBlogPage({ repoDir: s.dir, pro: true, live: { heading: "Articles", intro: [] } });
  assert.ok(r.ok, r.problems.join("; ")); assert.strictEqual(r.frame, "theme-builder");
  const doc = s.read("resources/pages/blog/elementor.json");
  const ids = doc.elements.map((e) => e.id);
  assert.strictEqual(ids[0], "ba47b62", "banner kept"); assert.strictEqual(ids.length, 2);
  assert.ok(!ids.includes("c000001") && !ids.includes("c000140"), "front page chrome not copied");
  assert.ok(widgets(doc).some((w) => w.widgetType === "posts"));
  const res = s.read("resources/pages/blog/resource.json");
  assert.strictEqual(res.page_template, undefined); assert.strictEqual(res.title, "Articles");
  // the Theme Builder header's menu (menus.json) is what links the page
  assert.strictEqual(BP.inMenu(s.dir, "blog", "/blog/"), false);
  s.w("resources/menus.json", { menus: [{ items: [{ url: "{{SITE_URL}}/somewhere/", object_git_id: "page-blog-existing" }] }] });
  assert.strictEqual(BP.inMenu(s.dir, "blog", "/blog/"), true);
  // a re-run with nothing new leaves both files alone
  assert.deepStrictEqual(BP.buildBlogPage({ repoDir: s.dir, pro: true, live: { heading: "Articles", intro: [] } }).changed, []);
  // without the templates (or without Pro) the front page's own header/footer frame a canvas page
  const r2 = BP.buildBlogPage({ repoDir: s.dir, pro: false });
  assert.strictEqual(r2.frame, "front-page");
});

t("unreadable live page: heading \"Blog\" and a job note", () => {
  assert.strictEqual(BP.liveHeading(""), null);
  assert.strictEqual(BP.liveHeading("<html><body>Just a moment... Cloudflare</body></html>"), null);
  const s = site({ posts: POSTS });
  const r = BP.buildBlogPage({ repoDir: s.dir, pro: false, live: null });
  assert.strictEqual(r.heading, "Blog"); assert.strictEqual(r.headingFrom, "fallback");
  assert.ok(r.notes.some((n) => /could not be read/.test(n)));
  assert.strictEqual(widgets(s.read("resources/pages/blog/elementor.json")).find((w) => w.settings.header_size === "h1").settings.title, "Blog");
});

t("re-run updates the same page: no duplicate, same ids, only new cards change", () => {
  const s = site({ posts: POSTS });
  BP.buildBlogPage({ repoDir: s.dir, pro: false });
  const first = s.read("resources/pages/blog/elementor.json");
  const again = BP.buildBlogPage({ repoDir: s.dir, pro: false });
  assert.deepStrictEqual(again.changed, [], "same input, no change");
  assert.strictEqual(again.created, false);
  s.w("resources/posts/newest/resource.json", { slug: "newest", title: "Newest", date: "2026-02-01T00:00:00", status: "publish", excerpt: "x" });
  const third = BP.buildBlogPage({ repoDir: s.dir, pro: false });
  assert.deepStrictEqual(third.changed, ["resources/pages/blog/elementor.json"]);
  assert.deepStrictEqual(fs.readdirSync(path.join(s.dir, "resources/pages")).sort(), ["blog", "home"]);
  const doc = s.read("resources/pages/blog/elementor.json");
  assert.strictEqual(doc.elements[2].id, first.elements[2].id, "body keeps its id");
  assert.strictEqual(widgets(doc).filter((w) => w.widgetType === "button")[0].settings.link.url, "/newest/");
});

t("beta with 0 posts: says so and builds nothing", () => {
  const s = site({ posts: [] });
  const r = BP.buildBlogPage({ repoDir: s.dir, pro: true });
  assert.strictEqual(r.ok, false); assert.strictEqual(r.posts, 0);
  assert.ok(/No posts on the beta yet/.test(r.skipped));
  assert.deepStrictEqual(r.changed, []);
  assert.ok(!fs.existsSync(path.join(s.dir, "resources/pages/blog")));
});

t("a draft post is not listed", () => {
  const s = site({ posts: POSTS });
  s.w("resources/posts/draft/resource.json", { slug: "draft", date: "2030-01-01", status: "draft" });
  assert.ok(!BP.betaPosts(s.dir).some((p) => p.slug === "draft"));
});

t("the check catches a page without the footer or with wrong cards", () => {
  const s = site({ posts: POSTS });
  BP.buildBlogPage({ repoDir: s.dir, pro: false });
  const doc = s.read("resources/pages/blog/elementor.json");
  const CH = require("./lib/blog/chrome");
  const chrome = CH.chromeOf(home);
  const posts = BP.betaPosts(s.dir);
  assert.deepStrictEqual(BP.check(doc, { chrome, pro: false, posts }), []);
  assert.ok(BP.check({ ...doc, elements: doc.elements.slice(0, 3) }, { chrome, pro: false, posts }).some((p) => /footer/.test(p)));
  assert.ok(BP.check(doc, { chrome, pro: false, posts: posts.slice(1) }).some((p) => /cards do not match/.test(p)));
  assert.ok(BP.check(doc, { chrome, pro: true, posts }).some((p) => /no Posts widget/.test(p)));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
