// Which provider an edit run starts on (lib/ai-route.js). Edit runs used to pin "gemini", which
// skipped Claude entirely and failed the run when Gemini's quota was spent (edit-cagent-36).
const assert = require("assert");
const { editModelFor, fallbackNote, tedTrialModel } = require("./lib/ai-route");

const isOllama = (m) => /^(kimi|qwen|gemma|glm|mistral|minimax|deepseek)/i.test(String(m || ""));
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
  assert.strictEqual(editModelFor({ refImages: [{}] }, { isOllama, tedChecklistRun: true, tedEditModel: "deepseek-v4.1-flash:cloud" }), "deepseek-v4.1-flash:cloud");
  assert.strictEqual(editModelFor({}, { isOllama, tedChecklistRun: true, tedEditModel: "gemini" }), "");
  assert.strictEqual(editModelFor({}, { isOllama, tedChecklistRun: false, tedEditModel: "kimi-k3:cloud" }), "");
});

test("the fallback note names who failed and who finished", () => {
  assert.strictEqual(fallbackNote("gemini", "every Gemini model failed — last: x → 429", "Claude"),
    "gemini failed (every Gemini model failed — last: x → 429) — completed on Claude");
  assert.ok(/completed on Gemini$/.test(fallbackNote("claude", "timeout")));
});

test("a TED trial model applies only to the configured client", () => {
  const trial = { trialClientId: "2264", trialModel: "deepseek-v4.1-flash:cloud", isOllama };
  assert.strictEqual(tedTrialModel("2264", "kimi-k3:cloud", trial), "deepseek-v4.1-flash:cloud");
  assert.strictEqual(tedTrialModel("2265", "kimi-k3:cloud", trial), "kimi-k3:cloud");
  assert.strictEqual(tedTrialModel(null, "kimi-k3:cloud", trial), "kimi-k3:cloud");
  assert.strictEqual(tedTrialModel("2264", "kimi-k3:cloud", { ...trial, trialClientId: "" }), "kimi-k3:cloud");
  assert.strictEqual(tedTrialModel("2264", "kimi-k3:cloud", { ...trial, trialModel: "unknown" }), "kimi-k3:cloud");
});

console.log(`\n${passed} passed, 0 failed`);
