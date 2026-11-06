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
// editor sends back ONLY the markers it changes, each holding only the keys it
// changes (or sets to null to clear). Keys and markers it leaves out are left as
// they are: dropping a line is never a deletion.
//
// Only the changed markers, because the whole view does not fit in a reply. A
// homepage has hundreds of elements; asked for the complete view, the model ran
// out of output before it reached the element it had changed, and every style
// came back as it was (TED 92837, Beauty Co, 28 Oct: 3 of 3 style items lost).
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

// What the element is set to and shows. A value under a site global is left
// out: the global wins in Elementor, so that value is not what the page shows
// (a stale "#000000" under a global grey). The "uses the site's global" line
// says what is. So a key like that coming back in an edit was written on purpose.
function styleOf(settings) {
  const out = {};
  const g = (settings && settings.__globals__) || {};
  for (const [k, v] of Object.entries(settings || {})) {
    if (isNotStyleKey(k) || !isStyleValue(v)) continue;
    if (g[k] || typographyGlobalFor(k, g)) continue;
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
// The site kit's global colours and text styles, by the reference an element's
// __globals__ holds ("globals/colors?id=primary", "globals/typography?id=secondary").
// Built from the active kit's document_settings; {} when the site has no kit.
function kitGlobals(kitSettings) {
  const out = {};
  const s = kitSettings || {};
  for (const c of [...(s.system_colors || []), ...(s.custom_colors || [])]) {
    if (c && c._id) out[`globals/colors?id=${c._id}`] = { title: c.title || c._id, color: c.color || "" };
  }
  for (const t of [...(s.system_typography || []), ...(s.custom_typography || [])]) {
    if (t && t._id) out[`globals/typography?id=${t._id}`] = { title: t.title || t._id, typography: t };
  }
  return out;
}

// The text style's own values, as one short phrase: "Jost, 24px, 400".
function typographyWords(t) {
  const size = (v) => (v && typeof v === "object" && v.size !== undefined && v.size !== "" ? `${v.size}${v.unit || "px"}` : "");
  return [t.typography_font_family, size(t.typography_font_size), t.typography_font_weight,
    t.typography_text_transform, size(t.typography_line_height) && `line height ${size(t.typography_line_height)}`]
    .filter(Boolean).join(", ");
}

function globalsNote(settings, globals) {
  const g = (settings && settings.__globals__) || {};
  const used = Object.entries(g).filter(([, v]) => v);
  if (!used.length) return "";
  const say = ([k, v]) => {
    const hit = globals && globals[v];
    if (hit && hit.typography) return `${k} = the "${hit.title}" text style (${typographyWords(hit.typography) || "no values set"})`;
    if (hit) return `${k} = the "${hit.title}" colour${hit.color ? ` ${hit.color}` : ""}`;
    return `${k} = ${String(v).replace(/^globals\//, "").replace(/\?id=/, " ")}`;
  };
  return `   uses the site's global ${used.map(say).join(", ")}`;
}

// The typography keys a text style sets, after the group's prefix.
const TYPO_PART = /^(typography|font_family|font_size|font_weight|font_style|text_transform|text_decoration|line_height|letter_spacing|word_spacing)(_tablet|_mobile)?$/;
// The group a typography key belongs to, when that group takes a site text style:
// "typography_font_weight" with __globals__.typography_typography set → that global key.
function typographyGlobalFor(key, globalsOfEl) {
  for (const [g, ref] of Object.entries(globalsOfEl || {})) {
    if (!ref || !/_typography$/.test(g) || !/^globals\/typography\?id=/.test(String(ref))) continue;
    const group = g.replace(/_typography$/, "");
    if (key === g || (key.startsWith(group + "_") && TYPO_PART.test(key.slice(group.length + 1)))) return g;
  }
  return null;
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
 * @param {object} kitSettings the active kit's document_settings, so a global colour or text style shows its values
 */
function renderStyle(doc, file, menuItems, kitSettings) {
  const globals = kitGlobals(kitSettings);
  const lines = [];
  walk(doc.elements, (el, depth) => {
    if (!el.id) return;
    const pad = "  ".repeat(depth);
    lines.push(`${pad}${label(el, menuItems)}`);
    const g = globalsNote(el.settings, globals);
    if (g) lines.push(`${pad}${g}`);
    lines.push(`${pad}${OPEN(el.id)}${JSON.stringify(styleOf(el.settings))}${CLOSE(el.id)}`);
  });
  if (!lines.length) return "";
  return [
    `<!-- G99 EDITABLE VIEW of ${file} — the Elementor STYLE settings of every element, as set in Elementor's Style tab.`,
    `     Each element is one JSON object between its markers.`,
    `     - SEND BACK ONLY THE ELEMENTS YOU CHANGE: each one's marker line, holding only the settings you change`,
    `       (or set to null to clear). Elements and settings you leave out stay exactly as they are.`,
    `     - Change a value, add a setting Elementor has for that widget, or set one to null to clear it.`,
    `     - Sizes are {"unit":"px","size":16,"sizes":[]}. Typography only applies when its switch is on: set`,
    `       "<group>_typography":"custom" with "<group>_font_size" (e.g. menu_typography_typography + menu_typography_font_size).`,
    `     - A key ending _tablet or _mobile is the value for that screen only; add one to change a single screen.`,
    `     - Layout and behaviour settings are here too: a container's flex_direction (row = side by side, column =`,
    `       stacked), flex_wrap, gaps, widths; a carousel's slides_to_show, navigation (arrows/dots/both/none), autoplay,`,
    `       autoplay_speed (ms); a video's autoplay, mute, loop. Set them on the element that holds them.`,
    `     - A value that "uses the site's global …" is overridden by setting the key itself. For an element on a site`,
    `       text style, set only the value you change (e.g. "typography_font_weight":"700"): the rest of that text style`,
    `       is copied onto the element, so its font and size stay the same and other elements on the style are untouched.`,
    `     - A photo taller or shorter: the image widget's "height" ({"unit":"px","size":600}, or "vh"), with "object-fit":"cover"`,
    `       so it is cropped, not stretched; add "height_mobile" for phones. A photo that is a container's background: the`,
    `       container's "min_height". "object-position" only moves which part of the photo shows - it never changes the height.`,
    `     - "ONE style for every item": the widget's items share these settings. A change applies to all of them;`,
    `       no setting here makes one item look different from the others.`,
    `     - Never change a marker's id.`,
    `-->`,
    "",
    lines.join("\n"),
    "",
  ].join("\n");
}

// The few Elementor settings whose names have a hyphen: the image widget's
// object-fit and object-position (Gig Harbor TED 95343: "make that photo taller"
// was refused as "object-position is not an Elementor setting name").
const HYPHEN_KEY = /^object-(fit|position)(_tablet|_mobile)?$/;

function sameJson(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

// The element's own words ("Basic - $99 per month"), so the TED reply can say
// which headings or buttons changed. Empty for elements without words.
function wordsOf(settings) {
  const s = settings || {};
  const raw = [s.title, s.text, s.button_text, s.editor].find((v) => typeof v === "string" && v.trim()) || "";
  return raw.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim().slice(0, 60);
}

/**
 * Folds an edited view back into the document. Returns { updated, changedIds, styled }.
 * kitSettings: the active kit's document_settings, for an element on a site text style.
 */
function applyStyle(doc, content, file, kitSettings) {
  const globals = kitGlobals(kitSettings);
  const byId = new Map();
  walk(doc.elements, (el) => { if (el.id) byId.set(el.id, el); });
  const styled = [];
  const changedIds = new Set();
  const shownBefore = new Map();   // "<id>.<key>" → the text style's value it showed before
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
      // edited must not block an unrelated change elsewhere on the page. But a
      // key whose site global is on is not in the view (styleOf): the global
      // wins, so the same value written is the change (heading "black" with a
      // stale "#000000" under a global grey, TED 92837).
      const onGlobal = !!(s.__globals__ && s.__globals__[k]);
      const typoGlobal = v !== null ? typographyGlobalFor(k, s.__globals__) : null;
      if (v !== null && Object.hasOwn(s, k) && sameJson(s[k], v) && !onGlobal && !typoGlobal) continue;
      if (!/^[a-z0-9_]+$/i.test(k) && !HYPHEN_KEY.test(k)) throw new Error(`${file}: "${k}" on ${id} is not an Elementor setting name`);
      if (isNotStyleKey(k)) throw new Error(`${file}: "${k}" on ${id} is not a style setting — words, links, pictures and custom CSS are changed elsewhere`);
      // One value of a site text style ("make this heading bold"): Elementor
      // applies the text style or the element's own values, never a mix. So the
      // text style's values are copied onto the element first, then the change —
      // the font and size stay, and no other element on that style moves.
      if (typoGlobal) {
        const hit = globals[s.__globals__[typoGlobal]];
        if (!hit || !hit.typography) {
          throw new Error(`${file}: ${id} takes its text style from the site's "${String(s.__globals__[typoGlobal]).replace(/^.*id=/, "")}" setting, and its values were not found to keep the font and size`);
        }
        const group = typoGlobal.replace(/_typography$/, "");
        for (const [pk, pv] of Object.entries(hit.typography)) {
          if (!/^typography_/.test(pk)) continue;
          const ek = `${group}_${pk.slice("typography_".length)}`;
          if (pv === "" || pv === null) continue;
          // What it showed, for the reply's "was …"; the change itself is set below.
          if (Object.hasOwn(want, ek)) { delete s[ek]; shownBefore.set(`${id}.${ek}`, pv); continue; }
          s[ek] = pv;
        }
        s[typoGlobal] = "custom";
        delete s.__globals__[typoGlobal];
        rec({ id, key: typoGlobal, from: `the "${hit.title}" text style`, to: "its own copy of it" });
        changedIds.add(id);
        if (k === typoGlobal) continue;
      }
      if (v === null) {
        if (k in s) { rec({ id, key: k, from: s[k], to: null }); delete s[k]; changedIds.add(id); }
        continue;
      }
      if (!isStyleValue(v)) throw new Error(`${file}: the value of "${k}" on ${id} is not a style value`);
      const was = s[k] !== undefined ? s[k] : shownBefore.has(`${id}.${k}`) ? shownBefore.get(`${id}.${k}`) : null;
      rec({ id, key: k, from: was, to: v });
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
