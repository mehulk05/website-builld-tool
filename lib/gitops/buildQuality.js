// The build-quality section of a design ship's report (beta build standard, Phase 5; Twin Cities Periodontics,
// Dec 2026: 33 html widgets and a page shown twice shipped and the report said nothing about either).
//
// measure(files) reads what the push ships (resources/pages, resources/astra-portfolios, resources/templates)
// and answers, per page and for the site:
//   - how much is native Elementor, and every HTML widget: where it is, what it is, why it is html, how to rebuild it;
//   - the templates (Theme Builder, saved sections, popups) and the pages that use each;
//   - how many colours and fonts are linked to the Site Kit;
//   - how many sections and rows have tablet/mobile settings;
//   - the service pages that are WP Portfolio items.
// html(q) renders it for the run report; the job page renders the same data (public/job.js buildQualityCard).
"use strict";
const { htmlNotAllowed } = require("./elementor-agent/lint");

const KEPT = "Kept as html (exact copy)";
const HOLDERS = /^(Kept sections' CSS|Page CSS|Page script)$/;
const plain = (s) => String(s || "").replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
const isHolder = (h) => /^\s*<div hidden data-g99-(section-)?css/.test(h) || (!plain(h) && !/<(img|svg|iframe|form|video)\b|g99-form|form-tracking/i.test(h));

function walk(els, fn, parent = null) { for (const e of els || []) { fn(e, parent); walk(e.elements, fn, e); } }
const sectionName = (el, i) => String((el.settings || {})._title || "").trim() || `section ${i + 1}`;

/** What an HTML widget holds, why it is html, and the native way to build it. */
function classify(h, { kept = false, wholePage = false } = {}) {
  if (/g99-form-embed|data-g99-form|growth99\.com\/assets\/(js|widgets)|form-tracking\.js/i.test(h)) return { what: "Growth99 form", why: "the standard: the form is an HTML widget", fix: "", ok: true };
  if (/<iframe\b[^>]*google\.[^>]*\/maps/i.test(h)) return { what: "map", why: "built as an iframe", fix: "Google Maps widget with the address", ok: false };
  if (/<iframe\b[^>]*(youtube|vimeo)/i.test(h)) return { what: "video", why: "built as an iframe", fix: "Video widget with the link", ok: false };
  if (/<iframe\b/i.test(h)) return { what: "embed", why: "a third-party embed", fix: "", ok: true };
  if (wholePage) return { what: "whole page", why: "the Elementor conversion did not run for this page", fix: "ship the page again, or build it from the design with containers and native widgets", ok: false };
  if (kept) return { what: "section kept as html", why: "the converted section lost words, so the design's code was kept", fix: "build the section with containers and native widgets, check every word is there, then delete this widget", ok: false };
  const reason = htmlNotAllowed(h);
  if (/graphic/.test(reason)) return { what: "graphic", why: "an SVG/image written as code", fix: "Image widget (upload the SVG) or Icon widget", ok: false };
  if (/table/.test(reason)) return { what: "table", why: "a table written as code", fix: "a row container per table row (stacked on mobile)", ok: false };
  if (/menu/.test(reason)) return { what: "menu", why: "links written as code", fix: "Nav Menu widget on a WordPress menu", ok: false };
  const fix = /<details\b|role=["']tab/i.test(h) ? "Accordion or Tabs widget"
    : /<(button|a)\b[^>]*class="[^"]*btn/i.test(h) ? "Button widget"
      : /<h[1-6]\b/i.test(h) ? "Heading and Text Editor widgets"
        : /<(ul|ol)\b/i.test(h) ? "Icon List widget"
          : /<img\b/i.test(h) ? "Image widget"
            : "containers and the closest native widgets";
  return { what: "custom code", why: "no native widget was matched", fix, ok: false };
}

/** Colours and fonts set on an element: linked to the kit, or typed in. */
function kitUse(settings) {
  const s = settings || {}, g = s.__globals__ || {};
  const out = { colours: 0, coloursLinked: 0, fonts: 0, fontsLinked: 0 };
  for (const [k, v] of Object.entries(g)) {
    if (/globals\/colors/.test(String(v))) { out.colours++; out.coloursLinked++; }
    if (/globals\/typography/.test(String(v))) { out.fonts++; out.fontsLinked++; }
  }
  for (const [k, v] of Object.entries(s)) {
    if (k === "__globals__" || g[k]) continue;
    if (/color/.test(k) && /^(#|rgba?\()/i.test(String(v))) out.colours++;
    if (/typography_typography$/.test(k) && v === "custom" && !g[k]) out.fonts++;
  }
  return out;
}

/**
 * @param {Map<string,string>} files the push
 * @returns {object} the build-quality data
 */
function measure(files) {
  const docs = [];
  for (const [rel, text] of files) {
    const m = rel.match(/^resources\/(pages|astra-portfolios|templates)\/([^/]+)\/elementor\.json$/);
    if (!m) continue;
    let doc; try { doc = JSON.parse(text); } catch (e) { continue; }
    let res = {}; try { res = JSON.parse(files.get(`resources/${m[1]}/${m[2]}/resource.json`) || "{}"); } catch (e) { /* none */ }
    docs.push({ group: m[1], slug: m[2], doc, res });
  }
  const pages = [], html = [], kit = { colours: 0, coloursLinked: 0, fonts: 0, fontsLinked: 0 };
  const responsive = { sections: 0, sectionsMobile: 0, rows: 0, rowsMobile: 0 };
  const usedBy = new Map();   // template id -> page slugs
  for (const d of docs) {
    if (d.group === "templates" && d.res.elementor_template_type === "kit") continue;
    // A draft is not on the site: the media holder page (g99-media) and a service's old Page once it moved to Portfolio.
    if (d.group === "pages" && d.res.status === "draft") continue;
    const page = d.group === "templates" ? `template: ${d.res.title || d.slug}` : d.slug;
    const top = (d.doc.elements || []).filter((e) => !HOLDERS.test(String((e.settings || {})._title || "")));
    let widgets = 0, htmlCount = 0, nativeCount = 0;
    const list = [];
    top.forEach((sec, i) => walk([sec], (el) => {
      const s = el.settings || {};
      const k = kitUse(s); for (const x of Object.keys(kit)) kit[x] += k[x];
      if (el.elType === "container") {
        // A section with spacing of its own (not a Template widget's zero-padding wrapper) needs it smaller on phones.
        const pad = s.padding && ["top", "right", "bottom", "left"].some((k) => Number(s.padding[k]) > 0);
        if (el === sec && pad) { responsive.sections++; if ("padding_mobile" in s || "padding_tablet" in s) responsive.sectionsMobile++; }
        if (s.flex_direction === "row" && (el.elements || []).length > 1) { responsive.rows++; if ("flex_direction_mobile" in s || "flex_direction_tablet" in s) responsive.rowsMobile++; }
        return;
      }
      if (el.elType !== "widget") return;
      if (el.widgetType === "template") { const id = String(s.template_id || ""); if (!usedBy.has(id)) usedBy.set(id, new Set()); usedBy.get(id).add(page); }
      if (el.widgetType !== "html") { widgets++; nativeCount++; return; }
      const h = String(s.html || "");
      if (isHolder(h)) return;
      widgets++; htmlCount++;
      list.push({ h, section: sectionName(sec, i), kept: String((sec.settings || {})._title || "") === KEPT });
    }));
    // The conversion's whole-page fallback: nothing native, and html that is the page's content (not only a form or map).
    const wholePage = nativeCount === 0 && list.some((x) => !/g99-form|form-tracking|<iframe\b/i.test(x.h));
    let fine = 0;
    for (const x of list) {
      const c = classify(x.h, { kept: x.kept, wholePage });
      if (c.ok) fine++;
      let section = x.section;
      if (x.kept) { try { section = require("./elementor-agent/sectionFallback").nameOf(x.h) || section; } catch (e) { /* keep */ } }
      html.push({ page, section, ...c, text: plain(x.h).slice(0, 70) });
    }
    if (d.group !== "templates") {
      pages.push({ slug: d.slug, kind: d.group === "astra-portfolios" ? "service (WP Portfolio)" : "page",
        url: d.group === "astra-portfolios" ? String(d.res.public_url || "").replace("{{SITE_URL}}", "") : `/${d.slug === "home" ? "" : d.slug + "/"}`,
        widgets, html: htmlCount, needsWork: html.filter((x) => x.page === page && !x.ok).length,
        // Native share leaves out what is html by the standard (the Growth99 form, embeds).
        native: widgets - fine ? Math.round((nativeCount / (widgets - fine)) * 100) : 100, wholePage, embeds: fine });
    }
  }
  const THEME = new Set(["header", "footer", "single-post", "single-page", "single", "archive", "error-404", "search-results"]);
  const templates = docs.filter((d) => d.group === "templates" && d.res.elementor_template_type !== "kit").map((d) => {
    const type = d.res.elementor_template_type || "";
    const where = THEME.has(type) ? "Theme Builder" : type === "popup" ? "Popup" : "Saved template";
    const used = [...(usedBy.get(String(d.res.wp_post_id || "")) || [])].filter((p) => !/^template: /.test(p));
    return { slug: d.slug, title: d.res.title || d.slug, where, type,
      usedOn: where === "Theme Builder" ? (d.res.conditions || []).join(", ") || "no conditions" : where === "Popup" ? "opened by a link or the menu icon" : used.join(", ") || "not used" };
  }).sort((a, b) => a.where.localeCompare(b.where) || a.title.localeCompare(b.title));
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 100);
  const totalWidgets = pages.reduce((s, p) => s + p.widgets - p.embeds, 0), totalHtml = pages.reduce((s, p) => s + p.html - p.embeds, 0);
  return {
    pages, html, templates,
    portfolio: pages.filter((p) => p.kind !== "page").map((p) => p.slug),
    kit: { ...kit, colourPct: pct(kit.coloursLinked, kit.colours), fontPct: pct(kit.fontsLinked, kit.fonts) },
    responsive: { ...responsive, sectionPct: pct(responsive.sectionsMobile, responsive.sections), rowPct: pct(responsive.rowsMobile, responsive.rows) },
    native: pct(totalWidgets - totalHtml, totalWidgets),
    toFix: html.filter((x) => !x.ok).length,
  };
}

/** The headline lines: what is fine, what needs a person. */
function summary(q, { duplicates = [] } = {}) {
  const lines = [];
  lines.push(`${q.native}% native Elementor widgets; ${q.toFix ? `${q.toFix} HTML widget(s) to rebuild` : "no HTML widget to rebuild"}`);
  const whole = q.pages.filter((p) => p.wholePage).map((p) => p.slug);
  if (whole.length) lines.push(`whole page as html: ${whole.join(", ")}`);
  if (duplicates.length) lines.push(`sections shown twice: ${duplicates.map((d) => `${d.slug} (${d.sections.join(", ")})`).join("; ")}`);
  lines.push(`Site Kit: ${q.kit.colourPct}% of colours and ${q.kit.fontPct}% of fonts linked`);
  lines.push(`responsive: ${q.responsive.sectionPct}% of sections and ${q.responsive.rowPct}% of rows have tablet/mobile settings`);
  lines.push(`${q.templates.length} template(s); ${q.portfolio.length} service page(s) in WP Portfolio`);
  return lines;
}

/**
 * When and why each HTML widget came to be, from what the run recorded (server.js agentPageRecord, keptSections,
 * readability): the agent's own choice, a page the gate refused (whole-page fallback, with its reason), a section
 * kept as the design's code because the conversion lost words, or a page re-shipped after deploy to stay readable.
 * Sets `when` on every html row, adds a row for a re-shipped page, and returns q. Safe to call again.
 */
function explain(q, job) {
  if (!q || !Array.isArray(q.html)) return q;
  // A page shipped at its live address (about → about-us) is recorded under the design's slug.
  const at = (job && job.pageAddresses) || {};
  const agentBy = (job && job.elementorAgent) || {};
  const agent = { ...agentBy };
  for (const [slug, live] of Object.entries(at)) if (agentBy[slug] && !agent[live]) agent[live] = agentBy[slug];
  const reshipped = new Set((((job && job.readability) || {}).reshipped) || []);
  const short = (a, n = 3) => (a || []).slice(0, n).join("; ") + ((a || []).length > n ? "; …" : "");
  for (const x of q.html) {
    const a = agent[x.page] || {};
    if (x.reshipped) continue;
    if (x.ok) x.when = "Standard: kept as HTML on purpose";
    else if (a.fallback) { x.when = `Conversion: the agent's page was refused, so the whole page shipped as HTML — ${a.fallback}`; x.why = a.fallback; }
    else if (x.what === "whole page") x.when = "Conversion: the agent did not run for this page";
    else if (/kept as html/.test(x.what)) x.when = "After conversion: the native section lost words, so the design's code was kept"
      + (a.dropped && a.dropped.length ? ` (the gate left out: ${short(a.dropped)})` : "");
    else x.when = "Conversion: the agent built it as HTML" + ((a.htmlByAgent || []).length ? ` (rule check: ${short(a.htmlByAgent, 2)})` : "");
  }
  for (const slug of reshipped) {
    if (q.html.some((x) => x.page === slug && x.reshipped)) continue;
    q.html.push({ page: slug, section: "whole page", what: "whole page", why: "failed the readability check after deploy",
      fix: "fix the colours of the text that could not be read, then ship the page native again", ok: false,
      when: "After deploy: the readability check re-shipped the page as HTML widgets", text: "", reshipped: true });
    const p = (q.pages || []).find((y) => y.slug === slug);
    if (p) { p.reshipped = true; p.needsWork = (p.needsWork || 0) + 1; }
  }
  return q;
}

/** The section for an HTML report (genericJobReportHtml). */
function html(q, { duplicates = [] } = {}) {
  if (!q) return "";
  const e = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const th = (cols) => `<tr style="background:#fafbfe;color:#6b6f82">${cols.map((c) => `<th style="text-align:left;padding:8px 12px">${e(c)}</th>`).join("")}</tr>`;
  const row = (cells, warn) => `<tr style="border-top:1px solid #eef0f6${warn ? ";background:#fff8ef" : ""}">${cells.map((c) => `<td style="padding:8px 12px;vertical-align:top">${e(c)}</td>`).join("")}</tr>`;
  const table = (head, rows) => `<table style="width:100%;border-collapse:collapse;font-size:13px;background:#fff;border:1px solid #e6e8f0;border-radius:10px;overflow:hidden;margin-bottom:18px">${th(head)}${rows.join("")}</table>`;
  const h3 = (t) => `<h3 style="font-size:14px;margin:18px 0 8px">${e(t)}</h3>`;
  const fixes = q.html.filter((x) => !x.ok);
  return `<h2 style="font-size:16px;margin:28px 0 10px">Build quality</h2>
  <ul style="font-size:13.5px;margin:0 0 14px;padding-left:20px">${summary(q, { duplicates }).map((l) => `<li>${e(l)}</li>`).join("")}</ul>
  ${h3("Pages")}${table(["Page", "Kind", "Native", "HTML widgets", "To rebuild"], q.pages.map((p) => row([p.url || p.slug, p.kind, `${p.native}%`, p.html, p.needsWork], p.needsWork || p.wholePage)))}
  ${fixes.length ? h3("HTML widgets to rebuild") + table(["Where", "What", "Why it is html", "When it happened", "How to rebuild"], fixes.map((x) => row([`${x.page} › ${x.section}`, x.what, x.why, x.when || "", x.fix], true))) : ""}
  ${duplicates.length ? h3("Sections shown twice") + table(["Page", "Sections (remove the extra copy)"], duplicates.map((d) => row([d.slug, d.sections.join(", ")], true))) : ""}
  ${h3("Templates")}${table(["Template", "Kind", "Used on"], q.templates.map((t) => row([t.title, t.where, t.usedOn], t.usedOn === "not used")))}
  ${h3("Site Kit and responsive")}${table(["Check", "Result"], [
    row(["Colours linked to the kit", `${q.kit.coloursLinked} of ${q.kit.colours} (${q.kit.colourPct}%)`], q.kit.colourPct < 80),
    row(["Fonts linked to the kit", `${q.kit.fontsLinked} of ${q.kit.fonts} (${q.kit.fontPct}%)`], q.kit.fontPct < 80),
    row(["Sections with tablet/mobile spacing", `${q.responsive.sectionsMobile} of ${q.responsive.sections} (${q.responsive.sectionPct}%)`], q.responsive.sectionPct < 80),
    row(["Rows that stack on mobile", `${q.responsive.rowsMobile} of ${q.responsive.rows} (${q.responsive.rowPct}%)`], q.responsive.rowPct < 80),
    row(["Service pages in WP Portfolio", q.portfolio.join(", ") || "none"], false)])}`;
}

module.exports = { measure, summary, html, explain, classify, kitUse };
