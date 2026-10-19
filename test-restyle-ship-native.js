// Restyle ship on Embodied (restyle-ship-1792397083537, 2026-10-19): home, about and sex-therapy fell back to
// html widgets because the Elementor gate rejected the approved design's images ({{SITE_URL}}/wp-content/
// uploads/…), and "/" showed the blog because a pages-only push never set the front page.
const assert = require("assert");
const { lintDoc } = require("./lib/gitops/elementor-agent/lint");
const S = require("./server.js");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};

const doc = (url) => ({ schema_version: 1, elementor_version: "3", document_settings: {}, elements: [{ id: "c000001", elType: "container", settings: {}, elements: [
  { id: "w000001", elType: "widget", widgetType: "image", settings: { image: { url, id: "" }, width: { unit: "%", size: 100 } }, elements: [] }] }] });
const imgProblems = (url) => lintDoc(doc(url)).problems.filter((p) => /image url not absolute/.test(p));

t("an approved design's image at {{SITE_URL}}/wp-content/uploads/… passes the gate", () => {
  assert.deepStrictEqual(imgProblems("{{SITE_URL}}/wp-content/uploads/2026/10/couple-embracing-embodied.webp"), []);
});
t("full URLs still pass; relative and root-relative paths still fail", () => {
  assert.deepStrictEqual(imgProblems("https://cdn.example.com/a.webp"), []);
  assert.strictEqual(imgProblems("assets/hero.webp").length, 1);
  assert.strictEqual(imgProblems("/wp-content/uploads/a.webp").length, 1);
  assert.strictEqual(imgProblems("{{SITE_URL}}wp-content/a.webp").length, 1, "the placeholder must be followed by /");
});
t("front page: set when the site still shows posts (Embodied), with the home page's git id", () => {
  const site = { show_on_front: "posts", front_page_git_id: null };
  assert.strictEqual(S.setUnsetFrontPage(site, "page-home-abc"), true);
  assert.deepStrictEqual(site, { show_on_front: "page", front_page_git_id: "page-home-abc" });
});
t("front page: never replaces one already chosen; nothing without a home page", () => {
  const chosen = { show_on_front: "page", front_page_git_id: "page-landing-1" };
  assert.strictEqual(S.setUnsetFrontPage(chosen, "page-home-abc"), false);
  assert.strictEqual(chosen.front_page_git_id, "page-landing-1");
  const site = { show_on_front: "posts" };
  assert.strictEqual(S.setUnsetFrontPage(site, null), false);
  assert.strictEqual(site.show_on_front, "posts");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
