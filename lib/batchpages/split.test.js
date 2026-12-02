// node lib/batchpages/split.test.js
"use strict";
const assert = require("assert");
const S = require("./split");
const B = require("./index");

(async () => {
  const pages = [{ slug: "lip-filler", title: "Lip Filler" }, { slug: "morpheus8", title: "Morpheus8" }];
  let sent;
  const parts = await S.splitDoc({ doc: "LIP FILLER\nAdds volume.\n\nMORPHEUS8\nTightens skin.", pages,
    callJSON: async (q, schema) => { sent = { q, schema }; return { "lip-filler": " LIP FILLER\nAdds volume. ", morpheus8: 42 }; } });
  assert.deepStrictEqual(Object.keys(sent.schema.properties), ["lip-filler", "morpheus8"]);
  assert.ok(/word for word/.test(sent.q[0].text) && /Tightens skin/.test(sent.q[0].text));
  assert.strictEqual(parts["lip-filler"], "LIP FILLER\nAdds volume.", "trimmed text");
  assert.strictEqual(parts.morpheus8, "", "a non-string answer is an empty part");

  // Per-page mode reaches the writer's prompt.
  const base = { target: { slug: "x", title: "X", doc: "Doc words." }, template: { title: "T" }, slots: {}, facts: {}, photos: null };
  assert.ok(/word for word/.test(B.prompt({ ...base, target: { ...base.target, mode: "mine" } })), "My file = word for word");
  assert.ok(/rewrite them in the clinic's voice/.test(B.prompt({ ...base, target: { ...base.target, mode: "ai" } })), "AI writes = rewrite");
  assert.ok(/use its wording wherever/.test(B.prompt(base)), "no mode = old wording");
  console.log("split: all tests pass");
})().catch((e) => { console.error(e); process.exit(1); });
