// Guards on the agent engine's pages (lib/sitegen/agent.js): theme class names, the client's logo,
// stock photos and the cleared-image check. Pure functions — no browser, no network.
const assert = require("assert");
const { themeClassesUsed, logoBlock, strayImages } = require("./lib/sitegen/agent");
const stock = require("./lib/sitegen/stock-photos.json");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};

t("a header classed site-header is caught (the theme boxes it at 1140px)", () => {
  assert.deepStrictEqual(themeClassesUsed('<header class="site-header sticky"><nav></nav></header>'), ["site-header"]);
});
t("CSS selectors and ids count too", () => {
  assert.deepStrictEqual(themeClassesUsed("<style>.site-footer{padding:0}</style><div id=\"site-main\"></div>").sort(), ["site-footer", "site-main"]);
});
t("prefixed classes are fine", () => {
  assert.deepStrictEqual(themeClassesUsed('<header class="g99-header"><div class="g99-site-header-inner"></div></header><style>.g99-header{}</style>'), []);
});
t("a word that merely contains a reserved name is not flagged", () => {
  assert.deepStrictEqual(themeClassesUsed('<p class="mysite-headerline">x</p>'), []);
});
t("the logo block names the client's logo and how to place a white-background logo", () => {
  const b = logoBlock({ name: "White Orchid Spa", logoUrl: "https://prod-emr-asset.s3.amazonaws.com/onboarding_logo_file_1" });
  assert.ok(b.includes("onboarding_logo_file_1"));
  assert.ok(/mix-blend-mode: multiply/.test(b));
  assert.ok(/do not draw a wordmark/.test(b));
});
t("no logo uploaded: no logo block at all", () => {
  assert.strictEqual(logoBlock({ name: "X" }), "");
});
t("a cleared photo with a query string is not reported as stray", () => {
  const src = stock.medspa[0].src;
  assert.deepStrictEqual(strayImages(`<img src="${src}">`, [{ src }]), []);
});
t("a photo outside the cleared list is still reported", () => {
  assert.strictEqual(strayImages('<img src="https://www.opulencepalmbeach.com/img/room.jpg">', stock.medspa).length, 1);
});
t("the stock list is Pexels-only, sized, and described", () => {
  assert.ok(stock.medspa.length >= 6);
  for (const p of stock.medspa) {
    assert.ok(/^https:\/\/images\.pexels\.com\/photos\/\d+\//.test(p.src), p.src);
    assert.ok(p.w >= 1000 && p.h >= 1000, p.src);
    assert.ok(p.subject && p.subject.length > 5);
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
