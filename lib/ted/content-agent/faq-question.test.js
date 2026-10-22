// node lib/ted/content-agent/faq-question.test.js
"use strict";
const assert = require("assert");
const { createContentAgent } = require("./index");

const agent = createContentAgent({ claude: async () => "", tedBase: "http://localhost:8081" });
const site = [{ rel: "resources/pages/body-contouring/elementor.json::doc", content: "FAQ\nCan I combine body contouring with other treatments?\nYes." }];
const result = { type: "plan", plan: { summary: "x", changes: [
  { page: "/body-contouring/", section: "FAQ, new question after 'Can I combine…'", action: "add", after: "Can men get body contouring?" }] } };
const out = agent.check(result, site, { files: [] }, [], "add a FAQ question");
assert.strictEqual(out.type, "question");
assert.match(out.question.text, /What should the answer to the FAQ question "Can men get body contouring\?" say\?/);
assert.doesNotMatch(out.question.text, /exact text/);
console.log("faq-question: 1 passed —", out.question.text);

// Nothing to change: said plainly (tedtest request 76, 2026-10-22).
const same = agent.check({ type: "plan", plan: { summary: "x", changes: [],
  notApplied: ["Set the main heading: the /contact H1 already reads exactly \"Let's Start a Conversation\", so there is nothing to change."] } },
  site, { files: [] }, [], "set the heading");
assert.strictEqual(same.type, "question");
assert.match(same.question.text, /^Nothing to change — /);
assert.doesNotMatch(same.question.text, /exact text or section/);
console.log("no-change: 1 passed —", same.question.text);
