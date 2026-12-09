// A restyle ship's site, built the way the team builds sites by hand (Embodied build audit, 2026-10-19,
// against chooseoptimizewellness.gogroth.com). Runs inside push-wordpress after compile + applyChrome,
// only when the ship asked for it (<siteDir>/assets/_standard.json) and the site runs Elementor Pro.
//
//  - Site Kit (#15, #16): the design's :root palette and fonts become global colours and typography;
//    button styles and the page background live in the kit.
//  - Globals on widgets (#17): every colour and heading/button/text typography links to a kit global.
//  - Media Library images (#27): widgets pointing at our uploads get their media:<ref> id → attachment,
//    so WordPress prints srcset.
//  - No page CSS twice, no @import (#16, #18): fonts load from the kit's typography.
//  - Sticky header, Site Logo, a dynamic copyright year (#11, #12); pages on the Default template (#3).
//  - Mobile menu popup on the WordPress menu (#6); saved sections placed with the Template widget (#7);
//    single post, archive, search and 404 templates and a Blogs page (#4).
//  - Hygiene (#30): no <title>/<meta> inside html widgets; site title and logo (#31).
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { PLACEHOLDER_CLASS } = require("../placeholder");

const MARK = "_standard.json";
const POPUP = { slug: "g99-mobile-menu", wpPostId: 990901 };
const SECTION_BASE_ID = 990910;
const MENU_ID = "9001";

const hash = (s, n = 7) => crypto.createHash("sha1").update(String(s)).digest("hex").slice(0, n);
const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
function walk(node, fn, parent = null) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, fn, parent));
  if (!node || typeof node !== "object") return;
  fn(node, parent);
  for (const c of node.elements || []) walk(c, fn, node);
}
const docsIn = (files, re) => [...files.keys()].filter((k) => re.test(k));
function editDoc(files, rel, fn) {
  const doc = JSON.parse(files.get(rel));
  const out = fn(doc);
  files.set(rel, JSON.stringify(out || doc, null, 4));
}

// ------------------------------------------------------------------ colours ---
// A colour as #RRGGBB, or #RRGGBBAA when it is see-through (rgba overlays and tints are colours too: audit #17
// counted 274 of them still typed in). Fully opaque alpha drops to six digits so #FFF, #FFFFFF and
// rgba(255,255,255,1) are one colour.
function hexOf(v) {
  const s = String(v || "").trim();
  const two = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0").toUpperCase();
  let m = s.match(/^#([0-9a-f]{3})$/i);
  if (m) return "#" + m[1].split("").map((c) => c + c).join("").toUpperCase();
  m = s.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (m) return "#" + m[1].toUpperCase() + (m[2] && m[2].toUpperCase() !== "FF" ? m[2].toUpperCase() : "");
  m = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+%?)\s*)?\)$/i);
  if (m) {
    const a = m[4] === undefined ? 1 : /%$/.test(m[4]) ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return "#" + two(+m[1]) + two(+m[2]) + two(+m[3]) + (a < 1 ? two(a * 255) : "");
  }
  return null;
}
function lightness(hex) {
  const n = parseInt(hex.slice(1, 7), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => x / 255);
  return (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
}
const chroma = (hex) => { const n = parseInt(hex.slice(1, 7), 16); const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255]; return (Math.max(...c) - Math.min(...c)) / 255; };
const opaque = (hex) => !!hex && hex.length === 7;

