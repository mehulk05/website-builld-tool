// White Orchid sandbox ship, 18 Nov 2026: savedBands moved About's intro line out of the dark title banner into a
// plain "Intro" box, so the ivory text sat on the ivory page (1:1) and the ship re-pushed the page as html widgets.
"use strict";
const assert = require("assert");
const { savedBands } = require("./lib/gitops/siteStandard");
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); } };
const w = (id, widgetType, settings) => ({ id, elType: "widget", widgetType, settings, elements: [] });
const banner = (slug, bg) => ({ id: "b" + slug, elType: "container", settings: bg, elements: [
  w("h" + slug, "heading", { header_size: "h1", title: slug.toUpperCase() }),
  w("p" + slug, "text-editor", { editor: "<p>An intro line about this page that is long enough.</p>", text_color: "#F4EFE4" }) ] });
const page = (slug, bg) => ({ elements: [banner(slug, bg), { id: "x" + slug, elType: "container", settings: {}, elements: [] }] });
const run = (bg) => {
  const files = new Map(["about", "contact"].map((s) => [`resources/pages/${s}/elementor.json`, JSON.stringify(page(s, bg))]));
  savedBands(files, {});
  return JSON.parse(files.get("resources/pages/about/elementor.json")).elements;
};
t("the intro box keeps the banner's background", () => {
  const els = run({ background_background: "classic", background_color: "#0F1F17", background_image: { url: "dark-bg.webp" } });
  const intro = els.find((e) => (e.settings || {})._title === "Intro");
  assert.ok(intro, JSON.stringify(els.map((e) => e.settings._title)));
  assert.strictEqual(intro.settings.background_color, "#0F1F17");
  assert.strictEqual(intro.settings.background_background, "classic");
  assert.deepStrictEqual(intro.settings.background_image, { url: "dark-bg.webp" });
});
t("a banner with no background gives a plain intro box, as before", () => {
  const intro = run({}).find((e) => (e.settings || {})._title === "Intro");
  assert.ok(intro && !Object.keys(intro.settings).some((k) => k.startsWith("background_")));
  assert.strictEqual(intro.settings.padding.bottom, "0");
});
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
