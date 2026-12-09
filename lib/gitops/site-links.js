"use strict";
// Links in a push that point at pages the build tool does not see as pages (Magnolia Home ship, 18 Nov 2026).
//
// The approved design linked the client's LIVE site (https://www.magnoliafammed.com/family-medicine, /about-us,
// /testimonials). On the beta those pages are WP Portfolio items under /portfolio/…, and About is /about/. The
// tool knew only pages and posts, so it made 7 placeholder pages, pointed the header, footer and Home at them, and
// left two footer links on the client's live site. Before placeholders are made, each such link is resolved:
//   1. a link to the client's live site becomes the same path on the beta;
//   2. a slug the beta has as another content type (portfolio item, …) → that item's address;
//   3. one page or item whose title is the link's words ("About Us" → /about/);
//   4. where the beta's own WordPress sends the address, when it lands on a page there (/hrt/ → /portfolio/
//      hormone-replacement-therapy/). Nothing is guessed: no match, or two, and the link is left for the
//      placeholder step as before.

const fs = require("fs");
const path = require("path");
const { internalSlug } = require("./dead-links");

const SITE = "{{SITE_URL}}";
const NOT_A_PAGE = new Set(["", "blog", "wp-admin", "wp-login", "feed", "category", "tag", "author", "search", "cart", "checkout", "my-account"]);
const SKIP_DIRS = new Set(["pages", "posts", "templates", "media", "elementor", "products", "cpt"]);
const words = (s) => String(s || "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#8217;|’/g, "'").toLowerCase()
  .replace(/^\s*(our|the)\s+/, "").replace(/[^a-z0-9]+/g, " ").trim();
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return null; } };
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ""); } catch (e) { return ""; } };

/**
 * Every link in the push's menus and documents: fn(url, label) returns a new url, or undefined to keep it.
 * bindOf(url): a menu item for that url points at the post itself (type, git_id) instead of a typed URL.
 */
