// lib/page-agent/router.js — what each chat message makes the agent do (AC5–AC9).
"use strict";
const assert = require("assert");
const { route } = require("./lib/page-agent/router");

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok   " + name); };
const NEW = [{ slug: "botox-dysport", design: "new" }], OLD = [{ slug: "chemical-peels", design: "old" }];

t("questions about the score are a check, not a job", () => {
  for (const q of ["What is the Elementor % on this page?", "How good is this page?", "check elementor", "which html widgets are not native"]) {
    assert.strictEqual(route(q, NEW).action, "check", q);
  }
});
t("asking for 100% / native starts the native job only on a new-design page", () => {
  for (const q of ["Make it 100% elementor", "make this page fully native", "convert the html to elementor", "fix the html"]) assert.strictEqual(route(q, NEW).action, "native", q);
  assert.deepStrictEqual([route("Make it 100% elementor", OLD).action, route("Make it 100% elementor", OLD).reason], ["answer", "old pages must move first"]);
});
t("move asks only for an old page; a new page gets an explanation", () => {
  assert.strictEqual(route("Move Chemical peels to the new design", OLD).action, "move");
  assert.strictEqual(route("migrate this page", OLD).slug, "chemical-peels");
  assert.strictEqual(route("move it to the new design", NEW).action, "answer");
});
t("mixed pick: move targets the old page, native the new one", () => {
  const both = [...NEW, ...OLD];
  assert.strictEqual(route("move to new design", both).slug, "chemical-peels");
  assert.strictEqual(route("make it 100%", both).slug, "botox-dysport");
});
t("compare and free questions", () => {
  assert.strictEqual(route("Compare with the approved design", NEW).action, "compare");
  assert.strictEqual(route("Why does the banner look dark?", NEW).action, "answer");
  assert.strictEqual(route("Why is the FAQ not native?", NEW).action, "answer", "a why-question gets an explanation, not the card (local UI run)");
  assert.strictEqual(route("Which blocks on this page are not native?", NEW).action, "check");
});
t("no page picked → ask to pick one", () => assert.strictEqual(route("make it 100%", []).action, "pick"));

console.log(`${n} passed`);
