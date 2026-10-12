// Product migration: a client's WooCommerce products on their current site, copied to their beta site as
// GitOps product resources (resources/products/<slug>/), the way lib/blog/migrate.js moves blog posts.
//
// Unlike the blog, no agent is needed: WooCommerce publishes every product as structured data (the Store
// API), so the conversion is a mapping and code does it. The format is g99-control's own:
//   resource.json — the post row (ResourceLoader::loadOne), type "product", product_cat terms, featured image
//   product.json  — the commerce meta beside it (ProductConfig::exportMeta / applyMeta): prices, SKU, stock,
//                   gallery as "media:<ref>", local attributes
//   resources/media/<ref>.webp + <ref>.json — every image, as the exporter lays them out
//   resources/product-attributes.json — global attribute definitions (pa_*), only when a product uses one
//
// Measured on facialstudiomagdalena.com (12 Oct 2026): the Store API answers without a key and lists 151
// products (its sitemap lists 143 — the API also has products the sitemap leaves out).
//
// Never rewritten: names, descriptions and prices are the client's, copied as they are.

const fs = require("fs");
const path = require("path");

const UA = "Mozilla/5.0 G99ProductMigrate/1.0";

const slugify = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "");

// Store API prices are integers in minor units ("3900", minor unit 2); WooCommerce meta is a decimal string ("39.00").
function money(minor, unit = 2) {
  const s = String(minor == null ? "" : minor).trim();
  if (!/^-?\d+$/.test(s)) return "";
  const u = Math.max(0, Number(unit) || 0);
  if (!u) return s;
  const neg = s.startsWith("-"), d = (neg ? s.slice(1) : s).padStart(u + 1, "0");
  return (neg ? "-" : "") + d.slice(0, -u) + "." + d.slice(-u);
}

// Markup cleaned the way the blog brief asks the agent to: no scripts, styles, inline styles, classes or
// builder data-attributes, no empty wrappers. Text and the tags that carry meaning are kept as they are.
function sanitiseHtml(html) {
  let s = String(html || "");
  s = s.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\s(?:on[a-z]+|style|class|id|data-[\w-]+)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/<\/?(?:div|span|section|font)\b[^>]*>/gi, "");
  // Lazy-loaded images lose data-src here, so cleanHtml() moves it into src first (realImageSrc).
  for (let i = 0; i < 3; i++) s = s.replace(/<(p|strong|em|b|i|h[1-6]|li|ul|ol)\b[^>]*>\s*(?:&nbsp;| )?\s*<\/\1>/gi, "");
  return s.replace(/\n{3,}/g, "\n\n").trim();
}

