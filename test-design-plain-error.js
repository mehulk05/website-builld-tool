// plainError strips the CLI's "thinking_tokens" noise from error text.
"use strict";
const assert = require("assert");
const { plainError } = require("./lib/design-agent");

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); passed++; console.log("ok   " + name); }
  catch (e) { failed++; console.log("FAIL " + name + "\n     " + e.message); }
}

t("repeated thinking_tokens are removed", () => {
  assert.strictEqual(plainError(new Error("thinking_tokens thinking_tokens  Page build failed")), "Page build failed");
});
t("thinking_tokens in the middle is removed", () => {
  assert.strictEqual(plainError("Build failed: thinking_tokens timeout"), "Build failed: timeout");
});
t("word-joined text is left alone", () => {
  assert.strictEqual(plainError("max_thinking_tokens too low"), "max_thinking_tokens too low");
});
t("source has no control characters", () => {
  const src = require("fs").readFileSync(require.resolve("./lib/design-agent"), "utf8");
  assert.ok(!/[\x01-\x08\x0b\x0c\x0e-\x1f]/.test(src));
});

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
