// Elementor score of one page document (resources/pages/<slug>/elementor.json): how much of the page a
// designer can edit in Elementor. Native widgets ÷ all widgets, where HTML that has to stay HTML (a
// Growth99 form embed, a map or video iframe, a style/script-only holder) is "allowed" and not counted.
// Every other html widget is listed with why it should be native, so the agent can show and fix it.
//
//   scoreDoc(doc) → { total, native, html, allowed, pct, stub, blocks: [{ id, title, kind: "html"|"allowed", why }] }

const ALLOWED = [
  [/class="[^"]*g99-form-embed|data-g99-form=/i, "Growth99 form embed: stays HTML on purpose"],
  [/<iframe\b/i, "Embedded map or video: stays HTML on purpose"],
  [/^\s*(<style\b[\s\S]*?<\/style>\s*|<script\b[\s\S]*?<\/script>\s*)+$/i, "Styles or a script only: nothing to edit"],
];
// A custom-drawn decorative shape (no words, no links) has no native Elementor widget: the Elementor agent kept the
// tedtest home hero curve as HTML on a real run (30 Nov 2026), so it is allowed, not "should be native".
const decorativeSvg = (h) => /<svg\b/i.test(h) && !/<(p|h[1-6]|a|li|span|button|img)\b/i.test(h.replace(/<svg[\s\S]*?<\/svg>/gi, ""))
  && !text(h.replace(/<svg[\s\S]*?<\/svg>/gi, ""));

/** "" when this html is fine as HTML, else why it should be native. */
function whyNative(html) {
  const h = String(html || "");
  if (/<table\b/i.test(h)) return "A table written in HTML: should be the Elementor table or price list widget";
  if (/<details\b|accordion|faq/i.test(h)) return "A hand-coded accordion: should be the Elementor accordion, which keeps the open/close motion";
  if (/<ul\b[\s\S]*?<li\b/i.test(h)) return "A list built in HTML: should be the icon list widget";
  if (/<svg\b/i.test(h) && !/<(p|h[1-6]|a|li)\b/i.test(h)) return "A decorative shape drawn in HTML: should be a native shape divider or background";
  if (/<(h[1-6]|p)\b/i.test(h)) return "Text written in HTML: should be heading and text widgets so designers can edit it";
  if (/<img\b/i.test(h)) return "A picture inside HTML: should be the image widget";
  return "HTML a designer cannot edit in Elementor: should be native widgets";
}

function allowedWhy(html) {
  const h = String(html || "");
  for (const [re, why] of ALLOWED) if (re.test(h)) return why;
  if (decorativeSvg(h)) return "A decorative shape: Elementor has no native widget for a custom-drawn shape";
  return "";
}

const text = (h) => String(h || "").replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

/** A short title for an html block: its first heading, else the nearest heading before it, else its first words. */
function titleOf(html, lastHeading) {
  const m = String(html || "").match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i);
  if (m && text(m[1])) return text(m[1]).slice(0, 70);
  if (/g99-form-embed|data-g99-form/i.test(html)) return "Booking form";
  if (/<iframe\b/i.test(html)) return /map/i.test(html) ? "Map" : "Embedded frame";
  if (/<svg\b/i.test(html) && !text(html)) return lastHeading ? `Decorative shape near "${lastHeading.slice(0, 40)}"` : "Decorative shape at the top of the page";
  if (lastHeading) return lastHeading.slice(0, 70);
  return text(html).slice(0, 50) || "HTML block";
}

function scoreDoc(doc) {
  const out = { total: 0, native: 0, html: 0, allowed: 0, pct: 0, stub: false, blocks: [] };
  const els = doc && Array.isArray(doc.elements) ? doc.elements : [];
  let lastHeading = "";
  const walk = (el) => {
    if (!el || typeof el !== "object") return;
    if (el.elType === "widget") {
      out.total += 1;
      const s = el.settings || {};
      if (el.widgetType === "heading") lastHeading = text(s.title);
      if (el.widgetType === "html") {
        const allowed = allowedWhy(s.html);
        const title = titleOf(s.html, lastHeading);
        if (allowed) { out.allowed += 1; out.blocks.push({ id: el.id, title, kind: "allowed", why: allowed }); }
        else { out.html += 1; out.blocks.push({ id: el.id, title, kind: "html", why: whyNative(s.html) }); }
      } else out.native += 1;
    }
    for (const c of el.elements || []) walk(c);
  };
  for (const e of els) walk(e);
  const counted = out.total - out.allowed;
  out.pct = counted > 0 ? Math.round((out.native / counted) * 100) : 0;
  // A placeholder page (one short text widget, nothing built yet) is not "100% native": it is not a page.
  // Count only what a visitor reads (titles, editor text), not the JSON keys around it (tedtest
  // biostimulators: a 148-character text widget scored 100% because the JSON keys counted as words).
  const said = [];
  const collect = (el) => { if (!el || typeof el !== "object") return; const s = el.settings || {}; for (const k of ["title", "editor", "text", "html", "description_text"]) if (typeof s[k] === "string") said.push(s[k]); (el.elements || []).forEach(collect); };
  els.forEach(collect);
  out.stub = out.total <= 1 && text(said.join(" ")).length < 300;
  if (out.stub) out.pct = 0;
  return out;
}

module.exports = { scoreDoc, whyNative, allowedWhy, text };
