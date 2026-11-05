"use strict";
// node test-ted-run-link.js — the Run Automation page's link reader.
const assert = require("assert");
const { parseTedRunLink } = require("./lib/ted/run-link");

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok -", name); };

t("task link, old UI", () => assert.deepStrictEqual(parseTedRunLink("https://ted.growth99.com/dashboard/tasks/95333"), { taskId: "95333", commentId: null }));
t("task link, v2 UI", () => assert.deepStrictEqual(parseTedRunLink("https://ted.growth99.com/v2/dashboard/tasks/95333?tab=details"), { taskId: "95333", commentId: null }));
t("comment link keeps task and comment apart", () => assert.deepStrictEqual(parseTedRunLink("https://ted.growth99.com/dashboard/tasks/86896?tab=details&comment=26746"), { taskId: "86896", commentId: "26746" }));
t("comment link copied from TED html (&amp;)", () => assert.deepStrictEqual(parseTedRunLink("https://ted.growth99.com/dashboard/tasks/86896?tab=details&amp;comment=50300"), { taskId: "86896", commentId: "50300" }));
t("bare id", () => assert.deepStrictEqual(parseTedRunLink(" 95333 "), { taskId: "95333", commentId: null }));
t("empty", () => assert.ok(parseTedRunLink("").error));
t("not a TED link", () => assert.ok(/not a TED task link/.test(parseTedRunLink("https://example.com/page/123").error)));
t("checklist row", () => assert.ok(/checklist row/.test(parseTedRunLink("https://ted.growth99.com/dashboard/tasks/sub_1733").error)));

console.log(`\n${n} passed`);
