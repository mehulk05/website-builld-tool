// White Orchid sandbox, 18 Nov 2026: the readability re-ship pushed about, contact and home, rebuilt the kit from
// those pages only and dropped the 10 kit rules Botox Cosmetic used. keepKitRules keeps them.
"use strict";
const assert = require("assert");
const S = require("./lib/gitops/siteStandard");
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); } };
const prev = ".elementor .g99-ws{white-space:nowrap}\n.g99-old{color:red}\n@media (max-width:767px){.g99-ws{white-space:normal}}\n.g99-home{x:1}";
t("a rule a page outside the push uses stays, its @media too", () => {
  const r = S.keepKitRules(prev, ".g99-home{x:1}", new Set(["g99-ws"]));
  assert.strictEqual(r.n, 2);
  assert.ok(r.css.includes(".g99-ws{white-space:nowrap}") && r.css.includes("@media (max-width:767px){.g99-ws"));
});
t("a rule nobody outside the push uses goes, and nothing is doubled", () => {
  const r = S.keepKitRules(prev, ".g99-home{x:1}", new Set(["g99-ws"]));
  assert.ok(!r.css.includes("g99-old"));
  assert.strictEqual(r.css.split(".g99-home{").length, 2);
});
t("a full ship (no other pages) writes the new kit as it is", () => {
  assert.deepStrictEqual(S.keepKitRules(prev, ".g99-home{x:1}", new Set()), { css: ".g99-home{x:1}", n: 0 });
  assert.deepStrictEqual(S.keepKitRules("", ".a{}", new Set(["g99-ws"])), { css: ".a{}", n: 0 });
});
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
