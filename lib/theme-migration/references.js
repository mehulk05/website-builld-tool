// What each migrated page copies its layout from, and what only lends it the brand.
//
// A migration may start with a `reference` (POST /api/theme/migrate body, or TED's read-back reply):
//   {
//     urls: ["/botox/", "https://beta.example.com/services/", { url: "/", role: "brand" }],
//     instructions: "free text for every page",
//     files: [{ name: "brief.pdf", contentType: "application/pdf", dataBase64: "…" }],
//     references: { "<slug>": { urls: [...same forms...], instructions: "for this page only" } }
//   }
// Roles: "layout" = copy its section structure (and its colours, type, branding); "brand" = only colours,
// typography, buttons, spacing feel, imagery treatment and branding, never its sections. Unset, a reference
// of the SAME page type as the page is its layout, any other type is brand only. Per page, the first layout
// reference wins; without one the page follows a new-design page of its own type, else the closest one (the
// services hub, else home) with the same role rule. The header and footer always come from the site's shared
// header/footer (the anchor's, replaced by the site-wide one at ship), never from a reference.
"use strict";

const MAX_FILES = 5;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_URLS = 10;
const MAX_TEXT = 4000;
const FILE_TYPES = /\.(html?|pdf|png|jpe?g|md|txt)$/i;
const bad = (msg) => Object.assign(new Error(`reference: ${msg}`), { status: 400 });

function normUrl(u) {
  const o = typeof u === "string" ? { url: u } : (u && typeof u === "object" ? u : null);
  if (!o || typeof o.url !== "string" || !o.url.trim()) throw bad("each url must be a string or { url, role }");
  const url = o.url.trim();
  if (!/^https?:\/\/[^\s/]+/i.test(url) && !/^\/(?!\/)[^\s]*$/.test(url)) throw bad(`"${url.slice(0, 80)}" is not an http(s) URL or a beta path like /botox/`);
  if (o.role !== undefined && o.role !== null && !["layout", "brand"].includes(o.role)) throw bad(`role must be "layout" or "brand", not "${o.role}"`);
  return { url, ...(o.role ? { role: o.role } : {}) };
}
function normUrls(list) {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) throw bad("urls must be an array");
  if (list.length > MAX_URLS) throw bad(`at most ${MAX_URLS} urls`);
  return list.map(normUrl);
}
function normText(t) {
  if (t === undefined || t === null) return "";
  if (typeof t !== "string") throw bad("instructions must be text");
  return t.trim().slice(0, MAX_TEXT);
}

/** Validate a reference; throws a 400 error on anything else. Null when there is nothing in it. */
function normalizeReference(ref) {
  if (ref === undefined || ref === null) return null;
  if (typeof ref !== "object" || Array.isArray(ref)) throw bad("must be an object");
  const files = ref.files === undefined || ref.files === null ? [] : ref.files;
  if (!Array.isArray(files)) throw bad("files must be an array");
  if (files.length > MAX_FILES) throw bad(`at most ${MAX_FILES} files`);
  const outFiles = files.map((f) => {
    if (!f || typeof f.name !== "string" || typeof f.dataBase64 !== "string") throw bad("each file needs name and dataBase64");
    const name = f.name.replace(/[\\/]/g, "_").replace(/[^\w.\- ]/g, "").trim().slice(0, 100);
    if (!FILE_TYPES.test(name)) throw bad(`${f.name}: only html, pdf, png, jpg, md or txt files`);
    const bytes = Buffer.from(f.dataBase64, "base64");
    if (!bytes.length) throw bad(`${f.name}: empty file`);
    if (bytes.length > MAX_FILE_BYTES) throw bad(`${f.name}: larger than ${MAX_FILE_BYTES / 1024 / 1024} MB`);
    return { name, contentType: String(f.contentType || "").slice(0, 100), dataBase64: f.dataBase64 };
  });
  const per = {};
  if (ref.references !== undefined && ref.references !== null) {
    if (typeof ref.references !== "object" || Array.isArray(ref.references)) throw bad("references must be an object keyed by page slug");
    for (const [slug, r] of Object.entries(ref.references)) {
      if (!/^[a-z0-9][a-z0-9-]*$/i.test(slug)) throw bad(`"${slug}" is not a page slug`);
      if (!r || typeof r !== "object") throw bad(`references.${slug} must be an object`);
      per[slug] = { urls: normUrls(r.urls), instructions: normText(r.instructions) };
    }
  }
  const out = { urls: normUrls(ref.urls), instructions: normText(ref.instructions), files: outFiles, references: per };
  return out.urls.length || out.instructions || out.files.length || Object.keys(per).length ? out : null;
}

