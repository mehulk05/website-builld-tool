"use strict";
/**
 * The thread photo of a change: the part of the page that changed, not the top of it.
 *
 * TED 92794 (Embodied Relationships): "Meet the Full Team" -> "Meet the Team" in the
 * homepage's Our Team section, and the photo on the task showed the hero - every
 * photo did, because it was the first screen the page opened on. Now each item is
 * looked for on the page after the deploy, by the Elementor elements the edit
 * touched, else the words it put there, else the section a removed element sat in,
 * and photographed there. When an item cannot be found on the page (the SEO title,
 * a meta tag, something folded away), that page is photographed whole instead.
 *
 * findSpot(elements, target) -> element record (lib/browser/inspector readInPage) | null
 *   target: { key, ids: [Elementor ids], text, words: [more texts], near: [ancestor ids] }
 * spotClip(box, view) -> { x, y, width, height }   one screen, centred on the element
 * shootSpots(page, elements, targets, view) -> { spots: [{ keys, shot }], missing: [keys], full }
 * threadShots(urls, shotsOf, targets) -> [{ name, b64 }]   the photos for the TED thread
 */

const OWN = /^(wp-page|wp-post|single|single-page|single-post)$/i;
// What a visitor reads, compared the way the change checker compares it.
const { norm } = require("./verify");
const isOwn = (e) => !!(e && e.doc && OWN.test(e.doc.type));
const sized = (e) => e && e.visible && e.box && e.box.w > 0 && e.box.h > 0;

// The element itself (the widget's own record) before its inner tags.
function byIds(elements, ids) {
  for (const id of ids || []) {
    if (!id) continue;
    const hits = elements.filter((e) => e.id === id && sized(e));
    if (hits.length) return hits.find((e) => e.kind) || hits[0];
  }
  return null;
}
// The smallest block showing the words (the button, not the section around it),
// the page's own copy before one in the header or a template.
function byText(elements, text) {
  const n = norm(text);
  if (n.length < 3) return null;
  const hits = elements.filter((e) => sized(e) && e.text && norm(e.text).includes(n))
    .sort((a, b) => (isOwn(b) - isOwn(a)) || (a.text.length - b.text.length));
  return hits[0] || null;
}

function findSpot(elements, target) {
  const els = Array.isArray(elements) ? elements : [];
  const t = target || {};
  return byIds(els, t.ids)
    || [t.text, ...(t.words || [])].filter(Boolean).reduce((hit, w) => hit || byText(els, w), null)
    || byIds(els, t.near);
}

// One screen of the page around the element; a tall element from its top.
function spotClip(box, view) {
  const vw = view.width, vh = view.height, ph = Math.max(view.pageHeight || 0, vh);
  const y = box.h >= vh ? box.y : box.y + box.h / 2 - vh / 2;
  const top = Math.round(Math.max(0, Math.min(y, ph - vh)));
  return { x: 0, y: top, width: vw, height: Math.min(vh, ph - top) };
}

// Two items in the same place (the text and the link of one button) share a photo.
function groupSpots(found, view) {
  const groups = [];
  for (const f of found) {
    const clip = spotClip(f.el.box, view);
    const g = groups.find((x) => Math.abs(x.clip.y - clip.y) < view.height / 3);
    if (g) g.keys.push(f.key);
    else groups.push({ keys: [f.key], clip });
  }
  return groups;
}

// TED's task media takes up to 5 MB a file; a long page at full quality can pass that.
const MAX_BYTES = 4.5 * 1024 * 1024;
async function fullPage(page) {
  for (const quality of [60, 40, 25]) {
    const buf = await page.screenshot({ type: "jpeg", quality, fullPage: true }).catch(() => null);
    if (!buf) return null;
    if (buf.length <= MAX_BYTES) return buf;
  }
  return null;
}

async function shootSpots(page, elements, targets, view) {
  const found = [], missing = [];
  for (const t of targets || []) {
    const el = findSpot(elements, t);
    if (el) found.push({ key: t.key, el });
    else missing.push(t.key);
  }
  const spots = [];
  for (const g of groupSpots(found, view)) {
    const shot = await page.screenshot({ type: "jpeg", quality: 70, clip: g.clip, fullPage: true }).catch(() => null);
    if (shot) spots.push({ keys: g.keys, shot });
    else missing.push(...g.keys);
  }
  return { spots, missing, full: missing.length ? await fullPage(page) : null };
}

// Up to three photos: one per place that changed, then the whole page for any
// page with an item that could not be found. shotsOf(url, vp) -> shootSpots()
// result (or { top } when only the first screen was taken).
function threadShots(urls, shotsOf, targets) {
  const out = [];
  const tag = (vp) => (vp === "desktop" ? "" : "-" + vp);
  for (const u of urls) {
    const vps = [...new Set((targets.get(u) || []).map((t) => t.vp || "desktop"))];
    for (const vp of vps.length ? vps : ["desktop"]) {
      const r = shotsOf(u, vp);
      if (!r) continue;
      for (const sp of r.spots || []) out.push({ what: `item-${sp.keys.join("-")}${tag(vp)}`, buf: sp.shot });
      if ((r.missing || []).length && (r.full || r.top)) out.push({ what: `${r.full ? "full-page" : "top"}${tag(vp)}`, buf: r.full || r.top });
    }
  }
  return out.slice(0, 3).map((x, i) => ({ name: `studio-check-${i + 1}-${x.what}.jpg`, b64: x.buf.toString("base64") }));
}

module.exports = { findSpot, spotClip, groupSpots, shootSpots, fullPage, threadShots };