/** The design's custom properties, from every :root block of every page (first definition wins). */
function cssVars(htmls) {
  const vars = new Map();
  for (const h of htmls) for (const m of String(h).matchAll(/:root\s*\{([^}]*)\}/g)) {
    for (const d of m[1].matchAll(/--([\w-]+)\s*:\s*([^;]+);?/g)) if (!vars.has(d[1])) vars.set(d[1], d[2].trim());
  }
  return vars;
}
/** A declaration's value in the first rule whose selector matches, var() resolved. */
function ruleValue(htmls, selectorRe, prop, vars) {
  for (const h of htmls) for (const m of String(h).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selectorRe.test(m[1].trim())) continue;
    const d = m[2].match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "i"));
    if (d) return resolve(d[1].trim(), vars);
  }
  return null;
}
function resolve(v, vars, depth = 0) {
  const m = String(v).match(/var\(--([\w-]+)\)/);
  if (!m || depth > 5) return String(v);
  return resolve(String(v).replace(m[0], vars.get(m[1]) || ""), vars, depth + 1);
}
// A family as written in CSS or an inline style attribute ("&quot;Josefin Sans&quot;", sans-serif).
const firstFamily = (v) => String(v || "").replace(/&quot;|&#0?39;|&apos;/g, '"').split(",")[0].replace(/["']/g, "").trim() || null;

/**
 * A page with the stylesheets it links (relative ones, read from `dir`) added as <style> blocks: the kit reads
 * :root colours and the body/h1 fonts from CSS, and a hand-coded design keeps them in assets/*.css, not in the
 * page (Twin Cities About: 12 colours in about.css, none in about.html).
 */
function withLinkedCss(html, dir) {
  let extra = "";
  for (const m of String(html).matchAll(/<link\b[^>]*>/gi)) {
    if (!/rel=["']?stylesheet/i.test(m[0])) continue;
    const href = (m[0].match(/href=["']([^"']+)["']/i) || [])[1];
    if (!href || /^(https?:)?\/\//i.test(href) || /^data:/i.test(href)) continue;
    try { extra += `<style>${fs.readFileSync(path.join(dir, decodeURIComponent(href.split(/[?#]/)[0])), "utf8")}</style>\n`; } catch (e) { /* not in the package */ }
  }
  return extra ? String(html).replace(/<\/head>/i, extra + "</head>") + (/<\/head>/i.test(html) ? "" : extra) : String(html);
}

/**
 * The colours and fonts a design package's README names. A Claude Design export styles every element inline and
 * has no :root palette or font rules; its README says "Fonts: Noto Serif Display (headings), Jost (body)" and
 * "Colors: #181818 ink, #fdf0f0 blush background, …" (Aesthetics Montecito).
 * @returns {{colours: {hex:string, name:string}[], headFont:string|null, bodyFont:string|null}}
 */
function designNotes(text) {
  const t = String(text || "");
  const colours = [];
  for (const line of t.split(/\r?\n/)) {
    if (!/#[0-9a-f]{3,8}\b/i.test(line)) continue;
    for (const m of line.matchAll(/#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})\b\s*(?:[-–:=(]\s*)?([A-Za-z][A-Za-z ]{0,30}?)?\s*(?=[,;)\n]|$|#)/gi)) {
      const hex = hexOf("#" + m[1]);
      if (hex && !colours.some((c) => c.hex === hex)) colours.push({ hex, name: (m[2] || "").trim() });
    }
  }
  const fontLine = (t.match(/^[\s>*-]*(?:\*\*)?fonts?(?:\*\*)?\s*[:—-]\s*(.+)$/im) || [])[1] || "";
  let headFont = null, bodyFont = null;
  for (const part of fontLine.split(/,|;|\band\b/)) {
    const m = part.match(/([A-Z][\w ]*?[\w])\s*\(([^)]*)\)/);
    if (!m) continue;
    if (/head|display|title/i.test(m[2]) && !headFont) headFont = m[1].trim();
    else if (/body|text|copy|paragraph/i.test(m[2]) && !bodyFont) bodyFont = m[1].trim();
  }
  return { colours, headFont, bodyFont };
}

/** A design package's README notes (designNotes), from the folder or one level down; null when it has none. */
function readDesignNotes(dir) {
  const tryDir = (d) => { try { const f = fs.readdirSync(d).find((x) => /^readme(\.md|\.txt)?$/i.test(x)); return f ? fs.readFileSync(path.join(d, f), "utf8") : null; } catch (e) { return null; } };
  let text = dir && tryDir(dir);
  if (!text && dir) { try { for (const d of fs.readdirSync(dir)) { if (fs.statSync(path.join(dir, d)).isDirectory() && (text = tryDir(path.join(dir, d)))) break; } } catch (e) { /* none */ } }
  if (!text) return null;
  const n = designNotes(text);
  return n.colours.length || n.headFont || n.bodyFont ? n : null;
}

/** The fonts the converted pages use most on headings and on body text: the kit's fonts when the CSS names none. */
function docFonts(docs) {
  const head = new Map(), body = new Map();
  const add = (m, f) => { if (f) m.set(f, (m.get(f) || 0) + 1); };
  for (const d of docs) walk(d.elements || [], (el) => {
    const f = firstFamily((el.settings || {}).typography_font_family);
    if (el.widgetType === "heading") add(head, f);
    else if (el.widgetType === "text-editor") add(body, f);
  });
  const top = (m) => [...m].sort((a, b) => b[1] - a[1]).map(([f]) => f)[0] || null;
  return { headFont: top(head), bodyFont: top(body) };
}
const titleOf = (name) => name.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/** A name a person can pick from the colour list: "Dark teal", "Cream", "White 8%" (not "Colour #FFFFFF14"). */
function colourName(hex) {
  const n = parseInt(hex.slice(1, 7), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => x / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, c = max - min;
  let h = 0;
  if (c) h = max === r ? ((g - b) / c) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
  h = (h * 60 + 360) % 360;
  const sat = c / (1 - Math.abs(2 * l - 1) || 1);
  const warm = h < 50 || h >= 340;
  let base;
  if (c >= 0.06 && warm && l < 0.9 && sat < 0.3) base = l < 0.35 ? "Dark taupe" : "Taupe";
  else if (c >= 0.06 && warm && l < 0.36 && sat < 0.7) base = "Brown";
  else if (c < 0.06) base = l > 0.96 ? "White" : l < 0.06 ? "Black" : l > 0.7 ? "Light grey" : l < 0.3 ? "Charcoal" : "Grey";
  else if (l > 0.9) base = h < 60 ? "Cream" : h < 200 ? "Mint" : "Ice";
  else if (h < 15 || h >= 345) base = "Red";
  else if (h < 45) base = l < 0.35 ? "Brown" : l > 0.75 ? "Sand" : "Orange";
  else if (h < 70) base = "Yellow";
  else if (h < 160) base = "Green";
  else if (h < 200) base = "Teal";
  else if (h < 255) base = "Blue";
  else if (h < 290) base = "Purple";
  else base = "Pink";
  const tone = !["White", "Black", "Cream", "Sand", "Mint", "Ice", "Light grey", "Charcoal", "Brown", "Taupe", "Dark taupe"].includes(base) ? (l < 0.3 ? "Dark " : l > 0.72 ? "Light " : "") : "";
  const name = tone ? tone + base.toLowerCase() : base;
  const a = hex.length === 9 ? Math.round(parseInt(hex.slice(7), 16) / 2.55) : 100;
  return a < 100 ? `${name} ${a}%` : name;
}

// "color" as a word of the setting's name: title_color, background_color_b, and the nav menu's
// color_menu_item / color_dropdown_item (which end in something else).
const COLOR_KEY = /(^|_)color(_|$)/;
/** Every colour setting in a set of documents, counted by hex. */
function colourCounts(docs) {
  const n = new Map();
  for (const d of docs) walk(d.elements || [], (el) => {
    for (const [k, v] of Object.entries(el.settings || {})) {
      const h = COLOR_KEY.test(k) && hexOf(v);
      if (h) n.set(h, (n.get(h) || 0) + 1);
    }
  });
  return n;
}

// ---------------------------------------------------------------- typography ---
// Every typography group on any widget, not only a heading's: nav-menu, tabs titles, icon-list text and buttons
// keep their font under a prefix (menu_typography_*, title_typography_*, icon_typography_*) and stayed typed in
// (audit #17: 78 groups). A group = <prefix>typography_typography "custom" with a font family.
const TYPO_SUFFIX = ["font_family", "font_size", "font_size_tablet", "font_size_mobile", "font_weight", "line_height", "line_height_tablet",
  "line_height_mobile", "letter_spacing", "letter_spacing_tablet", "letter_spacing_mobile", "word_spacing", "text_transform", "font_style", "text_decoration"];
const TYPO_KEYS = TYPO_SUFFIX.map((x) => "typography_" + x);
const TYPO_WIDGETS = new Set(["heading", "button", "text-editor"]);
/** The typography groups of one element's settings: [{prefix, combo}] with combo keys as typography_*. */
function typoGroups(s) {
  const out = [];
  for (const k of Object.keys(s || {})) {
    const m = k.match(/^(.*?)typography_typography$/);
    if (!m || s[k] !== "custom" || !s[`${m[1]}typography_font_family`]) continue;
    const c = {};
    for (const x of TYPO_SUFFIX) { const v = s[`${m[1]}typography_${x}`]; if (v !== undefined && v !== "") c["typography_" + x] = v; }
    out.push({ prefix: m[1], combo: c });
  }
  return out;
}
function typoCombo(s) { const g = typoGroups(s).find((x) => x.prefix === ""); return g ? g.combo : (s && s.typography_font_family ? Object.fromEntries(TYPO_KEYS.filter((k) => s[k] !== undefined && s[k] !== "").map((k) => [k, s[k]])) : null); }
const comboKey = (c) => JSON.stringify(TYPO_KEYS.map((k) => c[k] === undefined ? null : c[k]));
const sizeOf = (v) => (v && typeof v === "object" ? v.size : v);

/**
 * The Site Kit for a set of pages: system colours (primary, secondary, text, accent) and fonts from the
 * design's CSS, every :root colour and every colour used three or more times as a custom colour, and
 * one typography preset per distinct heading/button/text style the pages use (the reference names
 * its presets the same way: "play-43", "mont-14-500").
 */
function buildKit({ htmls, docs, businessName = "", notes = null }) {
  const vars = cssVars(htmls);
  const counts = colourCounts(docs);
  const custom = [];
  const byHex = new Map();
  const add = (id, title, hex) => { if (!hex || byHex.has(hex)) return; const _id = id.replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 12) || hash(hex); byHex.set(hex, _id); custom.push({ _id, title, color: hex }); };
  for (const [name, v] of vars) add(name, titleOf(name), hexOf(v));
  // The README's palette with its own names ("Blush background"), for a design with no :root (Claude Design export).
  for (const c of (notes && notes.colours) || []) add("n" + c.hex.slice(1).toLowerCase(), c.name ? titleOf(c.name) : colourName(c.hex), c.hex);
  // Any colour used twice or more, see-through ones included: a one-off stays on its widget, as on the reference.
  const usedNames = new Set(custom.map((x) => x.title));
  const uniq = (t) => { let x = t, i = 2; while (usedNames.has(x)) x = `${t} ${i++}`; usedNames.add(x); return x; };
  // A see-through version of a named colour keeps its name: "Blush Background 82%", not "White 82%".
  const nameOf = (hex) => { const base = hex.length === 9 && custom.find((c) => c.color === hex.slice(0, 7)); return base ? `${base.title} ${Math.round(parseInt(hex.slice(7), 16) / 2.55)}%` : colourName(hex); };
  for (const [hex, n] of [...counts].sort((a, b) => b[1] - a[1])) if (n >= 2 && !byHex.has(hex)) add("c" + hex.slice(1).toLowerCase(), uniq(nameOf(hex)), hex);

  // The design's own roles first: --primary / --color-secondary / --brand-accent name what each colour is for.
  const role = (re) => { for (const [k, v] of vars) if (re.test(k)) { const h = hexOf(resolve(v, vars)); if (opaque(h)) return h; } return null; };
  const text = hexOf(ruleValue(htmls, /^body$/, "color", vars)) || [...counts.keys()].find((h) => lightness(h) < 0.25) || "#222222";
  const accent = hexOf(ruleValue(htmls, /(^|[\s,])\.btn-primary$|(^|[\s,])\.btn$/, "background(?:-color)?", vars)) || role(/(^|-)accent$/i) || null;
  const chromatic = [...counts].filter(([h]) => opaque(h) && h !== text && h !== accent && chroma(h) > 0.15 && lightness(h) > 0.12 && lightness(h) < 0.8).sort((a, b) => b[1] - a[1]).map(([h]) => h);
  const primary = role(/(^|-)(primary|brand)$/i) || chromatic[0] || accent || text;
  const secondary = role(/(^|-)secondary$/i) || chromatic.find((h) => h !== primary) || text;
  const system = [
    { _id: "primary", title: "Primary", color: primary }, { _id: "secondary", title: "Secondary", color: secondary },
    { _id: "text", title: "Text", color: text }, { _id: "accent", title: "Accent", color: accent || primary },
  ];
  // A hex two system colours share links to the one a person reads it as: text before secondary.
  const sysId = new Map(); for (const id of ["primary", "accent", "text", "secondary"]) { const c = system.find((x) => x._id === id).color; if (!sysId.has(c)) sysId.set(c, id); }

  // Fonts: the design's CSS, else its README, else what the converted pages use most (a Claude Design export
  // sets every font inline: Twin Cities Home's kit had no font at all).
  const fromDocs = docFonts(docs);
  // h1, or the design's .h1 class (Twin Cities: ".h1,.h2{font-family:var(--display)}").
  const headFont = firstFamily(ruleValue(htmls, /(^|,)\s*\.?h1\b/, "font-family", vars)) || (notes && notes.headFont) || fromDocs.headFont || null;
  const bodyFont = firstFamily(ruleValue(htmls, /^body$/, "font-family", vars)) || (notes && notes.bodyFont) || fromDocs.bodyFont || headFont;
  const sysTypo = [
    { _id: "primary", title: "Primary", typography_typography: "custom", typography_font_family: headFont || bodyFont, typography_font_weight: "400" },
    { _id: "secondary", title: "Secondary", typography_typography: "custom", typography_font_family: headFont || bodyFont, typography_font_weight: "400" },
    { _id: "text", title: "Text", typography_typography: "custom", typography_font_family: bodyFont, typography_font_weight: "400",
      typography_font_size: { unit: "px", size: 16, sizes: [] }, typography_line_height: { unit: "em", size: 1.55, sizes: [] } },
    { _id: "accent", title: "Accent", typography_typography: "custom", typography_font_family: bodyFont, typography_font_weight: "600" },
  ].filter((t) => t.typography_font_family);

  // One preset per font, size, weight and case, named for the role it plays ("H2 48", "Eyebrow 12",
  // "Button 15"). Line height and letter spacing are the ones that style uses most: the pages carried a
  // preset per tiny variation, 115 of them with 30 names used twice or more (Embodied verification #15).
  const groupKey = (c) => [c.typography_font_family, Math.round(Number(sizeOf(c.typography_font_size)) || 0), c.typography_font_weight || "400", c.typography_text_transform || "", c.typography_font_style || ""].join("|");
  const groups = new Map();   // groupKey -> {combos: Map(comboKey -> {c, n}), roles: Map(role -> n)}
  for (const d of docs) walk(d.elements || [], (el) => {
    for (const { prefix, combo: c } of typoGroups(el.settings || {})) {
      const g = groups.get(groupKey(c)) || { combos: new Map(), roles: new Map() };
      const k = comboKey(c), x = g.combos.get(k) || { c, n: 0 }; x.n++; g.combos.set(k, x);
      const s = el.settings || {}, size = Number(sizeOf(c.typography_font_size)) || 0;
      const role = el.widgetType === "heading" && !prefix ? String(s.header_size || "h2").toUpperCase()
        : el.widgetType === "button" ? "Button"
        : c.typography_text_transform === "uppercase" && size && size <= 15 ? "Eyebrow"
        : /nav-menu/.test(el.widgetType || "") ? "Menu"
        : size && size <= 14 ? "Small" : "Body";
      g.roles.set(role, (g.roles.get(role) || 0) + 1);
      groups.set(groupKey(c), g);
    }
  });
  const presets = new Map(), taken = new Set();
  for (const [gk, g] of groups) {
    const top = [...g.combos.values()].sort((a, b) => b.n - a.n)[0].c;
    const role = [...g.roles].sort((a, b) => b[1] - a[1])[0][0];
    const size = sizeOf(top.typography_font_size);
    let title = `${role}${size ? " " + size : ""}`;
    if (taken.has(title)) title += ` ${top.typography_font_weight || "400"}`;
    if (taken.has(title)) title += ` ${String(top.typography_font_family).split(/\s+/)[0]}`;
    if (taken.has(title)) title += ` ${hash(gk, 3)}`;
    taken.add(title);
    const preset = { _id: "t" + hash(gk, 6), title, typography_typography: "custom", ...top };
    for (const k of g.combos.keys()) presets.set(k, preset);
  }

  const background = hexOf(ruleValue(htmls, /^(body|html)$/, "background(?:-color)?", vars));
  const radius = ruleValue(htmls, /(^|[\s,])\.btn$/, "border-radius", vars);
  const settings = {
    // No site_name: Elementor mirrors WordPress's site title there, and a build push must not rename the site
    // (the plugin refused a deploy that did: "Access denied" at the default-kit step, server.js push notes).
    system_colors: system, custom_colors: custom,
    system_typography: sysTypo, custom_typography: [...new Set(presets.values())],
    __globals__: { body_color: "globals/colors?id=text", body_typography_typography: sysTypo.some((t) => t._id === "text") ? "globals/typography?id=text" : "",
      ...(accent ? { button_background_color: "globals/colors?id=accent" } : {}) },
    body_color: text,
    ...(background ? { body_background_background: "classic", body_background_color: background } : {}),
    ...(accent ? { button_background_color: accent, button_text_color: "#FFFFFF", button_hover_text_color: "#FFFFFF" } : {}),
    ...(radius && /^\d+(\.\d+)?px$/.test(radius) ? { button_border_radius: { unit: "px", top: parseFloat(radius), right: parseFloat(radius), bottom: parseFloat(radius), left: parseFloat(radius), isLinked: true } } : {}),
    ...(headFont ? { h1_typography_typography: "custom", h1_typography_font_family: headFont, h2_typography_typography: "custom", h2_typography_font_family: headFont,
      h3_typography_typography: "custom", h3_typography_font_family: headFont } : {}),
    container_width: (() => { const m = String(resolve(vars.get("max") || "", vars)).match(/^(\d+)px$/); return m ? { unit: "px", size: Number(m[1]), sizes: [] } : undefined; })(),
  };
  for (const k of Object.keys(settings)) if (settings[k] === undefined) delete settings[k];
  return { settings, colourId: (hex) => sysId.get(hex) || byHex.get(hex) || null, presetId: (c) => (presets.get(comboKey(c)) || {})._id || null };
}

/** Link a document's colours and typography to the kit's globals. Values stay; the global wins. */
function linkGlobals(doc, kit) {
  let colours = 0, typos = 0;
  walk(doc.elements || [], (el) => {
    const s = el.settings || (el.settings = {});
    const g = { ...(s.__globals__ || {}) };
    for (const [k, v] of Object.entries(s)) {
      if (!COLOR_KEY.test(k) || g[k]) continue;
      const id = kit.colourId(hexOf(v));
      if (id) { g[k] = `globals/colors?id=${id}`; colours++; }
    }
    for (const { prefix, combo } of typoGroups(s)) {
      const key = `${prefix}typography_typography`;
      if (g[key]) continue;
      const id = kit.presetId(combo);
      if (id) { g[key] = `globals/typography?id=${id}`; typos++; }
    }
    if (Object.keys(g).length) s.__globals__ = g;
  });
  return { colours, typos };
}

// -------------------------------------------------------------------- media ---
/** Widgets that show one of our uploads get its media:<ref> id, so WordPress links the attachment. */
// `known`: refs already in the repo's resources/media from an earlier push. An image of those kept "id": "" and shipped
// as a bare <img> with no size and no alt (Contour, 13 Nov 2026: the CONTOUR wordmark measured 0px tall until it loaded).
function attachMediaIds(doc, manifest, known = new Set()) {
  const items = (manifest && manifest.media) || [];
  if (!items.length && !known.size) return 0;
  const month = (manifest && manifest.monthPath) || "";
  const upload = (m) => `{{SITE_URL}}/wp-content/uploads/${month ? month + "/" : ""}${m.file}`;
  const byFile = new Map(items.map((m) => [m.file, m]));
  // What a page pointed at before the upload: a file in the design ("assets/training-video-1.mp4") or
  // another site's image (the old site's Constant Contact CDN, audit #28). The agent copies those as-is.
  const norm = (u) => String(u || "").replace(/&amp;/g, "&").replace(/[?#]t=[\d.]+$/, "").replace(/^\.\//, "").replace(/^\//, "");
  const bySrc = new Map(items.filter((m) => m.src).map((m) => [norm(m.src), m]));
  const base = (u) => norm(u).split(/[?#]/)[0].split("/").pop();
  let n = 0;
  (function visit(o, owner) {
    if (Array.isArray(o)) return o.forEach((x) => visit(x, owner));
    if (!o || typeof o !== "object") return;
    if (typeof o.url === "string" && "id" in o && !String(o.id || "").startsWith("media:")) {
      // "…/training-video.mp4#t=0.5": a media fragment (or a query) after the file name is not part of it.
      const file = (o.url.match(/\/wp-content\/uploads\/(?:\d{4}\/\d{2}\/)?([^/?#]+)(?:[?#].*)?$/) || [])[1];
      let m = (file && byFile.get(file)) || bySrc.get(norm(o.url)) || null;
      // A video widget the agent left empty because the design's file was not uploaded yet: its title names it.
      if (!m && !o.url && owner && /video/.test(owner.widgetType || "")) {
        const t = String((owner.settings || {})._title || "");
        m = items.find((x) => x.src && /\.(mp4|webm|m4v|mov)$/i.test(base(x.src)) && t.includes(base(x.src))) || null;
      }
      if (m) { o.url = upload(m); o.id = "media:" + m.ref; o.source = "library"; n++; }
      else if (file && !String(o.id || "").trim()) {
        const ref = file.replace(/\.[a-z0-9]+$/i, "");
        if (known.has(ref)) { o.id = "media:" + ref; o.source = "library"; n++; }
      }
    }
    for (const v of Object.values(o)) visit(v, o.elType ? o : owner);
  })(doc, null);
  // html widgets (kept sections) carry the same remote images in their markup.
  walk(doc.elements || [], (el) => {
    if (el.widgetType !== "html" || typeof (el.settings || {}).html !== "string") return;
    let h = el.settings.html;
    for (const m of items) if (m.src && /^https?:/i.test(m.src)) for (const v of new Set([m.src, m.src.replace(/&/g, "&amp;")])) h = h.split(v).join(upload(m));
    if (h !== el.settings.html) { el.settings.html = h; n++; }
  });
  return n;
}

// ------------------------------------------------------------------ hygiene ---
/** Document-head tags inside html widgets (#30: the live home printed two <title>s). */
function sanitizeHtmlWidgets(doc) {
  let n = 0;
  walk(doc.elements || [], (el) => {
    if (el.widgetType !== "html" || !el.settings || typeof el.settings.html !== "string") return;
    const before = el.settings.html;
    el.settings.html = before.replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, "").replace(/<meta\b[^>]*>/gi, "")
      .replace(/<link\b(?![^>]*\brel=["']?stylesheet)[^>]*>/gi, "");
    if (el.settings.html !== before) n++;
  });
  return n;
}
/** @import lines out of the page CSS: the fonts load from the kit's typography (#16). */
function stripFontImports(doc) {
  const ds = doc.document_settings || {};
  const css = String(ds.custom_css || "");
  const out = css.replace(/@import\s+url\([^)]*fonts\.googleapis[^)]*\)\s*;?\s*/gi, "").replace(/@import\s+["'][^"']*fonts\.googleapis[^"']*["']\s*;?\s*/gi, "");
  if (out !== css) { ds.custom_css = out.trim(); doc.document_settings = ds; return true; }
  return false;
}
/** What is still hand-made where Elementor has a widget, for the job's warnings (#8, #10, #30). */
function auditDoc(slug, doc) {
  const w = [];
  let h1 = 0, htmlTabs = 0, htmlDetails = 0, htmlForms = 0, video = 0, hashLinks = 0;
  walk(doc.elements || [], (el) => {
    const s = el.settings || {};
    if (el.widgetType === "heading" && (s.header_size || "h2") === "h1") h1++;
    if (el.widgetType === "html") {
      const h = String(s.html || "");
      if (/role=["']tab/i.test(h)) htmlTabs++;
      if (/<details\b/i.test(h)) htmlDetails++;
      if (/<form\b(?![^>]*\baction=["'][^"'#])/i.test(h)) htmlForms++;
      if (/<video\b/i.test(h)) video++;
    }
    for (const v of Object.values(s)) if (v && typeof v === "object" && v.url === "#") hashLinks++;
  });
  if (h1 > 1) w.push(`${slug}: ${h1} H1 headings`);
  if (htmlTabs) w.push(`${slug}: tabs still in an html widget`);
  if (htmlDetails) w.push(`${slug}: an accordion/FAQ still in an html widget`);
  if (htmlForms) w.push(`${slug}: a form with no action in an html widget`);
  if (video) w.push(`${slug}: a raw <video> in an html widget`);
  if (hashLinks) w.push(`${slug}: ${hashLinks} link(s) to "#"`);
  return w;
}

// ------------------------------------------------------------- site chrome ---
const POPUP_LINK = () => "#elementor-action%3Aaction%3Dpopup%3Aopen%26settings%3D"
  + encodeURIComponent(Buffer.from(JSON.stringify({ id: String(POPUP.wpPostId), toggle: false })).toString("base64"));

/**
 * The header and footer templates, finished: the header sticks (#11) and shows the Site Logo (#12);
 * its menu hides below desktop and a menu icon opens the mobile popup (#6); the footer's year is the
 * current year (#12). Edits the files compile + applyChrome wrote.
 */
function finishChrome(files, { logoRef = null, kit = null, stickyBar = null, barColours = {} } = {}) {
  const notes = [];
  let cta = null;
  const header = "resources/templates/g99-header/elementor.json", footer = "resources/templates/g99-footer/elementor.json";
  if (files.has(header)) editDoc(files, header, (doc) => {
    const top = (doc.elements || []).find((e) => e.elType === "container");
    if (top) {
      Object.assign(top.settings || (top.settings = {}), { sticky: "top", sticky_on: ["desktop", "tablet", "mobile"], sticky_offset: 0, sticky_effects_offset: 8, z_index: 99 });
      notes.push("sticky header");
    }
    let menuEl = null, menuParent = null, logoDone = false;
    walk(doc.elements || [], (el, parent) => {
      if (el.widgetType === "nav-menu" && !menuEl) { menuEl = el; menuParent = parent; }
      if (!cta && el.widgetType === "button") cta = JSON.parse(JSON.stringify(el));
      // The header's logo image (the design's logo file, placed by restylePrep.useDesignLogo) → Site Logo widget.
      if (!logoDone && logoRef && el.widgetType === "image" && String(((el.settings || {}).image || {}).id || "") === "media:" + logoRef) {
        el.widgetType = "theme-site-logo";
        el.settings.image = { url: (el.settings.image || {}).url || "", id: "media:" + logoRef, source: "library" };
        logoDone = true; notes.push("Site Logo widget");
      }
    });
    if (menuEl && menuParent) {
      Object.assign(menuEl.settings, { hide_tablet: "hidden-tablet", hide_mobile: "hidden-mobile" });
      const at = menuParent.elements.indexOf(menuEl);
      menuParent.elements.splice(at + 1, 0, {
        id: "g99mmi" + hash(header, 1), elType: "widget", widgetType: "icon", elements: [],
        // The popup opens from Elementor's "popup" dynamic tag, as on the team's sites: Pro adds a popup to
        // the page only when a tag asks for it; a plain #elementor-action link to it opens nothing (Embodied,
        // 2026-10-20: the icon showed, the popup never came). The plugin maps the tag's id like the link's.
        settings: { __dynamic__: { link: `[elementor-tag id="${hash("popup-link")}" name="popup" settings="${encodeURIComponent(JSON.stringify({ popup: String(POPUP.wpPostId) }))}"]` },
          _title: "Mobile menu", selected_icon: { value: "fas fa-bars", library: "fa-solid" }, link: { url: POPUP_LINK(), is_external: "", nofollow: "" },
          size: { unit: "px", size: 26, sizes: [] }, ...(kit ? { primary_color: "#000000", __globals__: { primary_color: "globals/colors?id=text" } } : {}),
          hide_desktop: "hidden-desktop", align: "right" },
      });
      notes.push("mobile menu icon opens the popup");
    }
    // The CTA group (button + phone) sizes to its content and never wraps: a fixed % width squeezed
    // "Contact Us" and the phone number onto two lines next to a long menu (Embodied, 2026-10-20).
    let ctaFixed = 0;
    walk(doc.elements || [], (el) => {
      // Only the CTA group itself: a header whose button sits in the main row (beside the logo and the menu)
      // must not have that row shrunk to its content (Embodied ship 20, 2026-10-21).
      if (el.elType !== "container" || !(el.elements || []).some((c) => c.widgetType === "button")) return;
      if ((el.elements || []).some((c) => ["nav-menu", "theme-site-logo", "image"].includes(c.widgetType))) return;
      // A nested group inside the CTA (White Orchid, 9 Nov 2026: a phone block beside the button) is part of it, as
      // long as it holds no menu or logo; skipping such a group left "REQUEST A CONSULTAT…" cut off at 1440px.
      const inner = [];
      const plain = (c) => {
        if (c.elType === "widget") return !["nav-menu", "theme-site-logo", "image"].includes(c.widgetType);
        if (c.elType !== "container") return false;
        inner.push(c);
        return (c.elements || []).every(plain);
      };
      if (!(el.elements || []).every(plain)) return;
      const s = el.settings || (el.settings = {});
      for (const k of ["width", "width_tablet", "width_mobile"]) delete s[k];
      // A container has no "auto" width setting; with none it takes 100% of the row and overflows.
      s._flex_size = "none";
      if (!String(s.custom_css || "").includes("flex:0 0 auto")) s.custom_css = `${s.custom_css ? s.custom_css + "\n" : ""}selector{width:auto;flex:0 0 auto;max-width:none}`;
      for (const g of inner) {
        const gs = g.settings || (g.settings = {});
        for (const k of ["width", "width_tablet", "width_mobile"]) delete gs[k];
        gs._flex_size = "none";
        if (!String(gs.custom_css || "").includes("flex:0 0 auto")) gs.custom_css = `${gs.custom_css ? gs.custom_css + "\n" : ""}selector{width:auto;flex:0 0 auto;max-width:none}`;
      }
      for (const c of [...el.elements, ...inner.flatMap((g) => g.elements || [])]) {
        if (!["button", "icon-list"].includes(c.widgetType)) continue;
        const cs = c.settings || (c.settings = {});
        if (!String(cs.custom_css || "").includes("white-space")) cs.custom_css = `${cs.custom_css ? cs.custom_css + "\n" : ""}selector .elementor-button, selector .elementor-icon-list-text{white-space:nowrap}`;
      }
      ctaFixed++;
    });
    if (ctaFixed) notes.push("header CTA on one line");
    // Logo + a long live menu + CTA overflowed 1220px by 59px at 20px item spacing and 24px row gaps, and still
    // by 28px at 12px / 16px (Embodied ship 20: the hidden mobile-menu icon keeps its gap): 8px items, 12px gaps.
    if (menuEl) {
      // The space between items is the gap plus each item's own side padding; a conversion may use either.
      const S = menuEl.settings, sp = Number((S.menu_space_between || {}).size) || 0, ph = Number((S.padding_horizontal_menu_item || {}).size) || 0;
      if (!S.menu_space_between || sp + 2 * ph > 8) {
        S.menu_space_between = { unit: "px", size: 8 };
        S.padding_horizontal_menu_item = { unit: "px", size: 0 };
      }
      // Between tablet and 1300px a long live menu still did not fit (Embodied: 67px short at 1220px): the menu
      // text a step smaller, and the header's phone number hidden there (the top bar carries it too).
      const NARROW = "@media (min-width:1025px) and (max-width:1300px)";
      if (!String(S.custom_css || "").includes(NARROW)) S.custom_css = `${S.custom_css ? S.custom_css + "\n" : ""}${NARROW}{selector .elementor-nav-menu--main .elementor-item{font-size:13.5px}}`;
      for (const sib of (menuParent && menuParent.elements) || []) {
        const ps = sib.settings || {};
        const phone = sib.widgetType === "icon-list" && (ps.icon_list || []).length === 1 && /^tel:/i.test(String(((ps.icon_list[0] || {}).link || {}).url || ""));
        if (phone && !String(ps.custom_css || "").includes(NARROW)) ps.custom_css = `${ps.custom_css ? ps.custom_css + "\n" : ""}${NARROW}{selector{display:none}}`;
      }
      const g = menuParent && menuParent.settings && menuParent.settings.flex_gap;
      if (g && g.size > 12) menuParent.settings.flex_gap = { unit: "px", size: 12, column: "12", row: "12" };
    }
  });
  if (files.has(footer)) editDoc(files, footer, (doc) => {
    if (stickyBar && stickyBar.buttons && stickyBar.buttons.length && !JSON.stringify(doc).includes("Sticky CTA bar")) {
      doc.elements = [...(doc.elements || []), require("./elementorPolish").stickyBarContainer(stickyBar, barColours)];
      notes.push(`sticky CTA bar in the footer template (${stickyBar.buttons.map((b) => b.label).join(" + ")})`);
    }
    let copyright = null;
    walk(doc.elements || [], (el, parent) => {
      const s = el.settings || {};
      const field = el.widgetType === "text-editor" ? "editor" : el.widgetType === "heading" ? "title" : null;
      if (!field || typeof s[field] !== "string") return;
      const text = s[field].replace(/<[^>]+>/g, "");
      const m = text.match(/^([\s\S]*?(?:©|&copy;)\s*)(20\d\d)([\s\S]*)$/);
      if (!m) return;
      const tagSettings = encodeURIComponent(JSON.stringify({ date_format: "custom", custom_format: "Y", before: m[1].replace(/&copy;/g, "©"), after: m[3] }));
      s.__dynamic__ = { ...(s.__dynamic__ || {}), [field]: `[elementor-tag id="${hash(text)}" name="current-date-time" settings="${tagSettings}"]` };
      notes.push("copyright year is dynamic");
      if (!copyright) copyright = { el, parent };
    });
    // The Growth99 credit (beta build standard; the team's sites link growth99.com from the footer's bottom row):
    // beside the copyright line, in its font and colour; at the foot of the footer when the design has none.
    if (!/growth99\.com/i.test(JSON.stringify(doc))) {
      const looks = copyright ? Object.fromEntries(Object.entries(copyright.el.settings || {}).filter(([k]) => /^(typography_|text_color|align|__globals__)/.test(k))) : { align: "center" };
      const credit = widget(`g99cr${hash("credit", 3)}`, "text-editor", { ...looks,
        editor: '<p>Website by <a href="https://growth99.com" target="_blank" rel="noopener">Growth99</a></p>' });
      const holder = copyright && copyright.parent && copyright.parent.elements ? copyright.parent : (doc.elements || []).slice(-1)[0];
      if (holder) {
        const at = copyright && holder === copyright.parent ? holder.elements.indexOf(copyright.el) + 1 : (holder.elements || []).length;
        holder.elements = [...(holder.elements || []).slice(0, at), credit, ...(holder.elements || []).slice(at)];
        notes.push("Growth99 credit in the footer");
      }
    }
  });
  return { notes, cta };
}

function template(slug, title, type, conditions, doc, extra = {}) {
  return [
    [`resources/templates/${slug}/resource.json`, JSON.stringify({ schema_version: 1, git_id: `template-${slug}`, type: "elementor_library", slug, title,
      elementor_template_type: type, status: "publish", publication_approved: true, conditions, is_active_kit: false, ...extra }, null, 4) + "\n"],
    [`resources/templates/${slug}/elementor.json`, JSON.stringify({ schema_version: 1, elementor_version: "3", ...doc }, null, 4)],
  ];
}
const box = (id, settings, elements) => ({ id, elType: "container", isInner: false, settings: { flex_direction: "column", ...settings }, elements });
const widget = (id, widgetType, settings) => ({ id, elType: "widget", widgetType, settings, elements: [] });
const gT = (id) => ({ typography_typography: `globals/typography?id=${id}` });
const gC = (key, id) => ({ [key]: `globals/colors?id=${id}` });

/** The mobile menu as a popup on the WordPress menu, opened from the header's menu icon (#6). */
function popupTemplate(cta) {
  const doc = {
    document_settings: { width: { unit: "vw", size: 100, sizes: [] }, height_type: "fit_to_screen", horizontal_position: "right", vertical_position: "top",
      entrance_animation: "fadeInRight", exit_animation: "fadeInRight", close_button_position: "inside", background_background: "classic", background_color: "#FFFFFF" },
    elements: [box("g99pp00", { content_width: "full", padding: { unit: "px", top: "72", right: "28", bottom: "40", left: "28", isLinked: false }, flex_gap: { unit: "px", size: 28, column: "28", row: "28" } }, [
      // dropdown "none": inside the popup the menu is the list itself; the default collapses it to a second
      // hamburger below tablet width (Embodied, 2026-10-20).
      widget("g99pp01", "nav-menu", { menu: MENU_ID, layout: "vertical", dropdown: "none", align_items: "left", pointer: "none", submenu_icon: { value: "fas fa-chevron-down", library: "fa-solid" },
        __globals__: { color_menu_item: "globals/colors?id=text", menu_typography_typography: "globals/typography?id=secondary" } }),
      ...(cta ? [{ ...cta, id: "g99pp02" }] : []),
    ])],
  };
  return template(POPUP.slug, "Mobile menu", "popup", [], doc, { wp_post_id: POPUP.wpPostId, popup_display_settings: { triggers: [], timing: [] } });
}

/** Single post, archive, search results and 404, built on the kit's globals (#4). */
function blogTemplates(haveSlugs) {
  const out = [];
  const pad = { padding: { unit: "px", top: "72", right: "24", bottom: "72", left: "24", isLinked: false }, content_width: "boxed", boxed_width: { unit: "px", size: 1080, sizes: [] } };
  if (!haveSlugs.has("g99-single-post")) out.push(...template("g99-single-post", "Single post", "single-post", ["include/singular/post"], { document_settings: {}, elements: [
    // The house blog-post layout: main column (two thirds) = date and categories, title (h1), featured image,
    // content; sidebar (a third) = search, then the 5 latest posts. On phones the sidebar moves below the post.
    box("g99sp00", { ...pad, boxed_width: { unit: "px", size: 1180, sizes: [] }, flex_direction: "row", flex_direction_mobile: "column",
      flex_wrap: "nowrap", flex_gap: { unit: "px", size: 48, column: "48", row: "48" } }, [
      { ...box("g99sp10", { content_width: "full", width: { unit: "%", size: 66 }, width_mobile: { unit: "%", size: 100 },
        flex_gap: { unit: "px", size: 20, column: "20", row: "20" } }, [
        // Date and categories only (Elementor's default list is author, date, time, comments).
        widget("g99sp02", "post-info", { icon_list: [{ _id: "g99sp2a", type: "date" }, { _id: "g99sp2b", type: "terms", taxonomy: "category" }],
          __globals__: { ...gT("text"), ...gC("text_color", "text") } }),
        // The theme widgets need their dynamic tag spelled out: without it Elementor renders the widget's
        // default ("Add Your Heading Text Here", the grey placeholder image) on every post (White Orchid, 2026-11-18).
        widget("g99sp01", "theme-post-title", { header_size: "h1", title: "", __dynamic__: { title: tag("g99sp01-title", "post-title") },
          __globals__: { ...gT("primary"), ...gC("title_color", "primary") } }),
        widget("g99sp03", "theme-post-featured-image", { __dynamic__: { image: tag("g99sp03-image", "post-featured-image") } }),
        widget("g99sp04", "theme-post-content", { __globals__: { ...gT("text"), ...gC("text_color", "text") } }),
        widget("g99sp05", "post-navigation", {}),
      ]), isInner: true },
      { ...box("g99sp20", { content_width: "full", width: { unit: "%", size: 30 }, width_mobile: { unit: "%", size: 100 },
        flex_gap: { unit: "px", size: 24, column: "24", row: "24" } }, [
        widget("g99sp21", "search-form", { skin: "classic", placeholder: "Search articles…", __globals__: { ...gT("text") } }),
        widget("g99sp22", "heading", { title: "Recent Posts", header_size: "h3", __globals__: { ...gT("secondary"), ...gC("title_color", "primary") } }),
        widget("g99sp23", "posts", { _skin: "classic", classic_columns: "1", classic_columns_tablet: "1", classic_columns_mobile: "1",
          classic_posts_per_page: 5, classic_thumbnail: "none", classic_show_excerpt: "", classic_show_read_more: "", classic_meta_data: [],
          posts_post_type: "post", orderby: "post_date", order: "desc", pagination_type: "",
          __globals__: { ...gC("classic_title_color", "primary"), classic_title_typography_typography: "globals/typography?id=text" } }),
      ]), isInner: true },
    ])] }));
  const archive = (slug, title, cond, heading) => template(slug, title, "archive", cond, { document_settings: {}, elements: [
    box(`${hash(slug, 4)}a0`, { ...pad, flex_gap: { unit: "px", size: 32, column: "32", row: "32" } }, [
      heading ? widget(`${hash(slug, 4)}a1`, "theme-archive-title", { header_size: "h1", __globals__: { ...gT("primary"), ...gC("title_color", "primary") } }) : null,
      widget(`${hash(slug, 4)}a2`, "archive-posts", { archive_classic_columns: "3", archive_classic_columns_tablet: "2", archive_classic_columns_mobile: "1",
        nothing_found_message: "Nothing here yet.", __globals__: { ...gC("classic_title_color", "primary") } }),
    ].filter(Boolean))] });
  if (!haveSlugs.has("g99-archive")) out.push(...archive("g99-archive", "Blog archive", ["include/archive"], true));
  if (!haveSlugs.has("g99-search")) out.push(...archive("g99-search", "Search results", ["include/archive/search"], true));
  if (!haveSlugs.has("g99-404")) out.push(...template("g99-404", "404 page", "error-404", ["include/singular/not_found404"], { document_settings: {}, elements: [
    box("g99e400", { ...pad, align_items: "center", flex_gap: { unit: "px", size: 20, column: "20", row: "20" } }, [
      widget("g99e401", "heading", { title: "This page is not here", header_size: "h1", align: "center", __globals__: { ...gT("primary"), ...gC("title_color", "primary") } }),
      widget("g99e402", "text-editor", { editor: "<p>The link may be old, or the page has moved. The home page has everything else.</p>", align: "center", __globals__: { ...gT("text"), ...gC("text_color", "text") } }),
      widget("g99e403", "button", { text: "Go to the home page", link: { url: "{{SITE_URL}}/", is_external: "", nofollow: "" }, align: "center",
        __globals__: { ...gT("accent"), ...gC("background_color", "accent") } }),
    ])] }));
  return out;
}

/** The Blogs page: the Posts widget on the kit (#4). Only when the repo has no blog page. */
function blogPage(haveBlog) {
  if (haveBlog) return [];
  const doc = { schema_version: 1, elementor_version: "3", document_settings: { hide_title: "yes" }, elements: [
    box("g99bl00", { padding: { unit: "px", top: "72", right: "24", bottom: "72", left: "24", isLinked: false }, content_width: "boxed", boxed_width: { unit: "px", size: 1080, sizes: [] },
      flex_gap: { unit: "px", size: 32, column: "32", row: "32" } }, [
      widget("g99bl01", "heading", { title: "Blog", header_size: "h1", __globals__: { ...gT("primary"), ...gC("title_color", "primary") } }),
      widget("g99bl02", "posts", { classic_columns: "3", classic_columns_tablet: "2", classic_columns_mobile: "1", classic_posts_per_page: 9, pagination_type: "numbers",
        nothing_found_message: "No posts yet.", __globals__: { ...gC("classic_title_color", "primary") } }),
    ])] };
  return [
    ["resources/pages/blog/resource.json", JSON.stringify({ schema_version: 1, git_id: "page-blog-g99gen", type: "page", slug: "blog", title: "Blog", status: "publish",
      publication_approved: true, excerpt: "", menu_order: 0, page_template: "default", content: "" }, null, 4)],
    ["resources/pages/blog/elementor.json", JSON.stringify(doc, null, 4)],
  ];
}

// ---------------------------------------------------------- saved sections ---
const textOf = (s) => String(s).replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim().toLowerCase();
// The words a visitor reads in a converted container: text fields only, never ids or setting values.
const TEXT_KEYS = new Set(["title", "editor", "text", "html", "description_text", "title_text", "testimonial_content", "testimonial_name",
  "testimonial_job", "tab_title", "item_title", "caption", "alert_title", "alert_description", "inner_text", "prefix", "suffix"]);
function wordsOfDoc(el) {
  const out = [];
  (function v(o) {
    if (Array.isArray(o)) return o.forEach(v);
    if (!o || typeof o !== "object") return;
    for (const [k, x] of Object.entries(o)) { if (typeof x === "string" && TEXT_KEYS.has(k)) out.push(x); else if (x && typeof x === "object") v(x); }
  })(el);
  return textOf(out.join(" "));
}
/** Share of the longer text's words the two have in common (as a multiset). */
function sameWords(a, b) {
  const A = a.split(" ").filter(Boolean), B = b.split(" ").filter(Boolean);
  if (!A.length || !B.length) return 0;
  const m = new Map(); for (const w of A) m.set(w, (m.get(w) || 0) + 1);
  let common = 0; for (const w of B) if (m.get(w)) { common++; m.set(w, m.get(w) - 1); }
  return common / Math.max(A.length, B.length);
}

/**
 * Sections the pages repeat word for word (a consultation band, a therapists strip) become one saved
 * template each, placed on every page with the Template widget: one edit updates them all (#7).
 * A source block counts when its text (20+ characters) appears as a top-level block on two or more
 * pages; on each page the converted container whose text equals it is swapped for a Template widget.
 */
// Template ids already taken (this push's files and the repo's templates), and the ids of the repo's own slugs.
// Every push numbered its saved sections from SECTION_BASE_ID again: Drip Docx ended with four different
// sections on 990910, so the Template widget on a page showed whichever WordPress kept.
function templateIds(files, repoDir) {
  const taken = new Set(), bySlug = new Map();
  const note = (slug, text) => { try { const id = Number(JSON.parse(text).wp_post_id); if (id) { taken.add(id); bySlug.set(slug, id); } } catch (e) { /* not a resource */ } };
  const dir = repoDir && path.join(repoDir, "resources", "templates");
  for (const slug of dir && fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const rel = path.join(dir, slug, "resource.json");
    if (fs.existsSync(rel)) note(slug, fs.readFileSync(rel, "utf8"));
  }
  for (const [k, v] of files) { const m = k.match(/^resources\/templates\/([^/]+)\/resource\.json$/); if (m) note(m[1], v); }
  return { taken, bySlug };
}

// ------------------------------------------------------------------ popups ---
/** A page's own popup: resources/templates/g99-popup-<page>--<slug> (before Dec 2026). Its page owns it (shipScope, keepWaveOnly). */
const POPUP_OF_PAGE = /^resources\/templates\/g99-popup-(.+?)--[^/]+\//;
/**
 * The page a popup belongs to: its resource's g99_popup_page, else the old "--" folder name. A popup folder is now
 * named as WordPress names the post ("g99-popup-about-us-bio-x": WordPress turns "--" into "-"), so the admin sync's
 * export lands in the same folder (Twin Cities Periodontics, 9 Dec 2026: two folders, one git_id, six "-2" copies).
 */
function popupPageOf(k, files) {
  const m = k.match(/^resources\/templates\/(g99-popup-[^/]+)\//);
  if (!m) return null;
  try { const r = JSON.parse(files.get(`resources/templates/${m[1]}/resource.json`) || "null"); if (r && r.g99_popup_page) return r.g99_popup_page; } catch (e) { /* not json */ }
  const old = k.match(POPUP_OF_PAGE);
  return old ? old[1] : null;
}

/**
 * The design's dialogs (doctor bios behind "Read bio") as Elementor Popups. The agent writes each one as a top-level
 * container marked `g99_popup: "<slug>"` and links its opener to "#g99-popup:<slug>" (RULES.md "Popups"); here the
 * container moves into a popup template and the opener gets Elementor's popup link and the "popup" dynamic tag (Pro
 * loads a popup only when a tag asks for it: see the mobile menu icon in finishChrome).
 * @returns {{notes:string[], warnings:string[]}}
 */
function dialogPopups(files, repoDir) {
  const notes = [], warnings = [], removeDirs = [];
  const resOf = (rel) => { try { return JSON.parse(files.has(rel) ? files.get(rel) : fs.readFileSync(path.join(repoDir, rel), "utf8")); } catch (e) { return null; } };
  const ids = templateIds(files, repoDir);
  let next = SECTION_BASE_ID + 100;
  const idFor = (slug) => { if (ids.bySlug.has(slug)) return ids.bySlug.get(slug); while (ids.taken.has(next)) next++; ids.taken.add(next); return next; };
  const clean = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "popup";
  for (const rel of docsIn(files, /^resources\/pages\/[^/]+\/elementor\.json$/)) {
    const page = rel.split("/")[2];
    const doc = JSON.parse(files.get(rel));
    const boxes = (doc.elements || []).filter((e) => e.elType === "container" && (e.settings || {}).g99_popup);
    const openers = new Map();   // slug -> elements linking to it
    walk(doc.elements || [], (el) => {
      const url = String((((el.settings || {}).link) || {}).url || "");
      const m = url.match(/^#g99-popup:(.+)$/);
      if (m) { const k = clean(m[1]); if (!openers.has(k)) openers.set(k, []); openers.get(k).push(el); }
    });
    if (!boxes.length && !openers.size) continue;
    const made = [];
    for (const b of boxes) {
      const key = clean(b.settings.g99_popup);
      // The folder as WordPress names the post; the git_id as before, so a popup the site already has is updated,
      // not made again. A folder of the old name is removed (it holds the same git_id), and the ID is the one the
      // site's post has: the folder that holds this git_id.
      const oldSlug = `g99-popup-${page}--${key}`;
      const slug = `g99-popup-${page}-${key}`.replace(/-{2,}/g, "-");
      const gitId = `template-${oldSlug}`;
      const holder = [oldSlug, slug].map((s) => ({ s, r: resOf(`resources/templates/${s}/resource.json`) })).find((x) => x.r && x.r.git_id === gitId && x.r.wp_post_id);
      const id = holder ? Number(holder.r.wp_post_id) : idFor(slug);
      ids.taken.add(id);
      if (repoDir && fs.existsSync(path.join(repoDir, "resources", "templates", oldSlug))) removeDirs.push(`resources/templates/${oldSlug}`);
      for (const k of [...files.keys()]) if (k.startsWith(`resources/templates/${oldSlug}/`)) files.delete(k);
      const box = JSON.parse(JSON.stringify(b));
      delete box.settings.g99_popup;
      const width = Number(((box.settings.boxed_width || box.settings.width || {}).size)) || 760;
      const popupDoc = { document_settings: {
        width: { unit: "px", size: Math.min(Math.max(width, 360), 1200), sizes: [] }, width_mobile: { unit: "vw", size: 92, sizes: [] },
        height_type: "auto", horizontal_position: "center", vertical_position: "center", overlay: "yes",
        overlay_background_background: "classic", overlay_background_color: "#000000A6",
        entrance_animation: "fadeIn", exit_animation: "fadeIn", close_button_position: "inside", prevent_scroll: "yes" },
        elements: [box] };
      for (const [k, v] of template(slug, String(b.settings._title || "Popup").replace(/^Popup:\s*/i, "Popup: "), "popup", [], popupDoc,
        { git_id: gitId, g99_popup_page: page, wp_post_id: id, popup_display_settings: { triggers: [], timing: [] } })) files.set(k, v);
      for (const el of openers.get(key) || []) {
        el.settings.link = { ...el.settings.link, url: "#elementor-action%3Aaction%3Dpopup%3Aopen%26settings%3D"
          + encodeURIComponent(Buffer.from(JSON.stringify({ id: String(id), toggle: false })).toString("base64")) };
        el.settings.__dynamic__ = { ...(el.settings.__dynamic__ || {}), link: `[elementor-tag id="${hash(slug)}" name="popup" settings="${encodeURIComponent(JSON.stringify({ popup: String(id) }))}"]` };
      }
      if (!(openers.get(key) || []).length) warnings.push(`${page}: popup "${key}" has no button that opens it`);
      openers.delete(key);
      made.push(key);
    }
    // A link to a popup the page does not have would go nowhere: it is taken off, and said.
    for (const [key, els] of openers) { for (const el of els) el.settings.link = { ...el.settings.link, url: "" }; warnings.push(`${page}: "${key}" links to a popup the page does not have (link removed)`); }
    doc.elements = (doc.elements || []).filter((e) => !boxes.includes(e));
    files.set(rel, JSON.stringify(doc, null, 4));
    if (made.length) notes.push(`${page}: ${made.length} dialog(s) as Elementor Popups (${made.slice(0, 4).join(", ")}${made.length > 4 ? ", …" : ""})`);
  }
  if (removeDirs.length) notes.push(`popup folder(s) renamed as WordPress names them: ${removeDirs.length}`);
  return { notes, warnings, removeDirs };
}

function savedSections(files, sources, { topLevelChunks, repoDir }) {
  const blocksBy = new Map();   // text -> Set(slug)
  for (const [slug, html] of Object.entries(sources)) {
    // The page's sections as the fallback reads them: <main> and a Claude Design export's wrappers opened. A
    // labelled nav or footer is the site's header/footer (Theme Builder), never a saved section.
    const isChrome = (c) => /^<(header|nav|footer)\b/i.test(c) || /\bdata-screen-label=["'][^"']*\b(nav|navigation|header|footer)\b/i.test(c.slice(0, c.indexOf(">") + 1));
    const blocks = require("./elementor-agent/sectionFallback").sourceBlocks(String(html));
    // What comes before the nav is its top bar (address, phone, "Pay Online"): part of the site header. Twin Cities
    // Periodontics, Dec 2026: the top bar was saved as "Section: 3555 louisiana ave s…" on 3 pages, then the header
    // template took it over and the saved template shipped unused.
    const navAt = blocks.findIndex(isChrome);
    for (const [i, c] of blocks.entries()) {
      if (/^<(script|style)\b/i.test(c) || isChrome(c) || i < navAt) continue;
      const t = textOf(c);
      if (t.split(" ").length < 6) continue;
      if (!blocksBy.has(t)) blocksBy.set(t, new Set());
      blocksBy.get(t).add(slug);
    }
  }
  const repeated = [...blocksBy].filter(([, s]) => s.size >= 2).map(([t]) => t);
  const out = [];
  const ids = templateIds(files, repoDir);
  const RESERVED = new Set([SECTION_BASE_ID + 90, SECTION_BASE_ID + 91]);   // page-title banner, consultation CTA
  let next = SECTION_BASE_ID;
  const idFor = (slug) => {
    if (ids.bySlug.has(slug)) return ids.bySlug.get(slug);   // the same section again keeps its id
    while (ids.taken.has(next) || RESERVED.has(next)) next++;
    ids.taken.add(next);
    return next;
  };
  for (const t of repeated) {
    let saved = null;
    const pages = [];
    for (const rel of docsIn(files, /^resources\/pages\/[^/]+\/elementor\.json$/)) {
      const doc = JSON.parse(files.get(rel));
      const i = (doc.elements || []).findIndex((e) => e.elType === "container" && sameWords(wordsOfDoc(e), t) >= 0.9);
      if (i < 0) continue;
      if (!saved) saved = JSON.parse(JSON.stringify(doc.elements[i]));
      pages.push({ rel, doc, i });
    }
    if (!saved || pages.length < 2) continue;
    const slug = "g99-section-" + hash(t, 6);
    const id = idFor(slug);
    const title = `${sectionKind(saved)}: ` + t.split(" ").slice(0, 6).join(" ");
    for (const p of pages) {
      p.doc.elements[p.i] = box(`g99tw${hash(slug + p.rel, 2)}`, { content_width: "full", padding: { unit: "px", top: "0", right: "0", bottom: "0", left: "0", isLinked: false }, _title: title },
        [widget(`g99tm${hash(slug + p.rel, 2)}`, "template", { template_id: String(id) })]);
      files.set(p.rel, JSON.stringify(p.doc, null, 4));
    }
    for (const [k, v] of template(slug, title, "container", [], { document_settings: {}, elements: [saved] }, { wp_post_id: id })) files.set(k, v);
    out.push(`${title}… on ${pages.length} pages`);
  }
  return out;
}

// ------------------------------------------------------------------ the push ---
// ---------------------------------------------------------------------------------------------------------
// The page-title banner and the closing consultation band, saved once and placed with the Template widget
// on every page, as the team's reference sites do (title banner on 262 pages, CTA on 255). Each page had its
// own copy before (Embodied verification, 2026-10-21, #7/#12).
const tag = (key, name, settings = {}) => `[elementor-tag id="${hash(key, 4)}" name="${name}" settings="${encodeURIComponent(JSON.stringify(settings))}"]`;
const widgetsOf = (el) => { const out = []; (function v(x) { if (x.elType === "widget") out.push(x); (x.elements || []).forEach(v); })(el); return out; };
const plain = (s) => String(s || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

// A page's top-level elements that are its own content: not the "Kept sections' CSS" holder, the site header or
// footer, or a top bar (all go to the Theme Builder). The banner is the first of them, the closing CTA the last.
const NOT_CONTENT = /^(kept sections' css|site header|site footer|header|footer|top ?bar|utility bar|announcement( bar)?)$/i;
const contentAt = (doc) => (doc.elements || []).map((e, i) => ({ e, i })).filter(({ e }) => !NOT_CONTENT.test(String((e.settings || {})._title || "").trim()));
const isEyebrowHead = (x) => x.widgetType === "heading" && !/^h[1-6]$/.test(String((x.settings || {}).header_size || "h2"));
// A breadcrumb: an Icon List, or a line that starts at a "Home" link ("Home / Services / Gum Disease").
const isCrumb = (x) => {
  if (x.widgetType === "icon-list") return true;
  if (!["text-editor", "heading"].includes(x.widgetType)) return false;
  const t = String((x.settings || {}).editor || (x.settings || {}).title || "");
  return /<a\b[^>]*>\s*home\s*<\/a>/i.test(t) || /^home\s*[/›»>|·]/i.test(plain(t));
};
/** The container (the banner itself or one inside it) that carries the banner's background photo. */
function bgHolder(el) {
  let found = null;
  (function v(x) { if (found || x.elType !== "container") return; const u = ((x.settings || {}).background_image || {}).url; if (u) { found = x; return; } (x.elements || []).forEach(v); })(el);
  return found;
}
const mediaId = (o) => String((o || {}).id || (o || {}).url || "");

/** A title banner: one H1, an optional eyebrow and breadcrumb, at most two images (a photo and a decoration), no buttons. */
function bannerParts(el) {
  if (!el || el.elType !== "container") return null;
  const w = widgetsOf(el);
  const OK = ["heading", "text-editor", "image", "icon-list", "icon", "divider", "spacer"];
  if (w.length > 8 || w.some((x) => !OK.includes(x.widgetType))) return null;
  const h1 = w.filter((x) => x.widgetType === "heading" && (x.settings || {}).header_size === "h1");
  const images = w.filter((x) => x.widgetType === "image");
  if (h1.length !== 1 || images.length > 2) return null;
  const at = w.indexOf(h1[0]);
  const crumb = w.find(isCrumb) || null;
  if (w.some((x) => x.widgetType === "icon-list" && x !== crumb)) return null;
  const eyebrow = w.slice(0, at).find((x) => x !== crumb && (x.widgetType === "text-editor" || isEyebrowHead(x))) || null;
  const after = w.slice(at + 1).filter((x) => x !== crumb && (x.widgetType === "text-editor" || (x.widgetType === "heading" && !isEyebrowHead(x))));
  return { h1: h1[0], eyebrow, crumb, images, image: images[0] || null, after, bg: bgHolder(el) };
}
/** Banners of one style share a template: same background kind and the same widgets in the same order. */
function bannerStyle(el, m) {
  const role = (x) => (x === m.crumb ? "crumb" : x === m.eyebrow ? "eyebrow" : x === m.h1 ? "h1" : m.after.includes(x) ? null : x.widgetType);
  return (m.bg ? "photo" : "plain") + ":" + widgetsOf(el).map(role).filter(Boolean).join(",");
}

const BUTTON_TO_US = /contact|consult|tel:|book|appointment|schedule|refer|#form/i;
const BUTTON_SAYS = /consult|contact|call|book|appointment|schedule|refer|forms?\b|visit|get started/i;
const isForm = (x) => x.widgetType === "form" || (x.widgetType === "html" && /<form\b|g99-form|form-tracking/i.test(String((x.settings || {}).html || "")));
/** A closing call to action: one to three headings (no H1), buttons to contact / book / call / forms, or a form. */
function ctaBand(el) {
  if (!el || el.elType !== "container") return null;
  const w = widgetsOf(el);
  if (w.some((x) => x.widgetType === "template")) return null;
  const heads = w.filter((x) => x.widgetType === "heading" && !isEyebrowHead(x));
  const form = w.some(isForm);
  const buttons = w.filter((x) => x.widgetType === "button");
  if (w.length > 14 || !heads.length || heads.length > 3 || heads.some((h) => (h.settings || {}).header_size === "h1") || (!buttons.length && !form)) return null;
  const toUs = buttons.filter((b) => BUTTON_TO_US.test(String(((b.settings || {}).link || {}).url || "")) || BUTTON_SAYS.test(String((b.settings || {}).text || ""))).length + (form ? 2 : 0);
  return toUs ? { score: toUs, el } : null;
}
/** An Instagram strip: it names Instagram or links to it, and shows three or more photos. */
function instagramBand(el) {
  if (!el || el.elType !== "container") return null;
  const w = widgetsOf(el);
  if (w.some((x) => x.widgetType === "template")) return null;
  if (!/instagram/.test(wordsOfDoc(el)) && !/instagram\.com/i.test(JSON.stringify(el))) return null;
  const photos = w.filter((x) => x.widgetType === "image").length + 3 * w.filter((x) => ["image-gallery", "gallery", "image-carousel"].includes(x.widgetType)).length;
  return photos >= 3 ? { el } : null;
}
/** What a saved section is, for its name in Templates. */
const sectionKind = (el) => (instagramBand(el) ? "Instagram" : ctaBand(el) ? "CTA" : "Section");

const placeTemplate = (key, title, id) => box(`g99tw${hash(key, 2)}`, { content_width: "full", padding: { unit: "px", top: "0", right: "0", bottom: "0", left: "0", isLinked: false }, _title: title },
  [widget(`g99tm${hash(key, 2)}`, "template", { template_id: String(id) })]);

/**
 * The page-title banner, the closing CTAs and the Instagram strip as saved templates placed with the Template widget,
 * as AIVI has them (Page title banner, two CTA templates, Instagram):
 *  - one banner template per banner style (inner pages), its title, breadcrumb and photo dynamic;
 *  - one CTA template per distinct closing CTA: pages with the same CTA share it;
 *  - one Instagram template per distinct strip.
 * The most used banner and CTA keep the slugs placeholder pages and the acceptance check use.
 */
function savedBands(files, { order = [], repoDir = null } = {}) {
  const notes = [];
  const rels = docsIn(files, /^resources\/pages\/[^/]+\/elementor\.json$/)
    .map((rel) => ({ rel, slug: rel.split("/")[2] }))
    .filter((p) => p.slug !== "brand-guide")
    .sort((a, b) => (order.indexOf(a.slug) + 1 || 99) - (order.indexOf(b.slug) + 1 || 99));
  const pages = rels.map((p) => ({ ...p, doc: JSON.parse(files.get(p.rel)) }));
  const ids = templateIds(files, repoDir);
  let next = SECTION_BASE_ID + 60;
  const idFor = (slug, fixed) => {
    if (ids.bySlug.has(slug)) return ids.bySlug.get(slug);
    if (fixed) { ids.taken.add(fixed); return fixed; }
    while (ids.taken.has(next) || next === SECTION_BASE_ID + 90 || next === SECTION_BASE_ID + 91) next++;
    ids.taken.add(next);
    return next;
  };
  const words = (el) => wordsOfDoc(el);
  // Same words (90%) = the same section.
  const grouped = (list, key) => {
    const groups = [];
    for (const x of list) { const g = groups.find((g) => key(g[0], x)); if (g) g.push(x); else groups.push([x]); }
    return groups.sort((a, b) => b.length - a.length);
  };

  // ---- Page-title banners (not on the home page, whose hero is its own design).
  const withBanner = [];
  for (const p of pages) {
    if (p.slug === "home") continue;
    const first = contentAt(p.doc)[0];
    const m = first && bannerParts(first.e);
    if (m) withBanner.push({ p, i: first.i, el: first.e, m, style: bannerStyle(first.e, m) });
  }
  const styles = grouped(withBanner, (a, b) => a.style === b.style);
  styles.forEach((group, n) => {
    const slug = n ? `g99-page-title-${n + 1}` : "g99-page-title";
    const title = n ? `Page title banner ${n + 1}` : "Page title banner";
    const id = idFor(slug, n ? null : SECTION_BASE_ID + 90);
    const differs = (get) => group.length === 1 || new Set(group.map(get)).size > 1;
    // The photo changes per page (each page's featured image) when the pages' photos differ.
    const bgDynamic = !!group[0].m.bg && differs((x) => mediaId(x.m.bg.settings.background_image));
    const imgAt = bgDynamic ? -1 : group[0].m.images.findIndex((_, k) => group.every((x) => x.m.images[k]) && differs((x) => mediaId((x.m.images[k].settings || {}).image)));
    const eyebrowDynamic = !!group[0].m.eyebrow && differs((x) => plain((x.m.eyebrow.settings || {}).editor || (x.m.eyebrow.settings || {}).title));
    const model = JSON.parse(JSON.stringify(group[0].el));
    const m = bannerParts(model);
    m.h1.settings = { ...m.h1.settings, title: "", __dynamic__: { ...(m.h1.settings.__dynamic__ || {}), title: tag("banner-title", "post-excerpt") } };
    if (m.eyebrow && eyebrowDynamic) {
      const key = m.eyebrow.widgetType === "heading" ? "title" : "editor";
      m.eyebrow.settings = { ...m.eyebrow.settings, [key]: "", __dynamic__: { ...(m.eyebrow.settings.__dynamic__ || {}), [key]: tag("banner-eyebrow", "post-title") } };
    }
    if (m.crumb) {
      // The breadcrumb's last step is the page's title: the steps before it stay as they are.
      const s = m.crumb.settings || {};
      if (m.crumb.widgetType === "icon-list" && (s.icon_list || []).length) {
        const last = s.icon_list[s.icon_list.length - 1];
        last.text = ""; last.__dynamic__ = { ...(last.__dynamic__ || {}), text: tag("banner-crumb", "post-title") };
      } else {
        const key = m.crumb.widgetType === "heading" ? "title" : "editor";
        const html = String(s[key] || "").replace(/^\s*<p[^>]*>|<\/p>\s*$/gi, "");
        const cut = html.lastIndexOf("</a>");
        const tail = cut >= 0 ? html.slice(cut + 4) : "";
        const sep = (tail.match(/^\s*(<span\b[^>]*>[^<]*<\/span>|[/›»>|·])\s*/) || [""])[0];
        const before = cut >= 0 ? html.slice(0, cut + 4) + (sep || " / ") : '<a href="/">Home</a> / ';
        m.crumb.settings = { ...s, [key]: "", __dynamic__: { ...(s.__dynamic__ || {}), [key]: tag("banner-crumb", "post-title", { before }) } };
      }
    }
    if (bgDynamic) { const h = bgHolder(model); if (h) h.settings = { ...h.settings, __dynamic__: { ...(h.settings.__dynamic__ || {}), background_image: tag("banner-bg", "post-featured-image") } }; }
    if (imgAt >= 0) m.images[imgAt].settings = { ...m.images[imgAt].settings, __dynamic__: { ...(m.images[imgAt].settings.__dynamic__ || {}), image: tag("banner-image", "post-featured-image") } };
    // The banner holds the title, eyebrow, breadcrumb and images only; a page's extra intro line goes in a section of its own below.
    (function strip(x) { x.elements = (x.elements || []).filter((c) => !m.after.includes(c)); x.elements.forEach(strip); })(model);
    for (const [k, v] of template(slug, title, "container", [], { document_settings: {}, elements: [model] }, { wp_post_id: id })) files.set(k, v);
    for (const x of group) {
      const { p, m: b } = x;
      const resRel = `resources/pages/${p.slug}/resource.json`;
      if (files.has(resRel)) {
        const r = JSON.parse(files.get(resRel));
        r.excerpt = plain(b.h1.settings.title);
        const img = bgDynamic ? mediaId(b.bg.settings.background_image) : imgAt >= 0 ? String(((b.images[imgAt].settings || {}).image || {}).id || "") : "";
        if (/^media:/.test(img)) r.featured_image = img;
        files.set(resRel, JSON.stringify(r, null, 4) + "\n");
      }
      // The intro keeps the background it sat on: White Orchid's About intro is ivory text on the dark banner, and
      // a plain box left it ivory on the ivory page (sandbox ship, 18 Nov 2026).
      const bg = Object.fromEntries(Object.entries(x.el.settings || {}).filter(([k]) => /^background_/.test(k)));
      const extra = b.after.map((w) => box(`g99ti${hash(p.slug + w.id, 2)}`, { content_width: "boxed", padding: { unit: "px", top: "24", right: "16", bottom: Object.keys(bg).length ? "48" : "0", left: "16", isLinked: false }, _title: "Intro", ...bg }, [w]));
      p.doc.elements.splice(x.i, 1, placeTemplate(slug + p.slug, title, id), ...extra);
      p.changed = true;
    }
    const dyn = ["title", bgDynamic || imgAt >= 0 ? "photo" : "", m.crumb ? "breadcrumb" : "", eyebrowDynamic ? "eyebrow" : ""].filter(Boolean).join(", ");
    notes.push(`${title.toLowerCase()} template on ${group.length} page(s): ${group.map((x) => x.p.slug).join(", ")} (${dyn} dynamic)`);
  });

  // ---- Closing CTAs: the last content section, one template per distinct CTA (pages with the same one share it).
  const bands = [];
  for (const p of pages) {
    const all = contentAt(p.doc);
    const last = all[all.length - 1];
    // Never the page's first section: that is its hero or banner, not a closing CTA.
    const b = all.length >= 2 && ctaBand(last.e);
    if (b) bands.push({ p, i: last.i, el: last.e, score: b.score, words: words(last.e) });
  }
  const ctas = grouped(bands, (a, b) => sameWords(a.words, b.words) >= 0.9)
    .sort((a, b) => b.length - a.length || Math.max(...b.map((x) => x.score)) - Math.max(...a.map((x) => x.score)));
  ctas.forEach((group, n) => {
    const slug = n ? `g99-cta-${hash(group[0].words, 6)}` : "g99-consultation-cta";
    const title = n ? `CTA: ${group[0].words.split(" ").slice(0, 5).join(" ")}` : "Consultation CTA";
    const id = idFor(slug, n ? null : SECTION_BASE_ID + 91);
    const best = group.reduce((a, x) => (x.score > a.score ? x : a), group[0]);
    for (const [k, v] of template(slug, title, "container", [], { document_settings: {}, elements: [JSON.parse(JSON.stringify(best.el))] }, { wp_post_id: id })) files.set(k, v);
    for (const x of group) { x.p.doc.elements.splice(x.i, 1, placeTemplate(slug + x.p.slug, title, id)); x.p.changed = true; }
    notes.push(`${n ? title : "consultation CTA"} template on ${group.length} page(s): ${group.map((x) => x.p.slug).join(", ")}`);
  });

  // ---- Instagram strips (only when the design has one).
  const strips = [];
  for (const p of pages) for (const { e, i } of contentAt(p.doc)) if (instagramBand(e)) strips.push({ p, i, el: e, words: words(e) });
  grouped(strips, (a, b) => sameWords(a.words, b.words) >= 0.9).forEach((group, n) => {
    const slug = n ? `g99-instagram-${n + 1}` : "g99-instagram";
    const title = n ? `Instagram ${n + 1}` : "Instagram";
    const id = idFor(slug);
    for (const [k, v] of template(slug, title, "container", [], { document_settings: {}, elements: [JSON.parse(JSON.stringify(group[0].el))] }, { wp_post_id: id })) files.set(k, v);
    for (const x of group) { x.p.doc.elements.splice(x.i, 1, placeTemplate(slug + x.p.slug, title, id)); x.p.changed = true; }
    notes.push(`${title} template on ${group.length} page(s): ${group.map((x) => x.p.slug).join(", ")}`);
  });

  for (const p of pages) if (p.changed) files.set(p.rel, JSON.stringify(p.doc, null, 4));
  return notes;
}

// Every internal link to a page the site does not have gets that page: the title banner, one line that the
// page is being prepared, the consultation CTA. The live site's menu keeps its real URLs and nothing 404s
// (#22: 11 of 16 menu items were 404s); the build that writes the real page replaces it (same slug).
const NOT_A_PAGE = new Set(["", "blog", "wp-admin", "wp-login", "feed", "category", "tag", "author", "search", "cart", "checkout", "my-account"]);
function placeholderPages(files, repoDir, { businessName = "", removed = [] } = {}) {
  // A page removed on purpose (SL.removedPages) is not made again: its links are taken off instead.
  const has = new Set(removed);
  for (const g of ["pages", "posts"]) { try { for (const d of fs.readdirSync(path.join(repoDir, "resources", g))) has.add(d); } catch (e) { /* none */ } }
  for (const k of files.keys()) { const m = k.match(/^resources\/(?:pages|posts)\/([^/]+)\/resource\.json$/); if (m) has.add(m[1]); }
  const label = new Map();
  const want = new Map();
  const note = (slug, text) => { if (slug && !NOT_A_PAGE.has(slug) && !has.has(slug)) { want.set(slug, true); if (text && !label.has(slug)) label.set(slug, text); } };
  const DL = require("./dead-links");
  if (files.has("resources/menus.json")) for (const mn of JSON.parse(files.get("resources/menus.json")).menus || []) for (const it of mn.items || []) note(DL.internalSlug(it.url), it.title);
  for (const rel of docsIn(files, /^resources\/(?:pages|templates)\/[^/]+\/elementor\.json$/)) walk(JSON.parse(files.get(rel)).elements || [], (el) => {
    const s = el.settings || {};
    const urls = [s.link && s.link.url, ...((s.icon_list || []).map((r) => r.link && r.link.url))];
    for (const u of urls) note(DL.internalSlug(u), plain(s.text || ""));
    for (const m of String(s.editor || s.title || "").matchAll(/href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) note(DL.internalSlug(m[1]), plain(m[2]));
  });
  const bannerRel = "resources/templates/g99-page-title/resource.json", ctaRel = "resources/templates/g99-consultation-cta/resource.json";
  const idOf = (rel) => { if (files.has(rel)) return JSON.parse(files.get(rel)).wp_post_id; try { return JSON.parse(fs.readFileSync(path.join(repoDir, rel), "utf8")).wp_post_id; } catch (e) { return null; } };
  const banner = idOf(bannerRel), cta = idOf(ctaRel);
  const name = String(businessName).replace(/\s+[-–|]\s+.*$/, "").trim();
  const made = [];
  for (const slug of want.keys()) {
    const title = label.get(slug) && label.get(slug).length <= 40 ? label.get(slug) : slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    const els = [];
    if (banner) els.push(placeTemplate("ph-banner" + slug, "Page title banner", banner));
    // css_classes "g99-placeholder" (lib/placeholder.js): how the scan, the migration and the builders know this
    // page is our empty stub, whatever its line says. Keep it if the stub is redesigned.
    els.push(box(`g99ph${hash(slug, 3)}`, { content_width: "boxed", padding: { unit: "px", top: "64", right: "16", bottom: "64", left: "16", isLinked: false }, _title: "Coming soon", css_classes: PLACEHOLDER_CLASS },
      [widget(`g99pt${hash(slug, 3)}`, "text-editor", { editor: `<p>We're preparing this page. In the meantime, ${name ? `contact ${name}` : "get in touch"} below and we'll be glad to help.</p>`, align: "center" })]));
    if (cta) els.push(placeTemplate("ph-cta" + slug, "Consultation CTA", cta));
    files.set(`resources/pages/${slug}/resource.json`, JSON.stringify({ schema_version: 1, git_id: `page-${slug}-g99ph`, type: "page", slug, title, status: "publish",
      publication_approved: true, excerpt: title, menu_order: 0, page_template: "default", content: "", g99_placeholder: true }, null, 4) + "\n");
    // hide_title: the banner shows the title; without it Hello Elementor printed it a second time above.
    files.set(`resources/pages/${slug}/elementor.json`, JSON.stringify({ schema_version: 1, elementor_version: "3", document_settings: { hide_title: "yes" }, elements: els }, null, 4));
    files.set(`resources/pages/${slug}/seo.json`, JSON.stringify({ schema_version: 1, provider: "rank_math", fields: { rank_math_title: `${title} | ${name}`.slice(0, 70), rank_math_description: "" } }, null, 4));
    made.push(slug);
  }
  // A placeholder an earlier ship made, before the banner / CTA templates existed, gets them now: without the
  // banner it has no title on the page at all (#8 dynamic tags, Drip Docx 6 Nov: 13 of 24 pages).
  let pagesDir = []; try { pagesDir = fs.readdirSync(path.join(repoDir, "resources", "pages")); } catch (e) { /* none */ }
  for (const slug of new Set([...pagesDir, ...docsIn(files, /^resources\/pages\/[^/]+\/elementor\.json$/).map((r) => r.split("/")[2])])) {
    if (made.includes(slug)) continue;
    const resRel = `resources/pages/${slug}/resource.json`, elRel = `resources/pages/${slug}/elementor.json`;
    const read = (rel) => { if (files.has(rel)) return files.get(rel); try { return fs.readFileSync(path.join(repoDir, rel), "utf8"); } catch (e) { return null; } };
    const res = read(resRel), el = read(elRel);
    if (!res || !el || !JSON.parse(res).g99_placeholder) continue;
    const doc = JSON.parse(el), uses = (id) => JSON.stringify(doc.elements || []).includes(`"template_id":"${id}"`);
    let changed = false;
    if (banner && !uses(banner)) { doc.elements.unshift(placeTemplate("ph-banner" + slug, "Page title banner", banner)); changed = true; }
    if (cta && !uses(cta)) { doc.elements.push(placeTemplate("ph-cta" + slug, "Consultation CTA", cta)); changed = true; }
    // A stub from before the tag gets it: its "Coming soon" section is marked like a new stub's.
    for (const el of doc.elements || []) {
      const s = el.settings || {};
      if (el.elType === "container" && s._title === "Coming soon" && !String(s.css_classes || "").includes(PLACEHOLDER_CLASS)) {
        s.css_classes = `${s.css_classes || ""} ${PLACEHOLDER_CLASS}`.trim(); el.settings = s; changed = true;
      }
    }
    if (!changed) continue;
    doc.document_settings = { ...(doc.document_settings || {}), hide_title: "yes" };
    files.set(elRel, JSON.stringify(doc, null, 4));
    made.push(slug);
  }
  return made;
}

// The footer's link columns ("Services", "Explore": an Icon List of the site's own pages under a heading)
// become WordPress menus shown by a vertical Nav Menu widget with the list's font and colours, so the links are
// edited in Appearance → Menus like the header's (#20 of the 21 Oct verification).
function footerMenus(files) {
  const rel = "resources/templates/g99-footer/elementor.json";
  if (!files.has(rel) || !files.has("resources/menus.json")) return [];
  const DL = require("./dead-links");
  const doc = JSON.parse(files.get(rel)), menus = JSON.parse(files.get("resources/menus.json"));
  const made = [];
  let menuId = 9002;
  while ((menus.menus || []).some((m) => Number(m.source_id) === menuId)) menuId++;
  walk(doc.elements || [], (el, parent) => {
    if (el.widgetType !== "icon-list" || !parent) return;
    const s = el.settings || {}, list = s.icon_list || [];
    if (list.length < 3 || !list.every((it) => DL.internalSlug((it.link || {}).url) !== null)) return;
    const sib = parent.elements || [], at = sib.indexOf(el);
    const head = sib.slice(0, at).reverse().find((x) => x.widgetType === "heading");
    const name = plain(head ? head.settings.title : "Links").replace(/&amp;/g, "&") || "Links";
    const slug = "g99-footer-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if ((menus.menus || []).some((m) => m.slug === slug)) return;
    const id = menuId++;
    menus.menus.push({ source_id: id, slug, name: `Footer: ${name} (Growth99)`, description: "", locations: [],
      items: list.map((it, i) => ({ source_id: id * 100 + i, parent_source_id: 0, menu_order: i + 1, title: plain(it.text), url: "{{SITE_URL}}" + ((it.link || {}).url || "/"),
        type: "custom", object: "custom", object_git_id: null, object_slug: null, target: "", attr_title: "", description: "", classes: [], xfn: "", elementskit_settings: null })) });
    const g = s.__globals__ || {};
    const typo = Object.fromEntries(Object.entries(s).filter(([k]) => k.startsWith("icon_typography_")).map(([k, v]) => [k.replace(/^icon_typography_/, "menu_typography_"), v]));
    el.widgetType = "nav-menu";
    el.settings = {
      menu: String(id), layout: "vertical", align_items: "left", pointer: "none", dropdown: "none", full_width: "",
      padding_horizontal_menu_item: { unit: "px", size: 0, sizes: [] }, padding_vertical_menu_item: { unit: "px", size: Math.round(Number(sizeOf(s.space_between) || 8) / 2), sizes: [] },
      menu_space_between: { unit: "px", size: 0, sizes: [] }, ...typo,
      ...(s.text_color ? { color_menu_item: s.text_color } : {}), ...(s.text_color_hover ? { color_menu_item_hover: s.text_color_hover, color_menu_item_active: s.text_color_hover } : {}),
      __globals__: Object.fromEntries(Object.entries({ menu_typography_typography: g.icon_typography_typography, color_menu_item: g.text_color, color_menu_item_hover: g.text_color_hover, color_menu_item_active: g.text_color_hover }).filter(([, v]) => v)),
      _title: `Footer menu: ${name}`,
    };
    made.push(name);
  });
  if (made.length) { files.set(rel, JSON.stringify(doc, null, 4)); files.set("resources/menus.json", JSON.stringify(menus, null, 4) + "\n"); }
  return made;
}

// Menu items for pages the site has point at the page itself (WordPress "Page" items), not a typed URL, so a
// slug change or the move to the client's own domain keeps them working (#20).
function menuPageItems(files, repoDir) {
  if (!files.has("resources/menus.json")) return 0;
  const DL = require("./dead-links");
  const gid = (slug) => {
    const rel = `resources/pages/${slug}/resource.json`;
    const r = files.has(rel) ? JSON.parse(files.get(rel)) : readJson(path.join(repoDir, rel));
    return r && r.git_id ? r.git_id : null;
  };
  const home = (() => { const s = readJson(path.join(repoDir, "resources", "site.json")); return s && s.front_page_git_id; })();
  const doc = JSON.parse(files.get("resources/menus.json"));
  let n = 0;
  for (const mn of doc.menus || []) for (const it of mn.items || []) {
    if (it.type !== "custom") continue;
    const slug = DL.internalSlug(it.url);
    if (slug === null) continue;
    const g = slug === "" ? home : gid(slug);
    if (!g) continue;
    Object.assign(it, { type: "post_type", object: "page", object_git_id: g, object_slug: slug === "" ? "home" : slug });
    n++;
  }
  if (n) files.set("resources/menus.json", JSON.stringify(doc, null, 4) + "\n");
  return n;
}

/** "er-home-v1-icon-heart" → "Heart icon"; the business name and build prefixes are dropped. */
function altFromName(ref, businessName = "") {
  const biz = String(businessName).replace(/\s+[-–|]\s+.*$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  let s = String(ref).toLowerCase();
  if (biz) s = s.split(biz).join(" ");
  s = s.replace(/\b(er|g99|home-v\d+|v\d+|img|image|photo|copy|final|\d+x\d+|\d+)\b/g, " ").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  const icon = /\bicon\b/.test(s);
  s = s.replace(/\bicon\b/g, " ").replace(/\s+/g, " ").trim();
  const name = String(businessName || "").replace(/\s+[-–|]\s+.*$/, "").trim();
  if (s.replace(/[^a-z]/g, "").length < 3) s = icon ? "Decorative" : (name ? `${name} photo` : "Photo");
  s = s.charAt(0).toUpperCase() + s.slice(1);
  return icon ? `${s} icon` : s;
}

// Content a site should not show (#33). A deploy never deletes, so each is set by status: WordPress's
// sample post and page as drafts, comments closed, and the repo's own "Completely Disable Comments" snippet turned on. Also a
// snippet that gives pages an excerpt, which the page-title banner's headline is read from.
function siteHygiene(files, repoDir, warnings = []) {
  const notes = [];
  const res = (rel) => { if (files.has(rel)) return JSON.parse(files.get(rel)); return readJson(path.join(repoDir, rel)); };
  const put = (rel, doc) => files.set(rel, JSON.stringify(doc, null, 4) + "\n");
  const setStatus = (rel, status, label) => {
    const r = res(rel);
    if (!r || r.status === status) return;
    put(rel, { ...r, status, publication_approved: status === "publish" || status === "private" ? true : r.publication_approved });
    notes.push(`${label} ${status}`);
  };
  // The Brand Guide stays published: the team keeps it on the beta on purpose (Mehul, 2026-10-21).
  setStatus("resources/posts/hello-world/resource.json", "draft", '"Hello world!"');
  setStatus("resources/pages/sample-page/resource.json", "draft", "Sample Page");
  try {
    const sj = path.join(repoDir, "resources", "site.json");
    const site = JSON.parse(fs.readFileSync(sj, "utf8"));
    if (site.default_comment_status !== "closed" || site.default_ping_status !== "closed") {
      fs.writeFileSync(sj, JSON.stringify({ ...site, default_comment_status: "closed", default_ping_status: "closed" }, null, 4));
      notes.push("comments closed by default");
    }
  } catch (e) { warnings.push("comment settings not set: " + e.message); }
  const wpcode = path.join(repoDir, "resources", "cpt", "wpcode");
  let ids = []; try { ids = fs.readdirSync(wpcode); } catch (e) { /* no WPCode on this site */ }
  if (ids.length) {
    for (const d of ids) {
      const rel = `resources/cpt/wpcode/${d}/cpt.json`, r = res(rel);
      if (r && /completely disable comments/i.test(String(r.title || "")) && r.status !== "publish") { put(rel, { ...r, status: "publish" }); notes.push("Disable Comments snippet on"); }
    }
    const rel = "resources/cpt/wpcode/g99-page-excerpts/cpt.json";
    if (!res(rel)) {
      put(rel, { schema_version: 1, git_id: "cpt-wpcode-g99-page-excerpts", type: "wpcode", slug: "g99-page-excerpts", title: "Page excerpts (Growth99)", status: "publish",
        content: "add_action('init', function () {\n    add_post_type_support('page', 'excerpt');\n});",
        meta: { _wpcode_auto_insert: "1" }, taxonomies: { wpcode_type: ["php"], wpcode_location: ["everywhere"], wpcode_tags: ["growth99"] }, media: [] });
      notes.push("page excerpts snippet");
    }
  } else warnings.push("WPCode not on this site: comments snippet and page excerpts not set");
  return notes;
}

function wanted(siteDir) { return readJson(path.join(siteDir, "assets", MARK)); }

/**
 * @param {Map<string,string>} files   compiled resources (compile + applyChrome)
 * @param {string} siteDir             the ship's site folder
 * @param {object} o
 * @param {string} o.repoDir           the cloned target repo
 * @param {Function} o.topLevelChunks  compile.js's block splitter
 * @returns {{notes:string[], warnings:string[]}|null} null when the ship did not ask for it
 */
/**
 * A wave changes its own pages and nothing else: every other page, template, post or menu file goes back to
 * what this push started with (or out of the push when only a step here loaded it). Media files stay: the
 * wave's pages use them. Returns the names of what was put back.
 */
/**
 * What a ship may change (White Orchid live test, 17 Nov 2026: a ship of ONE page, Contact, opened a PR that rewrote
 * About, Home, BOTOX, six service pages, the brand guide, the kit and four templates — most of them rebuilt by hand
 * the week before). Pages outside the ship are always left as they are. The kit, the shared templates and the menus
 * change only when the ship carries the home page: that is when the design's header, footer and theme apply.
 * Media is always allowed (new uploads). Returns what was put back.
 */
function shipScope(files, before, want, repoDir = null) {
  const ship = new Set((want.pages || []).map((p) => p.wpSlug || p.slug));
  if (!ship.size) return [];            // a push that does not say which pages it ships is not scoped
  const siteWide = ship.has("home");
  // A page the repo does not have yet is new (the blog page, a placeholder for a menu link): a ship with the home
  // page may add it. A page the repo has is the team's and stays as it is.
  const inRepo = (slug) => !!repoDir && fs.existsSync(path.join(repoDir, "resources", "pages", slug));
  const put = new Set();
  for (const k of [...files.keys()]) {
    if (!/^resources\//.test(k) || /^resources\/media\//.test(k)) continue;
    const m = k.match(/^resources\/pages\/([^/]+)\//);
    const pop = popupPageOf(k, files);
    if (pop && ship.has(pop)) continue;   // a shipped page's own popup
    if (m ? ship.has(m[1]) || m[1] === "g99-media" || (siteWide && !inRepo(m[1])) : siteWide) continue;
    if (before.has(k)) { if (before.get(k) !== files.get(k)) { files.set(k, before.get(k)); put.add(k.split("/").slice(1, 3).join("/")); } }
    else { files.delete(k); put.add(k.split("/").slice(1, 3).join("/")); }
  }
  return [...put];
}

/**
 * The ship's pages that this push really carries. The ship's settings file lists every page of the ship; a later push
 * from the same folder can carry fewer (the readability re-ship of About and Contact as html widgets), and a page kept
 * as revised is not pushed at all. White Orchid sandbox, 18 Nov 2026: the re-ship of About and Contact read "home" in
 * the list, ran as a Home ship, rebuilt the Site Kit from those two pages only, and Home and BOTOX lost the CSS of the
 * shared classes the first push had given them.
 * @param {object|null} want   the ship's settings (MARK)
 * @param {Map<string,string>} files  the push
 */
// A push that carries some of the site's pages rebuilds the kit from those pages only: White Orchid's readability
// re-ship (about, contact, home) dropped every kit rule Botox Cosmetic used (sandbox, 18 Nov 2026: 10 g99-* classes
// with no rule). Rules of the kit already in the repo stay when a page outside this push still uses their class.
function cssBlocks(css) {
  const out = []; let depth = 0, start = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) { out.push(css.slice(start, i + 1).trim()); start = i + 1; }
  }
  return out.filter(Boolean);
}
function otherPagesClasses(files, repoDir) {
  const used = new Set(), dir = repoDir && path.join(repoDir, "resources", "pages");
  for (const slug of dir && fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const rel = `resources/pages/${slug}/elementor.json`;
    if (files.has(rel) || !fs.existsSync(path.join(repoDir, rel))) continue;
    for (const m of fs.readFileSync(path.join(repoDir, rel), "utf8").matchAll(/\bg99-[\w-]+/g)) used.add(m[0]);
  }
  return used;
}
function keepKitRules(prevCss, css, used) {
  if (!prevCss || !used || !used.size) return { css, n: 0 };
  const have = new Set(cssBlocks(css || "").map((b) => b.replace(/\s+/g, "")));
  const keep = cssBlocks(prevCss).filter((b) => !have.has(b.replace(/\s+/g, ""))
    && [...b.slice(0, b.indexOf("{")).matchAll(/\.(g99-[\w-]+)/g)].some((m) => used.has(m[1]))
    || /^@media/.test(b) && [...b.matchAll(/\.(g99-[\w-]+)/g)].some((m) => used.has(m[1])) && !have.has(b.replace(/\s+/g, "")));
  return { css: [css, ...keep].filter(Boolean).join("\n"), n: keep.length };
}

// A page counts under either folder: the ship's settings give a page its live address (wpSlug) before the push moves
// it there (renamePages). Twin Cities Periodontics, 9 Dec 2026: About (wpSlug about-us) was still under pages/about,
// so it was not "in this push", the ship scope put the old about-us back and the live About stayed the 7 Dec page.
function inThisPush(want, files) {
  if (!want || !Array.isArray(want.pages) || !files) return want;
  const pages = want.pages.filter((p) => [p.wpSlug, p.slug].some((s) => s && files.has(`resources/pages/${s}/elementor.json`)));
  return { ...want, pages };
}

/** A ship that names its pages and has no home page: the pages join a site that already has its design. */
function joinsSite(want) {
  const pages = (want && want.pages) || [];
  return pages.length > 0 && !pages.some((p) => p.slug === "home" || p.wpSlug === "home");
}

/** Does the repo have a published Theme Builder header (ours or one built by hand)? */
function repoHasHeader(repoDir) {
  try {
    return fs.readdirSync(path.join(repoDir, "resources", "templates")).some((d) => {
      const r = readJson(path.join(repoDir, "resources", "templates", d, "resource.json"));
      return !!r && r.elementor_template_type === "header" && (r.status || "publish") === "publish";
    });
  } catch (e) { return false; }
}

/**
 * Links to Site Kit colours and typography that the kit going live does not have are taken off the shipped pages:
 * the widget's own value (still in its settings) shows instead of nothing. The kit is the one this push carries,
 * else the repo's active kit.
 * @returns {{removed:number, pages:string[]}}
 */
function danglingGlobals(files, repoDir, want) {
  const ship = new Set(((want && want.pages) || []).map((p) => p.wpSlug || p.slug));
  const kitDoc = (() => {
    for (const rel of docsIn(files, /^resources\/templates\/[^/]+\/resource\.json$/)) {
      const r = JSON.parse(files.get(rel));
      const e = rel.replace(/resource\.json$/, "elementor.json");
      if (r.elementor_template_type === "kit" && r.is_active_kit && files.has(e)) return JSON.parse(files.get(e));
    }
    try {
      for (const d of fs.readdirSync(path.join(repoDir || "", "resources", "templates"))) {
        const r = readJson(path.join(repoDir, "resources", "templates", d, "resource.json"));
        if (r && r.elementor_template_type === "kit" && r.is_active_kit) {
          const e = `resources/templates/${d}/elementor.json`;
          return files.has(e) ? JSON.parse(files.get(e)) : readJson(path.join(repoDir, "resources", "templates", d, "elementor.json"));
        }
      }
    } catch (e) { /* no templates */ }
    return null;
  })();
  const ds = (kitDoc && kitDoc.document_settings) || {};
  const have = {
    colors: new Set([...(ds.system_colors || []), ...(ds.custom_colors || [])].map((c) => c._id)),
    typography: new Set([...(ds.system_typography || []), ...(ds.custom_typography || [])].map((c) => c._id)),
  };
  let removed = 0; const pages = [];
  for (const rel of docsIn(files, /^resources\/pages\/[^/]+\/elementor\.json$/)) {
    const slug = rel.split("/")[2];
    if (ship.size && !ship.has(slug)) continue;
    const doc = JSON.parse(files.get(rel));
    let n = 0;
    walk(doc.elements || [], (el) => {
      const g = el.settings && el.settings.__globals__;
      if (!g || typeof g !== "object") return;
      for (const [k, v] of Object.entries(g)) {
        const m = String(v || "").match(/^globals\/(colors|typography)\?id=(.+)$/);
        if (m && !have[m[1]].has(m[2])) { delete g[k]; n++; }
      }
      if (!Object.keys(g).length) delete el.settings.__globals__;
    });
    if (n) { files.set(rel, JSON.stringify(doc, null, 4)); removed += n; pages.push(slug); }
  }
  return { removed, pages };
}

function keepWaveOnly(files, before, want) {
  const wave = new Set((want.pages || []).map((p) => p.wpSlug || p.slug));
  const put = new Set();
  for (const k of [...files.keys()]) {
    if (!/^resources\//.test(k) || /^resources\/media\//.test(k)) continue;
    const m = k.match(/^resources\/pages\/([^/]+)\//);
    if (m && wave.has(m[1])) continue;
    const pop = popupPageOf(k, files);
    if (pop && wave.has(pop)) continue;   // a wave page's own popup
    if (before.has(k)) { if (before.get(k) !== files.get(k)) { files.set(k, before.get(k)); put.add(k.split("/").slice(1, 3).join("/")); } }
    else { files.delete(k); }
  }
  return [...put];
}

/** A wave's page-level standard: Default template (site header shows), clean html widgets, the audit's page fixes. */
function wavePages(files, pageDocsNow, repoDir, want, warnings) {
  const notes = [];
  let tpl = 0, imports = 0, heads = 0;
  const wave = new Set((want.pages || []).map((p) => p.wpSlug || p.slug));
  for (const rel of pageDocsNow()) {
    const slug = rel.split("/")[2];
    if (!wave.has(slug)) continue;
    editDoc(files, rel, (d) => { if (stripFontImports(d)) imports++; heads += sanitizeHtmlWidgets(d); });
    const rr = rel.replace(/elementor\.json$/, "resource.json");
    if (!files.has(rr)) continue;
    const r = JSON.parse(files.get(rr));
    if (r.page_template !== "elementor_header_footer") continue;
    r.page_template = "default";
    files.set(rr, JSON.stringify(r, null, 4));
    editDoc(files, rel, (d) => { d.document_settings = { ...(d.document_settings || {}), hide_title: "yes" }; });
    tpl++;
  }
  notes.push(`${tpl} page(s) on the Default template`);
  if (imports) notes.push(`font @import removed from ${imports} document(s)`);
  if (heads) notes.push(`<title>/<meta> removed from ${heads} html widget(s)`);
  try {
    // kit: false — these pages join a site whose kit this push does not ship (see applyAuditFixes).
    const fixed = require("./auditFixes").applyAuditFixes(files, repoDir, { phone: want.phone || null, phoneKeep: want.phoneKeep || [], form: want.formEmbed || null, kit: false });
    notes.push(...fixed.notes); warnings.push(...fixed.warnings);
  } catch (e) { warnings.push("build audit fixes not applied: " + e.message); }
  for (const rel of pageDocsNow()) if (wave.has(rel.split("/")[2])) warnings.push(...auditDoc(rel.split("/")[2], JSON.parse(files.get(rel))));
  return notes;
}

function applySiteStandard(files, siteDir, { repoDir, topLevelChunks, removedPages = [], log = () => {} }) {
  const all = wanted(siteDir);
  if (!all) return null;
  // Only the pages this push carries are the ship (inThisPush): a re-push of two pages is not a Home ship.
  const want = inThisPush(all, files);
  if (want.pages.length === 0 && (all.pages || []).length) return { notes: ["no page of the ship in this push: site standard not applied"], warnings: [] };
  const notes = [], warnings = [];
  // A wave's push carries its own pages only: what the steps below do to any other page, template or menu is
  // put back (keepWaveOnly). Magnolia, 12 Nov 2026: a 10-page wave re-saved Services, the header and the footer.
  // Every ship is scoped (below, shipScope): a snapshot of what the push held before the standard pass.
  const beforeWave = new Map(files);
  const pageDocs = docsIn(files, /^resources\/pages\/[^/]+\/elementor\.json$/);
  const tplDocs = () => docsIn(files, /^resources\/templates\/[^/]+\/elementor\.json$/);
  const sources = {};
  for (const pg of want.pages || []) { try { const f = path.join(siteDir, pg.file); sources[pg.slug] = withLinkedCss(fs.readFileSync(f, "utf8"), path.dirname(f)); } catch (e) { /* skip */ } }
  const manifestFile = path.join(siteDir, "assets", "_media.json");
  const manifest = readJson(manifestFile);
  const POL = require("./elementorPolish");

  // Pages that take over a live-site URL move there first (#24): everything after works on final paths.
  const moved = POL.renamePages(files, want.renames || {}, repoDir);
  if (moved.done.length) notes.push(`live-site URLs: ${moved.done.join(", ")}`);
  // A moved page is still this ship's page, under its new folder: every step below that asks "is this page in the
  // ship?" (shipScope above all) reads wpSlug. Twin Cities Periodontics, Dec 2026: About moved to about-us, then
  // shipScope did not count about-us as shipped and put it back ("left as they are: pages/about-us"); the live
  // /about-us/ kept its old page and the banner and Consultation CTA placed on it never shipped.
  // wpSlug says where the page is now: its new folder, or its own when it was not moved (the site has another page there).
  want.pages = (want.pages || []).map((p) => {
    const r = (want.renames || {})[p.slug];
    const to = (r && r.slug) || p.wpSlug;
    if (to && to !== p.slug && files.has(`resources/pages/${to}/elementor.json`) && !files.has(`resources/pages/${p.slug}/elementor.json`)) return { ...p, wpSlug: to };
    if (p.wpSlug && files.has(`resources/pages/${p.slug}/elementor.json`)) { const { wpSlug, ...rest } = p; return rest; }
    return p;
  });
  for (const s of moved.skipped) warnings.push(`not moved: ${s}`);
  const pageDocsNow = () => docsIn(files, /^resources\/pages\/[^/]+\/elementor\.json$/);

  // An upload identical to a file the repo already has reuses it (#29): dropped from what the push writes.
  const alias = POL.mediaAliases(manifest, siteDir, repoDir);
  if (alias.size && manifest) {
    // The ids below still resolve them, then swap to the old ref; the push's media step (writeArtifactMedia)
    // skips writing the duplicates by the same rule. The manifest itself stays as it is: a second push of the
    // same folder (the readability re-ship) must see every upload again.
    notes.push(`${alias.size} upload(s) already in the library, reused`);
    // The reused file takes the new upload's alt text when it has none (Embodied, 2026-10-20: two images reused
    // from earlier runs kept their empty alt, and the alt the page gives them was dropped with the duplicate).
    for (const [from, to] of alias) {
      const item = manifest.media.find((m) => m.ref === from);
      const side = readJson(path.join(repoDir, "resources", "media", to + ".json"));
      if (item && String(item.alt || "").trim() && side && !String(side.alt || "").trim()) files.set(`resources/media/${to}.json`, JSON.stringify({ ...side, alt: item.alt }, null, 4) + "\n");
    }
  }

  // Media ids first: the kit and globals work on finished documents.
  let media = 0, posters = 0;
  const month = (manifest && manifest.monthPath) || "";
  const byRef = new Map(((manifest && manifest.media) || []).map((m) => [m.ref, m]));
  // Uploads from earlier pushes: their sidecars in the repo (and any this push adds).
  const knownMedia = new Set([
    ...(() => { try { return fs.readdirSync(path.join(repoDir, "resources", "media")); } catch (e) { return []; } })(),
    ...[...files.keys()].filter((k) => k.startsWith("resources/media/")).map((k) => k.split("/").pop()),
  ].filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, "")));
  for (const rel of [...pageDocsNow(), ...tplDocs()]) editDoc(files, rel, (d) => {
    media += attachMediaIds(d, manifest, knownMedia);
    let s = JSON.stringify(d);
    for (const [from, to] of alias) s = s.split(`"media:${from}"`).join(`"media:${to}"`);
    const out = JSON.parse(s);
    // A video's poster frame (#14): the still the ship cut from it, as the Video widget's poster image.
    walk(out.elements || [], (el) => {
      if (el.widgetType !== "video") return;
      const ref = String(((el.settings || {}).hosted_url || {}).id || "").replace(/^media:/, "");
      const v = byRef.get(ref), p = v && v.poster && byRef.get(v.poster);
      if (p) { el.settings.poster = { url: `{{SITE_URL}}/wp-content/uploads/${month ? month + "/" : ""}${p.file}`, id: "media:" + p.ref, source: "library" }; posters++; }
      // The frame the video really has (the agent guessed 16:9 for Embodied's square 1080 × 1080 videos).
      if (v && v.width && v.height) {
        const r = v.width / v.height;
        const opts = [["169", 16 / 9], ["219", 21 / 9], ["43", 4 / 3], ["32", 3 / 2], ["11", 1], ["916", 9 / 16]];
        el.settings.aspect_ratio = opts.sort((a, b) => Math.abs(a[1] - r) - Math.abs(b[1] - r))[0][0];
      }
    });
    return out;
  });
  if (media) notes.push(`${media} image(s) linked to their Media Library attachment`);
  if (posters) notes.push(`${posters} video poster(s)`);

  // A theme migration wave (MARK "wave"): its pages join a site the design ship already standardised. The
  // site's header/footer templates, kit, menus and templates stay as they are; the pages go on the Default
  // template under the site header, with the build audit's page fixes.
  // A ship without the home page is the same case (Magnolia About, 18 Nov 2026): the kit, the templates and the menus
  // are not this ship's (shipScope), so its pages must not be linked to a kit, or have their CSS moved to one, that
  // never ships. They keep their own fonts, colours and CSS.
  // The design's dialogs as Elementor Popups, for every kind of ship: they belong to their page.
  const pops = dialogPopups(files, repoDir);
  notes.push(...pops.notes); warnings.push(...pops.warnings);
  const removeDirs = pops.removeDirs || [];

  const joins = joinsSite(want);
  if (want.wave || joins) {
    notes.push(...wavePages(files, pageDocsNow, repoDir, want, warnings));
    const kept = want.wave ? keepWaveOnly(files, beforeWave, want) : shipScope(files, beforeWave, want, repoDir);
    if (kept.length) notes.push(`left as they are (not in this ${want.wave ? "wave" : "ship"}): ${kept.join(", ")}`);
    const dg = danglingGlobals(files, repoDir, want);
    if (dg.removed) notes.push(`${dg.removed} link(s) to Site Kit entries the site does not have removed (${dg.pages.join(", ")}): the pages' own values show`);
    log(`site standard (${want.wave ? "wave" : "pages join the site"}): ${notes.join(" · ")}`);
    return { notes, warnings };
  }

  // Header/footer templates, then the popup and the blog templates.
  const media0 = (manifest && manifest.media) || [];
  const logoSrc = want.logo && want.logo.src;
  const logo = (logoSrc && media0.find((m) => m.src === logoSrc)) || null;
  const icon = (logoSrc && media0.find((m) => m.src === logoSrc + "#icon")) || null;
  const vars = cssVars(Object.values(sources));
  const bg = hexOf(ruleValue(Object.values(sources), /^(body|html)$/, "background(?:-color)?", vars)) || "#FFFFFF";
  const ink = hexOf(ruleValue(Object.values(sources), /^body$/, "color", vars)) || "#000000";
  const chrome = finishChrome(files, { logoRef: logo ? logo.ref : null, kit: true, stickyBar: want.stickyBar,
    barColours: { background: bg.slice(0, 7) + "F0", line: ink.slice(0, 7) + "1F" } });
  notes.push(...chrome.notes);
  if (files.has("resources/templates/g99-header/elementor.json")) {
    for (const [k, v] of popupTemplate(chrome.cta)) files.set(k, v);
    notes.push("mobile menu popup (g99-mobile-menu)");
  }
  const haveTemplates = new Set((() => { try { return fs.readdirSync(path.join(repoDir, "resources", "templates")); } catch (e) { return []; } })());
  for (const [k, v] of blogTemplates(haveTemplates)) files.set(k, v);
  const haveBlog = fs.existsSync(path.join(repoDir, "resources", "pages", "blog")) || [...files.keys()].some((k) => k.startsWith("resources/pages/blog/"));
  for (const [k, v] of blogPage(haveBlog)) files.set(k, v);
  notes.push("single post, archive, search and 404 templates" + (haveBlog ? "" : " + Blog page"));

  // Repeated sections → saved templates (before the kit, so they get linked too).
  const saved = savedSections(files, sources, { topLevelChunks, repoDir });
  if (saved.length) notes.push(`saved sections: ${saved.join("; ")}`);
  notes.push(...savedBands(files, { order: (want.pages || []).map((p) => p.wpSlug || p.slug), repoDir }));
  const placeholders = placeholderPages(files, repoDir, { businessName: want.businessName || "", removed: removedPages });
  if (placeholders.length) notes.push(`placeholder page(s) for links to pages still to build: ${placeholders.join(", ")}`);
  const footMenus = footerMenus(files);
  if (footMenus.length) notes.push(`footer link columns as WordPress menus: ${footMenus.join(", ")}`);
  const pageItems = menuPageItems(files, repoDir);
  if (pageItems) notes.push(`${pageItems} menu item(s) point at their page`);
  let tickers = 0;
  for (const rel of docsIn(files, /^resources\/(?:pages|templates)\/[^/]+\/elementor\.json$/)) {
    const doc = JSON.parse(files.get(rel));
    const n = require("./elementorPolish").nativeTicker(doc);
    if (n) { files.set(rel, JSON.stringify(doc, null, 4)); tickers += n; }
  }
  if (tickers) notes.push(`${tickers} ticker(s) rebuilt as a native Icon List`);

  // The kit, from the design's CSS and every document, then every document linked to it.
  const allDocs = () => [...docsIn(files, /^resources\/pages\/[^/]+\/elementor\.json$/), ...tplDocs()];
  const kit = buildKit({ htmls: Object.values(sources), docs: allDocs().map((r) => JSON.parse(files.get(r))), businessName: want.businessName || "", notes: want.designNotes || null });
  let kitDir = (() => {
    try {
      for (const d of fs.readdirSync(path.join(repoDir, "resources", "templates"))) {
        const r = readJson(path.join(repoDir, "resources", "templates", d, "resource.json"));
        if (r && r.elementor_template_type === "kit" && r.is_active_kit) return d;
      }
    } catch (e) { /* none */ }
    return null;
  })();
  // A repo with no kit resource (Twin Cities Periodontics, Dec 2026: the site's kit had never been exported, so the
  // ship wrote no kit, linked nothing and the beta kept Elementor's default colours and Roboto). The deploy adopts
  // the site's own "default-kit" post by its slug (g99-control PostImporter adoptBySlug) and keeps it active.
  if (!kitDir && !fs.existsSync(path.join(repoDir || "", "resources", "templates", "default-kit"))) {
    for (const [k, v] of template("default-kit", "Default Kit", "kit", [], { document_settings: {}, elements: [] }, { is_active_kit: true })) files.set(k, v);
    kitDir = "default-kit";
    notes.push("Site Kit resource added (the repo had none): the deploy takes over the site's default kit");
  }
  if (kitDir) {
    files.set(`resources/templates/${kitDir}/elementor.json`, JSON.stringify({ schema_version: 1, elementor_version: "3", document_settings: kit.settings, elements: [] }, null, 4));
    notes.push(`Site Kit: ${kit.settings.system_colors.length} system + ${kit.settings.custom_colors.length} custom colours, ${kit.settings.custom_typography.length} typography presets`);
  } else warnings.push("Site Kit not written: the repo has no active kit resource");
  let colours = 0, typos = 0, imports = 0, heads = 0;
  const kitRel = kitDir && `resources/templates/${kitDir}/elementor.json`;
  const docs = allDocs().filter((rel) => rel !== kitRel).map((rel) => ({ rel, name: rel.split("/").slice(1, 3).join(" "), doc: JSON.parse(files.get(rel)) }));
  for (const x of docs) {
    if (kitDir) { const r = linkGlobals(x.doc, kit); colours += r.colours; typos += r.typos; }
    if (stripFontImports(x.doc)) imports++;
    heads += sanitizeHtmlWidgets(x.doc);
  }
  // Inline styles → kit classes (#13); page CSS → the elements it styles or shared kit classes (#18).
  // Both turn styles into shared classes whose rules live in the kit's CSS. With no active kit those rules have
  // nowhere to go: the pages kept g99-* classes that no stylesheet defines and lost the styling (Magnolia and
  // White Orchid, 9 Nov 2026: gold button marks, breadcrumb, hours, membership numerals). Without a kit, styles
  // stay where they are.
  const inl = kitDir ? POL.inlineStyles(docs.map((x) => x.doc), kit.colourId, hexOf, colourName) : { css: "", replaced: 0 };
  const lifted = kitDir ? POL.liftPageCss(docs, kit.settings.body_background_color || null) : { kitCss: "", moved: 0, classes: 0, left: 0, skipped: true };
  // Colours in CSS (kit classes and each element's own CSS) use the kit's global colours, so a brand change
  // follows everywhere (#13: the kit CSS typed #CA722A, #FFFDFA, #E3EEF2).
  let cssColours = 0;
  const glob = (css) => { const out = POL.globalColours(css, kit.colourId, hexOf); if (out !== css) cssColours++; return out; };
  for (const x of docs) walk(x.doc.elements || [], (el) => { if (el.settings && typeof el.settings.custom_css === "string" && el.settings.custom_css) el.settings.custom_css = glob(el.settings.custom_css); });
  for (const x of docs) files.set(x.rel, JSON.stringify(x.doc, null, 4));
  const kitCss = glob([inl.css, lifted.kitCss,
    ...(want.stickyBar && !want.stickyBar.desktop ? [`@media (max-width:${want.stickyBar.mobileOnly ? 767 : 1024}px){body{padding-bottom:72px}}`] : [])].filter(Boolean).join("\n"));
  if (cssColours) notes.push(`CSS colours linked to the kit in ${cssColours} place(s)`);
  if (kitDir) {
    const k = JSON.parse(files.get(kitRel));
    const prev = readJson(path.join(repoDir, "resources", "templates", kitDir, "elementor.json"));
    const kept = keepKitRules(prev && prev.document_settings && prev.document_settings.custom_css, kitCss, otherPagesClasses(files, repoDir));
    if (kept.n) notes.push(`kit: kept ${kept.n} rule(s) for pages not in this push`);
    k.document_settings.custom_css = kept.css;
    files.set(kitRel, JSON.stringify(k, null, 4));
  }
  if (kitDir) notes.push(`globals linked: ${colours} colour(s), ${typos} typography`);
  if (imports) notes.push(`font @import removed from ${imports} document(s)`);
  if (heads) notes.push(`<title>/<meta> removed from ${heads} html widget(s)`);
  if (inl.replaced) notes.push(`${inl.replaced} inline style(s) → kit classes`);
  if (lifted.skipped) warnings.push("No active kit: inline styles and page CSS were left where they are (not turned into kit classes)");
  else notes.push(`page CSS: ${lifted.moved} rule(s) moved to their elements (${lifted.classes} shared kit class(es))${lifted.left ? `, ${lifted.left} left on pages` : ", 0 bytes left on pages"}`);
  if (lifted.left) warnings.push(`${lifted.left} page CSS rule(s) could not be tied to an element`);

  // Pages on the Default template with the theme's title hidden (#3): Theme Builder header/footer show there.
  let tpl = 0;
  for (const rel of docsIn(files, /^resources\/pages\/[^/]+\/resource\.json$/)) {
    const r = JSON.parse(files.get(rel));
    if (r.page_template !== "elementor_header_footer") continue;
    r.page_template = "default";
    files.set(rel, JSON.stringify(r, null, 4));
    editDoc(files, rel.replace(/resource\.json$/, "elementor.json"), (d) => { d.document_settings = { ...(d.document_settings || {}), hide_title: "yes" }; });
    tpl++;
  }
  if (tpl) notes.push(`${tpl} page(s) on the Default template`);

  // The Drip Docx build audit's fixes (3 Nov 2026): one header, one template, native widgets, globals only, CSS in
  // Site Settings, no placeholder text or dead links, meta descriptions, the Growth99 form on Contact.
  try {
    const fixed = require("./auditFixes").applyAuditFixes(files, repoDir, { phone: want.phone || null, phoneKeep: want.phoneKeep || [], kitRel: kitRel || null, form: want.formEmbed || null });
    notes.push(...fixed.notes); warnings.push(...fixed.warnings);
  } catch (e) { warnings.push("build audit fixes not applied: " + e.message); }

  for (const rel of docsIn(files, /^resources\/pages\/[^/]+\/elementor\.json$/)) warnings.push(...auditDoc(rel.split("/")[2], JSON.parse(files.get(rel))));

  // Site identity (#31): the title when it is still the repo's slug, and the logo.
  try {
    const sj = path.join(repoDir, "resources", "site.json");
    const site = JSON.parse(fs.readFileSync(sj, "utf8"));
    let changed = false;
    // The site's own name, from the home page's <title> (TED's client name can carry a suffix: "… - Center Website").
    const homeTitle = ((want.pages || []).find((p) => p.slug === "home") || {}).title || "";
    const name = (homeTitle && !/^home$/i.test(homeTitle) ? homeTitle : String(want.businessName || "").replace(/\s+[-–|]\s+.*$/, "")).trim();
    // Reported, never written: a deploy applies site.json with nobody logged in, and WordPress refuses a renamed
    // site title for that user ("Access denied", Drip Docx 2026-11-02; see the name-fix notes in server.js).
    if (name && name !== site.blogname && (!site.blogname || !/\s/.test(site.blogname) || site.blogname === want.businessName)) {
      notes.push(`site title is "${site.blogname || ""}": set it to "${name}" in WordPress → Settings → General (a deploy cannot rename the site)`);
    }
    if (logo && site.custom_logo !== "media:" + logo.ref) { site.custom_logo = "media:" + logo.ref; changed = true; notes.push(`site logo ${logo.ref}`); }
    if (icon && site.site_icon !== "media:" + icon.ref) { site.site_icon = "media:" + icon.ref; changed = true; notes.push(`site icon ${icon.ref}`); }
    if (changed) fs.writeFileSync(sj, JSON.stringify(site, null, 4));
  } catch (e) { warnings.push("site title/logo not set: " + e.message); }

  // Templates of ours that nothing uses any more (a failed ship's saved section, #8).
  const orphans = POL.orphanTemplates(files, repoDir);
  if (orphans.length) notes.push(`unused template(s) set to draft: ${orphans.join(", ")}`);

  // Alt text on library files the pages use that have none (#29): the alt the page gives the image.
  try {
    const mdir = path.join(repoDir, "resources", "media");
    const altOf = new Map();
    for (const rel of [...pageDocsNow(), ...tplDocs()]) walk(JSON.parse(files.get(rel)).elements || [], (el) => {
      const im = (el.settings || {}).image;
      if (im && String(im.id || "").startsWith("media:") && String(im.alt || "").trim()) altOf.set(im.id.slice(6), im.alt);
    });
    let fixed = 0;
    for (const [ref, alt] of altOf) {
      const side = readJson(path.join(mdir, ref + ".json"));
      if (side && !String(side.alt || "").trim()) { files.set(`resources/media/${ref}.json`, JSON.stringify({ ...side, alt }, null, 4) + "\n"); fixed++; }
    }
    // The rest of the library (files from earlier runs, icons): alt from the file's name, so no image is
    // without one (#29 counted 52 of 91 images with none, nearly all files the pages no longer use).
    let named = 0;
    for (const f of (() => { try { return fs.readdirSync(mdir).filter((x) => x.endsWith(".json")); } catch (e) { return []; } })()) {
      const ref = f.slice(0, -5), rel = `resources/media/${f}`;
      const side = files.has(rel) ? JSON.parse(files.get(rel)) : readJson(path.join(mdir, f));
      if (!side || String(side.alt || "").trim() || !/\.(webp|jpe?g|png|gif|svg|avif)$/i.test(String(side.file || ""))) continue;
      files.set(rel, JSON.stringify({ ...side, alt: altFromName(ref, want.businessName) }, null, 4) + "\n"); named++;
    }
    if (fixed) notes.push(`alt text added to ${fixed} library file(s)`);
    if (named) notes.push(`alt text from the file name on ${named} other library file(s)`);
  } catch (e) { warnings.push("alt text not checked: " + e.message); }

  notes.push(...siteHygiene(files, repoDir, warnings));

  // Only what this ship ships changes (shipScope).
  const outside = shipScope(files, beforeWave, want, repoDir);
  if (outside.length) notes.push(`left as they are (not in this ship): ${outside.join(", ")}`);
  const dg = danglingGlobals(files, repoDir, want);
  if (dg.removed) notes.push(`${dg.removed} link(s) to Site Kit entries the site does not have removed (${dg.pages.join(", ")}): the pages' own values show`);
  const unused = dropUnusedSections(files, repoDir);
  if (unused.length) notes.push(`saved section(s) no page uses, not shipped: ${unused.join(", ")}`);
  log(`site standard: ${notes.join(" · ")}`);
  // Folders the push removes from the repository (the push's clone): popups under their old name.
  return { notes, warnings, removeDirs };
}

/**
 * A saved section this push made that no page or template ends up placing is not shipped: a later step took its
 * place (Twin Cities Periodontics, Dec 2026: the top bar's template, once the header template held the top bar).
 * The repo's own templates are never touched.
 */
function dropUnusedSections(files, repoDir) {
  const used = new Set();
  for (const rel of docsIn(files, /^resources\/(?:pages|templates|astra-portfolios)\/[^/]+\/elementor\.json$/))
    for (const m of String(files.get(rel)).matchAll(/"template_id":\s*"?(\d+)/g)) used.add(m[1]);
  const out = [];
  for (const rel of docsIn(files, /^resources\/templates\/(g99-(section|cta|instagram)-[^/]+|g99-instagram|g99-consultation-cta|g99-page-title(-\d+)?)\/resource\.json$/)) {
    const dir = rel.replace(/\/resource\.json$/, "");
    if (repoDir && fs.existsSync(path.join(repoDir, dir))) continue;
    const r = JSON.parse(files.get(rel));
    if (used.has(String(r.wp_post_id))) continue;
    for (const k of [...files.keys()]) if (k.startsWith(dir + "/")) files.delete(k);
    out.push(r.title || dir.split("/").pop());
  }
  return out;
}

module.exports = { dialogPopups, withLinkedCss, designNotes, readDesignNotes, docFonts, keepKitRules, cssBlocks, wavePages, keepWaveOnly, shipScope, joinsSite, inThisPush, repoHasHeader, danglingGlobals, footerMenus, colourName, applySiteStandard, savedBands, bannerParts, ctaBand, instagramBand, dropUnusedSections, siteHygiene, altFromName, placeholderPages, menuPageItems, buildKit, linkGlobals, attachMediaIds, sanitizeHtmlWidgets, stripFontImports, auditDoc, finishChrome, popupTemplate, blogTemplates, savedSections, cssVars, hexOf, MARK, POPUP, wordsOfDoc, sameWords, textOf };
