// The product push's site-side work (lib/products/shop.js): the push guard, the Shop menu item, the shop CSS
// scoping and snippet, and the header signature. No network, no agent: the agent call is a stub.
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const S = require("./lib/products/shop");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

const item = (source_id, title, url, o = {}) => ({ source_id, parent_source_id: 0, menu_order: source_id - 90009, title, url,
  type: "custom", object: "custom", object_git_id: null, object_slug: null, target: "", attr_title: "", description: "",
  classes: [], xfn: "", elementskit_settings: null, ...o });
const menus = (items, extra = []) => ({ schema_version: 1, source_url: "{{SITE_URL}}",
  menus: [...extra, { source_id: 9001, slug: "g99-main", name: "Main menu (Growth99)", description: "", locations: [], items }] });
const nuvo = () => menus([item(90010, "HOME", "{{SITE_URL}}/"), item(90011, "Conditions", "{{SITE_URL}}/conditions/"),
  item(90012, "Skin Quiz", "{{SITE_URL}}/skin-quiz/", { parent_source_id: 90011 }),
  item(90043, "Brands", "#"), item(90044, "Revision", "https://revisionskincare.com/", { parent_source_id: 90043 }),
  item(90055, "Contact Us", "{{SITE_URL}}/contact/")],
  [{ source_id: 12, slug: "footer", name: "Footer", items: [item(90100, "Privacy", "{{SITE_URL}}/privacy/")] }]);
const settings = () => ({ schema_version: 1, plugins: { woocommerce: { options: { woocommerce_coming_soon: "yes", woocommerce_currency: "USD" } },
  "wordpress-seo": { options: { a: 1 } } } });

// ---- guard ----
t("guard: products, media, attributes, the snippet, coming-soon and one appended menu item pass", () => {
  const before = settings(), after = settings(); after.plugins.woocommerce.options.woocommerce_coming_soon = "no";
  const mb = nuvo(), ma = S.ensureShopMenuItem(mb).doc;
  assert.deepStrictEqual(S.pushGuard({ staged: ["resources/products/balm/resource.json", "resources/media/a.webp",
    "resources/product-attributes.json", "resources/plugin-settings.json", "resources/menus.json",
    "resources/cpt/elementor_snippet/g99-shop-style/cpt.json"], settingsBefore: before, settingsAfter: after, menusBefore: mb, menusAfter: ma }), []);
});
t("guard: anything staged outside the allowlist is refused", () => {
  const p = S.pushGuard({ staged: ["resources/products/a/resource.json", "resources/templates/g99-header/elementor.json",
    "resources/cpt/elementor_snippet/g99-site-js/cpt.json", "resources/pages/home/elementor.json"] });
  assert.strictEqual(p.length, 1);
  assert(/g99-header/.test(p[0]) && /g99-site-js/.test(p[0]) && /pages\/home/.test(p[0]), p[0]);
});
t("guard: plugin-settings may change woocommerce_coming_soon only", () => {
  const after = settings(); after.plugins.woocommerce.options.woocommerce_coming_soon = "no"; after.plugins.woocommerce.options.woocommerce_currency = "EUR";
  after.plugins["wordpress-seo"].options.b = 2;
  const p = S.pushGuard({ staged: ["resources/plugin-settings.json"], settingsBefore: settings(), settingsAfter: after });
  assert.strictEqual(p.length, 1);
  assert(/woocommerce_currency/.test(p[0]) && /wordpress-seo\.options\.b/.test(p[0]) && !/coming_soon,/.test(p[0]), p[0]);
});
t("guard: menus.json may only gain one item at the end of one menu", () => {
  const mb = nuvo();
  const renamed = JSON.parse(JSON.stringify(mb)); renamed.menus[1].items[0].title = "Home";
  assert(/existing item changed/.test(S.pushGuard({ staged: ["resources/menus.json"], menusBefore: mb, menusAfter: renamed })[0]));
  const two = S.ensureShopMenuItem(mb).doc; two.menus[1].items.push(item(99999, "Cart", "{{SITE_URL}}/cart/"));
  assert(/2 items added/.test(S.pushGuard({ staged: ["resources/menus.json"], menusBefore: mb, menusAfter: two })[0]));
  const reordered = S.ensureShopMenuItem(mb).doc; const its = reordered.menus[1].items; [its[0], its[1]] = [its[1], its[0]];
  assert(/edited or reordered/.test(S.pushGuard({ staged: ["resources/menus.json"], menusBefore: mb, menusAfter: reordered })[0]));
});
t("changedPaths names leaf paths", () => {
  assert.deepStrictEqual(S.changedPaths({ a: { b: 1, c: [1] } }, { a: { b: 2, c: [1], d: 0 } }), ["a.b", "a.d"]);
});

