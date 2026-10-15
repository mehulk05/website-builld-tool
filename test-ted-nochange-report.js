"use strict";
process.env.TED_API_TOKEN = "";
process.env.REVIEW_SECRET = process.env.REVIEW_SECRET || "test-review-secret";
const assert = require("node:assert/strict");
const { editReportHtml } = require("./server.js");

const html = editReportHtml({
  status: "done", noChange: true, businessName: "Beauty Co", editSummary: "None of the changes could be made as asked",
  payload: { prompt: "Remove the Google verification tag" }, steps: [],
  tedChecklist: { items: [{ n: 1, action: "do", title: "Remove Google verification tag",
    pages: ["header"], result: { status: "not_done", note: "Tag is outside the editable site files" } }] },
});
assert.match(html, /No changes made/);
assert.match(html, /Remove Google verification tag/);
assert.match(html, /Not done/);
assert.doesNotMatch(html, /None — everything requested was applied/);

const deployed = editReportHtml({
  status: "done", businessName: "Beauty Co", payload: { prompt: "Remove the Google verification tag" }, steps: [],
  verification: { results: [{ n: 1, what: "Remove Google verification tag", done: false }] },
  tedChecklist: { items: [{ n: 1, action: "do", title: "Remove Google verification tag", pages: ["header"],
    result: { status: "done", how: "page source", note: "Tag absent from live head" } }] },
});
assert.match(deployed, /Remove Google verification tag/);
assert.match(deployed, /Done/);
assert.doesNotMatch(deployed, /could not be confirmed/);
console.log("TED no-change report test passed");
