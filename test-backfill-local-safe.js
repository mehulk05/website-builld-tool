// The TED client backfill at startup (server.js backfillTedClientIds): it ended with a call to poolCacheInvalidate,
// removed with the NocoDB mirror (659de3e), so every backfill threw after writing its links and logged "failed". And
// it ran under LOCAL_SAFE=1, writing to the database a local run points at (18 Nov 2026).
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");

let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.stack.split("\n").slice(0, 3).join("\n       ")); } }
const S = fs.readFileSync(path.join(__dirname, "server.js"), "latin1");
const code = S.split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");   // comments do not count

t("nothing calls poolCacheInvalidate unless it is defined", () => {
  const defined = /function poolCacheInvalidate\b|poolCacheInvalidate\s*=/.test(code);
  assert.ok(defined || !/poolCacheInvalidate\s*\(/.test(code), "poolCacheInvalidate() is called but not defined");
});
t("the backfill does not start under LOCAL_SAFE", () => {
  // The condition on the line that starts the timer.
  const lines = code.split("\n");
  const i = lines.findIndex((l) => /setTimeout\(\(\) => backfillTedClientIds\(\)/.test(l));
  assert.ok(i > 0, "backfill start not found");
  const cond = lines[i - 1];
  assert.ok(/^\s*if \(.*TED_CLIENT_BACKFILL/.test(cond), "the line before the start is not its condition: " + cond.trim());
  assert.ok(/!localSafe/.test(cond), "the backfill is not guarded by LOCAL_SAFE: " + cond.trim());
});
t("the backfill still runs on the server (no LOCAL_SAFE) and can still be turned off", () => {
  assert.ok(/TED_CLIENT_BACKFILL \|\| "on"\)\.toLowerCase\(\) !== "off"/.test(code));
  assert.ok(/backfillTedClientIds\(\)\.catch\(\(e\) => console\.warn\("job runs: TED client backfill failed:"/.test(code));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
