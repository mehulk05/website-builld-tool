// Menu links to pages the site does not have.
//
// The core build wires the reference's nav to EVERY service in the onboarding answers before those pages
// exist (they are built 10, then 6 at a time), and the service-page header copies that nav. Aesthetics
// Montecito (12 Oct 2026): the header linked 25 services, 16 had pages, 17 links were 404s on the beta site.
// This runs on the compiled push: a link to a page that is neither in the repository nor in this push
// loses its menu item (the <li> around it), and a dead link anywhere else keeps its text without the link.
// The next push that builds the page links it again (the header is re-wired from the answers each time).
"use strict";

// "/iv-vitamin-therapy/", "{{SITE_URL}}/iv-vitamin-therapy/", "iv-vitamin-therapy.html" → "iv-vitamin-therapy".
// "/" and "{{SITE_URL}}/" → "" (the home page). Anything else (external, #anchor, mailto:, files) → null.
function internalSlug(href) {
  const h = String(href || "").trim();
  let m = h.match(/^(?:\{\{SITE_URL\}\})?\/([a-z0-9][a-z0-9-]*)\/?(?:[?#].*)?$/i);
  if (m) return m[1].toLowerCase();
  if (/^(?:\{\{SITE_URL\}\})?\/?(?:[?#].*)?$/.test(h) && !h.startsWith("#") && !h.startsWith("?")) return "";
  m = h.match(/^\.?\/?([a-z0-9][a-z0-9-]*)\.html(?:[?#].*)?$/i);
  if (m) return m[1].toLowerCase() === "index" ? "" : m[1].toLowerCase();
  return null;
}

const ANCHOR = /<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi;

/**
 * @param {string} html
 * @param {(slug: string) => boolean} has  true when the site has (or will have) that page
 * @returns {{ html: string, removed: string[] }}  removed: the dead slugs it dropped, in order
 */
function pruneHtml(html, has) {
  const removed = [];
  const dead = (href) => {
    const s = internalSlug(href);
    return s !== null && s !== "" && !has(s) ? s : null;
  };
  // Innermost list items first: a menu entry whose links all go nowhere is removed whole.
  let out = String(html).replace(/<li\b[^>]*>((?:(?!<\/?li\b)[\s\S])*?)<\/li>/gi, (li, inner) => {
    const hrefs = [...inner.matchAll(ANCHOR)].map((m) => m[2]);
    if (!hrefs.length) return li;
    const deadOnes = hrefs.map(dead);
    if (deadOnes.every(Boolean)) {
      removed.push(...deadOnes);
      return "";
    }
    return li;
  });
  // A dead link outside a list (a card, a sentence): keep the words, drop the link.
  out = out.replace(ANCHOR, (a, q, href, text) => {
    const s = dead(href);
    if (!s) return a;
    removed.push(s);
    return text;
  });
  return { html: out, removed };
}

/**
 * Every string inside a compiled Elementor document, pruned, and every native widget link ({ link: { url } } on an
 * image box, icon box, button) to a missing page pointed at `fallbackUrl` instead — removing a card would break its
 * grid, and the card still names a treatment the clinic offers. No fallback: the link is emptied.
 * Returns the dead slugs it dropped.
 */
function pruneDoc(doc, has, fallbackUrl = "") {
  const removed = [];
  const visit = (n) => {
    if (Array.isArray(n)) { n.forEach((x, i) => { if (typeof x === "string") { const r = pruneHtml(x, has); n[i] = r.html; removed.push(...r.removed); } else visit(x); }); return; }
    if (!n || typeof n !== "object") return;
    if (typeof n.url === "string") {
      const s = internalSlug(n.url);
      if (s && !has(s)) { n.url = fallbackUrl; removed.push(s); }
    }
    for (const [k, v] of Object.entries(n)) {
      if (k === "url") continue;
      if (typeof v === "string") {
        if (!/href/i.test(v)) continue;
        const r = pruneHtml(v, has);
        if (r.removed.length) { n[k] = r.html; removed.push(...r.removed); }
      } else visit(v);
    }
  };
  visit(doc);
  return removed;
}

/** resources/menus.json items pointing at missing pages, removed; their children move up to the parent. */
function pruneMenus(menusDoc, has) {
  const removed = [];
  for (const menu of (menusDoc && menusDoc.menus) || []) {
    const items = menu.items || [];
    const drop = new Map();
    for (const it of items) {
      const s = internalSlug(it.url);
      if (s && !has(s)) drop.set(it.source_id, it.parent_source_id);
    }
    if (!drop.size) continue;
    const up = (pid) => { while (drop.has(pid)) pid = drop.get(pid); return pid; };
    menu.items = items.filter((it) => !drop.has(it.source_id)).map((it) => ({ ...it, parent_source_id: up(it.parent_source_id) }));
    for (const it of items) if (drop.has(it.source_id)) removed.push(internalSlug(it.url));
  }
  return removed;
}

/**
 * Prunes a compiled push in place: pages, templates and menus.
 * @param {Map<string,string>} files  repo path → content (the compiled push)
 * @param {(slug: string) => boolean} has
 * @param {{ fallbackUrl?: string, reportOnly?: boolean }} [opts]  where a widget link to a missing page goes
 *   (default: /services/ when it exists); reportOnly lists the dead targets and changes nothing
 * @returns {{ removed: string[], files: string[] }}  unique dead slugs, and the files that changed
 */
function pruneDeadLinks(files, has, opts = {}) {
  // The push keeps every link (header, footer, cards): the missing pages get built from page coverage.
  if (opts.reportOnly) return { removed: pruneDeadLinks(new Map(files), has, { ...opts, reportOnly: false }).removed, files: [] };
  const fallbackUrl = opts.fallbackUrl !== undefined ? opts.fallbackUrl : (has("services") ? "/services/" : "");
  const removed = [], changed = [];
  for (const [rel, content] of [...files]) {
    if (/^resources\/(pages|templates)\/[^/]+\/elementor\.json$/.test(rel)) {
      let doc;
      try { doc = JSON.parse(content); } catch { continue; }
      const r = pruneDoc(doc, has, fallbackUrl);
      if (r.length) { files.set(rel, JSON.stringify(doc, null, 4)); removed.push(...r); changed.push(rel); }
    } else if (rel === "resources/menus.json") {
      let doc;
      try { doc = JSON.parse(content); } catch { continue; }
      const r = pruneMenus(doc, has);
      if (r.length) { files.set(rel, JSON.stringify(doc, null, 4) + "\n"); removed.push(...r); changed.push(rel); }
    }
  }
  return { removed: [...new Set(removed)], files: changed };
}

module.exports = { internalSlug, pruneHtml, pruneDoc, pruneMenus, pruneDeadLinks };
