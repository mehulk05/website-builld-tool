// "Make it 100% Elementor": rebuild only the html widgets that should be native, in place, with the
// Elementor agent (lib/gitops/elementor-agent convertPage) run on just that block. Everything else in
// the document is untouched. A block is swapped only when its words all survive; otherwise it stays
// HTML and the result says why — never a page with lost text.
//
//   convertBlocks(doc, ids, { convertPage, call, slug, log }) →
//     { doc, changed: [{ id, title, ok, why }], before, after }   (before/after = scoreDoc)

const { scoreDoc, text } = require("./score");

const words = (s) => text(s).toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(" ").filter((w) => w.length > 1);

/** Every string value inside an element tree (titles, editor html, list items, table cells …). */
function stringsIn(node, out = []) {
  if (typeof node === "string") out.push(node);
  else if (Array.isArray(node)) node.forEach((x) => stringsIn(x, out));
  else if (node && typeof node === "object") for (const k of Object.keys(node)) if (k !== "id") stringsIn(node[k], out);
  return out;
}

/** Words of `before` missing from `after` (counted, so a list that lost one of two "Botox" fails). */
function lostWords(beforeHtml, afterEls) {
  const have = new Map();
  for (const w of words(stringsIn(afterEls).join(" "))) have.set(w, (have.get(w) || 0) + 1);
  const lost = [];
  for (const w of words(beforeHtml)) { const n = have.get(w) || 0; if (n) have.set(w, n - 1); else lost.push(w); }
  return lost;
}

function reId(el, used, prefix) {
  let id = el.id && !used.has(el.id) ? el.id : "";
  while (!id || used.has(id)) id = prefix + Math.random().toString(16).slice(2, 8);
  used.add(id);
  const out = { ...el, id };
  if (Array.isArray(el.elements)) out.elements = el.elements.map((c) => reId(c, used, prefix));
  return out;
}

function allIds(els, set = new Set()) { for (const e of els || []) { if (e && e.id) set.add(e.id); allIds(e && e.elements, set); } return set; }

/** Find the widget and its parent array. */
function locate(els, id) {
  for (let i = 0; i < (els || []).length; i++) {
    const e = els[i];
    if (e && e.id === id) return { arr: els, i, el: e };
    const r = locate(e && e.elements, id);
    if (r) return r;
  }
  return null;
}

async function convertBlocks(doc, ids, o) {
  const before = scoreDoc(doc);
  const out = JSON.parse(JSON.stringify(doc));
  const css = String((out.document_settings || {}).custom_css || "");
  const changed = [];
  const want = new Set(ids && ids.length ? ids : before.blocks.filter((b) => b.kind === "html").map((b) => b.id));
  for (const b of before.blocks.filter((x) => x.kind === "html" && want.has(x.id))) {
    const at = locate(out.elements, b.id);
    if (!at) { changed.push({ id: b.id, title: b.title, ok: false, why: "block not found" }); continue; }
    const html = String((at.el.settings || {}).html || "");
    const page = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><section class="g99-block">${html}</section></body></html>`;
    let r;
    try { r = await o.convertPage({ slug: `${o.slug || "page"}-${b.id}`, html: page, call: o.call, log: o.log }); }
    catch (e) { changed.push({ id: b.id, title: b.title, ok: false, why: "conversion failed: " + String(e.message || e).slice(0, 160) }); continue; }
    const els = r && r.doc && Array.isArray(r.doc.elements) ? r.doc.elements : null;
    if (!els || !els.length) { changed.push({ id: b.id, title: b.title, ok: false, why: (r && r.reason) || "no Elementor output" }); continue; }
    if (scoreDoc({ elements: els }).html > 0) { changed.push({ id: b.id, title: b.title, ok: false, why: "the conversion still used HTML" }); continue; }
    const lost = lostWords(html, els);
    if (lost.length) { changed.push({ id: b.id, title: b.title, ok: false, why: `kept as HTML: ${lost.length} word(s) would be lost (${lost.slice(0, 5).join(", ")})` }); continue; }
    const used = allIds(out.elements);
    at.arr.splice(at.i, 1, ...els.map((e) => reId(e, used, "n")));
    changed.push({ id: b.id, title: b.title, ok: true, why: "" });
  }
  return { doc: out, changed, before, after: scoreDoc(out) };
}

module.exports = { convertBlocks, lostWords, stringsIn };
