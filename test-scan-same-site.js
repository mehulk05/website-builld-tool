// The coverage scan treats "site.com" and "www.site.com" as one site. Run: node test-scan-same-site.js
const assert = require("assert");
const { sameSite } = require("./lib/coverage/same-site");
let pass = 0, fail = 0;
const t = (n, fn) => { try { fn(); console.log(`  ok   ${n}`); pass++; } catch (e) { console.log(`  FAIL ${n}\n       ${e.message}`); fail++; } };
t("bare live URL keeps the site's www links (White Orchid)", () => {
  assert.ok(sameSite("https://www.whiteorchidspa.info/blog/botox-and-filler-aftercare/", "https://whiteorchidspa.info"));
});
t("www live URL keeps bare links", () => assert.ok(sameSite("https://ruma.com/about/", "https://www.ruma.com")));
t("http and https are the same site", () => assert.ok(sameSite("http://www.site.com/a/", "https://site.com")));
t("case does not matter", () => assert.ok(sameSite("https://WWW.Site.com/a/", "https://site.com")));
t("other sites and subdomains stay out", () => {
  assert.ok(!sameSite("https://facebook.com/whiteorchid", "https://whiteorchidspa.info"));
  assert.ok(!sameSite("https://shop.whiteorchidspa.info/x", "https://whiteorchidspa.info"));
  assert.ok(!sameSite("https://whiteorchidspa.info.evil.com/x", "https://whiteorchidspa.info"));
});
t("bad URL is not the same site", () => assert.ok(!sameSite("not a url", "https://site.com")));
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
