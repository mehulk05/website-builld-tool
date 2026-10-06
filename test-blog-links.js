// Blog migration (lib/blog/migrate.js): internal links land on the beta site's real pages, and the site gets
// a blog page linked from its header. Files only — no network, no agent.
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const B = require("./lib/blog/migrate");

const repo = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blogrepo-"));
  const w = (rel, obj) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), JSON.stringify(obj, null, 4)); };
  w("resources/site.json", { schema_version: 1, show_on_front: "page", front_page_git_id: "page-home", posts_page_git_id: null });
  for (const s of ["home", "about", "services", "contact", "dermal-fillers"]) {
    w(`resources/pages/${s}/resource.json`, { git_id: `page-${s}`, type: "page", slug: s, title: s });
    w(`resources/pages/${s}/elementor.json`, { content: [{ widgetType: "icon-list", settings: { icon_list: [
      { text: "Home", link: { url: "/" } }, { text: "About", link: { url: "/about/" } }, { text: "Contact", link: { url: "/contact/" } }] } }] });
  }
  w("resources/posts/old-post/resource.json", { git_id: "post-old", type: "post", slug: "old-post", public_url: "{{SITE_URL}}/old-post/" });
  return { dir, w };
};

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};

t("the site's paths: pages (front page as /), existing posts and the posts being moved", () => {
  const { dir } = repo();
  const p = B.knownPaths(dir, ["new-post"]);
  assert.deepStrictEqual([...p].sort(), ["/", "/about/", "/contact/", "/dermal-fillers/", "/new-post/", "/old-post/", "/services/"]);
  assert.ok(!p.has("/home/"));
});
t("links to the old site's slugs are reported; real pages, anchors, files and other websites are not", () => {
  const allowed = B.knownPaths(repo().dir, ["peel"]);
  const html = `<a href="/about-us/">a</a><a href="/about">b</a><a href="/services/dermal-fillers-in-sycamore-il/">c</a>
    <a href="/peel/#faq">d</a><a href="/contact/?x=1">e</a><a href="/wp-content/uploads/x.pdf">f</a><a href="https://other.com/">g</a><a href="//cdn.x/y">h</a>`;
  assert.deepStrictEqual(B.unknownLinks(html, allowed), ["/about-us/", "/services/dermal-fillers-in-sycamore-il/"]);
});
t("the check holds back a post with a broken internal link and names the link", () => {
  const { dir, w } = repo();
  const words = "<p>" + "w ".repeat(50) + "</p>";
  w("resources/posts/a/resource.json", { type: "post", slug: "a", title: "A", content: words + '<a href="/contact-us/">x</a>' });
  w("resources/posts/a/seo.json", {});
  w("resources/posts/b/resource.json", { type: "post", slug: "b", title: "B", content: words + '<a href="/contact/">x</a>' });
  w("resources/posts/b/seo.json", {});
  const allowed = B.knownPaths(dir, ["a", "b"]);
  const rows = B.check({ repoDir: dir, posts: [{ slug: "a", words: 51 }, { slug: "b", words: 51 }], allowed });
  assert.deepStrictEqual(rows.map((r) => r.ok), [false, true]);
  assert.deepStrictEqual(rows[0].badLinks, ["/contact-us/"]);
  assert.match(rows[0].problems[0], /\/contact-us\/ — not a page on the beta site/);
  assert.match(B.linkRepairBrief({ rows: [rows[0]], repoDir: dir, sitePaths: [...allowed] }), /a: \/contact-us\//);
});
t("no allowed list given: links are not checked (old callers unchanged)", () => {
  const { dir, w } = repo();
  w("resources/posts/a/resource.json", { type: "post", slug: "a", title: "A", content: '<p>one two</p><a href="/nowhere/">x</a>' });
  w("resources/posts/a/seo.json", {});
  assert.strictEqual(B.check({ repoDir: dir, posts: [{ slug: "a" }] })[0].ok, true);
});
t("no posts page: a canvas page is created at the old blog's address, site.json untouched", () => {
  const { dir } = repo();
  const before = fs.readFileSync(path.join(dir, "resources/site.json"), "utf8");
  const r = B.ensureBlogPage({ repoDir: dir, slug: "blogs" });
  assert.deepStrictEqual([r.path, r.created, r.gitId, r.isPostsPage, r.dir], ["/blogs/", true, "page-blogs-g99blog", false, "blogs"]);
  assert.strictEqual(fs.readFileSync(path.join(dir, "resources/site.json"), "utf8"), before, "not the WordPress posts page: that ignores the page's content");
  const page = JSON.parse(fs.readFileSync(path.join(dir, "resources/pages/blogs/resource.json"), "utf8"));
  assert.deepStrictEqual([page.type, page.slug, page.title, page.status, page.page_template], ["page", "blogs", "Blog", "publish", "elementor_canvas"]);
  const again = B.ensureBlogPage({ repoDir: dir, slug: "blogs" });
  assert.deepStrictEqual([again.path, again.created, again.changed], ["/blogs/", false, []]);
});
t("postsPage: true still sets it as WordPress's posts page", () => {
  const { dir } = repo();
  const r = B.ensureBlogPage({ repoDir: dir, slug: "blogs", postsPage: true });
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, "resources/site.json"), "utf8")).posts_page_git_id, r.gitId);
});
t("a site that already has a posts page keeps it", () => {
  const { dir, w } = repo();
  w("resources/pages/news/resource.json", { git_id: "page-news", type: "page", slug: "news", title: "News" });
  const site = JSON.parse(fs.readFileSync(path.join(dir, "resources/site.json"), "utf8"));
  w("resources/site.json", { ...site, posts_page_git_id: "page-news" });
  const r = B.ensureBlogPage({ repoDir: dir, slug: "blogs" });
  assert.deepStrictEqual([r.path, r.created, r.isPostsPage], ["/news/", false, true]);
  assert.ok(!fs.existsSync(path.join(dir, "resources/pages/blogs")));
});
t("the old blog's address comes from where /blog/ ends up", () => {
  assert.strictEqual(B.blogSlugFrom("https://nuvoaestheticsclinic.com/blogs/"), "blogs");
  assert.strictEqual(B.blogSlugFrom("https://x.com/"), "blog");
  assert.strictEqual(B.blogSlugFrom("not a url"), "blog");
});
t("pages without a header link to the blog, in a url field or in an html widget's markup", () => {
  const { dir, w } = repo();
  w("resources/pages/about/elementor.json", { content: [{ widgetType: "icon-list", settings: { icon_list: [{ text: "Blog", link: { url: "/blogs" } }] } }] });
  w("resources/pages/contact/elementor.json", { content: [{ widgetType: "html", settings: { html: '<nav><a href="/blogs/">Blog</a></nav>' } }] });
  assert.deepStrictEqual(B.pagesWithoutLink(dir, "/blogs/").sort(), ["dermal-fillers", "home", "services"]);
  assert.match(B.navBrief({ repoDir: dir, blogPath: "/blogs/", pages: ["home"] }), /"Blog" -> \/blogs\/ just before the Contact item/);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
