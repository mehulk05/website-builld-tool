// A restyle ship's pages, made fit for WordPress before the Elementor agent converts them (Embodied
// build audit, 2026-10-19). Everything here edits the HTML in the ship's site folder, BEFORE the
// conversion: the agent's documents are matched to their page by a hash of that HTML (readAgentDocs).
//
//  - Fake forms (#25): a design's consultation form has no action and a script that says "sent" and
//    throws the lead away. It becomes the client's real Growth99 form (TED /api/clients/{id}/g99-form).
//  - Links (#22): a zip page links to its own file names (training-foundation.html), which are not the
//    slugs it ships as (sex-therapy); index.html#how became /index/#how. _links.json maps them.
//  - The mockup's second mobile menu (#6): the restyled site header has its own; the mockup's copy
//    shipped too, and the header's menu comes from a WordPress menu now.
//  - Broken images (#26): /_blob/<hash> is a path inside the design tool, never a file in the zip.
"use strict";
const fs = require("fs");
const path = require("path");
const cheerio = require("cheerio");

const LINKS_FILE = "_links.json";

/**
 * {href → path} for the ways a page links to another, each pointing at the URL that page ships at.
 * - The zip's file names (training-foundation.html) follow their page, wherever it ships.
 * - A page that takes over a live URL because it IS that page (its title is the menu label, "Our Services")
 *   takes its old links with it: services.html, /services/ → /our-services/.
 * - A slug TED gave other content (the beta's "sex-therapy" now holds the Therapist Training design) keeps
 *   its old meaning: sex-therapy.html in a menu or a card still means Sex Therapy, so it is NOT redirected to
 *   the training page (resolveLinks sends it to the live site's Sex Therapy URL by its words).
 * @param {{file:string, slug:string}[]} copies   TED's zip page → slug
 * @param {Object<string,{slug:string, keepsMeaning:boolean}>} [renames]  slug → the slug it ships as
 */
function linkMap(copies, renames = {}) {
  const at = (slug) => (slug === "home" ? "/" : `/${(renames[slug] && renames[slug].slug) || slug}/`);
  const map = { "index.html": "/" };
  for (const c of copies || []) {
    if (!c || !/\.html?$/i.test(String(c.file || "")) || !c.slug) continue;
    const f = path.basename(String(c.file));
    if (f !== `${c.slug}.html`) map[f] = at(c.slug);
  }
  for (const [s, r] of Object.entries(renames)) {
    if (s === "home" || !r || !r.keepsMeaning) continue;
    map[`${s}.html`] = at(s); map[`/${s}/`] = at(s); map[`/${s}`] = at(s);
  }
  return map;
}

/**
 * Every internal link's final URL, written into the page: the link map first, then — for a link to a page the
 * beta will not have — the live site's URL for the same words (the link's text, or the heading of the card it
 * sits in): "Sex Therapy" → /concentric-sex-therapy/, as the live site's own footer links it. A link with no
 * live match keeps its own URL (a page still to build). Never "#".
 * @param {string} html
 * @param {{map:Object<string,string>, betaPaths:Set<string>, liveLinks:{label:string,path:string}[], sameThing:Function}} ctx
 */
