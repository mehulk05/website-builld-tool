// Mechanical repairs of an agent-written Elementor document, run before the gate (lint.js). Each rule here
// used to send the WHOLE page to html widgets over one formatting slip — a button without
// typography_text_transform, a 40px heading without a mobile size. They have one safe answer each, so
// they are set rather than rejected. What cannot be repaired mechanically (no elements, an image with
// no usable address) is left for the gate.

const sz = (v) => (v && typeof v === "object" ? Number(v.size) : Number(v));

/**
 * Elementor's lean markup (every Growth99 site: 0 ".elementor-widget-container" wrappers on Magnolia, White Orchid,
 * Contour and tedtest, 18 Nov 2026) has no inner wrapper in a widget, so a rule written for it styles nothing.
 * Magnolia Contact: ".elementor-element-w00002d .elementor-widget-container{overflow:hidden}" should have cropped a
 * photo the design zooms to 135%; it cropped nothing and the page scrolled sideways by 22px. The rule goes to the
 * widget itself, which exists in both markups.
 * @returns {{css:string, n:number}}
 */
function widgetContainerCss(css) {
  let n = 0;
  const out = String(css).replace(/(\.elementor-element-[\w-]+|\bselector)\s*(?:>\s*)?\.elementor-widget-container\b/g, (m, el) => { n++; return el; });
  return { css: out, n };
}

/**
 * @param {object} doc  the agent's document, repaired in place
 * @returns {string[]}  one line per repair, for the job log
 */
