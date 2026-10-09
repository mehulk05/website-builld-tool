// Blog posts and the blog page in the site's own header/footer (lib/blog/chrome.js). The agent writes the
// documents; these test what code owns: finding the header/footer, the brief, the check and the fallback.
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const CH = require("./lib/blog/chrome");

const el = (id, extra = {}) => ({ id, elType: "container", settings: {}, elements: [], ...extra });
const home = { elements: [
  el("0804846", { settings: { _title: "Page CSS" }, elements: [{ id: "e1", elType: "widget", widgetType: "html", settings: { html: "<div hidden><style>.x{}</style></div>" }, elements: [] }] }),
  el("c000001", { elements: [{ id: "w3", elType: "widget", widgetType: "icon-list", settings: { icon_list: [{ link: { url: "/" } }, { link: { url: "/about/" } }, { link: { url: "/contact/" } }] }, elements: [] }] }),
  el("c000010"), el("c000140"),
] };

const site = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blogchrome-"));
  const w = (rel, obj) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), JSON.stringify(obj, null, 4)); };
  w("resources/site.json", { front_page_git_id: "page-home" });
  w("resources/pages/home/resource.json", { git_id: "page-home", slug: "home" });
  w("resources/pages/home/elementor.json", home);
  w("resources/posts/peel/resource.json", { slug: "peel", featured_image: "media:peel-featured", content: "<p>" + "word ".repeat(100) + "</p>" });
  return { dir, w };
};
const framed = (body) => ({ elements: [home.elements[0], home.elements[1], el("b000001", { elements: body }), home.elements[3]] });
const editor = (words) => ({ id: "w9", elType: "widget", widgetType: "text-editor", settings: { editor: "<p>" + "word ".repeat(words) + "</p>" }, elements: [] });
const image = { id: "w8", elType: "widget", widgetType: "image", settings: { image: { url: "", id: "media:peel-featured" } }, elements: [] };

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};