// Lazy-load placeholders in descriptions (data-src / data-lazy-src) become the real src before cleaning.
function realImageSrc(html) {
  return String(html || "").replace(/<img\b[^>]*>/gi, (tag) => {
    const lazy = (tag.match(/\sdata-(?:lazy-)?src\s*=\s*["']([^"']+)["']/i) || [])[1];
    if (!lazy) return tag;
    return /\ssrc\s*=/.test(tag) ? tag.replace(/\ssrc\s*=\s*("[^"]*"|'[^']*')/i, ` src="${lazy}"`) : tag.replace(/<img/i, `<img src="${lazy}"`);
  });
}
const cleanHtml = (h) => sanitiseHtml(realImageSrc(h));

const decode = (s) => String(s || "").replace(/&#0?38;|&amp;/g, "&").replace(/&#8211;|&ndash;/g, "-")
  .replace(/&#8217;|&rsquo;/g, "'").replace(/&#8220;|&#8221;|&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/&#0?36;/g, "$");

// ---------------------------------------------------------------- reading ---

async function fetchText(url, { fetchImpl = fetch, timeoutMs = 30000 } = {}) {
  for (let n = 0; n < 2; n++) {
    try {
      const r = await fetchImpl(url, { redirect: "follow", signal: AbortSignal.timeout(timeoutMs), headers: { "User-Agent": UA, Accept: "application/json, text/html" } });
      if (r.ok) return await r.text();
      try { await r.body?.cancel(); } catch (_) { /* drained */ }
      if (r.status === 404 || r.status === 401 || r.status === 403) return "";
    } catch (e) { /* once more */ }
  }
  return "";
}

/** The Store API's own product shape, whichever source it came from, so one converter serves both. */
function fromStore(p) {
  return {
    id: p.id, name: decode(p.name), slug: p.slug, permalink: p.permalink, type: p.type || "simple",
    sku: p.sku || "", description: p.description || "", short_description: p.short_description || "",
    prices: p.prices || {}, on_sale: !!p.on_sale,
    images: (p.images || []).map((i) => ({ src: i.src, alt: i.alt || "", name: i.name || "" })).filter((i) => i.src),
    categories: (p.categories || []).map((c) => ({ slug: c.slug, name: decode(c.name) })),
    tags: (p.tags || []).map((c) => ({ slug: c.slug, name: decode(c.name) })),
    attributes: (p.attributes || []).map((a) => ({ name: decode(a.name), taxonomy: a.taxonomy || "", has_variations: !!a.has_variations,
      terms: (a.terms || []).map((t) => ({ slug: t.slug, name: decode(t.name) })) })),
    variations: (p.variations || []).length,
    is_in_stock: p.is_in_stock !== false, is_purchasable: p.is_purchasable !== false,
  };
}

/** Every product from the Store API, or null when the API is closed (no WooCommerce, or blocked). */
async function readStoreApi(origin, { fetchText: get, limit = Infinity, log = () => {} }) {
  const out = [];
  for (let page = 1; page <= 50 && out.length < limit; page++) {
    const body = await get(`${origin}/wp-json/wc/store/v1/products?per_page=100&page=${page}`);
    let rows;
    // Some plugins print markup before the JSON (Elementor's <style>, nuvoaestheticsclinic.com) — the blog reader's fix.
    try { const at = body.indexOf("["); rows = at >= 0 ? JSON.parse(body.slice(at)) : null; } catch (e) { rows = null; }
    if (!Array.isArray(rows)) return page === 1 ? null : out;
    out.push(...rows.map(fromStore));
    log(`Store API page ${page}: ${rows.length} product(s)`);
    if (rows.length < 100) break;
  }
  return out.slice(0, limit);
}

/** A product page's JSON-LD Product, in the Store API's shape. Null when the page has none. */
function fromJsonLd(html, url) {
  const blocks = [...String(html || "").matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const found = [];
  const walk = (n) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== "object") return;
    const t = [].concat(n["@type"] || []);
    if (t.includes("Product")) found.push(n);
    if (n["@graph"]) walk(n["@graph"]);
  };
  for (const b of blocks) { try { walk(JSON.parse(b)); } catch (e) { /* malformed block */ } }
  const p = found[0];
  if (!p) return null;
  const offer = [].concat(p.offers || [])[0] || {};
  const spec = [].concat(offer.priceSpecification || [])[0] || {};
  const price = String(offer.price ?? offer.lowPrice ?? spec.price ?? "");
  const toMinor = (v) => (/^\d+(\.\d+)?$/.test(v) ? String(Math.round(Number(v) * 100)) : "");
  const slug = slugify(new URL(url).pathname.replace(/\/+$/, "").split("/").pop());
  const imgs = [].concat(p.image || []).map((i) => (typeof i === "string" ? i : i && (i.url || i.contentUrl))).filter(Boolean);
  const desc = (String(html).match(/<div[^>]+(?:woocommerce-Tabs-panel--description|id="tab-description")[^>]*>([\s\S]*?)<\/div>\s*(?:<div[^>]+woocommerce-Tabs-panel|<\/div>)/i) || [])[1] || "";
  const short = (String(html).match(/<div[^>]+woocommerce-product-details__short-description[^>]*>([\s\S]*?)<\/div>/i) || [])[1] || "";
  return {
    id: 0, name: decode(p.name), slug, permalink: url, type: "simple", sku: String(p.sku || ""),
    description: desc || (p.description ? `<p>${p.description}</p>` : ""), short_description: short,
    prices: { price: toMinor(price), regular_price: toMinor(price), sale_price: toMinor(price), currency_minor_unit: 2 }, on_sale: false,
    images: [...new Set(imgs)].map((src) => ({ src, alt: decode(p.name), name: "" })),
    categories: [], tags: [], attributes: [], variations: 0,
    is_in_stock: !/OutOfStock/i.test(String(offer.availability || "")), is_purchasable: true,
  };
}

/** Product URLs from the sitemap index's product sitemap(s) (product-sitemap.xml, product-sitemap2.xml…). */
async function productSitemapUrls(origin, get) {
  const index = await get(`${origin}/sitemap_index.xml`) || await get(`${origin}/wp-sitemap.xml`);
  const maps = [...index.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => m[1]).filter((u) => /product(?!_cat|-cat|-categ)[^/]*sitemap|sitemap-posts-product-/i.test(u));
  const urls = [];
  for (const m of maps.length ? maps : [`${origin}/product-sitemap.xml`]) {
    const xml = await get(m);
    for (const x of xml.matchAll(/<url>[\s\S]*?<loc>\s*([^<]+?)\s*<\/loc>/g)) urls.push(x[1]);
  }
  return [...new Set(urls)].filter((u) => { try { return new URL(u).pathname.split("/").filter(Boolean).length >= 1; } catch (e) { return false; } });
}

/**
 * Every product on the live site. The Store API first (complete, structured); the product sitemap and each
 * page's JSON-LD only when the API is closed.
 * @returns {Promise<{source: "store-api"|"sitemap"|"none", products: object[], unread: {url, reason}[]}>}
 */
async function readProducts(liveUrl, { fetchText: get = (u) => fetchText(u), limit = Infinity, log = () => {} } = {}) {
  const origin = new URL(liveUrl).origin;
  const api = await readStoreApi(origin, { fetchText: get, limit, log });
  if (api && api.length) return { source: "store-api", products: api, unread: [] };
  log("Store API closed — reading the product sitemap");
  const urls = (await productSitemapUrls(origin, get)).slice(0, limit);
  const products = [], unread = [];
  for (const u of urls) {
    const p = fromJsonLd(await get(u), u);
    if (p) products.push(p); else unread.push({ url: u, reason: "no Product data on the page" });
  }
  return { source: urls.length ? "sitemap" : "none", products, unread };
}

// ------------------------------------------------------------- converting ---

// Product types WooCommerce core renders. Anything else (pw-gift-card: PW Gift Cards, bundle, subscription…)
// belongs to a plugin the beta site may not have; written as a product it would sell as a plain item at a
// made-up price, so it is held back with the reason.
const CORE_TYPES = new Set(["simple", "variable", "external", "grouped"]);

const mediaRef = (slug, i) => `product-${slug}${i ? "-" + (i + 1) : ""}`.slice(0, 100);

/**
 * One product, converted: the files to write and what to report. Pure — no network, no disk.
 * @returns {{ok: boolean, slug, reason?, warnings: string[], resource?, product?, images?: {ref, src, alt}[], globals?: object[], row}}
 */
function convert(p, { gitId } = {}) {
  // The slug is the one in the live URL, not WordPress's own: facialstudiomagdalena.com runs a permalink
  // plugin, and 10 of its 151 products are served at another address (acne-cream-10 lives at
  // /shop/skin-hydrating-cleansing-gel/ and the slug 301s there). The address Google and the sitemap know is
  // the one the beta site has to answer to.
  const urlSlug = (() => { try { return slugify(new URL(p.permalink).pathname.replace(/\/+$/, "").split("/").pop()); } catch (e) { return ""; } })();
  const slug = urlSlug || slugify(p.slug) || slugify(p.name);
  const row = { slug, name: p.name, url: p.permalink, type: p.type, images: (p.images || []).length };
  if (!slug || !p.name) return { ok: false, slug, reason: "no name or slug", warnings: [], row };
  if (!CORE_TYPES.has(p.type)) return { ok: false, slug, reason: `product type "${p.type}" needs a plugin WooCommerce does not include`, warnings: [], row };
  const warnings = [];
  if (p.slug && slugify(p.slug) !== slug) warnings.push(`slug from the live URL (/${slug}/); WordPress had "${p.slug}"`);
  const unit = p.prices && p.prices.currency_minor_unit != null ? p.prices.currency_minor_unit : 2;
  const regular = money(p.prices && p.prices.regular_price, unit);
  const price = money(p.prices && p.prices.price, unit) || regular;
  const sale = p.on_sale ? money(p.prices && p.prices.sale_price, unit) : "";
  if (!price) warnings.push("no price on the live site");

  // Variable products: the Store API lists variation ids only, not their prices or stock. They are written as
  // a simple product at the listed price with the options kept as attributes, and reported, so nobody sells
  // a variation at the wrong price by surprise.
  let productType = p.type;
  if (p.type === "variable") {
    productType = "simple";
    const range = p.prices && p.prices.price_range;
    warnings.push(`variable product (${p.variations || 0} variation(s)) written as simple at ${price || "no price"}`
      + (range ? ` — live price range ${money(range.min_amount, unit)}–${money(range.max_amount, unit)}` : ""));
  }
  if (p.type === "external" || p.type === "grouped") warnings.push(`${p.type} product: its link / children are not migrated`);

  const images = (p.images || []).map((im, i) => ({ ref: mediaRef(slug, i), src: im.src, alt: im.alt || p.name }));
  const globals = [];
  const attrMeta = {};
  const taxonomies = {};
  if (p.categories.length) taxonomies.product_cat = p.categories.map((c) => ({ slug: c.slug, name: c.name }));
  if (p.tags && p.tags.length) taxonomies.product_tag = p.tags.map((c) => ({ slug: c.slug, name: c.name }));
  p.attributes.forEach((a, i) => {
    if (!a.terms.length) return;
    const global = /^pa_/.test(a.taxonomy);
    const key = global ? a.taxonomy : slugify(a.name) || `attribute-${i + 1}`;
    // The option a shopper picks, kept as a plain (non-variation) attribute: the variations themselves are not migrated.
    attrMeta[key] = { name: global ? a.taxonomy : a.name, value: global ? "" : a.terms.map((t) => t.name).join(" | "),
      position: i, is_visible: 1, is_variation: 0, is_taxonomy: global ? 1 : 0 };
    if (global) {
      taxonomies[a.taxonomy] = a.terms.map((t) => ({ slug: t.slug, name: t.name }));
      globals.push({ attribute_name: a.taxonomy.replace(/^pa_/, ""), attribute_label: a.name, attribute_type: "select", attribute_orderby: "menu_order", attribute_public: 0 });
    }
  });

  const pathOf = (() => { try { return new URL(p.permalink).pathname; } catch (e) { return `/product/${slug}/`; } })();
  const resource = {
    schema_version: 1, git_id: gitId || `product-${slug}-migrated`, type: "product", slug,
    public_url: `{{SITE_URL}}${pathOf}`, title: p.name, status: "publish", publication_approved: true,
    excerpt: cleanHtml(p.short_description), menu_order: 0,
    ...(Object.keys(taxonomies).length ? { taxonomies } : {}),
    ...(images.length ? { featured_image: `media:${images[0].ref}` } : {}),
    content: cleanHtml(p.description), builder: "classic",
  };
  const meta = {
    _regular_price: regular || price, _price: price, _stock_status: p.is_in_stock ? "instock" : "outofstock",
    ...(sale ? { _sale_price: sale } : {}), ...(p.sku ? { _sku: String(p.sku) } : {}),
    ...(images.length > 1 ? { _product_image_gallery: images.slice(1).map((im) => `media:${im.ref}`) } : {}),
    ...(Object.keys(attrMeta).length ? { _product_attributes: attrMeta } : {}),
  };
  for (const k of Object.keys(meta)) if (meta[k] === "") delete meta[k];
  // Sorted, as ProductConfig::exportMeta writes it, so a later export from the beta site diffs clean.
  const product = { schema_version: 1, provider: "woocommerce",
    meta: Object.fromEntries(Object.keys(meta).sort().map((k) => [k, meta[k]])), product_type: productType };
  if (!p.is_in_stock) warnings.push("out of stock on the live site");
  return { ok: true, slug, warnings, resource, product, images, globals,
    row: { ...row, price, regularPrice: regular, salePrice: sale, inStock: p.is_in_stock, categories: p.categories.map((c) => c.name) } };
}

// ---------------------------------------------------------------- writing ---

const writeJson = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v, null, 4) + "\n"); };

