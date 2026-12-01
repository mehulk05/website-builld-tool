// lib/page-agent/native.js — "Make it 100% Elementor" changes only the flagged blocks and never loses words (AC8).
"use strict";
const assert = require("assert");
const { convertBlocks, lostWords } = require("./lib/page-agent/native");

let n = 0, failed = 0;
const t = async (name, fn) => { try { await fn(); n++; console.log("ok   " + name); } catch (e) { failed++; console.log("FAIL " + name + "\n     " + e.message); } };
const w = (type, settings, id) => ({ id, elType: "widget", widgetType: type, settings });
const doc = () => ({ document_settings: { custom_css: ".x{color:red}" }, elements: [{ id: "c1", elType: "container", settings: {}, elements: [
  w("heading", { title: "Treatment areas" }, "h1"),
  w("html", { html: "<ul><li>Forehead lines</li><li>Crow's feet</li></ul>" }, "list"),
  w("html", { html: '<div class="g99-form-embed" data-g99-form="contact"></div>' }, "form"),
  w("text-editor", { editor: "<p>Results last three to four months for most patients who come back.</p>" }, "t1"),
] }] });
// A fake Elementor agent: turns the list into an icon-list widget (optionally dropping a word or keeping html).
const fake = (mode) => async ({ html }) => {
  const items = [...html.matchAll(/<li>(.*?)<\/li>/g)].map((m) => m[1]);
  if (mode === "html") return { doc: { elements: [{ id: "x", elType: "container", elements: [w("html", { html: "<ul></ul>" }, "y")] }] } };
  if (mode === "lose") items.pop();
  return { doc: { elements: [{ id: "h1", elType: "container", settings: {}, elements: [w("icon-list", { icon_list: items.map((t) => ({ text: t })), space_between: { size: 8 } }, "t1")] }] } };
};

(async () => {
  await t("the flagged list becomes native, the form stays, nothing else changes, ids stay unique", async () => {
    const d = doc();
    const r = await convertBlocks(d, [], { convertPage: fake(), slug: "botox" });
    assert.deepStrictEqual(r.changed.map((c) => [c.id, c.ok]), [["list", true]]);
    assert.strictEqual(r.before.html, 1); assert.strictEqual(r.after.html, 0); assert.strictEqual(r.after.pct, 100);
    const kids = r.doc.elements[0].elements;
    assert.deepStrictEqual(kids.map((k) => k.widgetType || k.elType), ["heading", "container", "html", "text-editor"], "converted block in the same place");
    const ids = JSON.stringify(r.doc).match(/"id":"[^"]+"/g); assert.strictEqual(new Set(ids).size, ids.length, "no duplicate ids (h1/t1 from the agent were renamed)");
    assert.deepStrictEqual(kids[0], d.elements[0].elements[0], "heading untouched"); assert.deepStrictEqual(kids[3], d.elements[0].elements[3], "text untouched");
    assert.strictEqual(d.elements[0].elements[1].widgetType, "html", "the input document is not mutated");
  });
  await t("a conversion that loses a word keeps the block as HTML and says which word", async () => {
    const r = await convertBlocks(doc(), [], { convertPage: fake("lose"), slug: "botox" });
    assert.strictEqual(r.changed[0].ok, false); assert.ok(/crow's|feet/.test(r.changed[0].why), r.changed[0].why);
    assert.strictEqual(r.after.html, 1, "page unchanged");
  });
  await t("a conversion that still uses HTML is refused", async () => {
    const r = await convertBlocks(doc(), [], { convertPage: fake("html"), slug: "botox" });
    assert.strictEqual(r.changed[0].ok, false); assert.ok(/still used HTML/.test(r.changed[0].why));
  });
  await t("a failing agent never throws; the page is unchanged", async () => {
    const r = await convertBlocks(doc(), [], { convertPage: async () => { throw new Error("claude timeout"); }, slug: "botox" });
    assert.strictEqual(r.changed[0].ok, false); assert.ok(/timeout/.test(r.changed[0].why)); assert.strictEqual(r.after.html, 1);
  });
  await t("lostWords counts repeats", async () => {
    assert.deepStrictEqual(lostWords("<p>Botox and Botox</p>", [{ settings: { t: "Botox and" } }]), ["botox"]);
    assert.deepStrictEqual(lostWords("<p>Botox</p>", [{ settings: { t: "BOTOX!" } }]), []);
  });
  console.log(`${n} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
})();
