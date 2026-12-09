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
//   - permalinks.json: Permalink Manager URI services/<slug> (WP Portfolio's own is /portfolio/<slug>/);
//   - links in documents: /<slug>/ → /services/<slug>/ (or the existing item's public_url).
const PORTFOLIO_TYPE = "astra-portfolio";
const PORTFOLIO_DIR = "astra-portfolios";
const PORTFOLIO_ITEM = { schema_version: 1, provider: "wp-portfolio", meta: { "astra-portfolio-type": "page" } };
const SERVICES_BASE = "services";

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
  // Where a new item is reachable today: /services/<slug>/ once the site applies permalinks.json, else WP
  // Portfolio's own base (opts.linkBase, e.g. "portfolio"; "" = items at /<slug>/). See decidePortfolio().
  const linkBase = opts.linkBase === undefined ? SERVICES_BASE : String(opts.linkBase);
  const addr = (slug) => `{{SITE_URL}}/${linkBase ? linkBase + "/" : ""}${slug}/`;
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
        r.public_url = had.public_url || addr(slug);
        body = JSON.stringify(r, null, 4);
      }
      files.delete(rel);
      files.set(to, body);
    }
    files.set(`resources/${PORTFOLIO_DIR}/${slug}/portfolio-item.json`, JSON.stringify(PORTFOLIO_ITEM, null, 4));
    urlFor.set(slug, had.public_url || addr(slug));
    moved.push(slug);
  }
  if (!moved.length) return { moved, kept };

  // Address: WP Portfolio puts items at /portfolio/<slug>/; the site shows them at /services/<slug>/ through
  // Permalink Manager (Moon Medical Aesthetics, 23 Nov 2026), and Permalink Manager sends /portfolio/… there.
  // resources/permalinks.json keys a custom URI by "post:<git_id>"; the deploy merges it, so an item that
  // already has one keeps it. g99-control (PermalinkOverridesConfig::resolveKeys) only accepts "post:" or
  // "term:" keys: a bare git_id fails verification and rolls the whole deploy back (mcptest1, 7 Dec 2026).
  const perma = opts.permalinks && typeof opts.permalinks === "object" ? JSON.parse(JSON.stringify(opts.permalinks)) : {};
  perma.uris = perma.uris && typeof perma.uris === "object" ? perma.uris : {};
  let permaChanged = false;
  for (const slug of moved) {
    const gid = JSON.parse(files.get(`resources/${PORTFOLIO_DIR}/${slug}/resource.json`)).git_id;
    const key = `post:${gid}`;
    // A bare key an earlier build wrote: move its URI to the key the plugin reads.
    if (Object.prototype.hasOwnProperty.call(perma.uris, gid)) {
      if (!perma.uris[key]) perma.uris[key] = perma.uris[gid];
      delete perma.uris[gid];
      permaChanged = true;
    }
    if (!perma.uris[key]) { perma.uris[key] = `${SERVICES_BASE}/${slug}`; permaChanged = true; }
  }
  if (permaChanged) files.set("resources/permalinks.json", JSON.stringify(perma, null, 4) + "\n");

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
  // Links to /<slug>/ go to the item's address.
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

// ── Fallback: is the site ready for Portfolio items right now? ─────────────────────────────────────────────
// Moving service pages to a post type the site does not have would lose them, so the move happens only when
// the site answers for astra-portfolio. Otherwise they stay Pages, as before this change, with a warning.
// The site's g99-control may lag the repo's (mcptest3, 23 Nov 2026: site 1.10.0, repo 1.12.6, so
// permalinks.json was not applied): links then use the item's real address, not /services/.

const cmpVer = (a, b) => { const x = String(a || "").split(".").map(Number), y = String(b || "").split(".").map(Number); for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };

/**
 * What the live site says: { active: true|false|null, base: "portfolio"|""|null, sitePlugin: "1.10.0"|null }.
 * null = could not tell (site down, blocked).
 */
async function probePortfolio(origin, fetchFn = fetch) {
  const o = String(origin || "").replace(/\/+$/, "");
  const out = { active: null, base: null, sitePlugin: null };
  if (!o) return out;
  const get = async (p) => { try { return await fetchFn(o + p, { signal: AbortSignal.timeout(20000) }); } catch (e) { return null; } };
  const t = await get("/wp-json/wp/v2/types/astra-portfolio");
  if (t && t.status === 200) out.active = true; else if (t && t.status === 404) out.active = false;
  if (out.active) {
    const r = await get("/wp-json/wp/v2/astra-portfolio?per_page=1&_fields=link");
    try {
      const link = ((await r.json())[0] || {}).link;
      if (link) { const parts = new URL(link).pathname.split("/").filter(Boolean); out.base = parts.length > 1 ? parts[0] : ""; }
    } catch (e) { /* no items yet */ }
  }
  const s = await get(`/wp-json/g99-control/v1/deployment-status?commit=${"0".repeat(40)}`);
  try { out.sitePlugin = (await s.json()).plugin_version || null; } catch (e) { /* older plugin */ }
  return out;
}

