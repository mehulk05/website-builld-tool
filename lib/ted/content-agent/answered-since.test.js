// node lib/ted/content-agent/answered-since.test.js
"use strict";
const assert = require("assert");
const { answeredSince } = require("./index");

(async () => {
  const work = { requestId: 59, conversation: [{ kind: "question", message: "What price?" }] };
  const withAnswer = { conversation: [...work.conversation, { kind: "answer", message: "$960, ends 30 Nov" }] };
  // The race (request 59, 2026-10-22): the run read its work with no answer; the answer came in while it planned.
  assert.strictEqual(await answeredSince(work, async () => withAnswer), true, "an answer after the run started makes its question stale");
  // No new answer: the question stands.
  assert.strictEqual(await answeredSince(work, async () => ({ conversation: work.conversation })), false, "no new answer: post the question");
  // TED unreachable: never block the question.
  assert.strictEqual(await answeredSince(work, async () => { throw new Error("down"); }), false, "TED down: post the question");
  // Progress events are not answers.
  assert.strictEqual(await answeredSince(work, async () => ({ conversation: [...work.conversation, { kind: "progress", message: "step" }] })), false);
  console.log("answered-since: 4 passed");
})().catch((e) => { console.error(e.message); process.exit(1); });
