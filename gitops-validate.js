// The commit gate: every changed resource file, before and after, checked
// against what breaks a page silently.
//
// Ported from g99-desk's ResourceValidator (the support team's agent), where
// each rule was written after a real ticket went wrong in a way no other check
// could see — valid JSON, a clean deploy, and a page that looks wrong. The site's
// reconciler validates too, but after the merge: a mistake there is a failed or
// broken beta page someone has to notice. Refusing here costs one item.
//
// Rules about the CHANGE compare before with after, so a defect the page already
// had is never this run's fault — a gate that blocks unrelated work over an old
// 70/30 row gets switched off, and takes the rules that work with it.
"use strict";
const path = require("path");

const STATUSES = new Set(["draft", "publish", "private"]);
const SEO_FIELDS = new Set([
  "rank_math_title", "rank_math_description", "rank_math_focus_keyword", "rank_math_canonical_url",
  "rank_math_robots", "rank_math_advanced_robots", "rank_math_breadcrumb_title", "rank_math_pillar_content",
  "rank_math_facebook_title", "rank_math_facebook_description", "rank_math_twitter_title",
  "rank_math_twitter_description", "rank_math_twitter_card_type", "rank_math_twitter_use_facebook",
  "rank_math_rich_snippet", "rank_math_snippet_article_type", "rank_math_facebook_image_id", "rank_math_twitter_image_id",
]);
// The folder is the plural; `type` is what the reconciler writes.
const TYPE_FOR = { pages: "page", posts: "post", "astra-portfolios": "astra-portfolio", templates: "elementor_library", products: "product" };
const STRUCTURAL = new Set(["section", "column", "container", "inner-section"]);
const VISIBLE_TEXT_KEYS = new Set(["title", "editor", "text", "description_text", "caption", "sub_title", "title_text", "heading", "subtitle", "content"]);

const clip = (t) => { const f = String(t).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(); return f.length <= 60 ? f : f.slice(0, 59) + "…"; };
const isBareUrl = (v) => /^https?:\/\/\S+$/i.test(String(v || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").trim());

function walk(elements, fn) {
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || typeof el !== "object") continue;
    fn(el);
    walk(el.elements, fn);
  }
}
function ids(doc) { const out = []; walk(doc && doc.elements, (e) => e.id && out.push(String(e.id))); return out; }

// ---- elementor.json -----------------------------------------------------------

// Ids lost AND gained in one change: the page was reprinted and Elementor's CSS,
// popups and global styles — all keyed on ids — silently let go. A removal only
// loses ids and an addition only gains them; both are fine. Ids a structural
// command declared it removed or added (REPLACE is both) are excused.
function regeneratedIds(before, after, file, declared) {
  const b = new Set(ids(before)), a = new Set(ids(after));
  const okGone = (declared && declared.removed) || new Set(), okNew = (declared && declared.added) || new Set();
  const lost = [...b].filter((id) => !a.has(id) && !okGone.has(id));
  const gained = [...a].filter((id) => !b.has(id) && !okNew.has(id));
  if (!lost.length || !gained.length) return [];
  return [`element id '${lost[0]}' disappeared from ${file} while '${gained[0]}' appeared — the page was reprinted with new ids, which drops its styling invisibly. Nothing was changed on it.`];
}

// A background image with no "background_background" switch never renders; a
// childless element whose only content is a background needs a height.
function disabledBackgrounds(doc) {
  const out = new Map();
  walk(doc && doc.elements, (el) => {
    const s = el.settings || {};
    const img = s.background_image;
    const has = img && typeof img === "object" && (String(img.url || "").trim() || String(img.id || "").trim());
    if (!has) return;
    const key = `${el.id}@${img.url || img.id}`;
    if (!String(s.background_background || "").trim()) out.set(key + "|switch", `element '${el.id}' sets a background image without "background_background": "classic", so Elementor would not show it`);
    const height = Object.keys(s).some((k) => k.includes("min_height") || k === "height" || k.startsWith("height_") || k.includes("aspect_ratio"));
    if (!(el.elements || []).length && !height) out.set(key + "|collapse", `element '${el.id}' has only a background image and no height, so it would collapse and show nothing`);
  });
  return out;
}
function newlyBrokenBackgrounds(before, after, file) {
  const now = disabledBackgrounds(after), was = disabledBackgrounds(before);
  return [...now].filter(([k]) => !was.has(k)).map(([, msg]) => `${file}: ${msg}`);
}