// ---- Shop menu item ----
t("menu: Shop is appended at the end of g99-main when no item links to /shop/", () => {
  const mb = nuvo();
  const r = S.ensureShopMenuItem(mb);
  assert.ok(r.changed);
  const main = r.doc.menus.find((m) => m.slug === "g99-main");
  const last = main.items[main.items.length - 1];
  assert.deepStrictEqual([last.title, last.url, last.parent_source_id], ["Shop", "{{SITE_URL}}/shop/", 0]);
  assert.strictEqual(last.source_id, 90101, "unique across every menu");
  assert.strictEqual(last.menu_order, Math.max(...main.items.slice(0, -1).map((i) => i.menu_order)) + 1);
  assert.deepStrictEqual(main.items.slice(0, -1), mb.menus[1].items, "existing items untouched");
  assert.deepStrictEqual(mb, nuvo(), "input not modified");
});
t("menu: an item named Shop counts even when it links to # (NUVO's SHOP dropdown on tedtest)", () => {
  const m = nuvo(); m.menus[1].items.find((i) => i.source_id === 90043).title = "SHOP";
  const r = S.ensureShopMenuItem(m);
  assert.strictEqual(r.changed, false);
  assert.deepStrictEqual(r.doc, m);
  assert(/already has "SHOP"/.test(r.reason), r.reason);
});
t("menu: nothing changes when the main menu already links to the shop", () => {
  const m = nuvo(); m.menus[1].items.push(item(90060, "Store", "{{SITE_URL}}/shop/", { parent_source_id: 90043 }));
  const r = S.ensureShopMenuItem(m);
  assert.strictEqual(r.changed, false);
  assert.deepStrictEqual(r.doc, m);
});
t("menu: without g99-main the first menu is the main one", () => {
  const m = { menus: [{ slug: "primary", items: [item(5, "Home", "/")] }, { slug: "footer", items: [item(6, "Shop", "https://x.test/shop/")] }] };
  const r = S.ensureShopMenuItem(m);
  assert.ok(r.changed);
  assert.strictEqual(r.doc.menus[0].items.length, 2);
});

