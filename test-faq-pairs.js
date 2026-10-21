// A new FAQ question must come with its answer; one that does not is left out and said so
// (TED feedback 2026-10-19: "questions were generated without answers", Drip Docx /botox-dysport).
"use strict";
const assert = require("assert");
const { createContentAgent } = require("./lib/ted/content-agent");
const agent = createContentAgent({ tedBase: "https://ted.example", literalPresent: (a, hay) => hay.includes(a) });
const site = [{ content: "Is there downtime? Most people return to work the same day." }];
const add = (section, after) => ({ page: "/botox", section, action: "add", after });
const plan = (changes) => agent.check({ plan: { summary: "s", changes } }, site, null, []);

let r = plan([add("FAQ", "How long does Botox last?"), add("FAQ", "Results usually last three to four months.")]);
assert.strictEqual(r.plan.changes.length, 2, "a question followed by its answer is kept");

r = plan([add("FAQ", "How long does Botox last?"), add("FAQ", "Is Dysport different?"), add("FAQ", "Dysport spreads a little more.")]);
assert.deepStrictEqual(r.plan.changes.map((c) => c.after), ["Is Dysport different?", "Dysport spreads a little more."], "the unanswered one is dropped");
assert.ok(r.plan.notApplied.some((n) => /How long does Botox last\?.*without an answer/.test(n)), "and said so");

r = plan([add("FAQ", "<h3>Can I combine fillers?</h3>")]);
assert.strictEqual(r.type, "question", "a lone question leaves nothing to plan, so TED asks");

r = plan([add("FAQ", "Does it hurt? Most patients feel a quick pinch.")]);
assert.strictEqual(r.plan.changes.length, 1, "question and answer in one add is fine");

r = plan([add("Hero intro", "Ready for smoother skin?")]);
assert.strictEqual(r.plan.changes.length, 1, "a question outside the FAQ is just copy");
console.log("ok test-faq-pairs (6 checks)");