// A fixed-width row whose widths stopped adding up: a blank column where a card was.
function columnTotal(el) {
  const kids = el.elements || [];
  if (kids.length < 2) return -1;
  let t = 0;
  for (const k of kids) { const v = (k.settings || {})._column_size; if (typeof v !== "number") return -1; t += v; }
  return t;
}
function unevenGrids(before, after, file) {
  const already = new Set();
  walk(before && before.elements, (el) => { const t = columnTotal(el); if (t > 0 && t < 99.5) already.add(String(el.id)); });
  let found = null;
  walk(after && after.elements, (el) => {
    if (found) return;
    const t = columnTotal(el);
    if (t > 0 && t < 99.5 && !already.has(String(el.id))) found = `row '${el.id}' in ${file} has column widths adding up to ${Math.round(t * 100) / 100}%, so it would show a blank column where something was removed`;
  });
  return found ? [found] : [];
}

// A section left with nothing in it still renders its padding and background.
function emptiedContainers(before, after, file) {
  const count = (doc) => { const m = new Map(); walk(doc && doc.elements, (el) => { if (STRUCTURAL.has(el.elType)) m.set(String(el.id), (el.elements || []).length); }); return m; };
  const b = count(before), a = count(after);
  for (const [id, n] of b) if (n > 0 && a.get(id) === 0) return [`container '${id}' in ${file} was left empty and would show as a blank band`];
  return [];
}

// A link edit that landed in the words: the page would show a raw URL where an
// address or a label used to be (their ticket 160758).
function urlsIntoText(before, after, file) {
  const text = (doc) => { const m = new Map(); walk(doc && doc.elements, (el) => { for (const [k, v] of Object.entries(el.settings || {})) if (VISIBLE_TEXT_KEYS.has(k) && typeof v === "string") m.set(`${el.id}.${k}`, v); }); return m; };
  const b = text(before), a = text(after);
  for (const [k, was] of b) {
    const now = a.get(k);
    if (now != null && now !== was && isBareUrl(now) && !isBareUrl(was) && String(was).trim()) {
      return [`${k} in ${file} would read as a bare URL where it said "${clip(was)}" — a link address belongs in the link, not in the words a visitor reads`];
    }
  }
  return [];
}

// A new element beside siblings that all share one design, built from a
// different set of widgets: the odd card in a team grid.
function shapeOf(node, into = new Set()) {
  if (Array.isArray(node)) { node.forEach((n) => shapeOf(n, into)); return into; }
  if (!node || typeof node !== "object") return into;
  if (node.elType) into.add("el:" + node.elType);
  if (node.widgetType) into.add("w:" + node.widgetType);
  if (node.settings && typeof node.settings === "object" && !Array.isArray(node.settings)) Object.keys(node.settings).forEach((k) => into.add("k:" + k));
  for (const v of Object.values(node)) if (v && typeof v === "object") shapeOf(v, into);
  return into;
}
const shapeKey = (el) => [...shapeOf(el)].sort().join(",");
// declared.added: elements a step said it adds on purpose (a new page section) are not "the odd card".
function mismatchedSiblings(before, after, file, declared) {
  const known = new Set(ids(before));
  const okNew = (declared && declared.added) || new Set();
  let found = null;
  const visit = (list) => {
    if (found || !Array.isArray(list)) return;
    if (list.length >= 3) {
      const shapes = new Map();
      for (const c of list) if (c && known.has(String(c.id))) shapes.set(shapeKey(c), (shapes.get(shapeKey(c)) || 0) + 1);
      if (shapes.size === 1) {
        const [dominant, n] = [...shapes][0];
        if (n >= 2) for (const c of list) {
          if (c && c.id && !known.has(String(c.id)) && !okNew.has(String(c.id)) && shapeKey(c) !== dominant) {
            found = `new element '${c.id}' in ${file} is built differently from the ${n} elements beside it, so it would not match them on the page`;
            return;
          }
        }
      }
    }
    for (const c of list) if (c) visit(c.elements);
  };
  visit(after && after.elements);
  return found ? [found] : [];
}

function validateElementor(file, before, after, declared) {
  if (!after || typeof after !== "object" || Array.isArray(after)) return [`${file} is not a JSON object`];
  const problems = [];
  if (!Array.isArray(after.elements)) problems.push(`${file} has no "elements" list, so the page would import as empty`);
  else if (!after.elements.length && before && (before.elements || []).length) problems.push(`${file} would leave the page with nothing on it`);
  problems.push(...newlyBrokenBackgrounds(before, after, file));
  if (before && typeof before === "object") {
    problems.push(...regeneratedIds(before, after, file, declared), ...unevenGrids(before, after, file),
      ...emptiedContainers(before, after, file), ...mismatchedSiblings(before, after, file, declared), ...urlsIntoText(before, after, file));
  }
  return problems;
}

// ---- resource.json / seo.json ------------------------------------------------