/**
 * @param probe        probePortfolio() result
 * @param extState     "active"|"inactive"|"missing"|"unknown" from the repo's extensions.json
 * @param repoPlugin   g99-control version in the repo (before this push patches it)
 * @param pmState      Permalink Manager from extensions.json: "active"|"inactive"|"missing"|"unknown"
 * @returns {{ move: boolean, linkBase: string, warning: string }}
 */
function decidePortfolio(probe, extState, repoPlugin, pmState = "unknown") {
  const p = probe || {};
  const active = p.active === true || (p.active === null && extState === "active");
  if (!active) {
    const why = p.active === false ? "WP Portfolio is not active on the site"
      : extState === "missing" ? "WP Portfolio is not installed" : "the site could not be asked whether WP Portfolio is active";
    return { move: false, linkBase: "", warning: `Service pages kept as Pages: ${why}. They move to WP Portfolio on a later build once it is active.` };
  }
  const base = p.base == null ? "portfolio" : p.base;
  // The site's items already live at /services/ (Moon: Permalink Manager set by hand): nothing to warn about.
  if (base === SERVICES_BASE) return { move: true, linkBase: base, warning: "" };
  // /services/<slug>/ needs BOTH a g99-control that applies resources/permalinks.json AND Permalink Manager
  // active to hold the URI. Without either, WordPress serves /portfolio/<slug>/ and a /services/ link only
  // works through a 301 (visitwellness, aestiquemedispa, 24 Nov 2026) — so link the real address.
  const upToDate = p.sitePlugin && repoPlugin && cmpVer(p.sitePlugin, repoPlugin) >= 0;
  const pmActive = pmState === "active";
  if (upToDate && pmActive) return { move: true, linkBase: SERVICES_BASE, warning: "" };
  const at = `/${base ? base + "/" : ""}<slug>/`;
  const why = !pmActive
    ? `Permalink Manager is ${pmState === "inactive" ? "not active" : pmState === "missing" ? "not installed" : "not known to be active"} on the site`
    : `the site runs g99-control ${p.sitePlugin || "(unknown)"}, the repo ${repoPlugin || "(unknown)"}`;
  return { move: true, linkBase: base,
    warning: `Service pages are WP Portfolio items at ${at}: ${why}, so /services/<slug>/ (resources/permalinks.json) applies once that is fixed.` };
}

// ------------------------------------------------------------------------------------------------------------
// Which pages of a design ship are services (Twin Cities Periodontics, Dec 2026: the design ship sent no list, so
// gum-disease-treatment went to Pages). A page is a service when the design or the client says so:
//   - the menu lists it under a Services / Treatments / Conditions item;
//   - its breadcrumb has that step after Home ("Home / Services / Gum Disease", or "Home / Services");
//   - the live page it replaces is at /services/... (or /treatments/, /conditions/, /procedures/);
//   - else, a page that is not a general page and that the menu does not list at its top level (a design upload is
//     Home, About, Contact and a service page: Montecito's morpheus8 page has no breadcrumb and no menu entry).
// The services overview page itself ("Our Services") never is.
const NOT_A_SERVICE = new Set(["new-patients", "patient-forms", "forms", "financing", "insurance", "pricing", "membership", "memberships",
  "promotions", "events", "locations", "location", "our-doctors", "doctors", "providers", "meet-the-team", "staff", "referrals", "refer-a-patient",
  "pay-online", "payment", "payments", "office-tour", "brand-guide", "thank-you", "landing"]);
const SERVICE_WORD = /^(our\s+)?(services?|treatments?|procedures?|conditions?(\s+we\s+treat)?|what\s+we\s+treat|therapies|specialt(y|ies))$/i;
const SERVICE_PATH = /^\/?(services?|treatments?|procedures?|conditions?)\/[^/]+/i;
const lastSegment = (href) => { try { return new URL(String(href || ""), "https://x.invalid/").pathname.replace(/\/+$/, "").split("/").pop().replace(/\.html?$/i, ""); } catch (e) { return ""; } };
function breadcrumbSteps(html) {
  const $ = require("cheerio").load(String(html || ""));
  const el = $("nav[aria-label*=readcrumb], [class*=breadcrumb], [class*=crumbs], [class=crumb]").first();
  if (!el.length) return [];
  return el.find("a, span, li").toArray().filter((x) => !$(x).children("a, span, li").length && $(x).attr("aria-hidden") !== "true")
    .map((x) => $(x).text().replace(/\s+/g, " ").trim()).filter((t) => t && !/^[/›»>|·-]$/.test(t));
}
/**
 * @param {{pages:{slug:string, wpSlug?:string}[], menu?:object[], htmlOf?:(pg)=>string, livePathOf?:(pg)=>string}} o
 * @returns {{slugs:string[], why:Object<string,string>}} the service pages, by the slug the push files them under
 *   (wpSlug, else slug), and what said so for each
 */
