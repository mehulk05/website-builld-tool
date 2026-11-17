// node --test lib/ted/content-agent/facts-rule.test.js
// The Content Agent asks instead of guessing practice facts (17 Nov 2026: dry runs vs the shared
// "Content Production" project — ours wrote "our injectors are licensed NPs" for a page with one provider).
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const plan = fs.readFileSync(path.join(__dirname, "PLAN.md"), "utf8").replace(/\r\n/g, "\n");
const section = (title) => {
  const i = plan.indexOf(`## ${title}`);
  assert.ok(i >= 0, `section "${title}" exists`);
  const j = plan.indexOf("\n## ", i + 3);
  return plan.slice(i, j < 0 ? undefined : j);
};

test("house rule: a practice fact comes only from request / conversation / client facts / page", () => {
  const h = section("House rules");
  assert.match(h, /3\. \*\*Facts\.\*\* Wording is yours; facts are not\./);
  assert.match(h, /only when the request, the conversation, the client facts or the page says it/);
  assert.match(h, /A fact you need and none of them has is a `question`, not an `assumed`\s+value\./);
});

test("house rule: the offer exception stays (price, end date, audience) and is the only one", () => {
  assert.match(section("House rules"), /The one exception is an offer's price, end date and audience/);
  assert.match(section("How to plan"), /choose a sensible value yourself/, "rule 7 still proposes offer values");
});

test("when to ask: a fact stated more broadly than the page supports is a question with a narrow option", () => {
  const a = section("When to ask instead");
  assert.match(a, /states a fact more broadly than the page and the client facts support/);
  assert.match(a, /options\s+that include the narrow version/);
});

test("when to ask: a plainly stated requester fact is used as stated, not questioned", () => {
  assert.match(section("When to ask instead"), /is used as stated: they are the source\. Do not broaden it either\./);
});

test("open wording still does not wait on a question", () => {
  assert.match(section("When to ask instead"), /When only the NEW WORDING is open/);
});
