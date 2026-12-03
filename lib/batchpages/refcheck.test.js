// node lib/batchpages/refcheck.test.js — a batch page against the design it copies (2026-12-03)
"use strict";
const assert = require("assert");
const { refCheck } = require("./refcheck");
const h = (id, t) => ({ id, elType: "widget", widgetType: "heading", settings: { title: t } });
const x = (id, t) => ({ id, elType: "widget", widgetType: "text-editor", settings: { editor: t } });
const sec = (id, ...els) => ({ id, elType: "container", elements: els });
const tpl = { elements: [sec("s1", h("a", "Hero"), x("b", "<p>Intro</p>")), sec("s2", h("c", "FAQ"))] };
assert.deepStrictEqual(refCheck(tpl, { elements: [sec("s1", h("a", "Botox"), x("b", "<p>Words</p>")), sec("s2", h("c", "Questions"))] }), []);
assert.match(refCheck(tpl, { elements: [sec("s1", h("a", "Botox"), x("b", "<p>W</p>"))] }).join(), /1 of the design's 2 sections are missing/);
assert.match(refCheck(tpl, { elements: [sec("s1", h("a", "Botox"), x("b", "<p> </p>")), sec("s2", h("c", "Q"))] }).join(), /1 text block\(s\) left empty/);
// A block the design itself leaves empty is not a problem.
const tpl2 = { elements: [sec("s1", h("a", ""))] };
assert.deepStrictEqual(refCheck(tpl2, { elements: [sec("s1", h("a", ""))] }), []);
console.log("refcheck: tests pass");