function eachLink(files, fn, { bindOf = () => null } = {}) {
  let changed = 0;
  if (files.has("resources/menus.json")) {
    const doc = JSON.parse(files.get("resources/menus.json"));
    let n = 0;
    for (const mn of doc.menus || []) for (const it of mn.items || []) {
      const to = fn(it.url, it.title);
      if (to !== undefined && to !== it.url) {
        Object.assign(it, { url: to, ...(bindOf(to) || { type: "custom", object: "custom", object_git_id: null, object_slug: null }) }); n++;
      }
    }
    if (n) { files.set("resources/menus.json", JSON.stringify(doc, null, 4) + "\n"); changed += n; }
  }
  for (const rel of [...files.keys()].filter((k) => /^resources\/(?:pages|templates)\/[^/]+\/elementor\.json$/.test(k))) {
    const doc = JSON.parse(files.get(rel));
    let n = 0;
    const visit = (el) => {
      if (!el || typeof el !== "object") return;
      const s = el.settings || {};
      const label = s.text || s.title || s.button_text || "";
      if (s.link && typeof s.link.url === "string") { const to = fn(s.link.url, label); if (to !== undefined && to !== s.link.url) { s.link.url = to; n++; } }
      for (const row of s.icon_list || []) if (row.link && typeof row.link.url === "string") {
        const to = fn(row.link.url, row.text); if (to !== undefined && to !== row.link.url) { row.link.url = to; n++; }
      }
      for (const k of ["editor", "title", "html"]) if (typeof s[k] === "string" && s[k].includes("href")) {
        s[k] = s[k].replace(/(<a\b[^>]*?\bhref\s*=\s*)(["'])(.*?)\2([^>]*>)([\s\S]*?)<\/a>/gi, (m, a, q, href, b, inner) => {
          const to = fn(href, inner); if (to === undefined || to === href) return m; n++; return `${a}${q}${to}${q}${b}${inner}</a>`;
        });
      }
      for (const c of el.elements || []) visit(c);
    };
    for (const e of doc.elements || []) visit(e);
    if (n) { files.set(rel, JSON.stringify(doc, null, 4)); changed += n; }
  }
  return changed;
}

/** "https://www.client.com/about-us" → "{{SITE_URL}}/about-us/" when it is the client's live site; else undefined. */
function liveToBeta(url, liveOrigin) {
  const h = hostOf(liveOrigin);
  if (!h || !/^https?:\/\//i.test(String(url || "")) || hostOf(url) !== h) return undefined;
  const u = new URL(url);
  const p = u.pathname.replace(/\/+$/, "");
  return `${SITE}${p ? p + "/" : "/"}${u.hash || ""}`;
}

/** The site's pages and posts (slug → {title}), and its other content (portfolio items, …: slug → {title, url}). */
function knownItems(files, repoDir) {
  const pages = new Map(), others = new Map();
  const add = (dir, slug, r) => {
    if (!r) return;
    // A placeholder page an earlier build made is a page the site has (its real page replaces it at the same slug).
    if (dir === "pages" || dir === "posts") { if (r.status !== "draft") pages.set(slug, { title: r.title || slug }); }
    else if (!SKIP_DIRS.has(dir) && r.public_url && r.status !== "draft") others.set(slug, { title: r.title || slug, url: r.public_url, type: r.type || null, git_id: r.git_id || null, slug });
  };
  let dirs = []; try { dirs = fs.readdirSync(path.join(repoDir, "resources"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch (e) { /* none */ }
  for (const dir of dirs) {
    let slugs = []; try { slugs = fs.readdirSync(path.join(repoDir, "resources", dir)); } catch (e) { continue; }
    for (const slug of slugs) {
      const rel = `resources/${dir}/${slug}/resource.json`;
      add(dir, slug, files.has(rel) ? JSON.parse(files.get(rel)) : readJson(path.join(repoDir, rel)));
    }
  }
  for (const k of files.keys()) { const m = k.match(/^resources\/([^/]+)\/([^/]+)\/resource\.json$/); if (m && !pages.has(m[2]) && !others.has(m[2])) add(m[1], m[2], JSON.parse(files.get(k))); }
  return { pages, others };
}

/** Rules 2 and 3: the address for a slug the site has no page for, or null. */
function resolveSlug(slug, label, known) {
  const o = known.others.get(slug);
  if (o) return o.url;
  const w = words(label);
  if (!w) return null;
  const hits = [...[...known.pages].map(([s, x]) => ({ title: x.title, url: `${SITE}/${s}/` })), ...[...known.others.values()]].filter((x) => words(x.title) === w);
  return hits.length === 1 ? hits[0].url : null;
}

/** Slugs in the push (after live-site links become beta links) that the site has no page for. */
function unknownSlugs(files, repoDir, { liveOrigin = null } = {}) {
  const known = knownItems(files, repoDir), out = new Set(), placed = new Set();
  // On a copy: nothing is changed here. A slug any of its links places (the footer's "About Us") is placed for all.
  eachLink(new Map(files), (url, label) => {
    const s = internalSlug(liveToBeta(url, liveOrigin) || url);
    if (s === null || NOT_A_PAGE.has(s) || known.pages.has(s)) return undefined;
    if (resolveSlug(s, label, known)) placed.add(s); else out.add(s);
    return undefined;
  });
  return [...out].filter((s) => !placed.has(s));
}

/**
 * Rule 4: where the beta's WordPress redirects each slug, when that is a page on the same site (status 200).
 * @returns {Promise<Map<string,string>>} slug → "{{SITE_URL}}/path/"
 */
async function probeRedirects(slugs, siteUrl, { fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  const out = new Map();
  const base = String(siteUrl || "").replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base)) return out;
  const origin = new URL(base).origin;
  await Promise.all(slugs.map(async (slug) => {
    try {
      const r = await fetchImpl(`${base}/${slug}/`, { redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
      try { await r.body?.cancel(); } catch (_) { /* drained */ }
      if (![301, 302, 307, 308].includes(r.status)) return;
      const to = new URL(r.headers.get("location") || "", base + "/");
      if (to.origin !== origin) return;
      const p = to.pathname.replace(/\/+$/, "");
      if (!p || p === `/${slug}`) return;
      const ok = await fetchImpl(to.href, { redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
      try { await ok.body?.cancel(); } catch (_) { /* drained */ }
      if (ok.status === 200) out.set(slug, `${SITE}${p}/`);
    } catch (e) { /* the site did not answer: the link stays for the placeholder step */ }
  }));
  return out;
}

/**
 * Rewrite the push's links (rules 1-4). Returns notes for the ship.
 * @param {Map<string,string>} files
 * @param {string} repoDir
 * @param {{liveOrigin?: string|null, redirects?: Map<string,string>}} o
 */
function fixLinks(files, repoDir, { liveOrigin = null, redirects = new Map() } = {}) {
  const known = knownItems(files, repoDir);
  const live = [], resolved = new Map();
  const missing = (u) => { const s = internalSlug(u); return s !== null && !NOT_A_PAGE.has(s) && !known.pages.has(s) ? s : null; };
  // First every link's own match, then one address per slug for all its links: the footer's "About Us" names the
  // About page, and the header's "About" to the same /about-us/ goes there too.
  eachLink(new Map(files), (url, label) => {
    const s = missing(liveToBeta(url, liveOrigin) || url);
    if (s && !resolved.has(s)) { const to = resolveSlug(s, label, known) || redirects.get(s); if (to) resolved.set(s, to); }
    return undefined;
  });
  // A menu item to a Portfolio item (or other post type) points at the item, not its typed URL: WordPress writes the
  // address. Twin Cities Periodontics, 9 Dec 2026: "Dental Implants" went to /portfolio/dental-implants/, the address
  // an earlier build expected, and only worked through a redirect to /astra-portfolio/dental-implants/.
  const bind = new Map([...known.others.values()].filter((o) => o.type && o.git_id)
    .map((o) => [o.url, { type: "post_type", object: o.type, object_git_id: o.git_id, object_slug: o.slug }]));
  eachLink(files, (url) => {
    let u = url;
    const b = liveToBeta(url, liveOrigin);
    if (b) { u = b; live.push(String(url)); }
    const s = missing(u);
    if (s && resolved.has(s)) return resolved.get(s);
    return u === url ? undefined : u;
  }, { bindOf: (url) => bind.get(url) || null });
  const notes = [];
  if (live.length) notes.push(`${live.length} link(s) to the client's live site now point at this site`);
  if (resolved.size) notes.push(`links to pages this site has under another address: ${[...resolved].map(([s, to]) => `/${s}/ → ${to.replace(SITE, "")}`).join(", ")}`);
  return notes;
}

/**
 * The slugs whose page folder the repository had and no longer has: a page someone removed on purpose (trashed in
 * wp-admin; the admin sync then deletes its folder). A link to one gets no placeholder page: the dead-link fixes take
 * the menu item off and send a button to Contact. Twin Cities Periodontics, 9 Dec 2026: /referring-doctors/ and
 * /referral-forms/, trashed in wp-admin that morning, came back published as empty "coming soon" pages.
 * Asks GitHub for the folder's last commit on the deploy branch (the push's clone is shallow, it has no history).
 * @param {string} repo  "owner/name"
 * @param {string} branch
 * @param {string[]} slugs  pages the push's links need and the repository does not have
 * @param {{token?:string, fetchImpl?:Function}} [o]
 * @returns {Promise<string[]>}
 */
async function removedPages(repo, branch, slugs, { token = null, fetchImpl = fetch } = {}) {
  if (!repo || !(slugs || []).length) return [];
  const H = { Accept: "application/vnd.github+json", "User-Agent": "G99BuildTool", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const out = [];
  await Promise.all(slugs.map(async (s) => {
    try {
      const u = `https://api.github.com/repos/${repo}/commits?sha=${encodeURIComponent(branch || "main")}&path=${encodeURIComponent(`resources/pages/${s}`)}&per_page=1`;
      const r = await fetchImpl(u, { headers: H, signal: AbortSignal.timeout(15000) });
      if (r.ok && (await r.json()).length) out.push(s);
    } catch (e) { /* GitHub not reachable: the page is made as before */ }
  }));
  return out.sort();
}

module.exports = { eachLink, liveToBeta, knownItems, resolveSlug, unknownSlugs, probeRedirects, fixLinks, removedPages };
