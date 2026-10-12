// Product migration (lib/products/migrate.js): reading, the conversion into g99-control's product format, and
// the files written. No network: the Store API, pages and images are fixtures (shapes copied from
// facialstudiomagdalena.com's real answers, 12 Oct 2026).
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const P = require("./lib/products/migrate");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

const store = (o = {}) => ({
  id: 2613, name: "Sunforgettable Total Protection Color Balm SPF 50", slug: "sunforgettable-color-balm", type: "simple",
  permalink: "https://live.test/shop/sunforgettable-color-balm/", sku: "CB-50",
  short_description: '<p class="x">Protect and hydrate lips.</p>', description: '<div class="elementor"><p style="color:red">All-mineral <strong>protection</strong>.</p><p></p><script>bad()</script></div>',
  on_sale: false, prices: { price: "3900", regular_price: "3900", sale_price: "3900", currency_minor_unit: 2, price_range: null },
  images: [{ src: "https://live.test/a.webp", alt: "Balm" }, { src: "https://live.test/b.jpg", alt: "" }],
  categories: [{ slug: "lips", name: "Lips &amp; Cheeks" }], tags: [], attributes: [], variations: [], is_in_stock: true, ...o,
});

t("prices go from minor units to WooCommerce's decimal strings", () => {
  assert.strictEqual(P.money("3900", 2), "39.00");
  assert.strictEqual(P.money("5", 2), "0.05");
  assert.strictEqual(P.money("1200", 0), "1200");
  assert.strictEqual(P.money("", 2), "");
});

t("a simple product becomes resource.json + product.json in the plugin's format", () => {
  const c = P.convert(P.fromStore(store()));
  assert.ok(c.ok);
  const r = c.resource;
  assert.deepStrictEqual([r.type, r.slug, r.git_id, r.status, r.publication_approved, r.builder],
    ["product", "sunforgettable-color-balm", "product-sunforgettable-color-balm-migrated", "publish", true, "classic"]);
  assert.strictEqual(r.public_url, "{{SITE_URL}}/shop/sunforgettable-color-balm/");
  assert.strictEqual(r.featured_image, "media:product-sunforgettable-color-balm");
  assert.deepStrictEqual(r.taxonomies, { product_cat: [{ slug: "lips", name: "Lips & Cheeks" }] });
  assert.strictEqual(r.content, "<p>All-mineral <strong>protection</strong>.</p>");
  assert.strictEqual(r.excerpt, "<p>Protect and hydrate lips.</p>");
  assert.deepStrictEqual(c.product, { schema_version: 1, provider: "woocommerce", product_type: "simple", meta: {
    _price: "39.00", _product_image_gallery: ["media:product-sunforgettable-color-balm-2"], _regular_price: "39.00", _sku: "CB-50", _stock_status: "instock" } });
  assert.deepStrictEqual(Object.keys(c.product.meta), Object.keys(c.product.meta).slice().sort());
});

t("a sale price is written only when the product is on sale; out of stock is kept and reported", () => {
  const c = P.convert(P.fromStore(store({ on_sale: true, is_in_stock: false, prices: { price: "2900", regular_price: "3900", sale_price: "2900", currency_minor_unit: 2 } })));
  assert.deepStrictEqual([c.product.meta._price, c.product.meta._regular_price, c.product.meta._sale_price, c.product.meta._stock_status],
    ["29.00", "39.00", "29.00", "outofstock"]);
  assert.ok(c.warnings.some((w) => /out of stock/.test(w)));
});

t("a variable product is written as simple with its options as attributes, and says so", () => {
  const c = P.convert(P.fromStore(store({ type: "variable", variations: [{ id: 1 }, { id: 2 }],
    prices: { price: "3900", regular_price: "3900", sale_price: "3900", currency_minor_unit: 2, price_range: { min_amount: "3900", max_amount: "4500" } },
    attributes: [{ name: "Shade", taxonomy: "", has_variations: true, terms: [{ slug: "blush", name: "Blush" }, { slug: "bronze", name: "Bronze" }] },
      { name: "Size", taxonomy: "pa_size", has_variations: false, terms: [{ slug: "1oz", name: "1 oz" }] }] })));
  assert.strictEqual(c.product.product_type, "simple");
  assert.ok(c.warnings.some((w) => /2 variation\(s\)\) written as simple at 39.00 — live price range 39.00–45.00/.test(w)), c.warnings.join("|"));
  assert.deepStrictEqual(c.product.meta._product_attributes.shade, { name: "Shade", value: "Blush | Bronze", position: 0, is_visible: 1, is_variation: 0, is_taxonomy: 0 });
  assert.strictEqual(c.product.meta._product_attributes.pa_size.is_taxonomy, 1);
  assert.deepStrictEqual(c.resource.taxonomies.pa_size, [{ slug: "1oz", name: "1 oz" }]);
  assert.deepStrictEqual(c.globals, [{ attribute_name: "size", attribute_label: "Size", attribute_type: "select", attribute_orderby: "menu_order", attribute_public: 0 }]);
});

t("a plugin product type (gift card) is held back with the reason", () => {
  const c = P.convert(P.fromStore(store({ type: "pw-gift-card" })));
  assert.strictEqual(c.ok, false);
  assert.match(c.reason, /pw-gift-card/);
});

