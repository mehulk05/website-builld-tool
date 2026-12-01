// lib/page-agent/score.js — the Elementor % the design agent shows (AC2, AC6).
"use strict";
const assert = require("assert");
const { scoreDoc } = require("./lib/page-agent/score");

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok   " + name); };
const w = (type, settings, id) => ({ id: id || type + Math.random().toString(36).slice(2, 7), elType: "widget", widgetType: type, settings: settings || {} });
const c = (...els) => ({ id: "c" + Math.random().toString(36).slice(2, 7), elType: "container", settings: {}, elements: els });
const page = (...els) => ({ schema_version: 1, document_settings: {}, elements: els });

t("Botox-like page: 66 widgets, 3 should be native, 1 form embed allowed → 62 / 65 = 95%", () => {
  const native = Array.from({ length: 60 }, (_, i) => w(i % 2 ? "heading" : "text-editor", { title: "Botox " + i, editor: "<p>words</p>" }));
  const d = page(c(...native.slice(0, 30)), c(
    w("heading", { title: "Botox vs Dysport, Daxxify and Xeomin" }), w("html", { html: "<table><tr><td>Botox</td></tr></table>" }, "tbl"),
    w("heading", { title: "Treatment areas" }), w("html", { html: "<ul><li>Forehead</li><li>Crow's feet</li></ul>" }, "list"),
    w("html", { html: "<details><summary>Does it hurt?</summary><p>A little.</p></details>" }, "faq"),
    w("html", { html: '<div class="g99-form-embed" data-g99-form="contact"></div>' }, "form"), ...native.slice(30)));
  const s = scoreDoc(d);
  assert.strictEqual(s.total, 66, "60 widgets + 2 headings + 4 html");
  assert.strictEqual(s.native, 62);
  assert.strictEqual(s.html, 3); assert.strictEqual(s.allowed, 1);
  assert.strictEqual(s.pct, Math.round((s.native / (s.total - 1)) * 100));
  assert.deepStrictEqual(s.blocks.map((b) => [b.id, b.kind]), [["tbl", "html"], ["list", "html"], ["faq", "html"], ["form", "allowed"]]);
  assert.ok(/table/i.test(s.blocks[0].why) && /icon list/i.test(s.blocks[1].why) && /accordion/i.test(s.blocks[2].why), JSON.stringify(s.blocks));
  assert.strictEqual(s.blocks[0].title, "Botox vs Dysport, Daxxify and Xeomin", "title = the heading before the block");
});

t("a page with only native widgets and a map + form is 100%", () => {
  const s = scoreDoc(page(c(w("heading", { title: "Contact" }), w("text-editor", { editor: "<p>Call us any time, we are open six days a week and happy to help with questions.</p>" }),
    w("html", { html: '<iframe src="https://maps.google.com/x"></iframe>' }), w("html", { html: '<div class="g99-form-embed"></div>' }))));
  assert.strictEqual(s.pct, 100); assert.strictEqual(s.allowed, 2); assert.strictEqual(s.html, 0);
});

t("a placeholder page (one short text widget) is a stub at 0%, not 100% (tedtest biostimulators)", () => {
  const s = scoreDoc(page(c(w("text-editor", { editor: "<p>Biostimulators</p>" }))));
  assert.strictEqual(s.stub, true); assert.strictEqual(s.pct, 0);
});

t("the real tedtest stub shape (one 148-char text widget in a container) is a stub", () => {
  const s = scoreDoc({ schema_version: 1, elementor_version: "3.x", document_settings: {}, elements: [{ id: "a1b2c3", elType: "container", isInner: false, settings: { content_width: "boxed" },
    elements: [{ id: "d4e5f6", elType: "widget", widgetType: "text-editor", isInner: false, settings: { editor: "<p>Biostimulators help your body make its own collagen. Content coming soon.</p>" }, elements: [] }] }] });
  assert.strictEqual(s.stub, true); assert.strictEqual(s.pct, 0);
});
t("an SVG-only block at the top is titled as a decorative shape", () => {
  const s = scoreDoc(page(c(w("html", { html: '<svg class="h-curve"><path d="M0 0"/></svg>' }, "svg"), w("text-editor", { editor: "<p>" + "x ".repeat(200) + "</p>" }))));
  assert.strictEqual(s.blocks[0].title, "Decorative shape at the top of the page"); assert.strictEqual(s.blocks[0].kind, "allowed");
});
t("an empty or broken document never throws", () => {
  assert.strictEqual(scoreDoc(null).pct, 0); assert.strictEqual(scoreDoc({}).total, 0); assert.strictEqual(scoreDoc({ elements: "x" }).total, 0);
});

t("a decorative SVG shape (tedtest home h-curve) is allowed: the Elementor agent kept it HTML on a real run", () => {
  const s = scoreDoc(page(c(w("heading", { title: "Hero" }), w("html", { html: '<svg class="h-curve" viewBox="0 0 10 10"><path d="M0 0"/></svg>' }, "svg"),
    w("text-editor", { editor: "<p>" + "word ".repeat(100) + "</p>" }))));
  assert.strictEqual(s.blocks[0].kind, "allowed"); assert.ok(/decorative shape/i.test(s.blocks[0].why)); assert.strictEqual(s.pct, 100);
  const withText = scoreDoc(page(c(w("html", { html: '<div><svg><path d="M0 0"/></svg><p>Book now</p></div>' }, "x"), w("text-editor", { editor: "<p>" + "w ".repeat(200) + "</p>" }))));
  assert.strictEqual(withText.blocks[0].kind, "html", "an svg next to words is still content");
});

console.log(`${n} passed`);