t("the header is the section with the menu, the footer the last one, the page CSS found", () => {
  const c = CH.chromeOf(home);
  assert.deepStrictEqual([c.css.id, c.header.id, c.footer.id], ["0804846", "c000001", "c000140"]);
  assert.strictEqual(CH.chromeOf({ elements: [el("a"), el("b")] }), null);
});
t("the front page is found from site.json", () => {
  const { dir } = site();
  assert.strictEqual(CH.frontPageFile(dir).dir, "home");
});
t("the brief names the ids to copy, the posts, the blog page and the rules", () => {
  const { dir } = site();
  const b = CH.brief({ repoDir: dir, front: "home", chrome: CH.chromeOf(home), slugs: ["peel"], blogDir: "blogs", rulesPath: "/w/RULES.md" });
  assert.match(b, /0804846, c000001, c000140/);
  assert.match(b, /resources\/posts\/<slug>\/ for peel/);
  assert.match(b, /resources\/pages\/blogs\/elementor\.json/);
  assert.match(b, /\/w\/RULES\.md/);
  assert.match(b, /"page_template": "elementor_canvas"/);
});
t("a well-framed post with all its words and its image passes", () => {
  const { dir, w } = site();
  w("resources/posts/peel/elementor.json", framed([image, editor(100)]));
  w("resources/posts/peel/resource.json", { slug: "peel", featured_image: "media:peel-featured", page_template: "elementor_canvas", content: "<p>" + "word ".repeat(100) + "</p>" });
  assert.deepStrictEqual(CH.check({ repoDir: dir, chrome: CH.chromeOf(home), slugs: ["peel"] })[0].problems, []);
});
t("missing footer, lost words, unused image and no canvas template are each reported", () => {
  const { dir, w } = site();
  const doc = framed([editor(80)]); doc.elements.pop();
  w("resources/posts/peel/elementor.json", doc);
  const p = CH.check({ repoDir: dir, chrome: CH.chromeOf(home), slugs: ["peel"] })[0].problems.join(" | ");
  assert.match(p, /does not end with the front page's footer/);
  assert.match(p, /80 words in the document, the post has 100/);
  assert.match(p, /featured image media:peel-featured not used/);
  assert.match(p, /no elementor_canvas template/);
});
t("not written at all: reported; the blog page is checked too", () => {
  const { dir } = site();
  const rows = CH.check({ repoDir: dir, chrome: CH.chromeOf(home), slugs: ["peel"], blogDir: "blogs" });
  assert.deepStrictEqual(rows.map((r) => r.problems[0]), ["elementor.json not written", "elementor.json not written or unreadable"]);
});
t("a post that still fails goes back to the theme's template", () => {
  const { dir, w } = site();
  w("resources/posts/peel/elementor.json", { elements: [] });
  w("resources/posts/peel/resource.json", { slug: "peel", page_template: "elementor_canvas", builder: "elementor", content: "<p>x</p>" });
  CH.revert(dir, "peel");
  const r = JSON.parse(fs.readFileSync(path.join(dir, "resources/posts/peel/resource.json"), "utf8"));
  assert.deepStrictEqual([r.page_template, r.builder, r.content], [undefined, "classic", "<p>x</p>"]);
  assert.ok(!fs.existsSync(path.join(dir, "resources/posts/peel/elementor.json")));
});

t("Pro: header, footer and single-post template resources in the exporter's format", () => {
  const { dir } = site();
  const made = CH.proTemplates(dir);
  assert.deepStrictEqual(made.map((m) => m.type), ["header", "footer", "single-post"]);
  const r = JSON.parse(fs.readFileSync(path.join(dir, "resources/templates/g99-single-post/resource.json"), "utf8"));
  assert.deepStrictEqual([r.type, r.elementor_template_type, r.conditions, r.status], ["elementor_library", "single-post", ["include/singular/post"], "publish"]);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, "resources/templates/g99-header/resource.json"), "utf8")).conditions, ["include/general"]);
});
t("Pro: a site that already has a header template keeps it", () => {
  const { dir, w } = site();
  w("resources/templates/header/resource.json", { type: "elementor_library", elementor_template_type: "header", conditions: ["include/general"] });
  assert.deepStrictEqual(CH.proTemplates(dir).map((m) => m.type), ["footer", "single-post"]);
});
t("Pro: the brief names the ids, the templates and the blog page", () => {
  const { dir } = site();
  const b = CH.proBrief({ repoDir: dir, front: "home", chrome: CH.chromeOf(home), templates: CH.proTemplates(dir), blogDir: "blogs" });
  assert.match(b, /0804846, c000001, c000140/);
  assert.match(b, /g99-header\/elementor\.json: \[<page CSS>, <header>\]/);
  assert.match(b, /theme-post-content/);
  assert.match(b, /elementor_header_footer/);
});
t("Pro: the check wants the copied header/footer, the post content widget and the blog page's posts widget", () => {
  const { dir, w } = site();
  const templates = CH.proTemplates(dir);
  const chrome = CH.chromeOf(home);
  let rows = CH.proCheck({ repoDir: dir, chrome, templates, blogDir: "blogs" });
  assert.ok(rows.every((r) => r.problems.length), "nothing written yet");
  w("resources/templates/g99-header/elementor.json", { elements: [home.elements[0], home.elements[1]] });
  w("resources/templates/g99-footer/elementor.json", { elements: [home.elements[3]] });
  w("resources/templates/g99-single-post/elementor.json", { elements: [el("s1", { elements: [{ id: "p1", elType: "widget", widgetType: "theme-post-content", settings: {}, elements: [] }, { id: "p2", elType: "widget", widgetType: "search-form", settings: {}, elements: [] }] })] });
  w("resources/pages/blogs/elementor.json", { elements: [el("b1", { elements: [{ id: "p2", elType: "widget", widgetType: "posts", settings: {}, elements: [] }] })] });
  w("resources/pages/blogs/resource.json", { slug: "blogs", page_template: "elementor_header_footer" });
  rows = CH.proCheck({ repoDir: dir, chrome, templates, blogDir: "blogs" });
  assert.deepStrictEqual(rows.map((r) => r.problems), [[], [], [], []]);
  w("resources/templates/g99-single-post/elementor.json", { elements: [] });
  assert.match(CH.proCheck({ repoDir: dir, chrome, templates, blogDir: null })[2].problems[0], /theme-post-content/);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
