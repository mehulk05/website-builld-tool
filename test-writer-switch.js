// node test-writer-switch.js
// Writing agent switch: Claude writes by default; TED can pick our G99 Writer for Content Agent wording.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const W = require("./lib/ted/content-agent/writer-pass");

test("default writer is Claude; only 'g99-writer' by name switches", () => {
  assert.strictEqual(W.writerOf({}), "claude");
  assert.strictEqual(W.writerOf({ writer: "G99-Writer" }), "g99-writer");
  assert.strictEqual(W.writerOf({ writer: "gpt" }), "claude");
});

test("B1a: beta/services pages are Claude even when CONTENT_SOURCE=writer-first is set on the server", () => {
  process.env.CONTENT_SOURCE = "writer-first";
  const { resolveMode } = require("./lib/content/pack.js");
  assert.strictEqual(resolveMode({}).mode, "claude");
  assert.strictEqual(resolveMode({ contentSource: "bogus" }).mode, "claude");
  delete process.env.CONTENT_SOURCE;
});

test("B1b: only a job that names writer-first gets it (falls back to Claude without a Writer key)", () => {
  const { resolveMode } = require("./lib/content/pack.js");
  const saved = process.env.WRITER_API_KEY;
  process.env.WRITER_API_KEY = "x";
  assert.strictEqual(resolveMode({ contentSource: "writer-first" }).mode, "writer-first");
  delete process.env.WRITER_API_KEY;
  assert.strictEqual(resolveMode({ contentSource: "writer-first" }).mode, "claude");
  if (saved) process.env.WRITER_API_KEY = saved;
});

test("B3: edit / revision / apply jobs never fall back to the G99 Writer unless the job asked for it", () => {
  const src = require("fs").readFileSync(require("path").join(__dirname, "server.js"), "utf8");
  assert.match(src, /if \(opts\.ownAgentFallback && opts\.g99Writer && writerConfigured\(\)\) \{/);
  assert.doesNotMatch(src, /if \(opts\.ownAgentFallback && writerConfigured\(\)\) \{/);
  assert.doesNotMatch(src, /g99Writer: true/, "no job turns it on by itself");
});

test("Writer text with a made-up number or runaway length keeps Claude's words", () => {
  assert.match(W.rejectWriterText("Call 555-0100 today", { after: "Call us today", before: "", asked: "" }), /made up/);
  assert.match(W.rejectWriterText("x".repeat(500), { after: "Short line", before: "", asked: "" }), /too long/);
  assert.strictEqual(W.rejectWriterText("Book your visit in Lehi", { after: "Book a visit in Lehi", before: "", asked: "" }), "");
});

test("writerPass: Writer wording used when it passes, Claude kept when it fails or errors", async () => {
  const plan = { changes: [
    { section: "Hero", before: "Old", after: "Book a visit in Lehi" },
    { section: "Prices", after: "Botox from $12 a unit" },
    { section: "CTA", after: "Call us" },
    { section: "Removed", after: "" },
  ] };
  const replies = { Hero: "Book your visit in Lehi today", Prices: "Botox from $9 a unit", CTA: new Error("503") };
  const r = await W.writerPass(plan, {
    available: () => true,
    writerCall: async (msgs) => {
      const c = plan.changes.find((x) => msgs[0].content.includes(`NEW TEXT: ${x.after}`));
      const v = replies[c.section];
      if (v instanceof Error) throw v;
      return { text: v };
    },
  });
  assert.deepStrictEqual(plan.changes.map((c) => c.writtenBy), ["g99-writer", "claude", "claude", undefined]);
  assert.strictEqual(plan.changes[0].after, "Book your visit in Lehi today");
  assert.strictEqual(plan.changes[1].after, "Botox from $12 a unit", "made-up price rejected");
  assert.strictEqual(r.used, 1); assert.strictEqual(r.kept, 2);
});

test("writerPass without a Writer key: Claude writes everything and says so", async () => {
  const plan = { changes: [{ after: "Hello" }] };
  const r = await W.writerPass(plan, { available: () => false, writerCall: async () => { throw new Error("no"); } });
  assert.strictEqual(plan.changes[0].writtenBy, "claude");
  assert.match(r.notes[0], /not configured/);
});