function resolveLinks(html, ctx) {
  const $ = cheerio.load(String(html), { decodeEntities: false }, true);
  const words = (s) => String(s || "").replace(/\s+/g, " ").trim();
  let changed = 0;
  $("a[href]").each((i, a) => {
    const href = String($(a).attr("href") || "").trim();
    if (!href || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(href)) return;     // external, tel:, mailto:, in-page
    const [file, hash] = [href.split("#")[0], href.includes("#") ? href.slice(href.indexOf("#")) : ""];
    let target = ctx.map[file] || ctx.map[file.replace(/^\.\//, "")];
    if (!target) {
      const m = file.replace(/^\.\//, "").match(/^\/?([a-z0-9][a-z0-9-]*)(?:\.html?|\/)?$/i);
      if (!m) return;
      target = m[1] === "index" ? "/" : `/${m[1]}/`;
    }
    // A section of a shipped page with that name comes before a guess from the live site's menu: Twin Cities
    // Periodontics, 9 Dec 2026 — "Our Doctors" (the home page's #doctors section) matched the live "Referring
    // Doctors" (a page for referring dentists) and became an empty placeholder page in the menu.
    let anchored = null;
    if (target !== "/" && !ctx.betaPaths.has(target) && ctx.anchors && ctx.anchors.size) {
      const bare = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^(?:meet-(?:the-|our-)?|our-|the-)/, "");
      const id = [bare(target), bare($(a).text())].find((k) => k && ctx.anchors.has(k));
      if (id) anchored = `${ctx.anchors.get(id)}#${id}`;
    }
    if (anchored) target = anchored.split("#")[0];
    if (!anchored && target !== "/" && !ctx.betaPaths.has(target)) {
      const text = words($(a).text());
      const card = words($(a).closest("li, article, .card, [class*=card], [class*=item]").find("h2, h3, h4, b, strong").first().text());
      const hit = (t) => t && ctx.liveLinks.find((l) => l.label.toLowerCase() === t.toLowerCase()) || (t && ctx.liveLinks.find((l) => ctx.sameThing(l.label, t)));
      const live = hit(text) || hit(card);
      if (live) target = live.path;
    }
    const final = anchored && !hash ? anchored : target + hash;
    if (final !== href) { $(a).attr("href", final); changed++; }
  });
  return { html: changed ? $.html() : String(html), changed };
}

/**
 * The design's own logo in the site header (and its light version in the footer), where the restyled header
 * shows the brand as text ("ER" + the name). The header's first image becomes the Site Logo widget
 * (siteStandard.finishChrome), the file the site logo and its icon (audit #12, #31).
 * @returns {{html:string, header:boolean, footer:boolean}}
 */
function useDesignLogo(html, { logo, logoLight, alt }) {
  if (!logo) return { html: String(html), header: false, footer: false };
  const $ = cheerio.load(String(html), { decodeEntities: false }, true);
  const name = String(alt || "").replace(/\s+/g, " ").trim().toLowerCase();
  // The brand: a .brand/.logo element, else the element whose whole text is the business name.
  const brandIn = (scope) => {
    const b = scope.find("a.brand, .brand, a.logo, .site-logo, a.navbar-brand, .logo-link, [class*=foot-name], [class*=footer-brand]").first();
    if (b.length || !name) return b;
    return scope.find("a, div, p, span, strong, h2, h3, h4").filter((i, el) => $(el).children().length === 0 && $(el).text().replace(/\s+/g, " ").trim().toLowerCase() === name).first();
  };
  const img = (src) => `<img class="logo" src="${src}" alt="${String(alt || "").replace(/"/g, "&quot;")}">`;
  let header = false, footer = false;
  const hb = brandIn($("header").first());
  if (hb.length && !hb.find("img").length) { hb.html(img(logo)); header = true; }
  const fb = brandIn($("footer").last());
  if (fb.length && !fb.find("img").length) { fb.html(img(logoLight || logo)); footer = true; }
  return { html: header || footer ? $.html() : String(html), header, footer };
}

/**
 * A bar the design fixes to the bottom of the screen after its footer ("Call" + "Request a Consultation" on
 * phones): read once, taken out of every page, and rebuilt in the footer template so it is one element on
 * every page (audit #7). The conversion never saw it — it sits after </footer>, outside what a page body is.
 * @returns {{html:string, bar:{buttons:{label:string,href:string,primary:boolean}[], mobileOnly:boolean, desktop:boolean}|null}}
 */
function takeStickyBar(html) {
  const s = String(html);
  const end = s.lastIndexOf("</footer>");
  if (end < 0) return { html: s, bar: null };
  const $ = cheerio.load(s, { decodeEntities: false }, true);
  const cand = $("body").find("[class*=sticky], [id*=sticky]").filter((i, el) => {
    const outer = $.html(el);
    return s.indexOf(outer) > end && !$(el).closest("header, footer").length && $(el).find("a").length >= 1 && $(el).find("a").length <= 4;
  }).first();
  if (!cand.length) return { html: s, bar: null };
  const buttons = cand.find("a").map((i, a) => ({ label: $(a).text().replace(/\s+/g, " ").trim(), href: $(a).attr("href") || "", primary: /primary|accent/.test($(a).attr("class") || "") })).get().filter((b) => b.label);
  const cls = (cand.attr("class") || "").split(/\s+/)[0];
  const css = [...s.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n");
  const hidden = cls && new RegExp(`\\.${cls}\\s*\\{[^}]*display\\s*:\\s*none`).test(css);
  const shownUnder = cls ? [...css.matchAll(new RegExp(`@media[^{]*max-width\\s*:\\s*(\\d+)px[^{]*\\{[^@]*?\\.${cls}\\s*\\{[^}]*display\\s*:\\s*(?:block|flex)`, "g"))].map((m) => Number(m[1])) : [];
  cand.remove();
  return { html: $.html(), bar: { buttons, desktop: !hidden, mobileOnly: hidden && shownUnder.length > 0 && Math.max(...shownUnder) < 1025 } };
}

/** Images with no alt get the words of the nearest heading around them (audit #29). */
function fillAltText(html) {
  const $ = cheerio.load(String(html), { decodeEntities: false }, true);
  let n = 0;
  $("img").each((i, el) => {
    if (String($(el).attr("alt") || "").trim()) return;
    let h = "";
    for (let p = $(el).parent(); p.length && !h; p = p.parent()) {
      h = p.find("h1, h2, h3, h4, figcaption").first().text().replace(/\s+/g, " ").trim();
      if (p.is("section, header, footer, main, body")) break;
    }
    if (!h) return;
    $(el).attr("alt", h.slice(0, 120)); n++;
  });
  return { html: n ? $.html() : String(html), n };
}
function writeLinkMap(siteDir, map) {
  fs.mkdirSync(path.join(siteDir, "assets"), { recursive: true });
  fs.writeFileSync(path.join(siteDir, "assets", LINKS_FILE), JSON.stringify(map, null, 2));
}
function readLinkMap(siteDir) {
  try { return JSON.parse(fs.readFileSync(path.join(siteDir, "assets", LINKS_FILE), "utf8")); } catch (e) { return {}; }
}
/** href="file.html" / "file.html#x" → the page's WordPress path. Before compile's own rewrite. */
function applyLinkMap(html, map) {
  let h = String(html);
  for (const [file, to] of Object.entries(map || {})) {
    const esc = file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    h = h.replace(new RegExp(`href=(["'])(?:\\./)?${esc}(#[^"']*)?\\1`, "g"), (m, q, hash) => `href=${q}${to}${hash || ""}${q}`);
  }
  return h;
}

const visibleInputs = ($, form) => $(form).find("input, select, textarea").filter((i, el) => {
  const t = String($(el).attr("type") || "").toLowerCase();
  return !["hidden", "submit", "button", "reset"].includes(t);
}).length;

/** A form that sends nowhere: no action (or "#"/javascript:), or a submit handler that cancels it. */
function isFakeForm($, form) {
  const action = String($(form).attr("action") || "").trim();
  if (action && action !== "#" && !/^javascript:/i.test(action)) return false;
  return true;
}

/**
 * Replace every fake form. The consultation form (a textarea or three or more fields) becomes the
 * contact embed; a one-field email form becomes the newsletter embed when the business has one, else
 * it goes (its heading and text stay). The wrapper keeps the form's id so the page's own script, when
 * it still ships (an html-widget page), finds an element and does not throw before its other parts run.
 * @returns {{html:string, replaced:string[], removed:string[]}}
 */
function replaceFakeForms(html, form) {
  const $ = cheerio.load(String(html), { decodeEntities: false }, true);
  const replaced = [], removed = [];
  $("form").each((i, el) => {
    if (!isFakeForm($, el)) return;
    const fields = visibleInputs($, el);
    const contact = $(el).find("textarea").length > 0 || fields >= 3;
    const id = $(el).attr("id") || "";
    const name = id || ($(el).attr("class") || "form").split(/\s+/)[0];
    const embed = contact ? form && form.embedHtml : form && form.newsletterEmbedHtml;
    if (embed) {
      // The design's card stays (Mehul, 17 Nov 2026): the form's own class and style carry it (White Orchid's
      // <form class="ct__form">: white card, gold top border, shadow), so the wrapper keeps them, laid out as a block
      // so a grid meant for the fields cannot squeeze the embed into one column. Real links inside the form stay
      // (Magnolia's "Call the practice", a tel: link); the fake fields, labels and their submit button go.
      // Scroll-animation classes are not the card: ".reveal{opacity:0}" waits for a page script that does not ship,
      // so the form would stay invisible (both Magnolia's and White Orchid's forms carry "reveal").
      const cls = String($(el).attr("class") || "").split(/\s+/)
        .filter((c) => c && !/^(?:reveal|is-visible|in|fade(?:-[\w-]+)?|aos(?:-[\w-]+)?|animate(?:d|__[\w-]+)?|wow|js-[\w-]+|in-view)$/i.test(c)).join(" ");
      const style = String($(el).attr("style") || "").trim().replace(/;?\s*$/, "");
      const links = $(el).find("a[href]").filter((j, a) => { const h = String($(a).attr("href") || "").trim(); return h && h !== "#" && !/^javascript:/i.test(h); })
        .map((j, a) => $.html(a)).get();
      const lead = $(el).children("h2, h3, h4").map((j, h) => $.html(h)).get();
      $(el).replaceWith(`<div class="g99-form-embed${cls ? " " + cls : ""}"${id ? ` id="${id}"` : ""} data-g99-form="${contact ? "contact" : "newsletter"}"`
        + ` style="${style ? style + ";" : ""}display:block">${lead.join("")}${embed}${links.length ? `<div class="g99-form-links">${links.join(" ")}</div>` : ""}</div>`);
      replaced.push(`${name} → Growth99 ${contact ? "contact" : "newsletter"} form`);
    } else {
      $(el).remove();
      removed.push(`${name} (${contact ? "no Growth99 contact form found" : "no newsletter form"})`);
    }
  });
  return { html: replaced.length || removed.length ? $.html() : String(html), replaced, removed };
}

/**
 * The contact page with no form at all gets the Growth99 consultation form (the business's own form from the
 * product service, looked up in TED): the design may have none, and every "Book a consultation" button on the
 * site goes to /contact/#book (Drip Docx audit #16, 3 Nov 2026: 0 forms on the site). It goes before the page's
 * <footer> in a section with id="book", the anchor those buttons use.
 * @returns {{html:string, added:boolean}}
 */
function ensureContactForm(html, form) {
  const h = String(html);
  if (!form || !form.embedHtml || /<form\b|data-g99-form=|g99-form-embed/i.test(h)) return { html: h, added: false };
  const $ = cheerio.load(h, { decodeEntities: false }, true);
  const anchor = $("#book").length ? "" : ' id="book"';
  const section = `<section${anchor} class="g99-consultation-form" style="padding:72px 16px"><div style="max-width:760px;margin:0 auto">`
    + `<h2>Book a consultation</h2><div class="g99-form-embed" data-g99-form="contact">${form.embedHtml}</div></div></section>`;
  if ($("#book").length) $("#book").first().append(section.replace(/^<section[^>]*>|<\/section>$/g, ""));
  else if ($("body > footer, main + footer").length) $("body > footer, main + footer").first().before(section);
  else if ($("main").length) $("main").first().append(section);
  else $("body").append(section);
  return { html: $.html(), added: true };
}

/** Does the page have a form that sends nowhere (the design's placeholder)? */
function hasFakeForm(html) {
  const $ = cheerio.load(String(html), { decodeEntities: false }, true);
  return $("form").filter((i, el) => isFakeForm($, el)).length > 0;
}

/** The mockup's own mobile menu outside the header (the header keeps the site's), and images the zip never had. */
function stripMockupLeftovers(html) {
  const $ = cheerio.load(String(html), { decodeEntities: false }, true);
  const gone = [];
  $("[id], .mobile-menu").each((i, el) => {
    const id = $(el).attr("id") || "";
    const isMenu = /^mockup-?mobile-?menu$/i.test(id) || ($(el).hasClass("mobile-menu") && !$(el).closest("header").length);
    if (isMenu && !$(el).closest("header").length) { gone.push(`#${id || "mobile-menu"}`); $(el).remove(); }
  });
  $("img").each((i, el) => {
    const src = String($(el).attr("src") || "");
    if (/^\/?_blob\//.test(src)) { gone.push(`image ${src}`); $(el).remove(); }
  });
  // The design's "Skip to main content" link: hidden by the design's CSS until a keyboard reaches it, and the theme
  // on WordPress prints its own. The converter left it out, the exact-copy step counted its words as lost and put it
  // back as a block of text in the page (Magnolia About, 18 Nov 2026: red link text between two sections).
  $("a[href^='#']").each((i, el) => {
    const cls = String($(el).attr("class") || "");
    const text = $(el).text().replace(/\s+/g, " ").trim();
    if (/(^|[\s_-])skip([\s_-]|$)/i.test(cls) || /^skip (?:to |navigation|links?)/i.test(text)) { gone.push(`skip link "${text.slice(0, 40)}"`); $(el).remove(); }
  });
  return { html: gone.length ? $.html() : String(html), gone };
}

/**
 * The site header's main menu as a tree [{label, href, children}], for a WordPress menu (#20). The
 * first <nav> in the <header> that is not the mobile one; a parent with a button (no link) gets "#",
 * which a WordPress menu shows as an unlinked parent. Group labels inside a dropdown are skipped.
 */
function menuFromHeader(html, map = {}, { known = [] } = {}) {
  const $ = cheerio.load(String(html), { decodeEntities: true });
  const header = $("header").first();
  if (!header.length) return [];
  const notMobile = (i, el) => !/mobile|breadcrumb/i.test(`${$(el).attr("aria-label") || ""} ${$(el).attr("class") || ""} ${$(el).parent().attr("class") || ""} ${$(el).parent().attr("id") || ""}`);
  let nav = header.find("nav").filter(notMobile).first();
  // A design whose menu is a plain list with no <nav> around it (Contour, Nov 2026: <ul class="nv"> in the
  // header) read as no menu at all, and the site shipped with an empty one. The header's first list of links
  // is the menu then.
  if (!nav.length) {
    const ul = header.find("ul").filter(notMobile).filter((i, el) => $(el).find("a").length >= 2).first();
    if (ul.length) nav = ul.parent();
  }
  if (!nav.length) return [];
  const clean = (s) => String(s || "").replace(/[▾▼▿⌄›»]/g, "").replace(/\s+/g, " ").trim();
  const slugOf = (s) => clean(s).toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  // A link the design left without a target (Claude Design exports write <a>About</a>, or href="#") goes to
  // the page of that name when the site has one (`known`: its paths, "/about/"), else stays "#".
  const byLabel = (l) => { const s = slugOf(l); return s && known.includes(`/${s}/`) ? `/${s}/` : null; };
  const href = (h, l) => {
    let v = String(h || "").trim();
    if (!v || v === "#") return (l && byLabel(l)) || "#";
    const base = v.split("#")[0], hash = v.includes("#") ? v.slice(v.indexOf("#")) : "";
    if (map[base]) return map[base] + hash;
    if (/^[a-z0-9][a-z0-9-]*\.html?$/i.test(base)) return `/${base.replace(/\.html?$/i, "")}/${hash}`;
    if (!base && hash && hash !== "#") return "/" + hash;   // an anchor on the home page, from any page
    return v || "#";
  };
  const label = (el) => clean($(el).find("b").first().text() || $(el).clone().children("svg,span.ic,.caret,[aria-hidden=true]").remove().end().text());
  // The header's call to action ("Request a Consultation", "Book Now") is a button beside the menu, not an item.
  const isCta = (el) => {
    const cls = `${$(el).attr("class") || ""} ${$(el).parent().attr("class") || ""}`;
    return /\b(btn|button|cta)\b|book-cta|header-cta/i.test(cls) || /^(request|book|schedule)\b.*\b(consult|consultation|appointment|now|visit)\b|^book now$|^call( us)?\b/i.test(label(el));
  };
  const list = nav.find("ul").first();
  const items = [];
  if (list.length) {
    list.children("li").each((i, li) => {
      const a = $(li).children("a").first();
      const sub = $(li).find("ul, .sub").first();
      const l = clean(a.length ? label(a) : $(li).children("button, span").first().text());
      const node = { label: l, href: a.length ? href(a.attr("href"), l) : "#" };
      if (sub.length) node.children = sub.find("a").map((j, x) => ({ label: label(x), href: href($(x).attr("href"), label(x)) })).get().filter((c) => c.label);
      if (node.label) items.push(node);
    });
    return items;
  }
  // No list: every link and dropdown button in the nav, wherever the design wrapped them (Elevate's home:
  // <nav><div>six links</div><a>CTA</a></nav> read as ONE item, "Functional Medicine", plus the CTA).
  const panel = "[role=menu], .sub, .submenu, .sub-menu, .dropdown-menu, .dropdown, .mega, [class*=mega-]";
  nav.find("a, button").each((i, el) => {
    if ($(el).closest(panel).length && !$(el).closest(panel).is(nav)) return;   // a dropdown's own items: children below
    if (isCta(el)) return;
    const l = label(el);
    if (!l) return;
    const node = { label: l, href: $(el).is("a") ? href($(el).attr("href"), l) : (byLabel(l) || "#") };
    // A dropdown: the panel the button controls (aria-controls / data-mega), or one nested beside it.
    const ctl = $(el).attr("aria-controls") || $(el).attr("data-mega");
    const sub = ctl ? $(`#${ctl.replace(/[^\w-]/g, "")}`) : $(el).parent().find(panel).first();
    if (sub && sub.length) {
      const kids = sub.find("a").map((j, x) => ({ label: label(x), href: href($(x).attr("href"), label(x)) })).get().filter((c) => c.label);
      if (kids.length) node.children = kids;
    }
    items.push(node);
  });
  return items;
}

/**
 * Prepare every page of a restyle ship in place. `form` is TED's answer for the client (or null); `renames`
 * the live-site slugs pages take over (liveUrls.mapPagesToLive); `logo` the design's logo files (designLogo).
 * @returns {{notes:string[], menu:Array, stickyBar:object|null}} what changed; the menu from the home page's header
 */
function prepareRestylePages(siteDir, pages, { copies = [], form = null, renames = {}, logo = null, businessName = "", liveLinks = [] } = {}) {
  const map = linkMap(copies, renames);
  writeLinkMap(siteDir, map);
  const betaPaths = new Set(pages.map((p) => (p.slug === "home" ? "/" : `/${(renames[p.slug] && renames[p.slug].slug) || p.slug}/`)));
  const SPlan = require("../site-plan");
  const notes = [];
  let menu = [], stickyBar = null;
  const known = [...betaPaths, ...liveLinks.map((l) => String((l && (l.path || l.href)) || l || ""))];
  const otherMenus = [];
  // The shipped pages' named sections (id="doctors"), for links to a page the beta will not have (resolveLinks).
  const anchors = new Map();
  for (const pg of [...pages].sort((a, b) => (a.slug === "home" ? -1 : b.slug === "home" ? 1 : 0))) {
    const f = path.join(siteDir, pg.file);
    if (!fs.existsSync(f)) continue;
    const at = pg.slug === "home" ? "/" : `/${(renames[pg.slug] && renames[pg.slug].slug) || pg.slug}/`;
    for (const m of fs.readFileSync(f, "utf8").matchAll(/<(?:section|div|article)\b[^>]*\sid="([a-z][a-z0-9-]*)"/gi)) {
      const id = m[1].toLowerCase();
      if (!anchors.has(id)) anchors.set(id, at);
    }
  }
  for (const pg of pages) {
    const f = path.join(siteDir, pg.file);
    if (!fs.existsSync(f)) continue;
    let html = fs.readFileSync(f, "utf8");
    const forms = replaceFakeForms(html, form);
    html = forms.html;
    const contactSlug = (renames[pg.slug] && renames[pg.slug].slug) || pg.slug;
    if (/^contact(-us)?$/.test(contactSlug)) {
      const c = ensureContactForm(html, form);
      if (c.added) { html = c.html; notes.push(`${pg.slug}: Growth99 consultation form added (the page had none)`); }
    }
    const left = stripMockupLeftovers(html);
    html = left.html;
    const logoed = useDesignLogo(html, { logo: logo && logo.src, logoLight: logo && logo.lightSrc, alt: businessName });
    html = logoed.html;
    const bar = takeStickyBar(html);
    html = bar.html;
    // One bar for every page: a page's own copy that links to another page beats the home page's in-page anchor.
    if (bar.bar && (!stickyBar || (stickyBar.buttons.some((b) => /^#/.test(b.href)) && !bar.bar.buttons.some((b) => /^#/.test(b.href))))) stickyBar = bar.bar;
    const alts = fillAltText(html);
    html = alts.html;
    const links = resolveLinks(html, { map, betaPaths, liveLinks, anchors, sameThing: SPlan.sameThing });
    html = links.html;
    fs.writeFileSync(f, html);
    const pageMenu = menuFromHeader(html, map, { known });
    if (pg.slug === "home") menu = pageMenu;
    else if (pageMenu.length) otherMenus.push(pageMenu);
    const bits = [...forms.replaced, ...forms.removed.map((r) => `form removed: ${r}`), ...left.gone.map((g) => `removed ${g}`),
      ...(logoed.header ? ["logo in the header"] : []), ...(logoed.footer ? ["logo in the footer"] : []),
      ...(bar.bar ? ["sticky bar → footer template"] : []), ...(alts.n ? [`alt text on ${alts.n} image(s)`] : [])];
    if (bits.length) notes.push(`${pg.slug}: ${bits.join(", ")}`);
  }
  if (stickyBar) {
    const one = resolveLinks(`<div>${stickyBar.buttons.map((b) => `<a href="${b.href}">${b.label}</a>`).join("")}</div>`, { map, betaPaths, liveLinks, anchors, sameThing: SPlan.sameThing });
    const hrefs = [...one.html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
    // An in-page anchor works only on the page it came from; the bar is on every page.
    stickyBar.buttons.forEach((b, i) => { b.href = /^#/.test(hrefs[i]) ? `/${hrefs[i]}` : hrefs[i]; });
  }
  // The same menu on an inner page can carry what the home page left out (Elevate: the about page has the
  // dropdowns' items, the home page only their buttons): take it when its top items are the home page's.
  const tops = (m) => m.map((it) => it.label.toLowerCase()).join("|");
  const size = (m) => m.reduce((n, it) => n + 1 + (it.children || []).length, 0);
  const richer = otherMenus.filter((m) => !menu.length || tops(m) === tops(menu)).sort((a, b) => size(b) - size(a))[0];
  if (richer && size(richer) > size(menu)) { menu = richer; notes.push(`menu: ${richer.length} item(s) with their dropdowns, from an inner page`); }
  return { notes, menu, stickyBar, linkMap: map };
}

/** The design's logo files: assets/logo.* and its light version (logo-light, logo-white, logo-reverse). */
function designLogo(designDir) {
  try {
    const files = fs.readdirSync(path.join(designDir, "assets"));
    const pick = (re) => files.find((f) => re.test(f));
    const main = pick(/^logo\.(png|svg|webp|jpe?g)$/i) || pick(/^logo[-_](dark|color|colour|main)\.(png|svg|webp|jpe?g)$/i);
    if (!main) return null;
    const light = pick(/^logo[-_](light|white|reverse|inverse)\.(png|svg|webp|jpe?g)$/i);
    return { src: `assets/${main}`, lightSrc: light ? `assets/${light}` : null };
  } catch (e) { return null; }
}

/**
 * The site's facts over the mockup's, in the pages about to ship: every phone number that is not the live site's
 * becomes the live site's own (Drip Docx: the mockup's 703-677-1103 in each page's "Visit" section), and
 * placeholder text (lorem ipsum) is reported - never shipped silently, and never made up here.
 * @param {string} siteDir  the ship's page folder
 * @param {Array<{slug,file}>} pages
 * @param {{phone?:string}|null} live  readLiveSite(): the phone its home page shows
 * @param {string} [tedPhone]  the client's confirmed phone in TED (contactPhone): first, the live site's after
 * @returns {{notes:string[], warnings:string[]}}
 */
/**
 * The phone rule (Mehul, 17 Nov 2026): TED's phone is the business's — unless the client's real site shows the
 * design's own number, then the design's stays. Only what a visitor sees changes (text, tel: links).
 *  - Contour: TED had the contact person's number (304-…); the real site shows the design's 757-796-8600 → kept.
 *  - Drip Docx: the mockup's 703-677-1103 is not on the real site → TED's number.
 */
function phoneDecision(designPhones, live, tedPhone) {
  const PH = require("./sitePhone");
  const ted = PH.digitsOf(tedPhone || "");
  const onSite = new Set([...((live && live.phones) || []), ...(live && live.phone ? [live.phone] : [])]);
  const confirmed = designPhones.filter((d) => onSite.has(d));
  if (confirmed.length) return { phone: null, keep: confirmed, why: "the real site shows the design's number" };
  const phone = ted.length === 10 ? ted : (live && live.phone) || null;
  return { phone, keep: [], why: ted.length === 10 ? "TED's phone" : phone ? "the real site's main number" : null };
}

function useSiteFacts(siteDir, pages, live, tedPhone) {
  const PH = require("./sitePhone");
  const notes = [], warnings = [], swapped = new Set(), lorem = [], kept = new Set();
  const designPhones = [...new Set(pages.flatMap((pg) => {
    const file = path.join(siteDir, pg.file);
    return fs.existsSync(file) ? PH.visiblePhones(fs.readFileSync(file, "utf8")) : [];
  }))];
  const decision = phoneDecision(designPhones, live, tedPhone);
  const phone = decision.phone;
  // The real site could not be read (a bot wall, a timeout): the design's number cannot be confirmed there.
  if (!live && designPhones.length && phone && !designPhones.includes(phone)) {
    warnings.push(`Phone: the client's real site could not be read, so the design's ${designPhones.map((d) => `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`).join(", ")} could not be checked there; TED's number is used. Confirm it before go-live.`);
  }
  if (decision.keep.length) notes.push(`the design's phone ${decision.keep.map((d) => `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`).join(", ")} kept: ${decision.why}`);
  for (const pg of pages) {
    const file = path.join(siteDir, pg.file);
    if (!fs.existsSync(file)) continue;
    let html = fs.readFileSync(file, "utf8");
    if (phone) {
      const r = PH.usePhoneInPage(html, phone);
      if (r.swapped.length) { html = r.html; fs.writeFileSync(file, html); r.swapped.forEach((d) => swapped.add(d)); }
    } else if (!decision.keep.length) PH.visiblePhones(html).forEach((d) => kept.add(d));
    const text = html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ");
    if (/\blorem ipsum\b|\bdolor sit amet\b|\bconsectetur adipiscing\b/i.test(text)) lorem.push(pg.slug);
  }
  const fmt = (d) => `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  if (swapped.size) notes.push(`the mockup's phone ${[...swapped].map(fmt).join(", ")} replaced by ${decision.why} ${fmt(phone)}`);
  if (kept.size) warnings.push(`Phone not checked: TED has no phone for this client and the live site shows no single number, so the pages keep the mockup's (${[...kept].map(fmt).join(", ")}). Check it before go-live.`);
  if (lorem.length) warnings.push(`Placeholder text (lorem ipsum) from the mockup on ${lorem.join(", ")}: replace it with the client's words before go-live.`);
  // The site's phone for the steps after the conversion (auditFixes.oneHeader): the number decided here, and the
  // design's numbers it kept. Twin Cities Periodontics, 9 Dec 2026: the ship kept the design's 952-935-9009, then the
  // audit fixes were given TED's raw phone and put (202) 280-4401 in the header, footer, Home and Contact.
  return { notes, warnings, phone: phone || decision.keep[0] || null, keep: decision.keep };
}

module.exports = { ensureContactForm, useSiteFacts, phoneDecision, prepareRestylePages, replaceFakeForms, hasFakeForm, stripMockupLeftovers, menuFromHeader, linkMap, resolveLinks, applyLinkMap, readLinkMap, writeLinkMap, useDesignLogo, takeStickyBar, fillAltText, designLogo, LINKS_FILE };
