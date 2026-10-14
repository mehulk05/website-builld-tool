"use strict";

process.env.TED_API_TOKEN = "";
process.env.REVIEW_SECRET = process.env.REVIEW_SECRET || "test-review-secret";

const assert = require("assert");
const S = require("./server.js");

const oldText = "© 2026 Beautycoraleigh. All Rights Reserved. Privacy Policy | Terms & Conditions";
const newText = "@ 2026 Beautycoraleigh. All Rights Reserved. Privacy Policy | Terms & Conditions";
const settings = (before) => encodeURIComponent(JSON.stringify({ date_format: "custom", custom_format: "Y", before, after: " Beautycoraleigh. All Rights Reserved. Privacy Policy | Terms & Conditions" }));
const line = (before) => `"title": "[elementor-tag id=\\"df0385f\\" name=\\"current-date-time\\" settings=\\"${settings(before)}\\"]"`;
const diff = (file = "resources/templates/footer/elementor.json") => [
  `diff --git a/${file} b/${file}`,
  `--- a/${file}`,
  `+++ b/${file}`,
  "@@ -755,1 +755,1 @@",
  `-${line("© ")}`,
  `+${line("@ ")}`,
].join("\n");
const order = (replaces, literal, where = "footer") => ({ changes: [{ what: "Change copyright symbol", where, replaces, literal }] });
const noModel = async () => { throw new Error("encoded exact swap should not need model review"); };

(async () => {
  const changed = await S.verifyWork(order(oldText, newText), diff(), {}, "Change the footer copyright symbol", noModel);
  assert.strictEqual(changed.results[0].done, true, JSON.stringify(changed.results[0]));
  assert.strictEqual(changed.done, 1);

  const wrongPlace = await S.verifyWork(order(oldText, newText), diff("resources/pages/home/elementor.json"), {}, "Change the footer copyright symbol", async () => [{ n: 1, done: false, lines: [] }]);
  assert.strictEqual(wrongPlace.results[0].done, false);

  const wrongDirection = await S.verifyWork(order(newText, oldText), diff(), {}, "Change the footer copyright symbol", async () => [{ n: 1, done: false, lines: [] }]);
  assert.strictEqual(wrongDirection.results[0].done, false);

  const report = S.editReportHtml({ status: "done", businessName: "Beauty Co", workOrder: order(oldText, newText),
    verification: { results: [{ n: 1, what: "Change copyright symbol", done: null }] }, steps: [] });
  assert.ok(report.includes("Unverified"));
  assert.ok(report.includes("remain unverified"));
  assert.ok(!report.includes("None — everything requested was applied, verified"));
  console.log("TED encoded dynamic verification tests passed");
})().catch((e) => { console.error(e); process.exit(1); });
