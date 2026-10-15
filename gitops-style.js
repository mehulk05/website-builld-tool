// The ::style view — the Elementor STYLE settings of every element on a page or
// template, the same values a person changes in Elementor's Style tab.
//
// A style request ("make the menu bigger", "the heading should be navy") used to
// have one place to go: the page's ::css, a stylesheet bolted on top of the
// design. The header and footer had no place at all. And a stylesheet hides the
// one thing the request most needs checked: what the element is set to NOW.
// "Make Facial Aesthetics bigger than the rest" reads as a size change, but the
// header's menu is one nav-menu widget with ONE font size for every item in it
// (TED 86154: menu_typography_font_size 11.5px) — no Style setting makes one item
// differ. Shown the real settings, the editor can say so instead of forcing it.
//
// Each element is one marker holding a JSON object of its style settings. The
// editor changes values in place, adds a key Elementor knows, or sets one to
// null to clear it. Keys it leaves out are left as they are: dropping a line is
// never a deletion.
//
// A virtual path is "<file>/elementor.json::style".
"use strict";

const OPEN = (id) => `<!--G99 ${id} style-->`;
const CLOSE = (id) => `<!--/G99 ${id}-->`;
const MARK_RE = /<!--G99 ([A-Za-z0-9_-]+) style-->([\s\S]*?)<!--\/G99 \1-->/g;

// Not style: words, where things point, which pictures, what the widget shows,
// structure and visibility (::doc, ::links, ::images, ::layout own those), and
// the Advanced tab's custom CSS and ids.
const NOT_STYLE = new Set([
  "html", "title", "editor", "text", "content", "caption", "description_text", "title_text",
  "title_text_a", "description_text_a", "title_text_b", "description_text_b",
  "tab_title", "item_title", "item_description", "testimonial_content", "alert_title",
  "alert_description", "inner_text", "before_text", "after_text", "placeholder", "button_text",
  "form_name", "link", "url", "image", "images", "gallery", "selected_icon", "icon", "menu",
  "menu_name", "template_id", "shortcode", "custom_css", "_element_id", "_css_classes",
  "css_classes", "hide_desktop", "hide_tablet", "hide_mobile", "_title", "header_size",
  "editor_type", "video_type", "youtube_url", "vimeo_url", "hosted_url", "map", "address",
  "form_fields", "email_to", "email_subject", "success_message", "error_message",
]);
const isNotStyleKey = (k) => NOT_STYLE.has(k) || /(^|_)(link|url|href|image|icon|html|text|title)$/.test(k)
  || /^(__|_?id$)/.test(k) || /_(id|ids)$/.test(k);

// A style value: a number, a short token ("700", "uppercase", "#FFFFFF",
// "globals/…" never — those live in __globals__), or Elementor's unit and
// dimension objects ({unit,size,sizes}, {top,right,bottom,left,unit,isLinked}).
function isStyleValue(v) {
  if (v === null) return false;
  if (typeof v === "number" || typeof v === "boolean") return true;
  if (typeof v === "string") return v.length <= 80 && !/[<>]/.test(v);
  if (Array.isArray(v)) return v.length <= 12 && v.every((x) => typeof x !== "object" || isStyleValue(x));
  if (typeof v === "object") return Object.values(v).every((x) => x === null || typeof x !== "object" || (Array.isArray(x) && x.length <= 12));
  return false;
}

function styleOf(settings) {
  const out = {};
  for (const [k, v] of Object.entries(settings || {})) {
    if (isNotStyleKey(k) || !isStyleValue(v)) continue;
    out[k] = v;
  }
  return out;
}

const strip = (s) => String(s == null ? "" : s).replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ")
  .replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// Widgets whose items share one set of style settings: a change applies to
// every item, and there is no setting for one item alone.
const ONE_STYLE_FOR_ALL = /^(nav-menu|icon-list|price-list|accordion|toggle|tabs|social-icons|form|testimonial-carousel|image-carousel|media-carousel|posts|portfolio|breadcrumbs|sitemap)$/;

