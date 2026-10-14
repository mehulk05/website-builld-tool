"use strict";

const assert = require("assert");
const { initialResult, reconcile } = require("./lib/ted/verification");

assert.strictEqual(initialResult({ done: false, how: "exact text" }).status, "unsure");
assert.strictEqual(initialResult({ done: false, how: "no lines changed" }).status, "not_done");
assert.strictEqual(initialResult({ done: true }).status, "done");

const check = { done: 0, missed: 2, total: 2, results: [
  { n: 1, done: false, what: "Footer copyright" },
  { n: 2, done: false, what: "Header text" },
] };
const items = [
  { verificationIndex: 1, result: { status: "done", how: "browser", note: "Visible on the deployed page" } },
  { verificationIndex: 2, result: { status: "unsure", how: "browser", note: "Page unavailable" } },
];
reconcile(check, items);
assert.deepStrictEqual(check.results.map((r) => r.done), [true, null]);
assert.strictEqual(check.done, 1);
assert.strictEqual(check.missed, 0);
assert.strictEqual(check.results[0].how, "browser");
items[1].result.status = "not_done";
reconcile(check, items);
assert.strictEqual(check.results[1].done, false);
assert.strictEqual(check.missed, 1);
console.log("TED final verification reconciliation tests passed");
