// Exact copies (TED Regenerate, Mode: replica): the anchor is one of the copies, copies that cannot be
// made are reported, and an exact copy is judged against its mockup's body — not the old page.
// 1460 Dental Studio TEST (2026-10-12): the "exact copy" of the home mockup kept the OLD page's words
// and photos, because the brief and this check both held it to site/home.html.
const assert = require("assert");
const DA = require("./lib/design-agent");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};

const pages = ["home", "about", "contact", "services"].map((slug) => ({ slug, html: `<p>${slug}</p>` }));
const files = ["/w/mockup/home.html", "/w/mockup/about.html"];

t("the anchor is replicaOf when it is one of the copies, else the first copy", () => {
  const copies = [{ slug: "about", file: "about.html" }, { slug: "home", file: "home.html" }];
  assert.strictEqual(DA.anchorOf({ replicaOf: "home" }, null, pages, copies), "home");
  assert.strictEqual(DA.anchorOf({ replicaOf: "contact" }, null, pages, copies), "about");
  assert.strictEqual(DA.anchorOf({}, null, pages, copies), "about");
});

t("without copies the old rules hold (replicaOf, then the first picked page, then home)", () => {
  assert.strictEqual(DA.anchorOf({ replicaOf: "contact" }, null, pages), "contact");
  assert.strictEqual(DA.anchorOf({}, ["about", "contact"], pages), "about");
  assert.strictEqual(DA.anchorOf({}, null, pages), "home");
});

t("a copy is kept only when its page is selected and stored and its file was sent", () => {
  const P = { copies: [{ slug: "home", file: "home.html" }, { slug: "about", file: "missing.html" },
    { slug: "blog", file: "about.html" }, { slug: "contact", file: "home.html" }] };
  assert.deepStrictEqual(DA.exactCopies(P, ["home", "about", "blog"], pages, files), [{ slug: "home", file: "home.html" }]);
});

const mockup = `<header><nav><a href="/">Home</a><a href="/membership/">Membership</a></nav></header>
  <main><h1>Cosmetic dentistry in Georgetown</h1><div class="facts"><b>24 yrs</b><span>experience</span></div>
  <a href="/services/dental-implants/">Learn more →</a><img src="https://x/a.webp" alt="Room"></main>
  <footer><p>© 2026 Studio</p></footer>`;

t("a body that is the mockup's passes, whatever the header and footer say", () => {
  const out = mockup.replace(/<header>[\s\S]*?<\/header>/, "<header><nav><a href='/'>Home</a><a href='/about/'>About us</a><a href='/contact/'>Contact</a></nav></header>")
    .replace(/<footer>[\s\S]*?<\/footer>/, "<footer><p>2951 FM 1460, Georgetown · 512-763-5774</p></footer>");
  assert.strictEqual(DA.textDifference(DA.bodyOf(mockup), DA.bodyOf(out)), "");
});

t("a body that dropped or added words is caught, and says where", () => {
  const dropped = mockup.replace("<div class=\"facts\"><b>24 yrs</b><span>experience</span></div>", "");
  assert.match(DA.textDifference(DA.bodyOf(mockup), DA.bodyOf(dropped)), /differs after word \d+/);
  const added = mockup.replace("</main>", "<p>Dr. Ifraitekh is very knowledgeable and so kind!</p></main>");
  assert.match(DA.textDifference(DA.bodyOf(mockup), DA.bodyOf(added)), /words before/);
});

t("the <title> is not body: a converted page (no <head>) with the same body has lost no word", () => {
  const page = `<html><head><title>NUVO Aesthetics Clinic | Aesthetics &amp; Functional Wellness in Sycamore, IL</title></head><body>${mockup}</body></html>`;
  const converted = "<div><h1>Cosmetic dentistry in Georgetown</h1><b>24 yrs</b><span>experience</span><a>Learn more →</a></div>";
  assert.deepStrictEqual(DA.wordsOf(DA.bodyOf(page)), DA.wordsOf(DA.bodyOf(converted)));
});

t("class names the WordPress theme boxes are found (site-footer cropped the infratest home footer)", () => {
  const live = '<header class="site-header"><nav class="menu"></nav></header><main class="hero"></main><footer class="site-footer"><div class="wrap foot-top"></div></footer>';
  assert.deepStrictEqual(DA.themeClasses(live), ["site-header", "site-footer"]);
  assert.deepStrictEqual(DA.themeClasses('<footer class="g99-site-footer"><div class="footer-inner-x"></div></footer>'), []);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
