// "Add meta descriptions to every page, a more descriptive homepage title, alt
// text on images" (Bright Eyes, TED 86592) - the safe half of the survey's SEO
// asks. Robots, canonical and redirects stay a person's.
//
// No network, no model.

process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const G = require("./gitops-json");
const V = require("./lib/browser/verify");
const U = require("./lib/ted/understand");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

function site() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "seoalt-"));
  const put = (rel, obj) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), JSON.stringify(obj, null, 4) + "\n"); };
  put("resources/site.json", { blogname: "Bright Eyes" });
  put("resources/pages/home/seo.json", { fields: { rank_math_robots: "index,follow", rank_math_focus_keyword: "med spa" } });
  put("resources/pages/home/elementor.json", { elements: [{ id: "sec1", elType: "container", settings: {}, elements: [
    { id: "img1", elType: "widget", widgetType: "image", settings: { image: { url: "{{SITE_URL}}/wp-content/uploads/lobby.webp", id: "media:lobby", alt: "" } }, elements: [] },
  ] }] });
  put("resources/media/lobby.json", { ref: "lobby", file: "lobby.webp", alt: "", caption: "" });
  return dir;
}
const SEO = "resources/pages/home/seo.json" + G.SEP + "seo";
const IMG = "resources/pages/home/elementor.json" + G.SEP + "images";
const read = (dir, rel) => JSON.parse(fs.readFileSync(path.join(dir, rel), "utf8"));

