"use strict";
// A new page must be reachable: linked from the site menu and listed on the treatments page.
//
// Elevate (2026-10-29): Sculptra & Radiesse and Xtresse & Nutrafol went live with nothing linking to them.
// The site has no WordPress menu (menus.json is empty): every page carries its own header as an html widget
// (<nav>…</nav>), so menu-add.js had nothing to add to, and the ship sends only the new page. The new pages'
// own headers were a nav-menu widget pointing at menu 9001, which does not exist, so they showed no menu.
//
// This works on the repo's resources/ (what is live), never on the stored generated HTML: re-shipping whole
// pages would erase the edits made since (Elevate's Zionsville→Carmel fixes on home, about, injectables…).
// Existing elements are never changed; links and cards are only added.

const fs = require("fs");
const path = require("path");

const esc = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, (c) => "\\" + c);
const html = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const slugify = (t) => String(t || "").toLowerCase().replace(/&/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const hrefRe = (slug) => new RegExp(`href=(["'])(?:https?://[^"']*|\\{\\{SITE_URL\\}\\})?/${esc(slug)}/?\\1`, "i");

function walk(nodes, fn, parent = null) {
  for (let i = 0; i < (nodes || []).length; i++) {
    const n = nodes[i];
    fn(n, nodes, i, parent);
    walk(n.elements, fn, n);
  }
}

/** Write a page back in the file's own style (a WordPress export escapes non-ASCII as \uXXXX), so the commit shows only what changed. */
function save(file, doc) {
  let before = "";
  try { before = fs.readFileSync(file, "utf8"); } catch (e) { /* new file */ }
  let out = JSON.stringify(doc, null, 4);
  if (/\\u[0-9a-f]{4}/.test(before)) out = out.replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  fs.writeFileSync(file, out + (before && !/\n$/.test(before) ? "" : "\n"));
}

function readPages(resources) {
  const dir = path.join(resources, "pages");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((s) => fs.existsSync(path.join(dir, s, "elementor.json"))).map((slug) => {
    const file = path.join(dir, slug, "elementor.json");
    return { slug, file, doc: JSON.parse(fs.readFileSync(file, "utf8")) };
  });
}

const navWidgets = (doc) => {
  const out = [];
  walk(doc.elements, (n) => { if (n.widgetType === "html" && /<nav\b/i.test(String((n.settings || {}).html || ""))) out.push(n); });
  return out;
};

/**
 * Add `<li><a href="/slug/">Title</a></li>` after the menu item of `anchor` (every occurrence: desktop and
 * mobile menus), copying that item's own markup. Returns the new html, or null when the anchor is not there.
 */
function insertAfter(navHtml, anchor, slug, title) {
  const li = new RegExp(`<li\\b[^>]*>\\s*<a\\b[^>]*href=(["'])/${esc(anchor)}/?\\1[^>]*>[\\s\\S]*?</a>\\s*</li>`, "gi");
  let hit = false;
  const out = navHtml.replace(li, (m, q) => {
    hit = true;
    const copy = m.replace(new RegExp(`href=${q}/${esc(anchor)}/?${q}`, "i"), `href=${q}/${slug}/${q}`)
      .replace(/(<a\b[^>]*>)[\s\S]*?(<\/a>)/i, `$1${html(title)}$2`);
    return m + copy;
  });
  return hit ? out : null;
}

/** The page a menu item named `label` links to ("Injectables" → injectables), by its text first, then by its name as a slug. */
function parentSlug(label, navHtml) {
  const want = String(label || "").trim().toLowerCase();
  if (!want) return "";
  for (const m of String(navHtml).matchAll(/<a\b[^>]*href=["']\/([a-z0-9-]+)\/?["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    if (decode(m[2].replace(/<[^>]+>/g, "")).trim().toLowerCase() === want) return m[1];
  }
  return slugify(label);
}

const decode = (t) => String(t).replace(/&amp;/g, "&").replace(/&#0?39;|&rsquo;|&#8217;/g, "'").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');

/** Where a new page goes in a menu: after the menu item the person chose, else after the link Claude put before it, else last under Treatments/Services. */
function anchorsFor(a, navHtml) {
  const list = [];
  if (a.parent) list.push(parentSlug(a.parent, navHtml));
  if (a.after) list.push(String(a.after).replace(/^\/+|\/+$/g, "").replace(/\.html$/, ""));
  // The last page link inside the dropdown of the item that points at /services/ or /treatments/.
  const drop = navHtml.match(/<li\b[^>]*>\s*<a\b[^>]*href=["']\/(?:services|treatments)\/?["'][^>]*>[\s\S]*?<\/li>\s*<\/ul>/i);
  if (drop) {
    const hrefs = [...drop[0].matchAll(/href=["']\/([a-z0-9-]+)\/?["']/gi)].map((m) => m[1]).filter((s) => !/^(services|treatments)$/.test(s));
    if (hrefs.length) list.push(hrefs[hrefs.length - 1]);
  }
  return list.filter(Boolean);
}

/**
 * @param {string} resources  the repo's resources/ dir
 * @param {{slug: string, title: string, after?: string, parent?: string}[]} add
 * @returns {{changed: string[], notes: string[], linked: Record<string, number>}}
 */
function linkInPageMenus(resources, add) {
  const pages = readPages(resources);
  const menus = (() => { try { return JSON.parse(fs.readFileSync(path.join(resources, "menus.json"), "utf8")).menus || []; } catch (e) { return []; } })();
  const changed = new Set();
  const linked = {};
  const notes = [];
  for (const a of add || []) {
    const slug = String(a.slug || "").replace(/^\/+|\/+$/g, "");
    if (!slug) continue;
    linked[slug] = 0;
    let missedParent = "";
    for (const p of pages) {
      for (const w of navWidgets(p.doc)) {
        const h = String(w.settings.html);
        if (hrefRe(slug).test(h)) { linked[slug]++; continue; }
        // Only a menu that lists treatment pages gets the link; a bare "Treatments → /services/" item has nowhere to put it.
        const at = anchorsFor(a, h).find((x) => insertAfter(h, x, slug, a.title));
        if (!at) continue;
        if (a.parent && at !== parentSlug(a.parent, h)) missedParent = at;
        w.settings.html = insertAfter(h, at, slug, a.title || slug);
        linked[slug]++;
        changed.add(p.slug);
      }
    }
    // The menu item the person chose is not in the menu (typed by hand, or renamed since): say where the page went.
    if (missedParent) notes.push(`/${slug}/: "${a.parent}" is not in the site menu — placed after /${missedParent}/ instead`);
  }
  // A nav-menu widget naming a menu the site does not have renders nothing: give it the site's menu. Prefer
  // one that carries its own <style> (the home page's may rely on CSS only the home page has).
  const navs = pages.flatMap((p) => navWidgets(p.doc).map((w) => ({ p, w })));
  const pickNav = navs.find((x) => /<style\b/i.test(x.w.settings.html) && x.p.slug === "home")
    || navs.find((x) => /<style\b/i.test(x.w.settings.html)) || navs.find((x) => x.p.slug === "home") || navs[0];
  const homeNav = pickNav && pickNav.w;
  if (homeNav) {
    for (const p of pages) {
      walk(p.doc.elements, (n, list, i) => {
        if (n.widgetType !== "nav-menu") return;
        const id = String((n.settings || {}).menu || "");
        if (menus.some((m) => String(m.term_id || m.id || m.source_id || m.slug) === id || String(m.slug) === id)) return;
        list[i] = { ...JSON.parse(JSON.stringify(homeNav)), id: n.id };
        changed.add(p.slug);
        notes.push(`/${p.slug}/: its menu (nav-menu ${id || "none"}) does not exist — now uses the site's menu`);
      });
    }
  }
  // The site's menu carries its own buttons (Book Now): a button beside it going to the same place shows twice
  // (Elevate, 2026-10-29: the headers given the site's menu above kept their own Book Now). No designed header
  // has both, so any page is cleaned, including those fixed before this check existed.
  for (const p of pages) {
    walk(p.doc.elements, (n) => {
      const kids = n.elements || [];
      const nav = kids.find((c) => c.widgetType === "html" && /<nav\b/i.test(String((c.settings || {}).html || "")));
      if (!nav) return;
      const navHrefs = new Set([...String(nav.settings.html).matchAll(/href=["']([^"'#]+)/gi)].map((m) => m[1].replace(/\/+$/, "")));
      const keep = kids.filter((b) => !(b.widgetType === "button" && navHrefs.has(String(((b.settings || {}).link || {}).url || "").replace(/\/+$/, ""))));
      if (keep.length === kids.length) return;
      notes.push(`/${p.slug}/: removed ${kids.length - keep.length} button(s) the menu already has`);
      n.elements = keep;
      changed.add(p.slug);
    });
  }
  for (const p of pages) if (changed.has(p.slug)) save(p.file, p.doc);
  for (const a of add || []) {
    const n = linked[a.slug] || 0;
    // Recount: a page whose broken header now carries the home menu links the new page too.
    const now = readPages(resources).reduce((c, p) => c + navWidgets(p.doc).filter((w) => hrefRe(a.slug).test(w.settings.html)).length, 0);
    notes.push(now ? `/${a.slug}/ linked in the menu on ${now} page(s)` : `NOT linked: /${a.slug}/ is in no page's menu (no menu lists treatment pages)`);
    linked[a.slug] = Math.max(n, now);
  }
  return { changed: [...changed], notes, linked };
}

// ---- The listing card -------------------------------------------------------------------------------------

/** A short outline of a page for Claude: one line per element, its id and its text. */
function outline(doc) {
  const lines = [];
  const pick = (s) => ["_title", "title", "text", "editor", "link", "icon_list"].filter((k) => k in s)
    .map((k) => `${k}=${(typeof s[k] === "string" ? s[k] : JSON.stringify(s[k])).replace(/\s+/g, " ").slice(0, 110)}`).join(" | ");
  const go = (nodes, d) => { for (const n of nodes || []) { lines.push(`${"  ".repeat(d)}${n.widgetType || n.elType}#${n.id} ${pick(n.settings || {})}`); go(n.elements, d + 1); } };
  go(doc.elements, 0);
  return lines.join("\n");
}

/** The new page in a few lines: its h1 and first paragraphs, for the card's text. */
function summary(doc) {
  const out = [];
  walk(doc.elements, (n) => {
    const s = n.settings || {};
    if (n.widgetType === "heading" && /^h[12]$/.test(s.header_size || "")) out.push(`heading: ${s.title}`);
    if (n.widgetType === "text-editor") out.push(String(s.editor || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
  });
  return out.filter(Boolean).slice(0, 8).join("\n").slice(0, 2500);
}

const CARD_SCHEMA = {
  type: "object", additionalProperties: false, required: ["cloneOf", "set", "remove"],
  properties: {
    cloneOf: { type: "string", description: "id of the card container to copy; the copy goes right after it" },
    set: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "field", "value"],
      properties: { id: { type: "string" }, field: { type: "string", enum: ["title", "editor", "text"] }, value: { type: "string" } } } },
    remove: { type: "array", items: { type: "string" }, description: "ids inside the copied card to drop (lists or images that belong to the original)" },
  },
};

function cardPrompt(listing, page, a) {
  return `A treatments listing page and a new treatment page are below. Add a card for the new page to the listing, in the
listing's own style: pick the existing card that is most like it (same group, e.g. the aesthetics cards for an injectable)
and say how to copy it. The copy goes right after that card.

Answer with JSON: cloneOf = the id of that card's container (the container that holds the card's heading, text and
button, nothing more); set = the new text for the copied card's widgets, using the ORIGINAL widget ids from the
outline (heading "title", text-editor "editor" as <p>…</p>, button "text"); remove = original ids inside that card that
would be wrong for the new page (an icon list of the other treatment's points, a photo of it). Write the text from the
new page only: one short description sentence, its title as the heading, a button such as "Learn about <treatment>".
Every link in the copy will point at /${a.slug}/ — do not write links.

New page: /${a.slug}/ — "${a.title}"
${summary(page)}

Listing page /${listing.slug}/ (outline: type#id settings):
${outline(listing.doc)}`;
}

/** Copy of `node` with fresh 7-char ids (Elementor's form) that the page does not use. */
function withFreshIds(node, used) {
  const copy = JSON.parse(JSON.stringify(node));
  const map = {};
  const go = (n) => {
    let id;
    do id = Math.floor(Math.random() * 0xfffffff).toString(16).padStart(7, "0"); while (used.has(id));
    used.add(id); map[n.id] = id; n.id = id;
    (n.elements || []).forEach(go);
  };
  go(copy);
  return { copy, map };
}

function idsOf(doc) { const s = new Set(); walk(doc.elements, (n) => s.add(String(n.id))); return s; }

/**
 * Apply Claude's answer: copy the card, set its text, drop what belongs to the original, point every link at
 * the new page. Old elements are not touched. Throws when the answer does not fit the page.
 */
function applyCard(doc, slug, ans, image) {
  let found = null;
  walk(doc.elements, (n, list, i, parent) => { if (!found && String(n.id) === String(ans.cloneOf)) found = { n, list, i, parent }; });
  if (!found) {
    throw new Error(ans.cloneOf == null || String(ans.cloneOf).trim() === ""
      ? "Claude did not say which card to copy for this page"
      : `the card Claude picked to copy (${ans.cloneOf}) is not on the page`);
  }
  if (found.n.elType !== "container") throw new Error(`${ans.cloneOf} is a ${found.n.widgetType || found.n.elType}, not a card container`);
  // The text half of a photo + text card is not a card: copying it puts a second text block inside the other
  // treatment's card (Elevate /services/, c050022 next to its photo c050021). Copy the whole card instead.
  const hasPhoto = (n) => { let p = false; walk([n], (x) => { const st = x.settings || {}; if ((st.background_image && st.background_image.url) || x.widgetType === "image") p = true; }); return p; };
  const hasText = (n) => { let t = false; walk([n], (x) => { if (x.widgetType === "heading") t = true; }); return t; };
  if (found.parent) {
    const others = (found.parent.elements || []).filter((c) => c !== found.n);
    if (others.length && others.every((c) => c.elType === "container" && hasPhoto(c) && !hasText(c))) {
      let up = null;
      walk(doc.elements, (n, list, i) => { if (!up && n === found.parent) up = { n, list, i }; });
      if (up) found = up;
    }
  }
  const inside = idsOf({ elements: [found.n] });
  // A card is one of a list. A text column beside a widget (a photo), with no sibling container like it, is a
  // layout column, not a card: copying it squeezed two extra columns into the closing "Start care" text + photo
  // row of Magnolia's /services/ (13 Nov 2026), a page with no list of service cards at all.
  const shape = (n) => { const t = []; walk([n], (x) => { if (x.elType === "widget") t.push(x.widgetType); }); return [...new Set(t)].sort().join(","); };
  const sibs = (found.list || []).filter((c) => c !== found.n);
  const peers = sibs.filter((c) => c.elType === "container" && shape(c) === shape(found.n));
  if (!peers.length && sibs.some((c) => c.elType === "widget")) throw new Error(`${ans.cloneOf} is not one of a list of cards (no sibling like it) — this page has no card list to add to`);
  if (inside.size > 25) throw new Error(`${ans.cloneOf} holds ${inside.size} elements — a section, not a card`);
  const { copy, map } = withFreshIds(found.n, idsOf(doc));
  const byOld = (id) => { let hit = null; walk([copy], (n) => { if (n.id === map[id]) hit = n; }); return hit; };
  // The original's photo belongs to the other treatment. With a photo from the new page it is swapped, not
  // dropped: a dropped one left an empty block on Elevate's /functional-medicine/ card (2026-10-29).
  const isImage = (id) => { let img = false; walk([found.n], (n) => { if (String(n.id) === String(id) && n.widgetType === "image") img = true; }); return img; };
  if (image) {
    walk([copy], (n) => {
      const st = n.settings || {};
      if (n.widgetType === "image" && st.image) st.image = { url: image, id: "" };
      if (st.background_image && st.background_image.url) st.background_image = { url: image, id: "" };
    });
  }
  for (const id of ans.remove || []) {
    if (!inside.has(String(id)) || String(id) === String(ans.cloneOf)) continue;
    if (image && isImage(id)) continue;
    walk([copy], (n) => { n.elements = (n.elements || []).filter((c) => c.id !== map[id]); });
  }
  for (const s of ans.set || []) {
    const n = byOld(s.id);
    if (!n) throw new Error(`widget ${s.id} is not in card ${ans.cloneOf}`);
    n.settings = { ...(n.settings || {}), [s.field]: String(s.value) };
  }
  // Every link in the copy goes to the new page.
  walk([copy], (n) => {
    const st = n.settings || {};
    if (st.link && typeof st.link === "object" && st.link.url) st.link = { ...st.link, url: `/${slug}/` };
    for (const k of ["editor", "title", "html"]) if (typeof st[k] === "string") st[k] = st[k].replace(/href=(["'])[^"']*\1/gi, `href="/${slug}/"`);
  });
  if (!JSON.stringify(copy).includes(`/${slug}/`)) throw new Error("the copied card has no link to carry (no button or link in it)");
  found.list.splice(found.i + 1, 0, copy);
  return copy;
}

/** The new page's first photo (its hero background or first image), for its card. */
function firstImage(doc) {
  let url = "";
  const go = (nodes) => {
    for (const n of nodes || []) {
      const st = n.settings || {};
      if (url || /header|footer/i.test(String(st._title || ""))) continue;   // not the logo
      const u = (n.widgetType === "image" && st.image && st.image.url) || (st.background_image && st.background_image.url) || "";
      if (/^https?:\/\//.test(u)) url = u;
      go(n.elements);
    }
  };
  go(doc.elements);
  return url;
}

/** Listing pages for a new page: the treatments page and its parent's page, when the site has them. */
function listingsFor(pages, a) {
  const want = ["services", "treatments", slugify(a.parent)].filter(Boolean);
  return pages.filter((p) => want.includes(p.slug) && p.slug !== a.slug);
}

/**
 * @param {string} resources
 * @param {{slug: string, title: string, parent?: string}[]} add
 * @param {(prompt: string, schema: object) => Promise<object>} askJson  Claude, answering in JSON
 */
async function addListingCards(resources, add, askJson) {
  const notes = [];
  const changed = new Set();
  const listed = {};
  for (const a of add || []) {
    const pages = readPages(resources);
    const page = pages.find((p) => p.slug === a.slug);
    listed[a.slug] = [];
    if (!page) { notes.push(`NOT listed: /${a.slug}/ is not in the repo`); continue; }
    for (const L of listingsFor(pages, a)) {
      // Linked from the page itself, not only from its menu.
      const body = JSON.stringify(L.doc.elements, (k, v) => (v && v.widgetType === "html" && /<nav\b/i.test(String((v.settings || {}).html || "")) ? undefined : v));
      if (body.includes(`/${a.slug}/`)) { listed[a.slug].push(L.slug); notes.push(`/${a.slug}/ already listed on /${L.slug}/`); continue; }
      try {
        const ans = await askJson(cardPrompt(L, page.doc, a), CARD_SCHEMA);
        applyCard(L.doc, a.slug, ans, firstImage(page.doc));
        save(L.file, L.doc);
        changed.add(L.slug);
        listed[a.slug].push(L.slug);
        notes.push(`/${a.slug}/ listed on /${L.slug}/ (card copied from ${ans.cloneOf})`);
      } catch (e) {
        notes.push(`NOT listed on /${L.slug}/: ${String((e && e.message) || e).slice(0, 160)}`);
      }
    }
  }
  return { changed: [...changed], notes, listed };
}

/**
 * The menu items a new page can go under, read from a page's main menu (TED's "Under which menu item?").
 * Only items that link to a page on the site: the ship places the new link after that page's item.
 * group = the dropdown column heading or the top item it sits under ("Treatments"), so the list reads like the menu.
 * @returns {{label: string, slug: string, group: string}[]}
 */
function menuItemsOf(html) {
  const $ = require("cheerio").load(String(html || ""));
  const navs = $("nav").toArray().map((n) => $(n)).sort((a, b) => b.find("a").length - a.find("a").length);
  const nav = navs[0];
  if (!nav || !nav.find("a").length) return [];
  const out = [];
  const skip = /^(home|contact|contact us|book now|book a consultation|book online|blog)$/i;
  nav.find("a[href]").each((_, el) => {
    const a = $(el);
    const m = String(a.attr("href") || "").match(/^(?:https?:\/\/[^/]+)?\/([a-z0-9-]+)\/?(?:[?#].*)?$/i);
    const label = a.text().replace(/\s+/g, " ").trim();
    if (!m || !label || skip.test(label) || a.is(".nav-cta, .drop-all")) return;
    const slug = m[1].toLowerCase();
    if (out.some((x) => x.slug === slug)) return;
    // A dropdown column with its own heading ("Functional Medicine", "Aesthetics") is the group; else the top item.
    const col = a.closest(".drop-col, [class*='col']").first();
    const head = col.length ? col.find(".drop-head, p, h3, h4").first().text().replace(/\s+/g, " ").trim() : "";
    const top = a.parents("li").last().children("a").first().text().replace(/\s+/g, " ").trim();
    const group = head || (top && top !== label ? top : "");
    out.push({ label, slug, group });
  });
  return out;
}

module.exports = { linkInPageMenus, addListingCards, applyCard, firstImage, insertAfter, anchorsFor, parentSlug, menuItemsOf, outline, summary, slugify, CARD_SCHEMA };
