"use strict";
// A background photo's colour wash: the source's `X::before { background-color }` laid over X's background image
// (Elementor's own "background overlay", or a page that copies one). Without it the photo draws at full strength
// behind the text: Magnolia's Chronic Condition Management and Nutritional Supplementation (13 Nov 2026) lost the
// white 0.935 wash /services/ lays over its tree, and the tree sat solid gold behind the paragraphs.
// Code measures; the repair turn fixes (RULES.md "Images").

const name = (u) => String(u || "").split("?")[0].split("/").pop().toLowerCase();

/** image file name -> {color, opacity} for every background image the source washes with a ::before colour. */
function washesIn(html) {
  const css = [...String(html || "").matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
  const key = (s) => s.split(",")[0].trim().replace(/\s+/g, " ");
  const before = new Map(), image = new Map(), opacity = new Map();
  for (const r of rules) {
    for (const s of r.sel.split(",").map((x) => x.trim().replace(/\s+/g, " "))) {
      const pb = s.match(/^(.*?)::?before$/);
      const color = (r.body.match(/background(?:-color)?\s*:\s*(#[0-9a-f]{3,8}|rgba?\([^)]*\)|white)/i) || [])[1];
      if (pb && color && !/rgba\([^)]*,\s*0\s*\)|transparent/i.test(color)) before.set(pb[1], color);
      const img = (r.body.match(/background-image\s*:\s*url\(\s*['"]?([^'")]+)/i) || [])[1];
      if (img && !pb) image.set(s.replace(/:not\([^)]*\)/g, ""), img);
      const op = (r.body.match(/--overlay-opacity\s*:\s*([\d.]+)/) || [])[1];
      if (op && !pb) opacity.set(s, Number(op));
    }
  }
  const out = {};
  for (const [s, img] of image) {
    const c = before.get(s);
    if (!c) continue;
    const op = opacity.get(s);
    const k = name(img);
    if (op != null || !out[k]) out[k] = { color: c, opacity: op == null ? (out[k] ? out[k].opacity : 1) : op };
  }
  return out;
}

/** Problems for containers whose background photo lost the source's wash. */
function lostWashes(doc, washes) {
  const problems = [];
  const walk = (els) => {
    for (const el of els || []) {
      const st = el.settings || {};
      const w = st.background_image && washes[name(st.background_image.url)];
      // No opacity set means Elementor's default 0.5, half the wash (Magnolia's FAQ tree, 13 Nov 2026).
      if (w && el.elType === "container" && !(st.background_overlay_background && st.background_overlay_color && st.background_overlay_opacity && st.background_overlay_opacity.size != null))
        problems.push(`container ${el.id}: its background photo ${name(st.background_image.url)} lost the source's ${w.color} wash (opacity ${w.opacity}) — set background_overlay_background "classic", background_overlay_color, background_overlay_opacity`);
      walk(el.elements);
    }
  };
  walk(doc && doc.elements);
  return problems;
}

module.exports = { washesIn, lostWashes };
