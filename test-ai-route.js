// Which provider an edit run starts on (lib/ai-route.js). Edit runs used to pin "gemini", which
// skipped Claude entirely and failed the run when Gemini's quota was spent (edit-cagent-36).
const assert = require("assert");
const { editModelFor, fallbackNote } = require("./lib/ai-route");

const isOllama = (m) => /^(kimi|qwen|gemma|glm|mistral|minimax)/i.test(String(m || ""));
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log("ok -", name); };

test("a Content Agent / email edit with no pick starts on Claude (nothing pinned)", () => {
  assert.strictEqual(editModelFor({ source: "ted-content", prompt: "add a FAQ" }, { isOllama }), "");
  assert.strictEqual(editModelFor({ source: "email" }, { isOllama }), "");
});

test("a run with screenshots starts on Gemini (the Claude CLI cannot see images)", () => {
  assert.strictEqual(editModelFor({ refImages: [{ data: "x" }] }, { isOllama }), "gemini");
  assert.strictEqual(editModelFor({ refImages: [] }, { isOllama }), "");
});

test("an Ollama model picked in the edit chat still wins", () => {
  assert.strictEqual(editModelFor({ aiModel: "kimi-k3:cloud", refImages: [{}] }, { isOllama }), "kimi-k3:cloud");
});

test("a TED checklist run uses TED_EDIT_MODEL only when it is an Ollama model", () => {
  assert.strictEqual(editModelFor({}, { isOllama, tedChecklistRun: true, tedEditModel: "kimi-k3:cloud" }), "kimi-k3:cloud");
  assert.strictEqual(editModelFor({}, { isOllama, tedChecklistRun: true, tedEditModel: "gemini" }), "");
  assert.strictEqual(editModelFor({}, { isOllama, tedChecklistRun: false, tedEditModel: "kimi-k3:cloud" }), "");
});

test("TED_EDIT_MODEL=claude pins a checklist run to Claude, screenshots or not", () => {
  assert.strictEqual(editModelFor({}, { isOllama, tedChecklistRun: true, tedEditModel: "claude" }), "claude");
  assert.strictEqual(editModelFor({ refImages: [{}] }, { isOllama, tedChecklistRun: true, tedEditModel: "claude" }), "claude");
  // Only a checklist run: an email edit with screenshots still starts on Gemini.
  assert.strictEqual(editModelFor({ refImages: [{}] }, { isOllama, tedChecklistRun: false, tedEditModel: "claude" }), "gemini");
});

test("claude picked on the job itself wins, like an Ollama pick", () => {
  assert.strictEqual(editModelFor({ aiModel: "claude", refImages: [{}] }, { isOllama, tedChecklistRun: true, tedEditModel: "kimi-k3:cloud" }), "claude");
});

test("the fallback note names who failed and who finished", () => {
  assert.strictEqual(fallbackNote("gemini", "every Gemini model failed — last: x → 429", "Claude"),
    "gemini failed (every Gemini model failed — last: x → 429) — completed on Claude");
  assert.ok(/completed on Gemini$/.test(fallbackNote("claude", "timeout")));
});

console.log(`\n${passed} passed, 0 failed`);
