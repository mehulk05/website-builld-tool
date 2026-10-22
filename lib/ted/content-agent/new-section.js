// New sections from the Content Agent: native Elementor, in the page's own design.
//
// The edit job writes a new section the way every edit writes one: an HTML block in the page's ::doc view
// (<!--G99 new html-->), which gitops-json turns into a container holding one html widget and flags with
// settings._g99_new_section. An html widget shows, but nobody can edit it in Elementor and media: images in
// it are not resolved (lib/gitops/compile.js). So each flagged container goes through the same converter a
// built page does (lib/gitops/elementor-agent: RULES.md, lint, autofix) and is replaced by its native
// containers. A section the converter cannot make native stays the html block, and the result says so.
//
// Nothing else on the page changes: only the flagged container is replaced, the rest of the document is
// compared before and after, and converted element ids that collide with the page's are renamed.
"use strict";
const fs = require("fs");
const path = require("path");
const GJ = require("../../../gitops-json");

const FLAG = "_g99_new_section";

function pageFiles(root) {
  const dir = path.join(root, "resources", "pages");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).map((slug) => ({ slug, file: path.join(dir, slug, "elementor.json") })).filter((p) => fs.existsSync(p.file));
}

function ids(elements, out = new Set()) {
  for (const e of elements || []) { if (e && e.id) out.add(String(e.id)); ids(e && e.elements, out); }
  return out;
}

function renameClashes(elements, taken) {
  for (const e of elements || []) {
    if (e && e.id && taken.has(String(e.id))) {
      let id;
      do id = Math.random().toString(16).slice(2, 9); while (taken.has(id));
      e.id = id;
    }
    if (e && e.id) taken.add(String(e.id));
    renameClashes(e && e.elements, taken);
  }
}

// The style settings a widget of each type takes from the same kind of widget already on the page. Converted
// widgets often carry no colour at all, and Elementor then paints them in its default kit colours (blue
// headings, green buttons — tedtest.gogroth.com /botox-and-dysport, 2026-10-22), not the site's.
const STYLE_KEYS = {
  heading: /^(title_color|typography_.*)$/,
  "text-editor": /^(text_color|typography_.*)$/,
  button: /^(button_text_color|background_color|hover_color|button_background_hover_color|button_hover_border_color|border_(border|width|color|radius)|text_padding|typography_.*)$/,
  divider: /^(color|weight)$/,
  icon: /^(primary_color|secondary_color)$/,
  "icon-box": /^(primary_color|title_color|description_color|title_typography_.*|description_typography_.*)$/,
};

function widgetsOf(elements, out = []) {
  for (const e of elements || []) { if (e && e.elType === "widget") out.push(e); widgetsOf(e && e.elements, out); }
  return out;
}

/** The page widget a new widget should look like: same type (and heading size), the page's main filled button. */
function referenceFor(w, pageWidgets) {
  const same = pageWidgets.filter((x) => x.widgetType === w.widgetType && x.settings);
  if (!same.length) return null;
  if (w.widgetType === "heading") {
    const size = (w.settings && w.settings.header_size) || "h2";
    return same.find((x) => (x.settings.header_size || "h2") === size && x.settings.title_color) || same.find((x) => x.settings.title_color) || same[0];
  }
  if (w.widgetType === "button") {
    const filled = (x) => x.settings.background_color && !/transparent|rgba\([^)]*,\s*0\)/i.test(x.settings.background_color);
    return same.find(filled) || same[0];
  }
  if (w.widgetType === "text-editor") {
    // Body copy is the page's most common text style; the first one is often a small uppercase eyebrow label
    // (tedtest /body-contouring, request 64: paragraphs came out orange caps). Eyebrows lose to body copy.
    const sig = (x) => [x.settings.text_color, (x.settings.typography_font_size || {}).size, x.settings.typography_text_transform].join("|");
    const counts = new Map();
    for (const x of same) if (x.settings.typography_typography || x.settings.text_color) counts.set(sig(x), (counts.get(sig(x)) || 0) + 1);
    const ranked = same.filter((x) => counts.has(sig(x)))
      .sort((a, b) => (/upper/i.test(a.settings.typography_text_transform || "") - /upper/i.test(b.settings.typography_text_transform || "")) || counts.get(sig(b)) - counts.get(sig(a)));
    if (ranked.length) return ranked[0];
  }
  return same.find((x) => Object.keys(x.settings).some((k) => STYLE_KEYS[w.widgetType].test(k))) || same[0];
}

/** Gives every new widget the style of its counterpart on the page; returns how many widgets were styled. */
function matchStyles(newElements, pageElements) {
  const pageWidgets = widgetsOf(pageElements);
  let n = 0;
  for (const w of widgetsOf(newElements)) {
    const keys = STYLE_KEYS[w.widgetType];
    const ref = keys && referenceFor(w, pageWidgets);
    if (!ref) continue;
    w.settings = w.settings || {};
    // Its own values for these keys go: the page's win, including global colour references.
    for (const k of Object.keys(w.settings)) if (keys.test(k)) delete w.settings[k];
    if (w.settings.__globals__) for (const k of Object.keys(w.settings.__globals__)) if (keys.test(k)) delete w.settings.__globals__[k];
    for (const [k, v] of Object.entries(ref.settings)) if (keys.test(k)) w.settings[k] = JSON.parse(JSON.stringify(v));
    const g = ref.settings.__globals__ || {};
    for (const [k, v] of Object.entries(g)) if (keys.test(k)) { w.settings.__globals__ = w.settings.__globals__ || {}; w.settings.__globals__[k] = v; }
    n++;
  }
  return n;
}

