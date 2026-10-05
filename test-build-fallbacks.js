// A build with no usable existing site, and a site.json theme the site does not run
// (lib/sitegen/live-site.js, lib/gitops/theme-align.js).
const assert = require("assert");
const LIVE = require("./lib/sitegen/live-site");
const THEME = require("./lib/gitops/theme-align");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};
const words = (n) => Array.from({ length: n }, (_, i) => "word" + i).join(" ");

const judge = (reply) => async () => reply;
const asyncTests = [];
const at = (name, fn) => asyncTests.push([name, fn]);

at("Claude says USE: the client's site is built from", async () => {
  assert.strictEqual(await LIVE.judgeLiveSite({ title: "Sweetgrass", text: words(300) }, { call: judge("USE") }), "");
});
at("Claude says SKIP: the reason is passed on", async () => {
  const r = await LIVE.judgeLiveSite({ title: "", text: "Coming soon" }, { call: judge("SKIP: a coming-soon placeholder, nothing about the business") });
  assert.match(r, /Claude judged it not to be the client's site: a coming-soon placeholder/);
});
at("a page with no text needs no question", async () => {
  let asked = false;
  assert.strictEqual(await LIVE.judgeLiveSite({ text: "  " }, { call: async () => { asked = true; return "USE"; } }), "it has no text at all");
  assert.strictEqual(asked, false);
});
at("a failed call keeps the site, as every build did before", async () => {
  assert.strictEqual(await LIVE.judgeLiveSite({ text: words(50) }, { call: async () => { throw new Error("rate limit"); } }), "");
});
at("the question carries the title, headings and text, and asks for USE or SKIP", async () => {
  const b = LIVE.judgeBrief({ title: "Just a moment...", headings: [{ tag: "h1", text: "Checking your browser" }], text: words(10) }, "White Orchid Spa", "https://whiteorchidspa.info");
  assert.ok(b.includes("White Orchid Spa") && b.includes("Just a moment...") && b.includes("Checking your browser") && /USE, or SKIP/.test(b));
});
t("the layout reference defaults to ruma.com and can be changed by env", () => {
  const old = process.env.DEFAULT_LAYOUT_REFERENCE;
  delete process.env.DEFAULT_LAYOUT_REFERENCE;
  assert.strictEqual(LIVE.defaultLayoutReference(), "https://ruma.com");
  process.env.DEFAULT_LAYOUT_REFERENCE = "https://example-ref.com";
  assert.strictEqual(LIVE.defaultLayoutReference(), "https://example-ref.com");
  if (old === undefined) delete process.env.DEFAULT_LAYOUT_REFERENCE; else process.env.DEFAULT_LAYOUT_REFERENCE = old;
});

t("site.json follows the one theme the live site runs (Sweetgrass)", () => {
  assert.strictEqual(THEME.alignedTheme("twentytwentyfive", ["hello-elementor"]), "hello-elementor");
});
t("already matching: nothing changes", () => {
  assert.strictEqual(THEME.alignedTheme("hello-elementor", ["hello-elementor"]), "");
  assert.strictEqual(THEME.alignedTheme("Hello-Elementor", ["hello-elementor"]), "");
});
t("child + parent on the page, or no live answer: nothing is guessed", () => {
  assert.strictEqual(THEME.alignedTheme("twentytwentyfive", ["astra", "astra-child"]), "");
  assert.strictEqual(THEME.alignedTheme("twentytwentyfive", []), "");
  assert.strictEqual(THEME.alignedTheme("", ["hello-elementor"]), "");
});
t("a child theme in site.json is kept when only its parent's assets show", () => {
  assert.strictEqual(THEME.alignedTheme("hello-elementor-child", ["hello-elementor"]), "");
});
t("themes are read from the page's asset URLs", () => {
  const html = '<link href="https://x.gogroth.com/wp-content/themes/hello-elementor/style.min.css"><script src="/wp-content/themes/hello-elementor/a.js"></script>';
  assert.deepStrictEqual(THEME.themesInHtml(html), ["hello-elementor"]);
});

(async () => {
  for (const [name, fn] of asyncTests) {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
