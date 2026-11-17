// The client's live site decides two things on a restyle ship (Mehul, 2026-10-20): the header menu is the
// live site's menu with its real URLs (a page the beta does not have yet keeps its URL and 404s until it is
// built — never "#"), and a page that replaces a live page lives at that page's URL, so nothing changes at
// launch. Embodied's beta had /services/, /contact/, /sex-therapy/ (therapist training) and
// /couples-counseling/ (the master class) where the live site has /our-services, /contact-us,
// /therapist-training and /embodied-intimacy-master-class.
//
// Which live page a beta page replaces: the menu label that IS its title, else the live page whose words
// are clearly the closest (TF-IDF cosine ≥ 0.6, at least 1.4× the next): names alone are ambiguous ("Somatic-
// Concentric Sex Therapy Training" names both "Concentric Sex Therapy" and "Therapist Training").
"use strict";
const SP = require("../site-plan");
const DA = require("../design-agent");

const UA = { "User-Agent": "Mozilla/5.0 G99Bot" };
const norm = (s) => String(s || "").toLowerCase().replace(/&amp;|&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const toks = (html) => DA.wordsOf(DA.bodyOf(html)).map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, "")).filter((w) => w.length > 3);

async function fetchText(url, ms = 20000) {
  const r = await fetch(url, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

/**
 * The live site's header menu and the text of every page it links to (one level of paths, at most 40).
 * @returns {Promise<{origin:string, menu:object[], pages:{path:string,label:string,tokens:string[]}[]}|null>}
 */
/** A page's own SEO: its <title> and meta description, entities decoded. A redesign keeps them (Embodied
 *  2026-10-21: every page shipped NUVO Aesthetics Clinic's title and description). */
function pageSeo(html) {
  const dec = (t) => String(t || "").replace(/&amp;|&#0?38;/g, "&").replace(/&#0?39;|&rsquo;|&#8217;/g, "'").replace(/&quot;|&#8220;|&#8221;/g, '"')
    .replace(/&#8211;|&ndash;/g, "–").replace(/&#8212;|&mdash;/g, "—").replace(/&#124;/g, "|").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  const title = dec((String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
  const tag = String(html).match(/<meta\b[^>]*name=["']description["'][^>]*>/i) || String(html).match(/<meta\b[^>]*property=["']og:description["'][^>]*>/i);
  const description = tag ? dec((tag[0].match(/content=["']([^"']*)["']/i) || [])[1]) : "";
  return { title, description };
}

async function readLiveSite(liveUrl) {
  let origin; try { origin = new URL(/^https?:/i.test(liveUrl) ? liveUrl : "https://" + liveUrl).origin; } catch (e) { return null; }
  const home = await fetchText(origin + "/");
  const menu = SP.parseMenu(home, "header");
  const links = homeLinks(home, origin);
  const homeSeo = pageSeo(home);
  // The business's phone: the number the live home page shows most (lib/gitops/sitePhone.js).
  const PH = require("./sitePhone");
  const phone = PH.mainPhone([home.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")]);
  // Every number the home page shows: a design's phone that the real site shows is the business's (phone rule).
  const phones = PH.visiblePhones(home);
  if (!menu.length) return { origin, menu, pages: [], links, homeSeo, phone, phones };
  const seen = new Map();
  (function walk(items) { for (const it of items || []) { const h = SP.splitHref(it.href, origin); if (h.path && h.path !== "/" && !seen.has(h.path)) seen.set(h.path, it.label); walk(it.children); } })(menu);
  const pages = [];
  for (const [p, label] of [...seen].slice(0, 40)) {
    try { const html = await fetchText(origin + p); pages.push({ path: p, label, tokens: toks(html), seo: pageSeo(html) }); } catch (e) { pages.push({ path: p, label, tokens: [], error: String(e.message).slice(0, 60) }); }
  }
  return { origin, menu, pages, links, homeSeo, phone, phones };
}

/** Every labelled link to a page of the live site on its home page (menu, footer, cards): {label, path}. */
function homeLinks(html, origin) {
  const out = [], seen = new Set();
  for (const m of String(html).matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]{0,300}?)<\/a>/gi)) {
    const label = m[2].replace(/<[^>]+>/g, " ").replace(/&amp;|&#0?38;/g, "&").replace(/&#0?39;|&rsquo;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
    const h = SP.splitHref(m[1], origin);
    if (!label || !h.path || h.anchor) continue;
    const key = label.toLowerCase() + "|" + h.path;
    if (!seen.has(key)) { seen.add(key); out.push({ label, path: h.path }); }
  }
  return out;
}

function tfidf(docs) {
  const df = new Map();
  for (const d of docs) for (const w of new Set(d)) df.set(w, (df.get(w) || 0) + 1);
  const n = docs.length;
  return (t) => {
    const tf = new Map(); for (const w of t) tf.set(w, (tf.get(w) || 0) + 1);
    const v = new Map(); for (const [w, c] of tf) v.set(w, c * (Math.log((n + 1) / ((df.get(w) || 0) + 1)) + 1));
    return v;
  };
}
const cosine = (a, b) => { let d = 0, na = 0, nb = 0; for (const [k, x] of a) { na += x * x; if (b.has(k)) d += x * b.get(k); } for (const x of b.values()) nb += x * x; return na && nb ? d / Math.sqrt(na * nb) : 0; };

/**
 * Which live URL each beta page takes over. Only one-level live paths (/our-services/), each claimed once.
 * @param {{slug:string, title:string, html:string}[]} pages   the ship's pages (home and internal ones are skipped)
 * @param {{pages:object[]}} live                               readLiveSite()
 * @returns {{map: Object<string,{path:string,slug:string,label:string,how:string}>, notes:string[]}}
 */
function mapPagesToLive(pages, live, { skip = ["home", "brand-guide"] } = {}) {
  const map = {}, notes = [];
  const cands = ((live && live.pages) || []).filter((p) => /^\/[^/]+\/$/.test(p.path));
  if (!cands.length) return { map, notes };
  const claimed = new Set();
  // keepsMeaning: the page IS that live page by name (or URL), so its old links follow it. Matched by content
  // alone it is not (TED put another design into the slug): old links keep their meaning (restylePrep.linkMap).
  const take = (pg, c, how) => { map[pg.slug] = { path: c.path, slug: c.path.replace(/\//g, ""), label: c.label, how, keepsMeaning: !/^content/.test(how) }; claimed.add(c.path); };
  const todo = pages.filter((p) => !skip.includes(p.slug));
  // 1. The page's own URL already is a live one, or its title is a live menu label.
  for (const pg of todo) {
    const same = cands.find((c) => c.path === `/${pg.slug}/` && !claimed.has(c.path));
    if (same) { take(pg, same, "same URL"); continue; }
    const t = norm(pg.title);
    const byLabel = cands.filter((c) => !claimed.has(c.path) && norm(c.label) === t);
    if (byLabel.length === 1) take(pg, byLabel[0], `title "${pg.title}"`);
  }
  // 2. The rest by content, best scores first, each live page once.
  const vec = tfidf(cands.map((c) => c.tokens));
  const lv = cands.map((c) => ({ c, v: vec(c.tokens) }));
  const scored = todo.filter((pg) => !map[pg.slug]).map((pg) => {
    const v = vec(toks(pg.html));
    return { pg, s: lv.map((x) => ({ c: x.c, s: cosine(v, x.v) })).sort((a, b) => b.s - a.s) };
  });
  for (;;) {
    let best = null;
    for (const x of scored) {
      if (map[x.pg.slug] || x.done) continue;
      const free = x.s.filter((y) => !claimed.has(y.c.path));
      if (!free.length) continue;
      if (!best || free[0].s > best.free[0].s) best = { x, free };
    }
    if (!best) break;
    const [a, b] = best.free;
    if (a.s >= 0.6 && (!b || a.s >= 1.4 * b.s)) take(best.x.pg, a.c, `content ${a.s.toFixed(2)} vs ${b ? b.s.toFixed(2) : "-"}`);
    else { best.x.done = true; notes.push(`${best.x.pg.slug}: no clear live page (closest ${a.c.path} ${a.s.toFixed(2)}${b ? `, then ${b.c.path} ${b.s.toFixed(2)}` : ""}) — keeps /${best.x.pg.slug}/`); }
  }
  for (const [slug, m] of Object.entries(map)) if (`/${slug}/` !== m.path) notes.unshift(`${slug} → ${m.path} (${m.how})`);
  return { map, notes };
}

/**
 * The beta's header menu: the live menu, every link at its own URL on the beta (one-level paths, nested ones
 * and anchors kept as they are), external links unchanged. An item the live site gives no link stays unlinked.
 * @returns {{label:string, href:string|null, children:object[]}[]}  for lib/oneshot/chrome.js menusDoc
 */
function betaMenu(live) {
  const origin = live && live.origin;
  const mapItem = (it) => {
    const h = SP.splitHref(it.href, origin);
    const href = h.external || (h.path ? h.path + (h.anchor ? "#" + h.anchor : "") : null);
    return { label: it.label, href, children: (it.children || []).map(mapItem) };
  };
  return ((live && live.menu) || []).map(mapItem);
}

module.exports = { pageSeo, readLiveSite, mapPagesToLive, betaMenu, homeLinks, tfidf, cosine };