t("the slug is the live URL's, not WordPress's (a permalink plugin serves the product elsewhere)", () => {
  const c = P.convert(P.fromStore(store({ slug: "acne-cream-10", permalink: "https://live.test/shop/skin-hydrating-cleansing-gel/" })));
  assert.deepStrictEqual([c.slug, c.resource.slug, c.resource.public_url], ["skin-hydrating-cleansing-gel", "skin-hydrating-cleansing-gel", "{{SITE_URL}}/shop/skin-hydrating-cleansing-gel/"]);
  assert.ok(c.warnings.some((w) => /WordPress had "acne-cream-10"/.test(w)));
});

t("an existing git_id is kept so a re-run updates the product", () => {
  assert.strictEqual(P.convert(P.fromStore(store()), { gitId: "product-abc" }).resource.git_id, "product-abc");
});

t("the Store API is read page by page; markup before the JSON is skipped", async () => {
  const page1 = Array.from({ length: 100 }, (_, i) => store({ id: i, slug: "p" + i }));
  const get = async (u) => (u.includes("/wc/store/v1/products") ? (/&page=1$/.test(u) ? "<style>.x{}</style>" + JSON.stringify(page1) : JSON.stringify([store({ slug: "last" })])) : "");
  const r = await P.readProducts("https://live.test/", { fetchText: get });
  assert.deepStrictEqual([r.source, r.products.length, r.products[100].slug], ["store-api", 101, "last"]);
  const capped = await P.readProducts("https://live.test/", { fetchText: get, limit: 5 });
  assert.strictEqual(capped.products.length, 5);
});

t("no Store API: the product sitemap and each page's JSON-LD", async () => {
  const ld = { "@context": "https://schema.org", "@graph": [{ "@type": "WebPage" }, { "@type": "Product", name: "Serum", sku: "S1",
    image: ["https://live.test/s.jpg"], offers: [{ "@type": "Offer", price: "45.50", availability: "https://schema.org/OutOfStock" }] }] };
  const pages = {
    "https://live.test/sitemap_index.xml": "<sitemapindex><sitemap><loc>https://live.test/product-sitemap.xml</loc></sitemap><sitemap><loc>https://live.test/product_cat-sitemap.xml</loc></sitemap></sitemapindex>",
    "https://live.test/product-sitemap.xml": "<urlset><url><loc>https://live.test/shop/serum/</loc></url><url><loc>https://live.test/shop/broken/</loc></url></urlset>",
    "https://live.test/shop/serum/": `<script type="application/ld+json">${JSON.stringify(ld)}</script><div class="woocommerce-product-details__short-description"><p>Short.</p></div>`,
    "https://live.test/shop/broken/": "<html></html>",
  };
  const r = await P.readProducts("https://live.test", { fetchText: async (u) => pages[u] || "" });
  assert.strictEqual(r.source, "sitemap");
  assert.deepStrictEqual(r.unread, [{ url: "https://live.test/shop/broken/", reason: "no Product data on the page" }]);
  const c = P.convert(r.products[0]);
  assert.deepStrictEqual([c.slug, c.product.meta._price, c.product.meta._sku, c.product.meta._stock_status, c.resource.excerpt],
    ["serum", "45.50", "S1", "outofstock", "<p>Short.</p>"]);
});

t("files are written in the plugin's layout; an image that cannot be fetched is left out, not referenced", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "prod-"));
  const fetchImpl = async (u) => (u.endsWith("a.webp") ? { ok: false, body: null } : { ok: true, arrayBuffer: async () => Buffer.from("img") });
  const r = await P.writeProducts([P.fromStore(store()), P.fromStore(store({ slug: "gift", type: "pw-gift-card" }))],
    { outDir: out, fetchImpl, encode: async () => null });
  assert.deepStrictEqual([r.converted, r.skipped.length, r.images.found, r.images.written, r.images.failed.length], [1, 1, 2, 1, 1]);
  const dir = path.join(out, "resources", "products", "sunforgettable-color-balm");
  const res = JSON.parse(fs.readFileSync(path.join(dir, "resource.json"), "utf8"));
  const prod = JSON.parse(fs.readFileSync(path.join(dir, "product.json"), "utf8"));
  assert.strictEqual(res.featured_image, "media:product-sunforgettable-color-balm-2");   // the first image failed; the second is featured
  assert.strictEqual(prod.meta._product_image_gallery, undefined);
  const side = JSON.parse(fs.readFileSync(path.join(out, "resources", "media", "product-sunforgettable-color-balm-2.json"), "utf8"));
  assert.deepStrictEqual(side, { ref: "product-sunforgettable-color-balm-2", file: "product-sunforgettable-color-balm-2.jpg", alt: "Sunforgettable Total Protection Color Balm SPF 50", caption: "" });
  assert.ok(fs.existsSync(path.join(out, "resources", "media", side.file)));
  assert.ok(!fs.existsSync(path.join(out, "resources", "product-attributes.json")));
});

t("global attributes are defined in resources/product-attributes.json", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "prod-"));
  await P.writeProducts([P.fromStore(store({ images: [], attributes: [{ name: "Size", taxonomy: "pa_size", terms: [{ slug: "s", name: "S" }] }] }))], { outDir: out });
  const a = JSON.parse(fs.readFileSync(path.join(out, "resources", "product-attributes.json"), "utf8"));
  assert.deepStrictEqual(a.attributes.map((x) => x.attribute_name), ["size"]);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
