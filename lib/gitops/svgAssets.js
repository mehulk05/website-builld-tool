// Inline <svg> graphics → image files, before the Elementor conversion.
//
// The agent kept every inline <svg> as an html widget (RULES.md said so, to keep the design's own outline icons):
// Twin Cities Periodontics, Dec 2026, shipped 33 of them (heading curves, card icons, quote marks), none editable.
// Here each one becomes a file in assets/g99-svg/ with its colours and size written in, and an <img> takes its place.
// The ship's image step then uploads it like any picture (lib/artifact/media.js draws SVGs as WebP), and the agent
// builds an Image / Image Box from it.
//
// An SVG takes its colour from the page: stroke="currentColor" is the CSS `color` of the svg or a parent, and
// `.icon svg{stroke:var(--red)}` paints it from the stylesheet. As a file it has no page around it, so those are
// resolved first: inline styles (a Claude Design export styles every element inline), then the page's CSS rules
// (top-level rules; @media variants and :hover states are not the resting look). One that cannot be resolved stays
// inline and is reported.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const cheerio = require("cheerio");

const DIR = "assets/g99-svg";
const PAINT = ["fill", "stroke", "color", "stop-color"];
// Kept inline: a sprite reference, motion of its own, or embedded HTML would not survive as a picture.
const KEEP_INLINE = /<(use|animate|animateTransform|animateMotion|set|foreignObject|symbol)\b/i;