// ---- CSS scoping ----
t("css: only rules scoped to WooCommerce pages survive; the rest are dropped and counted", () => {
  const css = `@import url("https://fonts.googleapis.com/css2?family=Tenor+Sans&display=swap");
@import url("https://evil.example/x.css");
/* titles */
body.woocommerce ul.products li.product .woocommerce-loop-product__title, .woocommerce-page div.product .product_title { font-family: "Tenor Sans"; color: #222; }
.woocommerce span.onsale { background: #b08d57; }
body { font-family: Arial; }
.woocommerce .price, h1 { color: red; }
.woocommerce-cart table { border: 0; }
.woocommerceX .a { color: red; }
:root { --x: 1; }
@media (max-width: 767px) { .woocommerce ul.products li.product { margin: 0; } header .nav { display: none; } }
.woocommerce a.button { content: "a{b}"; border-radius: 0; }`;
  const r = S.scopeShopCss(css);
  assert.strictEqual(r.kept, 5, r.css);
  assert.strictEqual(r.dropped, 7);
  assert(r.css.startsWith('@import url("https://fonts.googleapis.com/'));
  assert(!/evil|body \{|h1|woocommerce-cart|woocommerceX|:root|header \.nav/.test(r.css), r.css);
  assert(/@media \(max-width: 767px\) \{\n  \.woocommerce ul\.products li\.product/.test(r.css));
  assert(/content: "a\{b\}"/.test(r.css), "braces inside strings do not split a rule");
});
t("css: every kept selector starts with a WooCommerce scope", () => {
  const r = S.scopeShopCss(".woocommerce div.product form.cart .button{a:b} body.woocommerce-page .woocommerce-breadcrumb{a:b} .woocommerce-page .quantity input{a:b} .woocommerce{a:b} body.woocommerce{a:b}");
  assert.strictEqual(r.kept, 5); assert.strictEqual(r.dropped, 0);
});
t("css: a broken tail is dropped, not kept", () => {
  const r = S.scopeShopCss(".woocommerce .a{color:red} .woocommerce .b{color:");
  assert.strictEqual(r.kept, 1); assert.strictEqual(r.dropped, 1);
});

// ---- snippet + agent ----
t("snippet: an Elementor Custom Code snippet in <head>, CSS inside one <style>", () => {
  const d = S.shopSnippetDoc(".woocommerce .a{color:red}</style><script>x</script>");
  assert.strictEqual(d.type, "elementor_snippet"); assert.strictEqual(d.slug, "g99-shop-style");
  assert.strictEqual(d.meta._elementor_location, "elementor_head");
  assert.deepStrictEqual(d.meta._elementor_conditions, ["include/general"]);
  assert.strictEqual((d.meta._elementor_code.match(/<\/?style/g) || []).length, 2);
  assert(S.SHOP_SNIPPET_PATH.endsWith("g99-shop-style/cpt.json"));
});
t("agent: the brief carries SHOP-STYLE.md and the site's header, front page and kit; output is scoped", async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "shop-"));
  const w = (rel, o) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), typeof o === "string" ? o : JSON.stringify(o, null, 4)); };
  w("resources/site.json", { front_page_git_id: "page-home-g99gen" });
  w("resources/pages/home/resource.json", { git_id: "page-home-g99gen" });
  w("resources/pages/home/elementor.json", { elements: [{ settings: { typography_font_family: "Tenor Sans" } }] });
  w("resources/pages/about/resource.json", { git_id: "page-about" });
  w("resources/pages/about/elementor.json", { elements: [] });
  w("resources/templates/g99-header/elementor.json", { elements: [{ widgetType: "nav-menu" }] });
  w("resources/templates/default-kit/resource.json", { slug: "default-kit" });
  let brief = "";
  const r = await S.generateShopCss({ repoDir: repo, callJSON: async (parts, schema) => {
    brief = parts[0].text; assert.deepStrictEqual(schema.required, ["css", "notes"]);
    return { css: ".woocommerce .price{color:#333} body{margin:0}", notes: "Tenor Sans from the home page" };
  } });
  assert(/Every selector must start|EVERY selector must start/.test(brief));
  assert.deepStrictEqual(r.sources, ["resources/templates/g99-header/elementor.json", "resources/pages/home/elementor.json", "resources/templates/default-kit/resource.json"]);
  assert(brief.includes('"Tenor Sans"'));
  assert.deepStrictEqual([r.kept, r.dropped], [1, 1]);
});

// ---- header signature ----
const page = (nav, style = "color:red") => `<html><body><div data-elementor-type="wp-page">x</div>
<div class="elementor elementor-9" data-elementor-type="header" data-elementor-id="9"><div class="e-con" data-id="abc" style="${style}">
<div class="elementor-widget" data-id="nav1" data-widget_type="nav-menu.default"><nav><ul>${nav.map(([l, h]) => `<li><a href="${h}">${l}</a></li>`).join("")}</ul></nav></div>
<div><div>deep</div></div></div></div><main><a href="/x">not header</a></main></body></html>`;
t("header: same header → same hash; cache-busting query strings ignored", () => {
  const a = S.headerSignature(page([["Home", "/"], ["About", "/about/?ver=1"]]));
  const b = S.headerSignature(page([["Home", "/"], ["About", "/about/?ver=2"]]));
  assert.ok(a.found); assert.strictEqual(a.hash, b.hash);
  assert.deepStrictEqual(a.parts.ids, ["abc", "nav1"]);
  assert.deepStrictEqual(a.parts.widgets, ["nav-menu.default"]);
  assert(!a.parts.links.some((l) => l.includes("/x")), "only the header block");
  assert.strictEqual(S.headerDiff(a, b), "");
});
t("header: changed labels or inline styles are reported; the Shop item this push added is not", () => {
  const a = S.headerSignature(page([["Home", "/"]]));
  assert(/links/.test(S.headerDiff(a, S.headerSignature(page([["HOME", "/"]])))));
  assert(/styles/.test(S.headerDiff(a, S.headerSignature(page([["Home", "/"]], "color:blue")))));
  const withShop = S.headerSignature(page([["Home", "/"], ["Shop", "https://beta.test/shop/"]]));
  assert(/links/.test(S.headerDiff(a, withShop)));
  assert.strictEqual(S.headerDiff(a, withShop, { ignoreAddedLink: /\/shop\/?$/i }), "");
  assert.strictEqual(S.headerSignature("<html>no header</html>").found, false);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