const sansFlagged = (doc) => JSON.stringify((doc.elements || []).filter((e) => !(e && e.settings && e.settings[FLAG])));

/**
 * Converts every flagged new section in the repository at `root` to native widgets (convert = true), or only
 * removes the flag (convert = false: a job that did not plan a new section keeps its html block as before).
 * @param {object} o
 * @param {string} o.root            the cloned repository
 * @param {boolean} o.convert
 * @param {Function} [o.convertPage] lib/gitops/elementor-agent convertPage, already given call/log
 * @param {Function} [o.log]
 * @returns {Promise<{sections: {page: string, native: boolean, widgets?: number, nativeShare?: number, reason?: string}[]}>}
 */
async function convertNewSections(o) {
  const log = o.log || (() => {});
  const sections = [];
  for (const p of pageFiles(o.root)) {
    let doc;
    try { doc = JSON.parse(fs.readFileSync(p.file, "utf8")); } catch (e) { continue; }
    const flagged = (doc.elements || []).map((e, i) => ({ e, i })).filter((x) => x.e && x.e.settings && x.e.settings[FLAG]);
    if (!flagged.length) continue;
    const before = sansFlagged(doc);
    // Right to left, so a replacement does not move the index of one still to do.
    for (const { e, i } of flagged.reverse()) {
      delete e.settings[FLAG];
      let graphic = null;
      try { graphic = e.settings._g99_graphic ? JSON.parse(e.settings._g99_graphic) : null; } catch (err) { graphic = null; }
      delete e.settings._g99_graphic;
      if (!o.convert || !o.convertPage) continue;
      const widget = (e.elements || []).find((w) => w && w.widgetType === "html");
      const html = widget && widget.settings && widget.settings.html;
      if (!html) continue;
      const css = String((doc.document_settings && doc.document_settings.custom_css) || "");
      const source = `<!doctype html><html><head><meta charset="utf-8"><title>${p.slug} · new section</title>`
        + (css ? `<style>\n${css}\n</style>` : "") + `</head><body>\n${html}\n</body></html>`;
      let r;
      try {
        r = await o.convertPage({ slug: `${p.slug}-new-section`, html: source });
      } catch (err) {
        r = { doc: null, reason: String(err.message || err) };
      }
      const out = r && r.doc && Array.isArray(r.doc.elements) && r.doc.elements.length ? r.doc : null;
      if (!out) {
        sections.push({ page: p.slug, native: false, reason: (r && r.reason) || "the converter wrote no section" });
        log(`new section on ${p.slug}: kept as an html block (${(r && r.reason) || "no output"})`);
        continue;
      }
      const taken = ids(doc.elements);
      for (const id of ids([e])) taken.delete(id);
      renameClashes(out.elements, taken);
      const matched = matchStyles(out.elements, doc.elements.filter((x) => x !== e));
      let graphicCss = "";
      if (graphic) {
        const SG = require("./section-graphic");
        SG.linkMediaRef.ids = [];
        if (!SG.linkMediaRef(out.elements, graphic)) log(`new section on ${p.slug}: the graphic is not in an image widget`);
        // A graphic carries words: it is shown whole, never cropped to a fixed height (tedtest /dermal-fillers,
        // request 63: the converter's "height:600px; object-fit:cover" cut the offer text off at the left).
        graphicCss = SG.linkMediaRef.ids.map((id) => `.elementor-element-${id} img{height:auto!important;max-height:none!important;object-fit:contain!important;aspect-ratio:auto!important;width:100%}`).join("\n");
      }
      doc.elements.splice(i, 1, ...out.elements);
      // CSS the converter kept for the section (custom CSS) joins the page's own.
      const add = [String((out.document_settings && out.document_settings.custom_css) || "").trim(), graphicCss].filter(Boolean).join("\n");
      if (add && !css.includes(add)) {
        doc.document_settings = doc.document_settings || {};
        doc.document_settings.custom_css = (css ? css + "\n\n" : "") + `/* new section */\n${add}`;
      }
      const rep = r.report || {};
      sections.push({ page: p.slug, native: true, widgets: rep.total, nativeShare: rep.nativeShare, styledFromPage: matched });
      log(`new section on ${p.slug}: ${rep.total || "?"} widgets, ${Math.round((rep.nativeShare || 0) * 100)}% native`);
    }
    // Everything that was not the new section is exactly as it was.
    const keptOthers = JSON.stringify((doc.elements || []).filter((x) => !flagged.some((f) => f.e === x)));
    const others = JSON.parse(before);
    const now = JSON.parse(keptOthers).filter((x) => others.some((y) => y.id === x.id));
    if (JSON.stringify(now) !== JSON.stringify(others)) throw new Error(`${p.slug}: adding the new section changed other sections of the page`);
    GJ.writeJson(p.file, doc);
  }
  return { sections };
}

