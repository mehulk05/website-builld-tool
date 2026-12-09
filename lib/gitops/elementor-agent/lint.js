// Mechanical check of an agent-written Elementor document against the
// self-audit in RULES.md. The agent audits itself too; this is the gate that
// decides whether its output ships or the page falls back to elementorDoc().
// Every rule here is one that broke a real page — see the gotchas in RULES.md.

const size = (v) => (v && typeof v === "object" ? v.size : undefined);

/** Why this html widget content should be native, or "" when html is right for it. */
function htmlNotAllowed(h) {
  if (/g99-form-embed|data-g99-form|growth99\.com\/assets\/(js|widgets)/i.test(h)) return "";
  const body = h.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<script[\s\S]*?<\/script>/gi, "").trim();
  if (!body) return "";                     // a CSS / script holder
  // A graphic is an Image widget (RULES.md: the design's svgs are saved as files): Twin Cities shipped 33 as html.
  const bare = body.replace(/<svg\b[\s\S]*?<\/svg>/gi, "").replace(/<img\b[^>]*>/gi, "").replace(/<\/?(div|span|figure|a)\b[^>]*>/gi, "").trim();
  if (/<svg\b|<img\b/i.test(body) && !bare) return "a graphic built as html; use an image widget";
  if (/<table\b/i.test(body)) return "a table built as html; use containers (RULES.md widget mapping)";
  if (/<iframe\b[^>]*google\.[^>]*\/maps/i.test(body)) return "a map built as html; use the google_maps widget";
  if (/<iframe\b/i.test(body)) return "";
  const links = (body.match(/<a\b/gi) || []).length;
  if (/<nav\b/i.test(body) || (/<ul\b/i.test(body) && links >= 3)) return "a menu built as html; use the nav-menu widget (resources/menus.json). html is only for forms, tables and embeds";
  return "";
}

function lintDoc(doc) {
  const problems = [];
  const htmlDisallowed = [];
  const widgets = {};
  const ids = new Map();
  if (!doc || !Array.isArray(doc.elements) || !doc.elements.length) {
    return { problems: ["no elements"], widgets, total: 0, html: 0, nativeShare: 0 };
  }

  // Responsive coverage (RULES.md "Responsive"): reported, never a gate — a container problem cannot be cut out of a
  // page (isolate.js) and would send the whole page to html widgets.
  const responsive = { sections: 0, sectionsNoMobile: 0, rows: 0, rowsNoMobile: 0, settings: 0 };
  const walk = (el, parent) => {
    if (!el || typeof el !== "object") return;
    ids.set(el.id, (ids.get(el.id) || 0) + 1);
    const s = el.settings || {};
    const type = el.widgetType || el.elType;
    const where = `${type} ${el.id}`;
    if (el.elType === "widget") widgets[el.widgetType] = (widgets[el.widgetType] || 0) + 1;
    responsive.settings += Object.keys(s).filter((k) => /_(tablet|mobile)$/.test(k)).length;
    if (el.elType === "container" && !parent) { responsive.sections++; if (!("padding_mobile" in s)) responsive.sectionsNoMobile++; }
    if (el.elType === "container" && s.flex_direction === "row" && (el.elements || []).length > 1) { responsive.rows++; if (!("flex_direction_mobile" in s)) responsive.rowsNoMobile++; }

    for (const k of Object.keys(s)) {
      if (k.startsWith("_grid_") && k.endsWith("_span")) problems.push(`${where}: uses ${k}`);
      if (typeof s[k] === "string" && s[k].includes("\\")) problems.push(`${where}: backslash in ${k}`);
    }
    if (parent && (parent.settings || {}).flex_direction === "row" && el.elType === "container" && !("width" in s)) {
      problems.push(`${where}: child of a row container without width`);
    }
    if (s.container_type === "grid") {
      for (const k of ["grid_columns_grid_tablet", "grid_columns_grid_mobile", "grid_rows_grid"]) {
        if (!(k in s)) problems.push(`${where}: grid without ${k}`);
      }
      const cols = Number(size(s.grid_columns_grid)) || 1;
      const rows = Number(size(s.grid_rows_grid));
      const n = (el.elements || []).length;
      if (rows && n && rows > Math.ceil(n / cols)) problems.push(`${where}: ${rows} rows for ${n} items in ${cols} columns`);
    }
    if (type === "heading") {
      const fs = Number(size(s.typography_font_size));
      if (fs >= 34 && !("typography_font_size_mobile" in s)) problems.push(`${where}: ${fs}px heading without mobile size`);
      if (/font-size/.test(String(s.title || ""))) problems.push(`${where}: inline font-size inside heading title`);
    }
    if ((type === "heading" || type === "button") && !("typography_text_transform" in s)) {
      problems.push(`${where}: no typography_text_transform`);
    }
    if (type === "image") {
      const img = s.image || {};
      // {{SITE_URL}}/wp-content/uploads/… is the build tool's own media address (lib/artifact/media.js,
      // gitops-images.js), filled in by WordPress at deploy. Rejecting it sent every page with an approved
      // design's images back to html widgets (Embodied, restyle-ship-1792397083537: home, about, sex-therapy).
      if (!/^(https?:\/\/|\{\{SITE_URL\}\}\/)/.test(String(img.url || "")) && !String(img.id || "").startsWith("media:")) {
        problems.push(`${where}: image url not absolute`);
      }
      if ("height" in s && !("width" in s)) problems.push(`${where}: image with height but no width`);
    }
    if (type === "icon-list" && !("space_between" in s)) problems.push(`${where}: icon-list without space_between`);
    // A nested widget shows titles[i] over elements[i]: a count that does not match leaves a tab empty
    // or a panel without its tab.
    if (type === "nested-tabs" || type === "nested-accordion") {
      const titles = (type === "nested-tabs" ? s.tabs : s.items) || [];
      const panels = (el.elements || []).length;
      if (!Array.isArray(titles) || titles.length !== panels) problems.push(`${where}: ${Array.isArray(titles) ? titles.length : 0} titles for ${panels} panels`);
    }
    if (type === "testimonial" && !("testimonial_image" in s)) problems.push(`${where}: testimonial without testimonial_image`);
    // HTML is for what Elementor has no widget for: forms/embeds, tables, a CSS holder. A menu built as html
    // (Aivi service pages, Nov 2026: a 7 KB hand-made nav in each page) belongs in the nav-menu widget.
    if (type === "html") { const why = htmlNotAllowed(String(s.html || "")); if (why) htmlDisallowed.push(`${where}: ${why}`); }
    for (const c of el.elements || []) walk(c, el);
  };
  for (const e of doc.elements) walk(e, null);

  if (String((doc.document_settings || {}).custom_css || "").includes("\\")) problems.push("custom_css contains a backslash");
  for (const [id, n] of ids) if (n > 1) problems.push(`duplicate id ${id}`);

  // Report-only unless ELEMENTOR_HTML_ALLOWLIST=enforce: a site with no shared header keeps its page menus.
  if (String(process.env.ELEMENTOR_HTML_ALLOWLIST || "").toLowerCase() === "enforce") problems.push(...htmlDisallowed);
  const total = Object.values(widgets).reduce((a, b) => a + b, 0);
  const html = widgets.html || 0;
  return { problems, widgets, total, html, htmlDisallowed, responsive, nativeShare: total ? (total - html) / total : 0 };
}

module.exports = { lintDoc, htmlNotAllowed };