console.log("\nSEO title and meta description");
t("an empty title and description are offered, the robots setting is not", () => {
  const v = G.readVirtual(site(), SEO);
  assert.match(v, /<!--G99 seo rank_math_title--><!--\/G99 seo-->/);
  assert.match(v, /<!--G99 seo rank_math_description--><!--\/G99 seo-->/);
  assert.ok(!/rank_math_robots/.test(v));
  assert.match(v, /med spa/, "fields with words are still shown");
});
t("a meta description is written", () => {
  const dir = site();
  const v = G.readVirtual(dir, SEO).replace("<!--G99 seo rank_math_description--><!--/G99 seo-->", "<!--G99 seo rank_math_description-->Bright Eyes Medspa in Tannersville and Hazleton, PA.<!--/G99 seo-->");
  G.writeVirtual(dir, SEO, v);
  const f = read(dir, "resources/pages/home/seo.json").fields;
  assert.strictEqual(f.rank_math_description, "Bright Eyes Medspa in Tannersville and Hazleton, PA.");
  assert.strictEqual(f.rank_math_robots, "index,follow", "untouched");
});
t("robots, canonical and redirects are refused however they come back", () => {
  const dir = site();
  assert.throws(() => G.writeVirtual(dir, SEO, "<!--G99 seo rank_math_robots-->noindex<!--/G99 seo-->"), /robots, canonical and redirects are a person's/);
  assert.throws(() => G.writeVirtual(dir, SEO, "<!--G99 seo rank_math_canonical_url-->https://other.example/<!--/G99 seo-->"), /robots, canonical/);
  assert.strictEqual(read(dir, "resources/pages/home/seo.json").fields.rank_math_robots, "index,follow");
});
t("the view sent back as it was changes nothing", () => {
  const dir = site();
  assert.throws(() => G.writeVirtual(dir, SEO, G.readVirtual(dir, SEO)), /every SEO field came back as it was/);
});

console.log("\nalt text");
t("ALT sets the picture's alt text, on the page and in the media library", () => {
  const dir = site();
  const v = G.readVirtual(dir, IMG);
  assert.match(v, /IMAGE <ref> ALT "<words>"/);
  const r = G.writeVirtual(dir, IMG, v + '\nIMAGE img1 ALT "Bright Eyes lobby with two treatment chairs"\n');
  assert.strictEqual(read(dir, "resources/pages/home/elementor.json").elements[0].elements[0].settings.image.alt, "Bright Eyes lobby with two treatment chairs");
  assert.strictEqual(read(dir, "resources/pages/home/elementor.json").elements[0].elements[0].settings.image.id, "media:lobby", "the picture itself is unchanged");
  assert.strictEqual(read(dir, "resources/media/lobby.json").alt, "Bright Eyes lobby with two treatment chairs");
  assert.ok(r.changed[0].alt);
});
t("an alt-only change is not judged from the screen, and not called a missing picture", () => {
  const item = { n: 1, kind: "image-swap", title: "Alt text", imaged: [{ ref: "img1", to: 'alt "Bright Eyes lobby"', alt: "Bright Eyes lobby" }], ids: { changed: ["img1"] } };
  const snap = { views: { desktop: { elements: [{ i: 0, tag: "img", id: "img1", ids: ["img1"], visible: true, img: { src: "/lobby.webp", current: "/lobby.webp", loaded: true }, style: { display: "inline" }, box: { x: 0, y: 0, w: 10, h: 10 } }] } } };
  assert.strictEqual(V.verifyItem(item, snap, snap).status, "unsure");
});

console.log("\nthe request reader");
t("'seo' is a kind the tool does when the words are given", () => {
  assert.ok(U.KINDS.includes("seo"));
  const { items } = U.normalize({ items: [{ quote: "homepage title: Bright Eyes Medspa | Tannersville & Hazleton PA", title: "Set the homepage SEO title", kind: "seo", action: "do", pages: ["/"], literal: "Bright Eyes Medspa | Tannersville & Hazleton PA" }] },
    [{ path: "/", slug: "home", title: "Home" }]);
  assert.strictEqual(items[0].kind, "seo");
  assert.strictEqual(items[0].action, "do");
});
t("an SEO item is not judged by what the page shows", () => {
  const snap = { views: { desktop: { elements: [{ i: 0, tag: "h1", id: "h1", text: "Welcome", visible: true, style: {}, box: { x: 0, y: 0, w: 1, h: 1 } }] } } };
  assert.strictEqual(V.verifyItem({ kind: "seo", literal: "Bright Eyes Medspa" }, snap, snap).status, "unsure");
});

// TED 94710 (Beauty Co combined test, 3 Nov): "About Us: set the SEO title to …"
// ended as "could not work out which part of the page to change" - the page had
// no seo.json yet. Now written in code, the file made when it is missing.
console.log("\nSEO title on a page with no SEO file yet (TED 94710)");
const SF = require("./lib/ted/seo-fields");
t("the field is read from the request; alt text is left for the pictures", () => {
  assert.strictEqual(SF.fieldOf({ title: "Set About Us page SEO title" }), "rank_math_title");
  assert.strictEqual(SF.fieldOf({ quote: "Homepage: set the meta description to …" }), "rank_math_description");
  assert.strictEqual(SF.fieldOf({ quote: "set the alt text of the Our Philosophy photo" }), null);
});
t("a missing seo.json is created with the title, in the shape a build writes", () => {
  const dir = site();
  fs.mkdirSync(path.join(dir, "resources/pages/about-us"), { recursive: true });
  const item = { kind: "seo", action: "do", title: "Set About Us page SEO title", literal: "About Beauty Co | Med Spa in Raleigh, NC" };
  const r = SF.applyTedItems(dir, [item], () => ["resources/pages/about-us"]);
  assert.ok(r.handled.has(1));
  assert.deepStrictEqual(read(dir, "resources/pages/about-us/seo.json"), { schema_version: 1, provider: "rank_math", fields: { rank_math_title: "About Beauty Co | Med Spa in Raleigh, NC" } });
  assert.strictEqual(r.swaps[0].files[0].rel, "resources/pages/about-us/seo.json" + G.SEP + "seo");
});
t("an existing seo.json keeps its other fields", () => {
  const dir = site();
  SF.applyTedItems(dir, [{ kind: "seo", action: "do", title: "Homepage meta description", quote: "set the meta description", literal: "Raleigh med spa." }], () => ["resources/pages/home"]);
  const f = read(dir, "resources/pages/home/seo.json").fields;
  assert.strictEqual(f.rank_math_description, "Raleigh med spa.");
  assert.strictEqual(f.rank_math_robots, "index,follow");
  assert.strictEqual(f.rank_math_focus_keyword, "med spa");
});
t("words already there are 'already in place'; an over-long title is flagged", () => {
  const dir = site();
  const again = { kind: "seo", action: "do", title: "SEO title", literal: "Same" };
  SF.applyTedItems(dir, [again], () => ["resources/pages/home"]);
  const it2 = { kind: "seo", action: "do", title: "SEO title", literal: "Same" };
  SF.applyTedItems(dir, [it2], () => ["resources/pages/home"]);
  assert.strictEqual(it2.result.status, "already");
  const long = { kind: "seo", action: "do", title: "SEO title", literal: "x".repeat(90) };
  SF.applyTedItems(dir, [long], () => ["resources/pages/home"]);
  assert.match(long.flag, /90 characters; Google shows about 70/);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
