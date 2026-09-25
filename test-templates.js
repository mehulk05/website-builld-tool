// Shared blocks (gitops-templates.js): which templates a page shows, found the
// two ways pages reference them, and how many pages share each. Offline.
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const T = require("./gitops-templates");
const GJ = require("./gitops-json");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  ok  " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); }
}

function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "g99-shared-"));
  const put = (rel, obj) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), JSON.stringify(obj, null, 4)); };
  const tpl = (slug, id, type, elements = []) => {
    put(`resources/templates/${slug}/resource.json`, { git_id: `template-${slug}-${id}`, slug, title: slug.toUpperCase(), type: "elementor_library", elementor_template_type: type });
    put(`resources/templates/${slug}/elementor.json`, { schema_version: 1, elements });
  };
  const embed = (id) => ({ id: `e${id}`, elType: "widget", widgetType: "template", settings: { template_id: String(id) }, elements: [] });
  tpl("cta", 332, "section", [embed(452)]);          // a block that embeds another
  tpl("breadcrumb", 452, "section");
  tpl("brian", 16044, "popup");
  tpl("header", 47, "header");
  const popupButton = { id: "b1", elType: "widget", widgetType: "button", settings: { text: "Read bio", __dynamic__: { link: '[elementor-tag id="x" name="popup" settings="%7B%22popup%22%3A%2216044%22%7D"]' } }, elements: [] };
  put("resources/pages/team/elementor.json", { schema_version: 1, elements: [embed(332), embed(47), popupButton] });
  put("resources/pages/team/resource.json", { git_id: "page-team-9", slug: "team", title: "Team" });
  put("resources/pages/about/elementor.json", { schema_version: 1, elements: [embed(332)] });
  put("resources/site.json", {});
  return root;
}

t("a page's shared blocks: embedded, nested, and popups; header and footer left to their own path", () => {
  const got = T.embedded(repo(), "resources/pages/team");
  assert.deepStrictEqual(got.map((x) => `${x.slug}:${x.type}`), ["cta:section", "breadcrumb:section", "brian:popup"]);
});

t("each block says how many pages use it", () => {
  const got = T.embedded(repo(), "resources/pages/team");
  assert.strictEqual(got.find((x) => x.slug === "cta").pages, 2);
  assert.strictEqual(got.find((x) => x.slug === "brian").pages, 1);
});

t("the layout outline names a shared block instead of a bare number", () => {
  const v = GJ.readVirtual(repo(), "resources/pages/team/elementor.json::layout");
  assert.match(v, /shared block "CTA" \(on 2 pages/);
});

t("a page with no blocks has none", () => {
  const root = repo();
  fs.writeFileSync(path.join(root, "resources/pages/about/elementor.json"), JSON.stringify({ schema_version: 1, elements: [] }));
  assert.deepStrictEqual(T.embedded(root, "resources/pages/about"), []);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