// ── Placing a planned section (in code, not by the page editor) ─────────────────────────────────────
// The page editor model may hand the page back unchanged instead of adding the block (tedtest
// /ipl-photofacial, request 58: "already reads as asked"). A planned section is placed here instead: a
// model writes only its HTML, from the approved content; code puts it after the anchor section.

const plain = (s) => String(s || "").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim().toLowerCase();
function textOf(el) {
  const out = [];
  (function walk(o) { if (typeof o === "string") out.push(o); else if (o && typeof o === "object") Object.values(o).forEach(walk); })(el && el.settings);
  for (const c of (el && el.elements) || []) out.push(textOf(c));
  return out.join(" ");
}

/** The top-level index of the section holding `anchor` (its heading), or -1 when it is not on the page. */
function anchorIndex(doc, anchor) {
  const a = plain(anchor);
  if (!a) return -1;
  return (doc.elements || []).findIndex((e) => plain(textOf(e)).includes(a));
}

function htmlPrompt(s) {
  return [
    "Write ONE section of a web page as HTML. Output only the HTML: one <section> element, no <html>, <head>, <style>, <script> or markdown fences.",
    "It will be converted into native Elementor widgets and styled like the rest of the site, so keep it simple and semantic:",
    "<section> > a small eyebrow line (optional), one <h2>, <p> paragraphs, <ul>/<ol> lists or a few card <div>s each with an <h3> and a <p>,",
    "and at most one call-to-action <a class=\"button\" href=\"...\">. No inline colours or fonts.",
    "Use the content below word for word. Keep [PLACEHOLDERS] in square brackets exactly as written; never invent a price, date, name or review.",
    s.graphic
      ? `Image: include exactly this image once, beside or above the text: <img src="${s.graphic.url}" alt="${s.graphic.alt.replace(/"/g, "&quot;")}">. No other image.`
      : /^\s*photo\s*:/i.test(String(s.image || ""))
        ? `Image: reuse the page photo described as "${String(s.image).replace(/^\s*photo\s*:\s*/i, "")}" — it is on the page already; if you cannot tell its URL, use no image.`
        : "No image.",
    "",
    `Heading: ${s.heading}`,
    "Content:",
    s.content,
  ].join("\n");
}

/**
 * Puts a planned new section (flagged html block) into the page after its anchor section.
 * @returns {Promise<{rel: string}|null>} the page file it wrote, or null when it could not place it
 */
async function placePlannedSection(root, s, ask, log = () => {}, o = {}) {
  const slug = String(s.page || "").replace(/^https?:\/\/[^/]+/, "").replace(/^\/+|\/+$/g, "").split("/").pop() || "home";
  const rel = `resources/pages/${slug}/elementor.json`;
  const file = path.join(root, rel);
  if (!fs.existsSync(file)) { log(`new section: no page file ${rel}`); return null; }
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  const at = s.anchor ? anchorIndex(doc, s.anchor) : -1;
  if (s.anchor && at < 0) { log(`new section: "${s.anchor}" is not on ${slug}`); return null; }
  // "graphic: line | line | line": a real graphic from this page's own photo (section-graphic.js).
  let graphic = null;
  const gm = /^\s*graphic\s*:\s*(.+)$/i.exec(String(s.image || ""));
  if (gm) {
    graphic = await require("./section-graphic").makeSectionGraphic({ root, doc, nearIndex: Math.max(0, at), lines: gm[1].split("|"),
      siteUrl: o.siteUrl, alt: `${s.heading}`, log });
    if (!graphic) { log(`new section: no photo on ${slug} to make the graphic from`); return null; }
  }
  let html = String(await ask(htmlPrompt({ ...s, graphic })) || "").trim().replace(/^```(?:html)?\s*/i, "").replace(/```\s*$/, "").trim();
  const m = html.match(/<section\b[\s\S]*<\/section>/i);
  if (m) html = m[0];
  if (!/<h2\b/i.test(html) || !plain(html).includes(plain(s.heading).slice(0, 40))) { log(`new section: the HTML written for ${slug} has no heading "${s.heading}"`); return null; }
  const block = {
    id: Math.random().toString(16).slice(2, 9), elType: "container", isInner: false, settings: { [FLAG]: "1" },
    elements: [{ id: Math.random().toString(16).slice(2, 9), elType: "widget", widgetType: "html", settings: { html }, elements: [] }],
  };
  if (graphic) block.settings._g99_graphic = JSON.stringify(graphic);
  doc.elements.splice(at + 1, 0, block);
  GJ.writeJson(file, doc);
  log(`new section placed on ${slug} after section ${at + 1}`);
  return { rel };
}

module.exports = { convertNewSections, placePlannedSection, matchStyles, FLAG };