/** Default encoder: WebP under ~300 KB with sharp; null without it (the original bytes are kept). */
async function webp(buf) {
  let sharp; try { sharp = require("sharp"); } catch (e) { return null; }
  let out = null;
  for (const q of [82, 70, 60]) {
    out = await sharp(buf).rotate().resize({ width: 1600, withoutEnlargement: true }).webp({ quality: q }).toBuffer().catch(() => null);
    if (out && out.length <= 300 * 1024) break;
  }
  return out ? { buf: out } : null;
}

/**
 * Convert every product and write the GitOps files under outDir (resources/products, resources/media,
 * resources/product-attributes.json). An image that cannot be fetched is left out — no featured image or a
 * shorter gallery, never a ref to a file that is not in the commit (the plugin's Validator rejects that).
 * @returns {Promise<{rows: object[], converted: number, skipped: object[], images: {found, written, failed: string[]}, changed: string[]}>}
 */
async function writeProducts(products, { outDir, existingGitIds = {}, fetchImpl = fetch, encode = webp, images: withImages = true, log = () => {} }) {
  const res = path.join(outDir, "resources");
  const out = { rows: [], converted: 0, skipped: [], images: { found: 0, written: 0, failed: [] }, changed: [] };
  const globals = new Map();
  const seen = new Set();
  for (const p of products) {
    const c = convert(p);
    if (c.ok && existingGitIds[c.slug]) c.resource.git_id = existingGitIds[c.slug];
    if (c.ok && seen.has(c.slug)) { c.ok = false; c.reason = "same slug as another product"; }
    if (!c.ok) { out.skipped.push({ slug: c.slug, name: p.name, reason: c.reason }); out.rows.push({ ...c.row, ok: false, problems: [c.reason] }); continue; }
    seen.add(c.slug);
    out.images.found += c.images.length;
    const kept = [];
    for (const im of withImages ? c.images : []) {
      let buf = null, ext = (im.src.split(/[?#]/)[0].match(/\.(jpe?g|png|gif|webp|avif)$/i) || [])[1] || "jpg";
      try {
        const r = await fetchImpl(im.src, { redirect: "follow", signal: AbortSignal.timeout(30000), headers: { "User-Agent": UA } });
        if (r.ok) buf = Buffer.from(await r.arrayBuffer()); else { try { await r.body?.cancel(); } catch (_) { /* drained */ } }
      } catch (e) { buf = null; }
      if (!buf || !buf.length) { out.images.failed.push(im.src); continue; }
      const w = await encode(buf).catch(() => null);
      if (w && w.buf && w.buf.length) { buf = w.buf; ext = "webp"; }
      const file = `${im.ref}.${ext.toLowerCase().replace("jpeg", "jpg")}`;
      fs.mkdirSync(path.join(res, "media"), { recursive: true });
      fs.writeFileSync(path.join(res, "media", file), buf);
      writeJson(path.join(res, "media", `${im.ref}.json`), { ref: im.ref, file, alt: im.alt, caption: "" });
      out.changed.push(`resources/media/${file}`, `resources/media/${im.ref}.json`);
      kept.push(im.ref);
      out.images.written++;
    }
    if (withImages) {
      // Refs only for images that made it into resources/media.
      if (!kept.includes(c.images[0] && c.images[0].ref)) delete c.resource.featured_image;
      const gal = (c.product.meta._product_image_gallery || []).filter((r) => kept.includes(r.slice(6)));
      if (gal.length) c.product.meta._product_image_gallery = gal; else delete c.product.meta._product_image_gallery;
      if (kept.length < c.images.length) c.warnings.push(`${c.images.length - kept.length} image(s) could not be fetched`);
      // The first fetched image is the featured one when the first failed.
      if (!c.resource.featured_image && kept.length) {
        c.resource.featured_image = `media:${kept[0]}`;
        const g = (c.product.meta._product_image_gallery || []).filter((r) => r !== `media:${kept[0]}`);
        if (g.length) c.product.meta._product_image_gallery = g; else delete c.product.meta._product_image_gallery;
      }
    }
    const dir = path.join(res, "products", c.slug);
    writeJson(path.join(dir, "resource.json"), c.resource);
    writeJson(path.join(dir, "product.json"), c.product);
    out.changed.push(`resources/products/${c.slug}/resource.json`, `resources/products/${c.slug}/product.json`);
    for (const g of c.globals) globals.set(g.attribute_name, g);
    out.converted++;
    out.rows.push({ ...c.row, ok: true, warnings: c.warnings, imagesWritten: withImages ? kept.length : null });
    log(`converted ${out.converted}: ${c.slug}`);
  }
  if (globals.size) {
    writeJson(path.join(res, "product-attributes.json"), { schema_version: 1, attributes: [...globals.values()].sort((a, b) => a.attribute_name.localeCompare(b.attribute_name)) });
    out.changed.push("resources/product-attributes.json");
  }
  return out;
}

/** git_ids of products already in a repo, by slug, so a re-run updates them instead of adding a second copy. */
function existingGitIds(repoDir) {
  const dir = path.join(repoDir, "resources", "products"), out = {};
  if (!fs.existsSync(dir)) return out;
  for (const d of fs.readdirSync(dir)) {
    try { const r = JSON.parse(fs.readFileSync(path.join(dir, d, "resource.json"), "utf8")); if (r.git_id) out[r.slug || d] = r.git_id; } catch (e) { /* not a resource */ }
  }
  return out;
}

module.exports = { readProducts, readStoreApi, fromStore, fromJsonLd, productSitemapUrls, convert, writeProducts, existingGitIds,
  money, sanitiseHtml, cleanHtml, slugify, fetchText, CORE_TYPES };
