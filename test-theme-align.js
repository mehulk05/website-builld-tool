// Which theme resources/site.json names (lib/gitops/theme-align.js). Magnolia, 9 Nov 2026: site.json said
// twentytwentyfive since the one-time import, the theme was installed, so nothing corrected it and every ship
// switched the Elementor site back from Hello to the default theme.
const assert = require("assert");
const { alignedTheme, themesInHtml, isDefaultTheme, elementorTheme, hasTheme } = require("./lib/gitops/theme-align");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};

(async () => {
  await t("a missing theme follows the one the live page runs (as before)", () => {
    assert.strictEqual(alignedTheme("twentytwentyfive", ["hello-elementor"]), "hello-elementor");
    assert.strictEqual(alignedTheme("hello-elementor", ["hello-elementor"]), "");
    assert.strictEqual(alignedTheme("hello-elementor-child", ["hello-elementor"]), "");
  });
  await t("Magnolia: the page runs the default theme, so alignedTheme has nothing to say", () => {
    assert.strictEqual(alignedTheme("twentytwentyfive", themesInHtml('<link href="/wp-content/themes/twentytwentyfive/style.css">')), "");
  });
  await t("default themes are told apart from real ones", () => {
    for (const d of ["twentytwentyfive", "TwentyTwentyFour", "twentytwentythree", "twentyten"]) assert.ok(isDefaultTheme(d), d);
    for (const o of ["hello-elementor", "astra", "twentytwentyfive-child", "", null]) assert.ok(!isDefaultTheme(o), String(o));
  });
  await t("an Elementor site naming a default theme gets Hello when Hello is installed", () => {
    assert.strictEqual(elementorTheme("twentytwentyfive", { elementor: true, helloInstalled: true }), "hello-elementor");
  });
  await t("no change without Elementor, without Hello installed, or for a real theme", () => {
    assert.strictEqual(elementorTheme("twentytwentyfive", { elementor: false, helloInstalled: true }), "");
    assert.strictEqual(elementorTheme("twentytwentyfive", { elementor: true, helloInstalled: false }), "");
    assert.strictEqual(elementorTheme("astra", { elementor: true, helloInstalled: true }), "");
    assert.strictEqual(elementorTheme("hello-elementor", { elementor: true, helloInstalled: true }), "");
    assert.strictEqual(elementorTheme("twentytwentyfive"), "");
  });
  await t("hasTheme: Hello's style.css answering with a theme header means installed", async () => {
    let asked = "";
    const ok = await hasTheme("https://magnoliafammed.gogroth.com/", "hello-elementor", async (u) => { asked = u; return { ok: true, text: async () => "/*\nTheme Name: Hello Elementor\n*/" }; });
    assert.strictEqual(ok, true);
    assert.strictEqual(asked, "https://magnoliafammed.gogroth.com/wp-content/themes/hello-elementor/style.css");
  });
  await t("hasTheme: a 404, a page that is not a stylesheet, or a network error means not installed", async () => {
    assert.strictEqual(await hasTheme("https://x.test", "hello-elementor", async () => ({ ok: false, text: async () => "" })), false);
    assert.strictEqual(await hasTheme("https://x.test", "hello-elementor", async () => ({ ok: true, text: async () => "<html>Not found</html>" })), false);
    assert.strictEqual(await hasTheme("https://x.test", "hello-elementor", async () => { throw new Error("ECONNRESET"); }), false);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
