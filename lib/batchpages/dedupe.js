"use strict";
/**
 * One page per treatment. A batch page for a treatment the site already has REPLACES that page on its own slug
 * (same git_id → WordPress updates the same post, same URL); any other page for the same treatment is a
 * duplicate and goes to draft (the site plugin never deletes from Git — README "Deletions" — so draft is how a
 * page leaves the site, and it can be restored); the menu keeps exactly one item per treatment, pointing at the
 * kept slug.
 *
 * Why: aiviaesthetics (2026-12-01) had /hydrafacial/ and /hydrafacial-in-agoura-hills-ca/, and both
 * /rejuran-healer-in-agoura-hills/ and /rejuran-healer-in-agoura-hills-ca/ listed on /services/. Mehul: "If somebody
 * added a Botox page already and you are adding a new Botox page, it should replace the existing Botox page …
 * when we click on Botox it should take the proper Botox page."
 */
const fs = require("fs");
const path = require("path");

const STOP = new Set(["and", "the", "a", "an", "of", "for", "with", "treatment", "treatments", "near", "me"]);

/** The words that only say where: "in", the clinic's city and state ("Agoura Hills, CA" → agoura, hills, ca). */
function placeWords(location) {
  const w = String(location || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
  return new Set(["in", ...w]);
}

/**
 * What a page is about, without where or trademark marks: "HydraFacial® in Agoura Hills, CA", "hydrafacial",
 * "hydrafacial-in-agoura-hills-ca" → "hydrafacial". Strict on purpose: "Facials" and "AIVI Deep Cleansing Facials"
 * are different pages, so words are never dropped beyond place words and fillers.
 */
function treatmentKey(s, place) {
  const words = String(s || "").toLowerCase().replace(/[®™©]/g, "").replace(/\(.*?\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
  // Place words are cut only from the tail ("… in Agoura Hills CA"), never from the middle of a name.
  let end = words.length;
  while (end > 1 && place.has(words[end - 1])) end--;
  return words.slice(0, end).filter((w) => !STOP.has(w)).join(" ");
}

/**
 * A site's treatment pages: WordPress pages (resources/pages, /<slug>/) and Astra portfolio items
 * (resources/astra-portfolios, /portfolio/<slug>/ — aivi's older service pages are these, and /botox-dysport/
 * redirects to /portfolio/botox-dysport/). Both are Elementor documents the deploy updates in place.
 * @returns [{slug, dir, kind, url, title, status, gitId}]  kind = the resources/ folder; url = path on the site
 */
const KINDS = [["pages", (s) => `/${s}/`], ["astra-portfolios", (s) => `/portfolio/${s}/`]];
function readPages(repoDir) {
  const out = [];
  for (const [kind, urlOf] of KINDS) {
    const dir = path.join(repoDir, "resources", kind);
    let names = [];
    try { names = fs.readdirSync(dir); } catch (e) { continue; }
    for (const slugDir of names) {
      try {
        const r = JSON.parse(fs.readFileSync(path.join(dir, slugDir, "resource.json"), "utf8"));
        const slug = r.slug || slugDir;
        const pub = String(r.public_url || "").replace("{{SITE_URL}}", "");
        out.push({ slug, dir: slugDir, kind, url: /^\/[a-z0-9/-]+\/$/i.test(pub) ? pub : urlOf(slug), title: r.title || "", status: r.status || "", gitId: r.git_id || "" });
      } catch (e) { /* not a page folder */ }
    }
  }
  return out;
}

const hasPlace = (slug, place) => String(slug).split("-").some((w) => place.has(w) && w !== "in") || /-in-/.test(slug);

/**
 * Where each batch page goes, and which existing pages it makes duplicates.
 * @param {Array} pages  readPages()
 * @param {Array} targets [{slug, title}]
 * @param {string} location "Agoura Hills, CA"
 * @param {string[]} protect slugs never touched (home, services, contact…, the template)
 * @returns {{plan: [{target, slug, replaces, drafts: string[]}], notes: string[]}}
 *   slug: where the new page is written; replaces: the existing page folder it overwrites (or null)
 */
function planTargets(pages, targets, location, protect = [], prefer = []) {
  const place = placeWords(location);
  const keep = new Set(protect);
  const notes = [];
  const used = new Set();
  const plan = [];
  for (const t of targets) {
    // t.fresh (TED New service pages): a page a person asked for at this address. It is always a new page there,
    // never a replacement of a same-treatment page; the address must be free.
    if (t.fresh) {
      if (pages.some((p) => p.slug === t.slug)) throw new Error(`/${t.slug}/ is already a page on this site`);
      if (used.has(`/${t.slug}/`)) { notes.push(`"${t.title}": /${t.slug}/ is twice in this batch — skipped`); continue; }
      used.add(`/${t.slug}/`);
      plan.push({ target: t, slug: t.slug, url: `/${t.slug}/`, kind: "pages", replaces: null, drafts: [], draftItems: [] });
      continue;
    }
    const key = treatmentKey(t.title, place) || treatmentKey(t.slug, place);
    // t.like: the page TED's picker says this service is probably built as ("Hydrafacial MD" → /hydrafacial/): a
    // looser match than the treatment key, confirmed by a person ticking it, so that page is replaced too.
    const likeKey = t.like ? treatmentKey(t.like, place) : null;
    const same = pages.filter((p) => !keep.has(p.slug) && p.status !== "draft"
      && (treatmentKey(p.slug, place) === key || treatmentKey(p.title, place) === key || treatmentKey(p.slug, place) === treatmentKey(t.slug, place)
        || (t.like && (p.slug === t.like || treatmentKey(p.slug, place) === likeKey))));
    if (!same.length) { plan.push({ target: t, slug: t.slug, url: `/${t.slug}/`, kind: "pages", replaces: null, drafts: [], draftItems: [] }); continue; }
    const ranked = rank(same, place, prefer);
    const win = ranked[0];
    if (used.has(win.url)) { notes.push(`"${t.title}": same treatment as another page in this batch (${win.url}) — skipped`); continue; }
    used.add(win.url);
    const dups = ranked.slice(1);
    notes.push(`"${t.title}" replaces ${win.url} (same treatment)` + (dups.length ? `; duplicate(s) set to draft: ${dups.map((p) => p.url).join(", ")}` : ""));
    plan.push({ target: t, slug: win.slug, url: win.url, kind: win.kind, replaces: win.dir, drafts: dups.map((p) => p.slug), draftItems: dups });
  }
  return { plan, notes };
}

/**
 * Which existing page a treatment keeps. A WordPress page over a portfolio item (the page is the newer home);
 * then the page people already link to: its plain slug (/hydrafacial/) over a city-suffixed copy
 * (/hydrafacial-in-agoura-hills-ca/); then the shorter slug.
 */
function rank(same, place, prefer = []) {
  // A preferred page (the batch's template) always wins: it is replaced in place, never drafted.
  const pf = (p) => (prefer.includes(p.slug) ? 0 : 1);
  return [...same].sort((a, b) => (pf(a) - pf(b)) || ((a.kind === "pages" ? 0 : 1) - (b.kind === "pages" ? 0 : 1))
    || (hasPlace(a.slug, place) - hasPlace(b.slug, place)) || a.slug.length - b.slug.length || a.slug.localeCompare(b.slug));
}

/**
 * The main menu after the batch: one item per kept page (an existing item for the treatment is re-pointed, not
 * added again), and no item for a page that went to draft.
 * @param {object} doc menus.json
 * @param {Array} plan planTargets().plan with titles
 * @param {string} location
 * @returns {{doc, notes: string[]}}
 */
function renumber(menu) {
  const kids = new Map();
  menu.items.forEach((it, i) => { const k = Number(it.parent_source_id) || 0; if (!kids.has(k)) kids.set(k, []); kids.get(k).push({ it, i }); });
  let n = 0; const seen = new Set();
  const walk = (pid) => {
    for (const { it } of (kids.get(pid) || []).sort((x, y) => ((x.it.menu_order || 0) - (y.it.menu_order || 0)) || x.i - y.i)) {
      if (seen.has(it.source_id)) continue; seen.add(it.source_id);
      it.menu_order = ++n; walk(Number(it.source_id) || 0);
    }
  };
  walk(0);
  for (const it of menu.items) if (!seen.has(it.source_id)) it.menu_order = ++n; // orphans keep a place at the end
}

function fixMenu(doc, plan, location) {
  const { mainMenu } = require("../gitops/menu-add");
  const out = JSON.parse(JSON.stringify(doc || {}));
  const menu = mainMenu(out);
  const notes = [];
  if (!menu) return { doc: out, notes: ["not in the menu: this site has no shared menu"] };
  const place = placeWords(location);
  const slugOfUrl = (u) => (String(u || "").match(/\/([a-z0-9][a-z0-9-]*)\/?$/i) || [])[1] || "";
  const drafted = new Set(plan.flatMap((p) => p.drafts));
  const parent = menu.items.find((it) => !it.parent_source_id && /service|treatment|aesthetic/i.test(String(it.title || "")));
  let nextId = Math.max(0, ...menu.items.map((it) => Number(it.source_id) || 0));
  const startMax = nextId;
  // A menu item for a path (TED Import from content: ["Services", "Fillers"], ["Concerns", "Acne"]): found by title
  // (case and spacing ignored) under its parent, or added at the end of that parent as a plain heading item.
  const norm = (s) => String(s || "").toLowerCase().replace(/&amp;|&/g, "and").replace(/[^a-z0-9]+/g, " ").trim();
  const holder = (path) => {
    let at = null;
    for (let i = 0; i < path.length; i++) {
      const pid = at ? at.source_id : 0;
      const kids = menu.items.filter((it) => (Number(it.parent_source_id) || 0) === (Number(pid) || 0));
      let hit = kids.find((it) => norm(it.title) === norm(path[i]));
      if (!hit && i === 0 && /^services?$/i.test(String(path[0]).trim()) && parent) hit = parent;
      if (!hit) {
        const tpl = kids[kids.length - 1] || menu.items[0] || {};
        hit = { ...tpl, source_id: ++nextId, parent_source_id: pid, menu_order: Math.max(0, ...kids.map((s) => s.menu_order || 0)) + 1,
          title: String(path[i]).trim(), url: "#", type: "custom", object: "custom", object_git_id: null, object_slug: null };
        menu.items.push(hit);
        notes.push(`menu: added "${hit.title}"${at ? ` under "${at.title}"` : ""}`);
      }
      at = hit;
    }
    return at;
  };
  for (const p of plan) {
    const path = Array.isArray(p.target.menuPath) ? p.target.menuPath.filter((x) => String(x || "").trim()) : null;
    if (path && path.length) {
      // An imported page is a page of its own: only an item already linking this exact address is reused (a similar
      // treatment's item stays where it is and keeps its link).
      const title = p.target.menuTitle || p.target.title;
      const url = `{{SITE_URL}}${p.url || `/${p.slug}/`}`;
      const own = menu.items.find((it) => (slugOfUrl(it.url) || it.object_slug) === p.slug);
      if (own) { if (title && own.title !== title) own.title = title; continue; }
      const under = holder(path);
      const kids = menu.items.filter((it) => (Number(it.parent_source_id) || 0) === (Number(under.source_id) || 0));
      const tpl = kids[kids.length - 1] || under;
      menu.items.push({ ...tpl, source_id: ++nextId, parent_source_id: under.source_id, menu_order: Math.max(0, ...kids.map((s) => s.menu_order || 0)) + 1,
        title, url, type: "custom", object: "custom", object_git_id: null, object_slug: null });
      notes.push(`menu: added "${title}" under ${path.map((x) => `"${x}"`).join(" › ")}`);
      continue;
    }
    const key = treatmentKey(p.target.title, place);
    // Already linked — to the kept page, to a page that goes to draft, or by an item named for the same
    // treatment: the first such item is re-pointed in place (it keeps its spot in the menu), the rest go.
    const mine = menu.items.filter((it) => { const s = slugOfUrl(it.url) || it.object_slug;
      return s === p.slug || p.drafts.includes(s) || (key && treatmentKey(it.title, place) === key); });
    if (mine.length) {
      const [first, ...extra] = mine;
      if (String(first.url || "").replace("{{SITE_URL}}", "") !== p.url) { first.url = `{{SITE_URL}}${p.url}`; first.object_slug = null; first.object_git_id = null; first.type = "custom"; first.object = "custom"; notes.push(`menu: "${first.title}" now opens ${p.url}`); }
      if (p.target.title && first.title !== p.target.title) first.title = p.target.title;
      if (extra.length) { const ids = new Set(extra.map((x) => x.source_id)); menu.items = menu.items.filter((it) => !ids.has(it.source_id)); notes.push(`menu: removed ${extra.length} duplicate item(s) for "${first.title}"`); }
      continue;
    }
    const siblings = menu.items.filter((it) => (it.parent_source_id || null) === (parent ? parent.source_id : null));
    const tpl = siblings[siblings.length - 1] || menu.items[0] || {};
    menu.items.push({ ...tpl, source_id: ++nextId, parent_source_id: parent ? parent.source_id : 0, menu_order: Math.max(0, ...siblings.map((s) => s.menu_order || 0)) + 1,
      title: p.target.title, url: `{{SITE_URL}}${p.url || `/${p.slug}/`}`, type: "custom", object: "custom", object_git_id: null, object_slug: null });
    notes.push(`menu: added "${p.target.title}"${parent ? ` under "${parent.title}"` : ""}`);
  }
  // Exact duplicates anywhere in the menu (same address under the same parent — tedtest had /cherry/ twice) go, the
  // first one stays; an item with its own sub-items is never removed.
  const seen = new Set(), parents = new Set(menu.items.map((it) => it.parent_source_id).filter(Boolean));
  const dupIds = new Set();
  for (const it of menu.items) {
    const k = `${it.parent_source_id || 0}|${String(it.url || "").replace(/\/+$/, "")}`;
    if (!it.url || parents.has(it.source_id)) { seen.add(k); continue; }
    if (seen.has(k)) dupIds.add(it.source_id); else seen.add(k);
  }
  if (dupIds.size) { menu.items = menu.items.filter((it) => !dupIds.has(it.source_id)); notes.push(`menu: removed ${dupIds.size} duplicate item(s) (same link twice under the same parent)`); }
  // Anything still pointing at a page now in draft goes (a deploy trashes menu items it no longer finds — recoverable).
  const before = menu.items.length;
  menu.items = menu.items.filter((it) => !drafted.has(slugOfUrl(it.url)) && !drafted.has(it.object_slug));
  if (menu.items.length < before) notes.push(`menu: removed ${before - menu.items.length} item(s) for duplicate page(s) now in draft`);
  // menu_order is one position across the WHOLE menu in WordPress, not a place among siblings: an item numbered before
  // its parent loses its parent on deploy and shows at the top level (tedtest import, 2026-12-03). After adding items,
  // number the menu again in tree order: parents first, siblings in their old order, new items after old ones.
  const ord = new Map(menu.items.map((it) => [it.source_id, it.menu_order || 0]));
  const broken = menu.items.some((it) => it.parent_source_id && ord.has(it.parent_source_id) && ord.get(it.parent_source_id) >= (it.menu_order || 0));
  if (broken || menu.items.some((it) => it.source_id > startMax)) renumber(menu);
  return { doc: out, notes };
}

/**
 * Duplicates already on the site (outside any batch): every treatment with two or more published pages.
 * The plain slug is kept (/hydrafacial/); it takes the NEWEST page's content when that is a TED build
 * (git_id "…-g99gen": the copy the team approved), and the other pages go to draft.
 * @returns {[{slug, title, from: string|null, drafts: string[]}]} from = page folder whose content moves onto slug
 */
function siteDuplicates(pages, location, protect = []) {
  const place = placeWords(location);
  const keep = new Set(protect);
  const groups = new Map();
  for (const p of pages) {
    if (keep.has(p.slug) || p.status === "draft") continue;
    const k = treatmentKey(p.slug, place);
    if (!k) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  const out = [];
  for (const [, g] of groups) {
    if (g.length < 2) continue;
    const ranked = rank(g, place);
    const win = ranked[0];
    // The newer copy: a TED "Build a page" page, which is a WordPress page with a city-suffixed slug. Every
    // generated resource has a "…-g99gen" git_id (portfolio items too), so that is no signal.
    const ted = g.filter((p) => p !== win && p.kind === "pages" && hasPlace(p.slug, place));
    out.push({ slug: win.slug, url: win.url, kind: win.kind, dir: win.dir, title: (ted[0] || win).title, from: ted.length ? { kind: ted[0].kind, dir: ted[0].dir, slug: ted[0].slug } : null,
      drafts: ranked.slice(1).map((p) => p.slug), draftItems: ranked.slice(1) });
  }
  return out;
}

module.exports = { placeWords, treatmentKey, readPages, planTargets, fixMenu, siteDuplicates, rank, hasPlace };
