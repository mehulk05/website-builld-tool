// lib/page-agent/router.js — checks Claude's intent against the ticked pages; never guesses.
"use strict";
const assert = require("assert");
const { decide, parseIntent } = require("./lib/page-agent/router");

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok   " + name); };
const ABOUT = { slug: "about", title: "About", design: "old" }, ACNE = { slug: "acne-scar-subcision", title: "Acne scar subcision", design: "old" };
const BOTOX = { slug: "botox-dysport", design: "new" }, HYDRA = { slug: "hydrafacial", design: "new" };

t("the page Claude names wins over the first ticked one (prod, 1 Dec: acne scar answered as About)", () => {
  assert.deepStrictEqual(decide({ action: "check", slugs: ["acne-scar-subcision"] }, [ABOUT, ACNE]), { action: "check", slugs: ["acne-scar-subcision"] });
});
t("check on several pages scores each", () => {
  assert.deepStrictEqual(decide({ action: "check", slugs: ["about", "acne-scar-subcision"] }, [ABOUT, ACNE]).slugs, ["about", "acne-scar-subcision"]);
});
t("no page named and several ticked → asks which, never takes the first", () => {
  const r = decide({ action: "check", slugs: [] }, [ABOUT, ACNE]);
  assert.strictEqual(r.action, "ask"); assert.ok(/About or Acne scar subcision/.test(r.text), r.text);
});
t("no page named and one ticked → that page", () => assert.deepStrictEqual(decide({ action: "check", slugs: [] }, [BOTOX]).slugs, ["botox-dysport"]));
t("a page Claude names that is not ticked is refused", () => {
  const r = decide({ action: "native", slugs: ["xeomin"] }, [BOTOX]);
  assert.strictEqual(r.action, "ask"); assert.ok(/not one of the pages you ticked/.test(r.text));
});
t("jobs run on one page at a time", () => assert.strictEqual(decide({ action: "native", slugs: ["botox-dysport", "hydrafacial"] }, [BOTOX, HYDRA]).action, "ask"));
t("native on an old page / move on a new page explain instead of starting", () => {
  assert.ok(/old design/.test(decide({ action: "native", slugs: ["about"] }, [ABOUT]).text));
  assert.ok(/already in the new design/.test(decide({ action: "move", slugs: ["botox-dysport"] }, [BOTOX]).text));
  assert.strictEqual(decide({ action: "move", slugs: ["about"] }, [ABOUT, BOTOX]).action, "move");
});
t("Claude's own question is passed on; unknown actions become a free answer", () => {
  assert.deepStrictEqual(decide({ action: "ask", question: "Which page?" }, [ABOUT]), { action: "ask", slugs: [], text: "Which page?" });
  assert.strictEqual(decide({ action: "delete-site" }, [ABOUT]).action, "answer");
  assert.strictEqual(decide({ action: "answer" }, []).action, "answer", "a free question needs no page");
  assert.strictEqual(decide({ action: "check" }, []).action, "ask");
});
t("parseIntent reads the JSON in Claude's reply, or null", () => {
  assert.deepStrictEqual(parseIntent('Sure:\n```json\n{"action":"check","slugs":["about"]}\n```'), { action: "check", slugs: ["about"] });
  assert.strictEqual(parseIntent("no idea"), null);
});

console.log(`${n} passed`);