function validateResource(file, before, after) {
  if (!after || typeof after !== "object" || Array.isArray(after)) return [`${file} is not a JSON object`];
  const problems = [];
  for (const f of ["git_id", "slug", "title"]) if (!String(after[f] == null ? "" : after[f]).trim()) problems.push(`${file} is missing "${f}", which fails the whole deploy`);
  // Permanent identity: a changed git_id makes the site create a second page and orphan the first.
  if (before && before.git_id && before.git_id !== after.git_id) problems.push(`${file}: git_id would change from '${before.git_id}' to '${after.git_id}', which duplicates the page on the site`);
  const status = after.status == null ? "draft" : String(after.status);
  if (!STATUSES.has(status)) problems.push(`${file}: status '${status}' is not draft, publish or private`);
  const coll = file.split("/")[1];
  if (TYPE_FOR[coll] && after.type != null && after.type !== TYPE_FOR[coll]) problems.push(`${file}: type '${after.type}' does not match the ${coll}/ folder ('${TYPE_FOR[coll]}')`);
  if (after.slug && after.slug !== String(after.slug).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "")) problems.push(`${file}: slug '${after.slug}' is not in WordPress slug form`);
  if (before && before.slug && before.slug !== after.slug) problems.push(`${file}: the page's address would change from /${before.slug}/ to /${after.slug}/ — a revision never moves a page`);
  if (coll === "templates" && !String(after.elementor_template_type || "").trim()) problems.push(`${file}: a template must say its elementor_template_type`);
  return problems;
}

function validateSeo(file, after) {
  if (!after || typeof after !== "object" || Array.isArray(after)) return [`${file} is not a JSON object`];
  const problems = [];
  if (after.provider && after.provider !== "rank_math") problems.push(`${file}: only Rank Math is supported`);
  if (!after.fields && !after.schema) problems.push(`${file} needs "fields" and/or "schema"`);
  for (const k of Object.keys(after.fields || {})) if (!SEO_FIELDS.has(k)) problems.push(`${file}: SEO field '${k}' is not one the site accepts, and would fail the whole page`);
  for (const k of Object.keys(after.schema || {})) if (!k.startsWith("rank_math_schema_")) problems.push(`${file}: schema key '${k}' must start with rank_math_schema_`);
  return problems;
}

// ---- media references -----------------------------------------------------------

// A "media:<ref>" the change introduced must exist as both its descriptor and its
// file, or the whole release fails validation on the site.
function missingMedia(file, beforeText, afterText, exists) {
  const refs = (t) => new Set([...String(t || "").matchAll(/"media:([A-Za-z0-9._-]+)"/g)].map((m) => m[1]));
  const was = refs(beforeText);
  const problems = [];
  for (const ref of refs(afterText)) {
    if (was.has(ref)) continue;
    if (!exists(`resources/media/${ref}.json`)) problems.push(`${file} uses image "media:${ref}", which is not in the site's media library`);
  }
  return problems;
}

/**
 * @param {string} file          repo-relative path, e.g. resources/pages/home/elementor.json
 * @param {string|null} beforeText the committed content, or null for a new file
 * @param {string|null} afterText  the staged content, or null when deleted
 * @param {object} opts { declared: {removed:Set, added:Set}, exists: (rel) => boolean }
 * @returns {string[]} problems; empty means the file may be committed
 */
function validateFile(file, beforeText, afterText, opts = {}) {
  if (!/^resources\//.test(file) || !/\.json$/.test(file)) return [];
  if (afterText == null) return beforeText != null && /\/(resource|elementor)\.json$/.test(file)
    ? [`${file} would be deleted — the site never deletes on a missing file, so the page would stay live while the repository says it is gone`] : [];
  let after, before = null;
  try { after = JSON.parse(afterText); } catch (e) { return [`${file} is not valid JSON (${e.message})`]; }
  try { before = beforeText == null ? null : JSON.parse(beforeText); } catch (e) { before = null; }
  const base = path.posix.basename(file);
  const problems = [];
  if (base === "elementor.json") problems.push(...validateElementor(file, before, after, opts.declared));
  else if (base === "resource.json" || base === "seo.json") {
    // A defect the file already had is not this change's: an old odd slug must
    // not block a heading fix on the same page.
    const check = (b, a) => (base === "resource.json" ? validateResource(file, b, a) : validateSeo(file, a));
    const already = new Set(before ? check(null, before) : []);
    problems.push(...check(before, after).filter((p) => !already.has(p)));
  }
  if (opts.exists) problems.push(...missingMedia(file, beforeText, afterText, opts.exists));
  return problems;
}

module.exports = { validateFile, validateElementor, validateResource, validateSeo, shapeKey };