function serviceSlugs({ pages = [], menu = [], htmlOf = () => "", livePathOf = () => "" } = {}) {
  const underServices = new Set();
  const topLevel = new Set((menu || []).map((it) => lastSegment(it.href || it.url)).filter(Boolean));
  (function visit(items, under) {
    for (const it of items || []) {
      if (under) underServices.add(lastSegment(it.href || it.url));
      visit(it.children, under || SERVICE_WORD.test(String(it.label || it.title || "").trim()));
    }
  })(menu, false);
  const slugs = [], why = {};
  for (const pg of pages) {
    const slug = pg.wpSlug || pg.slug;
    if ([slug, pg.slug].some((x) => GENERAL.has(x) || NOT_A_SERVICE.has(x)) || /^our-(services|treatments)$/.test(slug)) continue;
    const html = String(htmlOf(pg) || "");
    const h1 = ((html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (SERVICE_WORD.test(h1)) continue;
    const steps = breadcrumbSteps(html);
    const crumb = /^home$/i.test(steps[0] || "") && steps.slice(1).some((t) => SERVICE_WORD.test(t));
    const reason = underServices.has(pg.slug) || underServices.has(slug) ? "under Services in the menu"
      : crumb ? `breadcrumb "${steps.join(" / ")}"`
      : SERVICE_PATH.test(String(livePathOf(pg) || "")) ? `live page ${livePathOf(pg)}`
      : !topLevel.has(pg.slug) && !topLevel.has(slug) ? "not a general page and not in the top menu" : "";
    if (reason) { slugs.push(slug); why[slug] = reason; }
  }
  return { slugs, why };
}

/**
 * The old Page of each service moved to WP Portfolio stays in the repo as a draft: WordPress unpublishes it (a 404 on
 * the beta, restorable in wp-admin) instead of keeping it live beside the Portfolio item. Only a page the site already
 * had is touched; one the repo never held has nothing to retire.
 * @param {Map<string,string>} files   the push's resources, changed in place
 * @param {string[]} moved             slugs moved to Portfolio
 * @param {Object<string,{resource:object, doc:string}>} old  the repo's page resource.json and elementor.json by slug
 * @returns {string[]} the slugs unpublished
 */
function retireOldPages(files, moved, old) {
  const out = [];
  for (const s of moved || []) {
    const o = (old || {})[s];
    if (!o || !o.resource) continue;
    const dir = `resources/pages/${s}`;
    files.set(`${dir}/resource.json`, JSON.stringify({ ...o.resource, status: "draft", publication_approved: false }, null, 4));
    if (o.doc) files.set(`${dir}/elementor.json`, o.doc);
    out.push(s);
  }
  return out;
}

/**
 * The moved services whose old Page still answers on the site (an earlier push removed its folder, so this one could
 * not unpublish it). A redirect or a 404 is fine; a 200 is a second, old copy of the service live beside the item.
 * @param {string[]} slugs  moved services this push did not retire
 * @param {string} siteUrl
 * @param {(url:string, init:object)=>Promise<{status:number}>} [fetchFn]
 * @returns {Promise<string[]>}
 */
async function oldPagesStillLive(slugs, siteUrl, fetchFn = (u, i) => fetch(u, i)) {
  const base = String(siteUrl || "").replace(/\/+$/, "");
  if (!base || !(slugs || []).length) return [];
  const out = [];
  for (const s of slugs) {
    try {
      const r = await fetchFn(`${base}/${s}/`, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(10000) });
      if (r && r.status === 200) out.push(s);
    } catch (e) { /* unreachable: not reported as live */ }
  }
  return out;
}
const describeLeftLive = (slugs) => `Old Page(s) still live beside the Portfolio item: ${slugs.map((s) => `/${s}/`).join(", ")} — `
  + "an earlier push removed the folder, so this push could not unpublish it. Set it to Draft in wp-admin (Pages).";

module.exports = { oldPagesStillLive, describeLeftLive, retireOldPages, serviceSlugs, breadcrumbSteps, moveServicesToPortfolio, probePortfolio, decidePortfolio, GENERAL, PORTFOLIO_TYPE, PORTFOLIO_DIR, PORTFOLIO_ITEM };