/** The page's CSS: every <style> block, plus the stylesheets it links from `dir`. */
function pageCss(html, dir) {
  let css = [...String(html).matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n");
  for (const m of String(html).matchAll(/<link\b[^>]*>/gi)) {
    if (!/rel=["']?stylesheet/i.test(m[0])) continue;
    const href = (m[0].match(/href=["']([^"']+)["']/i) || [])[1];
    if (!href || /^(https?:)?\/\/|^data:/i.test(href) || !dir) continue;
    try { css += "\n" + fs.readFileSync(path.join(dir, decodeURIComponent(href.split(/[?#]/)[0])), "utf8"); } catch (e) { /* not in the package */ }
  }
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** Top-level rules only: @media / @supports / @keyframes blocks are skipped whole. */
function rules(css) {
  const out = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf("{", i);
    if (open < 0) break;
    const head = css.slice(i, open).trim();
    let depth = 1, j = open + 1;
    while (j < css.length && depth) { if (css[j] === "{") depth++; else if (css[j] === "}") depth--; j++; }
    if (!head.startsWith("@")) {
      const decls = {};
      for (const d of css.slice(open + 1, j - 1).split(";")) {
        const k = d.indexOf(":");
        if (k > 0) decls[d.slice(0, k).trim().toLowerCase()] = d.slice(k + 1).replace(/!important/i, "").trim();
      }
      for (const sel of head.split(",").map((s) => s.trim()).filter(Boolean)) out.push({ sel, decls });
    }
    i = j;
  }
  return out;
}

function vars(rs) {
  const v = new Map();
  for (const r of rs) if (/^(:root|html|body)$/.test(r.sel)) for (const [k, x] of Object.entries(r.decls)) if (k.startsWith("--") && !v.has(k)) v.set(k, x);
  return v;
}
function resolveVar(value, v, depth = 0) {
  const s = String(value || "");
  const m = s.match(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)/);
  if (!m || depth > 6) return s;
  return resolveVar(s.replace(m[0], v.get(m[1]) || m[2] || ""), v, depth + 1);
}

/**
 * The declarations that apply to one element: its matching rules in source order, then its inline style. A
 * selector with a state or pseudo-element (:hover, ::before) is not the element's resting look and is skipped.
 */
function declsOf($, el, rs) {
  const out = {};
  for (const r of rs) {
    if (/:(?!root\b)/.test(r.sel)) continue;
    let hit = false;
    try { hit = $(el).is(r.sel); } catch (e) { hit = false; }
    if (hit) Object.assign(out, r.decls);
  }
  for (const d of String($(el).attr("style") || "").split(";")) {
    const k = d.indexOf(":");
    if (k > 0) out[d.slice(0, k).trim().toLowerCase()] = d.slice(k + 1).replace(/!important/i, "").trim();
  }
  return out;
}

/** The CSS `color` an element inherits: its own, else the nearest parent's. */
function colourOf($, el, rs, v) {
  for (let n = el; n && n.type === "tag"; n = n.parent) {
    const c = declsOf($, n, rs).color;
    if (c && !/^(inherit|currentcolor)$/i.test(c)) return resolveVar(c, v);
  }
  return null;
}

const px = (s) => { const m = String(s || "").match(/^([\d.]+)(px)?$/); return m ? Math.round(Number(m[1])) : null; };

/**
 * One <svg>, standalone: CSS paint written onto each element as attributes, currentColor and var() resolved.
 * @returns {{markup:string, width:number|null, height:number|null, unresolved:boolean}}
 */
function standalone($, svg, rs, v) {
  let unresolved = false;
  const colour = colourOf($, svg, rs, v);
  const nodes = [svg, ...$(svg).find("*").toArray()];
  for (const n of nodes) {
    const d = declsOf($, n, rs);
    for (const p of PAINT) {
      const cssVal = d[p];
      if (cssVal && p !== "color") $(n).attr(p, resolveVar(cssVal, v));
    }
    for (const [k, val] of Object.entries(n.attribs || {})) {
      let x = resolveVar(val, v);
      if (/currentcolor/i.test(x)) { if (colour) x = x.replace(/currentcolor/gi, colour); else unresolved = true; }
      if (x !== val) $(n).attr(k, x);
    }
  }
  // A path that sets no fill is black on the page too (the default fill is black, not currentColor): nothing to add.
  const d = declsOf($, svg, rs);
  const vb = String($(svg).attr("viewBox") || $(svg).attr("viewbox") || "").split(/[\s,]+/).map(Number);
  const width = px($(svg).attr("width")) || px(resolveVar(d.width, v)) || (vb.length === 4 && vb[2] ? Math.round(vb[2]) : null);
  const height = px($(svg).attr("height")) || px(resolveVar(d.height, v)) || (vb.length === 4 && vb[3] && width ? Math.round(width * vb[3] / vb[2]) : null);
  if (!$(svg).attr("xmlns")) $(svg).attr("xmlns", "http://www.w3.org/2000/svg");
  if (width && !$(svg).attr("width")) $(svg).attr("width", String(width));
  if (height && !$(svg).attr("height")) $(svg).attr("height", String(height));
  for (const k of ["class", "style", "aria-hidden", "role", "focusable", "data-screen-label"]) $(svg).removeAttr(k);
  return { markup: $.xml(svg), width, height, unresolved };
}

/**
 * Every inline <svg> in a page's body → a file in `<siteDir>/assets/g99-svg/`, an <img> in its place.
 * @param {string} html     the page
 * @param {object} o
 * @param {string} o.pageDir   the page's folder (its linked stylesheets and the img src are relative to it)
 * @param {string} o.siteDir   where assets/g99-svg/ is written
 * @returns {{html:string, files:string[], replaced:number, keptInline:string[]}}
 */
function extractSvgs(html, { pageDir, siteDir }) {
  const src = String(html);
  const $ = cheerio.load(src, { sourceCodeLocationInfo: true });
  const rs = rules(pageCss(src, pageDir));
  const v = vars(rs);
  const edits = [], files = new Set(), keptInline = [];
  // The outermost svgs only (an svg inside an svg is part of its picture), never in <template>/<noscript>/<head>.
  const svgs = $("body svg").toArray().filter((el) => !$(el).parents("svg, template, noscript").length);
  for (const el of svgs) {
    const loc = el.sourceCodeLocation;
    if (!loc) continue;
    const raw = src.slice(loc.startOffset, loc.endOffset);
    const label = ($(el).attr("class") || $(el).attr("aria-label") || "svg").toString().split(/\s+/)[0];
    if (KEEP_INLINE.test(raw)) { keptInline.push(`${label} (sprite or animation)`); continue; }
    const hidden = /display\s*:\s*none/i.test(String($(el).attr("style") || "")) || $(el).attr("width") === "0";
    if (hidden) continue;
    const cls = $(el).attr("class") || "", style = $(el).attr("style") || "";
    const alt = $(el).attr("aria-label") || $(el).find("title").first().text() || "";
    const one = standalone($, el, rs, v);
    if (one.unresolved) { keptInline.push(`${label} (its colour comes from the page and could not be worked out)`); continue; }
    const name = crypto.createHash("sha1").update(one.markup).digest("hex").slice(0, 10) + ".svg";
    const abs = path.join(siteDir, DIR, name);
    if (!files.has(name)) { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, `<?xml version="1.0" encoding="UTF-8"?>\n${one.markup}\n`); files.add(name); }
    const rel = path.relative(pageDir, abs).split(path.sep).join("/");
    const attr = (k, x) => (x ? ` ${k}="${String(x).replace(/"/g, "&quot;")}"` : "");
    edits.push({ from: loc.startOffset, to: loc.endOffset,
      text: `<img src="${rel}" alt="${String(alt).replace(/"/g, "&quot;")}"${attr("class", cls)}${attr("style", style)}${attr("width", one.width)}${attr("height", one.height)} data-g99-svg="1">` });
  }
  let out = src;
  for (const e of edits.sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.text + out.slice(e.to);
  return { html: out, files: [...files], replaced: edits.length, keptInline };
}

/**
 * The ship's pages: each one's inline graphics to files. Pages are rewritten in place.
 * @returns {{replaced:number, files:number, notes:string[], warnings:string[]}}
 */
function extractSiteSvgs(siteDir, pages) {
  let replaced = 0; const files = new Set(), warnings = [];
  for (const pg of pages) {
    const f = path.join(siteDir, pg.file);
    let html; try { html = fs.readFileSync(f, "utf8"); } catch (e) { continue; }
    const r = extractSvgs(html, { pageDir: path.dirname(f), siteDir });
    if (r.replaced) fs.writeFileSync(f, r.html);
    replaced += r.replaced; r.files.forEach((x) => files.add(x));
    if (r.keptInline.length) warnings.push(`${pg.slug}: ${r.keptInline.length} graphic(s) kept as inline SVG: ${[...new Set(r.keptInline)].slice(0, 4).join("; ")}`);
  }
  return { replaced, files: files.size, notes: replaced ? [`${replaced} inline graphic(s) saved as ${files.size} SVG file(s), placed as images`] : [], warnings };
}

module.exports = { extractSvgs, extractSiteSvgs, rules, pageCss, DIR };