function autofixDoc(doc) {
  const fixed = [];
  if (!doc || !Array.isArray(doc.elements)) return fixed;
  const seen = new Set();
  let n = 0;
  const freshId = () => { let id; do { id = "f" + (n++).toString(16).padStart(6, "0"); } while (seen.has(id)); return id; };
  const noBackslash = (v) => (typeof v === "string" ? v.replace(/\\/g, "") : v);

  const walk = (el, parent) => {
    if (!el || typeof el !== "object") return;
    el.settings = el.settings && typeof el.settings === "object" ? el.settings : {};
    const s = el.settings;
    const type = el.widgetType || el.elType;

    // Duplicate or missing id: Elementor mixes up two widgets with one id.
    if (!el.id || seen.has(el.id)) { const old = el.id; el.id = freshId(); fixed.push(`${type}: id ${old || "(none)"} → ${el.id}`); }
    seen.add(el.id);

    for (const k of Object.keys(s)) {
      // Grid span keys break the layout on WordPress; the container's own grid places the items.
      if (k.startsWith("_grid_") && k.endsWith("_span")) { delete s[k]; fixed.push(`${type} ${el.id}: removed ${k}`); continue; }
      // WordPress strips backslashes on save, so the setting is what it will become anyway.
      if (typeof s[k] === "string" && s[k].includes("\\")) { s[k] = noBackslash(s[k]); fixed.push(`${type} ${el.id}: backslashes removed from ${k}`); }
    }

    // A section with no tablet / phone padding keeps its desktop padding on a phone: 120px of air above and below
    // every section and text squeezed between 48px sides. The team standard (RULES.md "Responsive", skill §8) scaled
    // from the section's own desktop padding: tablet 3/4 of it, phone about half (at least 40px) with 20px sides.
    if (!parent && el.elType === "container" && s.padding && s.padding.unit === "px") {
      const p = s.padding, n = (k) => Number(p[k]) || 0;
      const box = (t, r, b, l) => ({ unit: "px", top: String(t), right: String(r), bottom: String(b), left: String(l), isLinked: false });
      if (!("padding_tablet" in s) && (n("top") > 40 || n("left") > 32)) {
        const side = (x) => Math.min(x, Math.max(32, Math.round(x * 0.66)));
        s.padding_tablet = box(Math.round(n("top") * 0.75), side(n("right")), Math.round(n("bottom") * 0.75), side(n("left")));
        fixed.push(`container ${el.id}: tablet padding from the desktop's`);
      }
      if (!("padding_mobile" in s) && (n("top") > 40 || n("left") > 20)) {
        const v = (x) => (x > 40 ? Math.max(40, Math.round(x * 0.5)) : x);
        s.padding_mobile = box(v(n("top")), Math.min(n("right"), 20), v(n("bottom")), Math.min(n("left"), 20));
        fixed.push(`container ${el.id}: phone padding from the desktop's`);
      }
    }

    // A column in a row with no width: share the row equally, full width on phones.
    if (parent && (parent.settings || {}).flex_direction === "row" && el.elType === "container" && !("width" in s)) {
      const kids = (parent.elements || []).filter((c) => c && c.elType === "container").length || 1;
      s.width = { unit: "%", size: Math.floor(100 / kids) };
      if (!("width_mobile" in s)) s.width_mobile = { unit: "%", size: 100 };
      fixed.push(`container ${el.id}: width ${s.width.size}% (row of ${kids})`);
    }

    if (s.container_type === "grid") {
      const cols = sz(s.grid_columns_grid) || 1;
      const items = (el.elements || []).length;
      const rows = Math.max(1, Math.ceil(items / cols));
      if (!("grid_columns_grid_tablet" in s)) { s.grid_columns_grid_tablet = { unit: "fr", size: Math.min(cols, 2) }; fixed.push(`grid ${el.id}: tablet columns ${Math.min(cols, 2)}`); }
      if (!("grid_columns_grid_mobile" in s)) { s.grid_columns_grid_mobile = { unit: "fr", size: 1 }; fixed.push(`grid ${el.id}: mobile columns 1`); }
      if (!("grid_rows_grid" in s) || sz(s.grid_rows_grid) > rows) { s.grid_rows_grid = { unit: "fr", size: rows }; fixed.push(`grid ${el.id}: ${rows} row(s)`); }
    }

    if (type === "heading") {
      const fs = sz(s.typography_font_size);
      if (fs >= 34 && !("typography_font_size_mobile" in s)) {
        const unit = (s.typography_font_size && s.typography_font_size.unit) || "px";
        s.typography_font_size_mobile = { unit, size: Math.max(26, Math.round(fs * 0.62)) };
        if (!("typography_font_size_tablet" in s)) s.typography_font_size_tablet = { unit, size: Math.round(fs * 0.8) };
        fixed.push(`heading ${el.id}: ${fs}${unit} → mobile ${s.typography_font_size_mobile.size}${unit}`);
      }
      if (/font-size/.test(String(s.title || ""))) {
        s.title = String(s.title).replace(/font-size\s*:\s*[^;"']+;?/gi, "");
        fixed.push(`heading ${el.id}: inline font-size removed from the title`);
      }
    }
    // Text is copied verbatim, so its casing is already right: "none" stops the theme upper-casing it.
    if ((type === "heading" || type === "button") && !("typography_text_transform" in s)) {
      s.typography_text_transform = "none";
      fixed.push(`${type} ${el.id}: text transform none`);
    }
    if (type === "image" && "height" in s && !("width" in s)) {
      s.width = { unit: "%", size: 100 };
      fixed.push(`image ${el.id}: width 100%`);
    }
    if (type === "icon-list" && !("space_between" in s)) { s.space_between = { unit: "px", size: 8 }; fixed.push(`icon-list ${el.id}: spacing 8px`); }
    if (type === "testimonial" && !("testimonial_image" in s)) { s.testimonial_image = { url: "", id: "" }; fixed.push(`testimonial ${el.id}: no image`); }
    // Elementor shows "Designer" under the name when testimonial_job is unset (Magnolia, 9 Nov 2026: every reviewer).
    if (type === "testimonial" && !("testimonial_job" in s)) { s.testimonial_job = ""; fixed.push(`testimonial ${el.id}: no job title`); }
    // An overlay with no opacity draws at Elementor's default 0.5: the design's dark wash came out half as dark and
    // white text on photos was hard to read (Magnolia, 9 Nov 2026). The colour already carries its own alpha.
    for (const p of ["background_overlay", "background_overlay_hover"]) {
      if (s[`${p}_background`] && !(`${p}_opacity` in s)) { s[`${p}_opacity`] = { unit: "px", size: 1, sizes: [] }; fixed.push(`${type} ${el.id}: ${p} opacity 1`); }
    }
    // The Nav Menu's font settings are menu_typography_*; plain typography_* is ignored (Magnolia's menu lost its
    // capitals and font, 9 Nov 2026 — CHROME.md's example said typography_*).
    if (type === "nav-menu") {
      for (const k of Object.keys(s)) {
        if (!/^typography_/.test(k)) continue;
        const to = "menu_" + k;
        if (!(to in s)) s[to] = s[k];
        delete s[k];
        fixed.push(`nav-menu ${el.id}: ${k} → ${to}`);
      }
    }
    // The old Star Rating widget draws its stars with an icon font the site may not load: empty boxes (Magnolia,
    // 9 Nov 2026). The same stars as text, in the widget's colour, show everywhere.
    if (type === "star-rating") {
      const max = Number(sz(s.rating_scale)) || 5;
      const val = Math.max(0, Math.min(max, Number(sz(s.rating)) || max));
      const full = Math.round(val);
      const color = s.stars_color || s.star_color || "#C9A227";
      const label = String(s.title || "").trim();
      el.widgetType = "text-editor";
      el.settings = {
        editor: `<p><span class="g99-stars" role="img" aria-label="${val} out of ${max} stars" style="color:${color};letter-spacing:2px">${"★".repeat(full)}${"☆".repeat(max - full)}</span>${label ? ` ${label}` : ""}</p>`,
        ...(s.align ? { align: s.align } : {}),
      };
      fixed.push(`star-rating ${el.id}: drawn as text stars (${full}/${max})`);
    }

    for (const c of el.elements || []) walk(c, el);
  };
  for (const e of doc.elements) walk(e, null);

  // An image widget with no source at all shows nothing on WordPress; it used to send the WHOLE page to html
  // widgets (Magnolia, 13 Nov 2026: a photo the page writer invented had no real address, the agent left it
  // empty, and Nutritional Supplementation shipped with no native design or motion). Dropped, and said so.
  const noSource = (c) => c && c.widgetType === "image" && !String(((c.settings || {}).image || {}).url || "").trim()
    && !String(((c.settings || {}).image || {}).id || "").trim();
  const prune = (el) => {
    if (!el || !Array.isArray(el.elements)) return;
    const before = el.elements.length;
    el.elements = el.elements.filter((c) => {
      if (!noSource(c)) return true;
      fixed.push(`image ${c.id}: no source, dropped`);
      return false;
    });
    void before;
    for (const c of el.elements) prune(c);
  };
  prune(doc);

  const ds = doc.document_settings || {};
  if (typeof ds.custom_css === "string" && ds.custom_css.includes("\\")) { ds.custom_css = noBackslash(ds.custom_css); fixed.push("custom CSS: backslashes removed"); }
  // Rules for a widget's inner wrapper, which the lean markup does not have (widgetContainerCss).
  let wc = 0;
  if (typeof ds.custom_css === "string") { const r = widgetContainerCss(ds.custom_css); ds.custom_css = r.css; wc += r.n; }
  const walkCss = (el) => {
    if (!el || typeof el !== "object") return;
    const s = el.settings || {};
    if (typeof s.custom_css === "string") { const r = widgetContainerCss(s.custom_css); s.custom_css = r.css; wc += r.n; }
    for (const c of el.elements || []) walkCss(c);
  };
  for (const e of doc.elements) walkCss(e);
  if (wc) fixed.push(`custom CSS: ${wc} rule(s) for the widget's inner wrapper now style the widget (lean markup has no wrapper)`);
  return fixed;
}

module.exports = { autofixDoc, widgetContainerCss };