/** Absolute URL for a reference (a beta path resolves against the beta URL). */
function resolveUrl(url, betaUrl) {
  if (/^https?:\/\//i.test(url)) return url;
  if (!betaUrl) throw new Error(`${url}: no beta URL to resolve it against`);
  return String(betaUrl).replace(/\/+$/, "") + url;
}

/** The page slug a URL points at on the beta ("home" for /), or null for another site. */
function slugOfUrl(url, betaUrl) {
  let p = url;
  if (/^https?:\/\//i.test(url)) {
    try {
      const u = new URL(url), b = betaUrl ? new URL(betaUrl) : null;
      if (!b || u.host.replace(/^www\./, "") !== b.host.replace(/^www\./, "")) return null;
      p = u.pathname;
    } catch (e) { return null; }
  }
  const parts = String(p).split(/[?#]/)[0].split("/").filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "home";
}

const SERVICE = /service|treatment|condition|therap|procedure/i;
// The scan's category alone is too coarse: Magnolia's Home and Blog are both "Pages", so Home gave Blog its
// layout (live plan, 9 Nov 2026). The page's own slug decides first: Home is its own kind, the other core
// pages theirs, a blog or news index its own; then service-like categories count as one; then the category.
function kindOf(slug, type) {
  const s = String(slug || "").toLowerCase();
  if (s === "home" || s === "") return "home";
  if (/^about(-us)?$/.test(s)) return "core:about";
  if (/^contact(-us)?$/.test(s)) return "core:contact";
  if (/^(our-team|team|meet-the-team)$/.test(s)) return "core:team";
  if (/^(blog|news|articles|resources|insights)$/.test(s)) return "blog";
  if (s === "services" || SERVICE.test(type || "")) return "service";
  return type ? "type:" + type : null; // a category never equals the slug kinds above
}
const sameType = (a, b) => { const x = kindOf(a.slug, a.type), y = kindOf(b.slug, b.type); return !!x && x === y; };

/**
 * Per page: its layout source and its brand-only sources.
 * @param {object} page {slug, pageType}
 * @param {object} ctx
 * @param {Array<{id, file, label, slug, type, role?, pages?:string[]}>} ctx.refs fetched team references (pages = only for these slugs)
 * @param {Array<{slug, type, file, from}>} ctx.defaults new-design pages (migration-built first, then the design's)
 * @param {string} ctx.anchor the chrome page (header/footer) — never a layout or brand reference by itself
 * @returns {{layout: object|null, brand: object[], line: string}}
 */
const W = require("./website");
function planPage(page, ctx) {
  const mine = (ctx.refs || []).filter((r) => !r.pages || r.pages.includes(page.slug));
  // Per-page references before the migration-wide ones.
  mine.sort((a, b) => (b.pages ? 1 : 0) - (a.pages ? 1 : 0));
  const me = { slug: page.slug, type: page.pageType };
  // Same kind only (site design v5, Mehul 26 Nov 2026: a Home page must never take a Service page's sections): a
  // layout reference forced by hand that is another kind of page is used for its colours and fonts only. An uploaded
  // file for this very page (own) is its design and is kept.
  const wrongKind = (r) => !r.own && !W.sameKind({ slug: r.slug || null, path: r.url || "", type: r.type || "" }, { slug: page.slug, type: page.pageType });
  const roleOf = (r) => (r.role === "layout" && wrongKind(r) ? "brand" : r.role) || (sameType(r, me) ? "layout" : "brand");
  // A reference that IS this page's new design (an uploaded services.html for /services/) is its layout; any other
  // reference with the page's own slug is the page as it is now, not a design to follow.
  let layout = mine.find((r) => roleOf(r) === "layout" && (r.slug !== page.slug || r.own)) || null;
  const brand = mine.filter((r) => r !== layout && (roleOf(r) === "brand" || layout)).map((r) => ({ ...r, role: "brand" }));
  if (!layout) {
    const defs = (ctx.defaults || []).filter((d) => d.slug !== page.slug);
    const same = defs.find((d) => sameType(d, me));
    const closest = same || defs.find((d) => d.slug === "services" || /service hub/i.test(d.type || "")) || defs.find((d) => d.slug === "home");
    if (closest && sameType(closest, me)) layout = { ...closest, role: "layout", label: closest.label || `/${closest.slug === "home" ? "" : closest.slug + "/"}` };
    else if (closest && !brand.some((b) => b.file === closest.file)) brand.push({ ...closest, role: "brand", label: closest.label || `/${closest.slug === "home" ? "" : closest.slug + "/"}` });
    if (layout) layout.why = "same type, new design";
  } else layout = { ...layout, role: "layout", why: layout.role ? "forced by hand" : "your reference" };
  for (const b of brand) b.why = mine.some((r) => r.id === b.id && r.role === "layout" && wrongKind(r)) ? "another kind of page: colours and fonts only" : b.from ? (sameType(b, me) ? "new design" : "different type: brand only") : (b.role === "brand" && (ctx.refs || []).some((r) => r.id === b.id && r.role) ? "forced by hand" : "your reference, different type");
  const brandTxt = brand.map((b) => `out/${b.file} (${b.label})`).join(", ");
  // A base page the team chose (their reference) is a TEMPLATE: every page built on it has its design, section by
  // section — "all the service pages with the same design" (Mehul, 12 Nov 2026). RESTYLE.md "Template mode".
  const template = !!layout && !layout.from;
  const line = `- ${page.slug} (${page.pageType}): ` + (template
    ? `TEMPLATE from out/${layout.file} (${layout.label}) — this page IS that page's design: its sections in its order, its banner (its background photo), its components, classes, CSS and animations, filled with this page's own words (RESTYLE.md "Template mode")`
    : layout ? `LAYOUT from out/${layout.file} (${layout.label}) — follow its sections, their order and structure` : "LAYOUT: keep this page's own sections and order")
    + (brand.length ? `; BRAND ONLY from ${brandTxt} — take its colours, fonts, buttons, spacing and imagery treatment; do not copy its sections` : "")
    + "; header and footer: the anchor's (the site's shared ones), never a reference's.";
  return { layout, brand, line, template };
}

/**
 * The team's references as plan entries (not fetched): global ones, then per-page ones for these slugs.
 * typeOf(slug) gives a beta page's type; a URL on another site has no type (brand only unless role says).
 */
function refsOf(reference, betaUrl, slugs, typeOf) {
  const out = [];
  if (!reference) return out;
  const add = (u, pages) => {
    const slug = slugOfUrl(u.url, betaUrl);
    const n = out.length + 1;
    out.push({ id: `ref-${n}`, file: `ref-${n}.html`, url: u.url, label: slug ? (slug === "home" ? "/" : u.url.replace(/^https?:[/][/][^/]+/i, "")) : u.url,
      slug, type: slug ? typeOf(slug) : null, ...(u.role ? { role: u.role } : {}), ...(pages ? { pages } : {}) });
  };
  for (const u of reference.urls || []) add(u, null);
  // An uploaded HTML file named after a page in the batch is that page's own approved design: its layout, for that
  // page only. Magnolia, migration 6 (12 Nov 2026): services.html was uploaded for /services/, sat in ref/ as a
  // file nobody planned with, and the page was rebuilt on Integrative Medicine's layout.
  for (const f of reference.files || []) {
    const m = String((f && f.name) || "").match(/^(?:.*[\\/])?([a-z0-9][a-z0-9-]*)\.html?$/i);
    const slug = m && (m[1].toLowerCase() === "index" ? "home" : m[1].toLowerCase());
    if (!slug || !slugs.includes(slug)) continue;
    out.push({ id: `file-${slug}`, file: `ref-file-${slug}.html`, label: `ref/${f.name} (this page's approved design)`, slug,
      type: typeOf(slug), role: "layout", pages: [slug], own: true, dataBase64: f.dataBase64 });
  }
  for (const [slug, r] of Object.entries(reference.references || {})) if (slugs.includes(slug)) for (const u of r.urls || []) add(u, [slug]);
  return out;
}

/**
 * A reference page as Claude must see it: the rendered HTML with the page's own stylesheets put inline. A
 * WordPress page's design lives in its CSS files (Elementor's post-<id>.css with the page's custom CSS, the kit,
 * the theme), not in the HTML: Magnolia's /services/ HTML alone has none of its 18 KB of page CSS, so Claude saw
 * class names without their look and copied the home page instead (12 Nov 2026). Same-site stylesheets only,
 * up to `maxBytes` in all; a stylesheet that cannot be read stays a <link>.
 */
async function styledHtml(html, pageUrl, fetchText, { maxBytes = 900000 } = {}) {
  let out = String(html || ""), total = 0;
  let origin = "";
  try { origin = new URL(pageUrl).origin; } catch (e) { return out; }
  const links = [...out.matchAll(/<link\b[^>]*rel=["']?stylesheet["']?[^>]*>/gi)];
  for (const m of links) {
    const href = (m[0].match(/href=["']([^"']+)["']/i) || [])[1];
    if (!href) continue;
    let abs;
    try { abs = new URL(href.replace(/&#038;|&amp;/g, "&"), pageUrl).href; } catch (e) { continue; }
    if (!abs.startsWith(origin)) continue;
    let css = "";
    try { css = String((await fetchText(abs)) || ""); } catch (e) { css = ""; }
    if (!css || total + css.length > maxBytes) continue;
    total += css.length;
    // Relative url(...) in the CSS resolve against the stylesheet, not the page.
    css = css.replace(/url\(\s*(['"]?)(?!data:|https?:|\/\/)([^'")]+)\1\s*\)/gi, (x, q, u) => { try { return `url(${q}${new URL(u, abs).href}${q})`; } catch (e) { return x; } });
    out = out.replace(m[0], `<style data-from="${abs.replace(/"/g, "")}">\n${css}\n</style>`);
  }
  return out;
}

module.exports = { refsOf, normalizeReference, resolveUrl, slugOfUrl, planPage, sameType, styledHtml, MAX_FILES, MAX_FILE_BYTES };
