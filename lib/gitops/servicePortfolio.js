// Service pages are WP Portfolio items, not WordPress pages (Yashwant, 23 Nov 2026): treatment, condition
// and concern pages, and any other page with service content, go to the Portfolio post type
// (astra-portfolio); Home, About, Contact and the other general pages stay Pages.
//
// The build makes every page the way it always has (resources/pages/<slug>/), so the site standard,
// chrome, links and checks all see one kind of page. This runs last, on the push's file map, and moves
// the service pages to resources/astra-portfolios/<slug>/:
//   - resource.json: type "astra-portfolio", a git_id of its own (a page's git_id names a page);
//   - portfolio-item.json: the item is a "single page" item in WP Portfolio, not a website preview;
//   - menus.json: items pointing at the page now point at the portfolio item (WordPress builds the URL);
//   - links in documents: to the item's address when the repo already shows it (public_url of an existing
//     item); otherwise /<slug>/ stays, and WordPress sends it to the only post with that slug.
const PORTFOLIO_TYPE = "astra-portfolio";
const PORTFOLIO_DIR = "astra-portfolios";
const PORTFOLIO_ITEM = { schema_version: 1, provider: "wp-portfolio", meta: { "astra-portfolio-type": "page" } };

// General pages: never a service, whatever list a caller sends.
const GENERAL = new Set(["home", "services", "about", "about-us", "team", "our-team", "contact", "contact-us", "blog", "faq", "faqs",
  "gallery", "before-after", "reviews", "testimonials", "specials", "careers", "privacy-policy", "terms", "terms-and-conditions",
  "accessibility", "sitemap", "book", "book-now", "shop", "cart", "checkout", "my-account", "g99-media", "branding", "seo"]);

const gitIdFor = (slug) => `${PORTFOLIO_TYPE}-${slug}-g99gen`;

/**
 * @param {Map<string,string>} files   the push (repo-relative path → content), changed in place
 * @param {Iterable<string>} slugs     the build's service page slugs
 * @param {{ existing?: (slug) => ({git_id?, public_url?}|null) }} opts  the repo's current portfolio item, if any
 * @returns {{ moved: string[], kept: string[] }}  kept = asked for but general or not in this push
 */
function moveServicesToPortfolio(files, slugs, opts = {}) {
  const existing = opts.existing || (() => null);
  const moved = [], kept = [], urlFor = new Map();
  for (const slug of new Set(slugs || [])) {
    const from = `resources/pages/${slug}/`;
    if (GENERAL.has(slug) || !files.has(`${from}resource.json`)) { kept.push(slug); continue; }
    const had = existing(slug) || {};
    for (const rel of [...files.keys()].filter((k) => k.startsWith(from))) {
      const to = `resources/${PORTFOLIO_DIR}/${slug}/${rel.slice(from.length)}`;
      let body = files.get(rel);
      if (rel === `${from}resource.json`) {
        const r = JSON.parse(body);
        r.type = PORTFOLIO_TYPE;
        r.git_id = had.git_id || gitIdFor(slug);
        if (had.public_url) r.public_url = had.public_url; else delete r.public_url;
        body = JSON.stringify(r, null, 4);
      }
      files.delete(rel);
      files.set(to, body);
    }
    files.set(`resources/${PORTFOLIO_DIR}/${slug}/portfolio-item.json`, JSON.stringify(PORTFOLIO_ITEM, null, 4));
    if (had.public_url) urlFor.set(slug, had.public_url);
    moved.push(slug);
  }
  if (!moved.length) return { moved, kept };

  const movedSet = new Set(moved);
  // Menus: the item, not a page that no longer exists.
  if (files.has("resources/menus.json")) {
    const doc = JSON.parse(files.get("resources/menus.json"));
    let n = 0;
    for (const mn of doc.menus || []) for (const it of mn.items || []) {
      if (it && it.type === "post_type" && it.object === "page" && movedSet.has(it.object_slug)) {
        const gid = JSON.parse(files.get(`resources/${PORTFOLIO_DIR}/${it.object_slug}/resource.json`)).git_id;
        Object.assign(it, { object: PORTFOLIO_TYPE, object_git_id: gid });
        n++;
      }
    }
    if (n) files.set("resources/menus.json", JSON.stringify(doc, null, 4) + "\n");
  }
  // Links: only where the item's real address is known.
  if (urlFor.size) {
    const re = /(["'(])((?:\{\{SITE_URL\}\})?\/([a-z0-9-]+)\/?)(#[^"')\s]*)?(?=["')])/g;
    for (const rel of [...files.keys()].filter((k) => /^resources\/[^/]+\/[^/]+\/elementor\.json$/.test(k))) {
      const body = files.get(rel);
      const next = body.replace(re, (m, q, url, slug, hash) => (urlFor.has(slug) ? `${q}${urlFor.get(slug)}${hash || ""}` : m));
      if (next !== body) files.set(rel, next);
    }
  }
  return { moved, kept };
}

module.exports = { moveServicesToPortfolio, GENERAL, PORTFOLIO_TYPE, PORTFOLIO_DIR, PORTFOLIO_ITEM };
