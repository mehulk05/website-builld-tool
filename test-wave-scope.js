// A migration wave changes its own pages only, and page CSS is never deleted without a kit to move it to.
// Magnolia Family Medicine, 12 Nov 2026 (repo with no kit): a 10-page wave's push re-saved Services, the header
// and the footer and emptied their custom CSS (document_settings.custom_css); the CSS went nowhere.

const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const AF = require("./lib/gitops/auditFixes");
const SS = require("./lib/gitops/siteStandard");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};

const CSS = "/* Services page: matches services.html from the reference build */\n.elementor-13 .mfm-sec{--padding-top:8rem!important}";
const doc = (css, extra = []) => JSON.stringify({ schema_version: 1, elementor_version: "3",
  document_settings: { hide_title: "yes", ...(css ? { custom_css: css } : {}) },
  elements: [{ id: "c1", elType: "container", settings: {}, elements: [{ id: "w1", elType: "widget", widgetType: "text-editor", settings: { editor: "<p>Real text</p>" }, elements: [] }, ...extra] }] }, null, 4);

// A repo like Magnolia's: pages and header/footer templates, no kit.
function repo({ kit = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wave-scope-"));
  const w = (rel, s) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), s); };
  w("resources/pages/services/resource.json", JSON.stringify({ slug: "services", title: "Services", page_template: "default" }));
  w("resources/pages/services/elementor.json", doc(CSS));
  w("resources/templates/g99-header/resource.json", JSON.stringify({ slug: "g99-header", elementor_template_type: "header" }));
  w("resources/templates/g99-header/elementor.json", doc("/* Site header */ .elementor-69{--mfm-hh:88px}"));
  if (kit) {
    w("resources/templates/default-kit/resource.json", JSON.stringify({ slug: "default-kit", elementor_template_type: "kit", is_active_kit: true }));
    w("resources/templates/default-kit/elementor.json", JSON.stringify({ document_settings: {}, elements: [] }));
  }
  return dir;
}
const cssOf = (files, rel) => (JSON.parse(files.get(rel)).document_settings || {}).custom_css || "";

console.log("\npage CSS and the kit");
t("no kit: the page's and the header's custom CSS stay where they are", () => {
  const dir = repo();
  const files = new Map();
  const out = AF.applyAuditFixes(files, dir, {});
  assert.strictEqual(cssOf(files, "resources/pages/services/elementor.json"), CSS);
  assert.match(cssOf(files, "resources/templates/g99-header/elementor.json"), /mfm-hh/);
  assert.ok(out.warnings.some((w) => /No active kit/.test(w)), "says why it was left");
});
t("with a kit: the CSS moves to Site Settings, and only then leaves the page", () => {
  const dir = repo({ kit: true });
  const files = new Map();
  AF.applyAuditFixes(files, dir, {});
  assert.strictEqual(cssOf(files, "resources/pages/services/elementor.json"), "");
  assert.ok(cssOf(files, "resources/templates/default-kit/elementor.json").includes("mfm-sec"));
});
t("no kit: a <style> block in an html widget stays in the widget", () => {
  const dir = repo();
  const html = { id: "h1", elType: "widget", widgetType: "html", settings: { html: "<style>.mfm-x{color:red}</style><div class=\"mfm-x\">Hi</div>" }, elements: [] };
  fs.writeFileSync(path.join(dir, "resources/pages/services/elementor.json"), doc(CSS, [html]));
  const files = new Map();
  AF.applyAuditFixes(files, dir, {});
  assert.ok(files.get("resources/pages/services/elementor.json").includes(".mfm-x{color:red}"));
});

console.log("\na wave touches its own pages only");
t("pages, templates and menus outside the wave go back to what the push started with", () => {
  const before = new Map([
    ["resources/pages/integrative-medicine/elementor.json", "OLD-IM"],
    ["resources/media/abc.json", "M"],
  ]);
  const files = new Map(before);
  files.set("resources/pages/integrative-medicine/elementor.json", "NEW-IM");                 // the wave's own page
  files.set("resources/pages/services/elementor.json", "services with its CSS removed");        // loaded + changed
  files.set("resources/templates/g99-footer/elementor.json", "footer with its CSS removed");
  files.set("resources/menus.json", "menus changed");
  files.set("resources/media/new.json", "a new upload the wave uses");
  const kept = SS.keepWaveOnly(files, before, { pages: [{ slug: "integrative-medicine" }] });
  assert.strictEqual(files.get("resources/pages/integrative-medicine/elementor.json"), "NEW-IM");
  assert.ok(!files.has("resources/pages/services/elementor.json"), "services is not in the push");
  assert.ok(!files.has("resources/templates/g99-footer/elementor.json"), "the footer is not in the push");
  assert.ok(!files.has("resources/menus.json"), "menus are not in the push");
  assert.strictEqual(files.get("resources/media/new.json"), "a new upload the wave uses");
  assert.deepStrictEqual(kept, []);
});
t("a file the push already carried, changed by a step, is put back", () => {
  const before = new Map([["resources/templates/g99-header/elementor.json", "HEADER"]]);
  const files = new Map([["resources/templates/g99-header/elementor.json", "HEADER without css"]]);
  const kept = SS.keepWaveOnly(files, before, { pages: [{ slug: "x-rays" }] });
  assert.strictEqual(files.get("resources/templates/g99-header/elementor.json"), "HEADER");
  assert.deepStrictEqual(kept, ["templates/g99-header"]);
});
t("a wave page shipped under its live-site slug (wpSlug) counts as the wave's", () => {
  const files = new Map([["resources/pages/hrt/elementor.json", "NEW"]]);
  SS.keepWaveOnly(files, new Map(), { pages: [{ slug: "hormone-replacement-therapy", wpSlug: "hrt" }] });
  assert.strictEqual(files.get("resources/pages/hrt/elementor.json"), "NEW");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
