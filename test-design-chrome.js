// The design check reads the header and the footer too (Magnolia copy on tedtest, 18 Nov 2026: the menu wrapped
// onto three lines in another font, the header button turned an orange pill, the footer headings blue, and the
// check said "matches the design" because it only read the page body).
"use strict";
const assert = require("assert");
const DM = require("./lib/qa/design-match");

let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.stack.split("\n").slice(0, 3).join("\n       ")); } }
const st = (font, o = {}) => ({ font, size: 13, caps: true, color: "rgb(247, 245, 240)", background: "rgba(0, 0, 0, 0)", ...o });
const page = (chrome) => ({ headings: [], headerLinks: [], text: "", chrome });
// Read from the real Magnolia design and the two live sites on 18 Nov 2026.
const DESIGN = { menu: st("mulish"), menuRows: 1, button: null, footerHeading: st("alegreya sans", { color: "rgb(198, 168, 105)" }), footerLink: st("mulish") };
const MAGNOLIA = JSON.parse(JSON.stringify(DESIGN));
const TEDTEST = { menu: st("fraunces", { caps: false, size: 16 }), menuRows: 3, button: st("albert sans", { background: "rgb(202, 114, 42)" }),
  footerHeading: st("fraunces", { caps: false, color: "rgb(2, 97, 129)" }), footerLink: st("fraunces", { caps: false }) };

t("the live Magnolia header and footer pass", () => {
  assert.deepStrictEqual(DM.compare(page(DESIGN), page(MAGNOLIA)), { ok: true, action: [], info: [] });
});
t("the tedtest copy fails: menu font, footer fonts, and a menu that wraps", () => {
  const c = DM.compare(page(DESIGN), page(TEDTEST));
  assert.strictEqual(c.ok, false);
  const a = c.action.join(" | ");
  assert.ok(/the header menu show in "fraunces", the design uses "mulish"/.test(a), a);
  assert.ok(/the footer headings show in "fraunces"/.test(a), a);
  assert.ok(/the footer links show in "fraunces"/.test(a), a);
  assert.ok(/the header menu wraps onto 3 lines, the design's fits on one/.test(a), a);
});
t("capitals lost in the same font is a lost style", () => {
  const c = DM.compare(page(DESIGN), page({ ...DESIGN, menu: st("mulish", { caps: false }) }));
  assert.ok(c.action.some((x) => /the header menu are not in capitals, the design's are/.test(x)), c.action.join(" | "));
});
t("a header button far from the design's colour is a lost style; a close shade is not", () => {
  const d = { ...DESIGN, button: st("mulish", { background: "rgb(198, 168, 105)" }) };
  assert.ok(DM.compare(page(d), page({ ...d, button: st("mulish", { background: "rgb(202, 114, 42)" }) })).action.some((x) => /header button is rgb\(202, 114, 42\)/.test(x)));
  assert.deepStrictEqual(DM.compare(page(d), page({ ...d, button: st("mulish", { background: "rgb(190, 160, 100)" }) })).action, []);
});
t("a colour far off in the same font and capitals is a note, not a failure", () => {
  const c = DM.compare(page(DESIGN), page({ ...DESIGN, footerLink: st("mulish", { color: "rgb(198, 168, 105)" }) }));
  assert.strictEqual(c.ok, true);
  assert.ok(c.info.some((x) => /the footer links are rgb\(198, 168, 105\)/.test(x)));
});
t("a page or design with no header or footer reading is not compared", () => {
  assert.strictEqual(DM.compare(page(undefined), page(TEDTEST)).ok, true);
  assert.strictEqual(DM.compare(page({ menu: null, menuRows: 0 }), page(TEDTEST)).ok, true);
});
t("the reader sent to the browser reads the header and footer, skipping icon links", () => {
  assert.ok(/chrome/.test(DM.READER_SRC) && /data-elementor-type='footer'/.test(DM.READER_SRC));
  assert.ok(/social\|icon/.test(DM.READER_SRC), "icon-only links are skipped");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