function label(el, menuItems) {
  const s = el.settings || {};
  if (el.elType !== "widget") {
    const first = firstText(el);
    return `${el.elType}${first ? ` starting "${clip(first, 50)}"` : ""}`;
  }
  const t = el.widgetType || "widget";
  let what = strip(s.title || s.title_text || s.editor || s.text || s.button_text || s.description_text || "");
  if (t === "nav-menu" && menuItems && menuItems[s.menu]) what = menuItems[s.menu].join(" / ");
  if (!what) {
    const rows = Object.values(s).find((v) => Array.isArray(v) && v.length && typeof v[0] === "object");
    if (rows) what = rows.map((r) => strip(r.text || r.title || r.item_title || r.tab_title || "")).filter(Boolean).join(" / ");
  }
  const shared = ONE_STYLE_FOR_ALL.test(t)
    ? ` — ONE style for every item in it${t === "nav-menu" && s.menu ? ` (menu "${s.menu}")` : ""}; there is no setting for a single item` : "";
  return `${t}${what ? ` "${clip(what, 90)}"` : ""}${shared}`;
}
function firstText(el) {
  for (const c of el.elements || []) {
    const s = c.settings || {};
    const t = c.elType === "widget" ? strip(s.title || s.title_text || s.editor || s.text || "") : firstText(c);
    if (t) return t;
  }
  return "";
}
function globalsNote(settings) {
  const g = (settings && settings.__globals__) || {};
  const used = Object.entries(g).filter(([, v]) => v);
  if (!used.length) return "";
  return `   uses the site's global ${used.map(([k, v]) => `${k} = ${String(v).replace(/^globals\//, "").replace(/\?id=/, " ")}`).join(", ")}`;
}

function walk(els, fn, depth = 0) {
  for (const el of els || []) {
    if (!el || typeof el !== "object") continue;
    fn(el, depth);
    walk(el.elements, fn, depth + 1);
  }
}

/**
 * @param {object} doc         parsed elementor.json
 * @param {string} file        its repository path, for the header
 * @param {object} menuItems   { slug: [top-level labels] } so a menu widget says what it shows
 */
function renderStyle(doc, file, menuItems) {
  const lines = [];
  walk(doc.elements, (el, depth) => {
    if (!el.id) return;
    const pad = "  ".repeat(depth);
    lines.push(`${pad}${label(el, menuItems)}`);
    const g = globalsNote(el.settings);
    if (g) lines.push(`${pad}${g}`);
    lines.push(`${pad}${OPEN(el.id)}${JSON.stringify(styleOf(el.settings))}${CLOSE(el.id)}`);
  });
  if (!lines.length) return "";
  return [
    `<!-- G99 EDITABLE VIEW of ${file} — the Elementor STYLE settings of every element, as set in Elementor's Style tab.`,
    `     Each element is one JSON object between its markers. Only what is inside a marker is saved.`,
    `     - Change a value in place, add a setting Elementor has for that widget, or set one to null to clear it.`,
    `       A setting you leave out stays as it is.`,
    `     - Sizes are {"unit":"px","size":16,"sizes":[]}. Typography only applies when its switch is on: set`,
    `       "<group>_typography":"custom" with "<group>_font_size" (e.g. menu_typography_typography + menu_typography_font_size).`,
    `     - A key ending _tablet or _mobile is the value for that screen only; add one to change a single screen.`,
    `     - A value that "uses the site's global …" is overridden by setting the key itself.`,
    `     - "ONE style for every item": the widget's items share these settings. A change applies to all of them;`,
    `       no setting here makes one item look different from the others.`,
    `     - Never change a marker's id.`,
    `-->`,
    "",
    lines.join("\n"),
    "",
  ].join("\n");
}

function sameJson(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

// The element's own words ("Basic - $99 per month"), so the TED reply can say
// which headings or buttons changed. Empty for elements without words.
function wordsOf(settings) {
  const s = settings || {};
  const raw = [s.title, s.text, s.button_text, s.editor].find((v) => typeof v === "string" && v.trim()) || "";
  return raw.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim().slice(0, 60);
}

/** Folds an edited view back into the document. Returns { updated, changedIds, styled }. */
function applyStyle(doc, content, file) {
  const byId = new Map();
  walk(doc.elements, (el) => { if (el.id) byId.set(el.id, el); });
  const styled = [];
  const changedIds = new Set();
  MARK_RE.lastIndex = 0;
  let m, seen = 0;
  while ((m = MARK_RE.exec(content))) {
    const [, id, raw] = m;
    const el = byId.get(id);
    if (!el) throw new Error(`${file}: there is no element ${id} to style`);
    seen++;
    let want;
    try { want = JSON.parse(raw.trim() || "{}"); } catch (e) { throw new Error(`${file}: the style of ${id} is not valid JSON (${e.message})`); }
    if (!want || typeof want !== "object" || Array.isArray(want)) throw new Error(`${file}: the style of ${id} must be a JSON object`);
    const s = el.settings || (el.settings = {});
    const words = wordsOf(s);
    const rec = (r) => styled.push(words ? { ...r, text: words } : r);
    for (const [k, v] of Object.entries(want)) {
      // The view contains existing settings too. A legacy key that was never
      // edited must not block an unrelated change elsewhere on the page.
      if (v !== null && Object.hasOwn(s, k) && sameJson(s[k], v)) continue;
      if (!/^[a-z0-9_]+$/i.test(k)) throw new Error(`${file}: "${k}" on ${id} is not an Elementor setting name`);
      if (isNotStyleKey(k)) throw new Error(`${file}: "${k}" on ${id} is not a style setting — words, links, pictures and custom CSS are changed elsewhere`);
      if (v === null) {
        if (k in s) { rec({ id, key: k, from: s[k], to: null }); delete s[k]; changedIds.add(id); }
        continue;
      }
      if (!isStyleValue(v)) throw new Error(`${file}: the value of "${k}" on ${id} is not a style value`);
      rec({ id, key: k, from: s[k] === undefined ? null : s[k], to: v });
      s[k] = v;
      // The key set on the element itself wins over the site global it used.
      if (s.__globals__ && s.__globals__[k]) delete s.__globals__[k];
      changedIds.add(id);
    }
  }
  if (!seen) throw new Error(`${file}: no style markers came back`);
  if (!styled.length) throw new Error(`${file}: nothing changed — every style came back as it was`);
  return { updated: styled.length, changedIds: [...changedIds], styled };
}

module.exports = { renderStyle, applyStyle, styleOf, isNotStyleKey, ONE_STYLE_FOR_ALL };
