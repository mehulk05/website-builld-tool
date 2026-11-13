"use strict";
// Motion survives the Elementor conversion (RULES.md "Motion"). Code only measures: how many elements the source
// page animates, and how many native entrance animations the converted document sets. The agent does the work;
// a big gap gets one repair turn that names it (Magnolia, 12 Nov 2026: the base /services/ animated 35 elements,
// the converted Integrative Medicine page 0 — the reveal script and its classes were dropped).

const cheerio = require("cheerio");

const REVEAL_CLASS = /(^|[\s_-])(reveal|fade-?up|fade-?in|aos|animate-[a-z]+|in-view|scroll-?in)([\s_-]|$)/i;

/** What the source animates: elements with a reveal class / data-aos, and whether it has keyframes or a reveal script. */
function motionInSource(html) {
  const s = String(html || "");
  const $ = cheerio.load(s);
  $("header, footer").remove();
  let elements = 0;
  $("[class], [data-aos]").each((i, el) => {
    const cls = String($(el).attr("class") || "");
    if ($(el).attr("data-aos") !== undefined || cls.split(/\s+/).some((c) => REVEAL_CLASS.test(c))) elements++;
  });
  const keyframes = (s.match(/@keyframes\s+[\w-]+/g) || []).length;
  const revealScript = /IntersectionObserver[\s\S]{0,800}?(is-visible|in-view|is-in|visible)/i.test(s);
  // A reveal script often marks its elements at runtime from a list of selectors (Magnolia's base page: ".mfm-card",
  // ".mfm-step", … get "mfm-reveal" on load), so the static HTML carries few reveal classes. Count what those
  // selectors match too (an element counted once).
  if (revealScript) {
    const marked = new Set();
    $("[class], [data-aos]").each((i, el) => {
      const cls = String($(el).attr("class") || "");
      if ($(el).attr("data-aos") !== undefined || cls.split(/\s+/).some((c) => REVEAL_CLASS.test(c))) marked.add(el);
    });
    for (const m of s.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
      if (!/IntersectionObserver/.test(m[1])) continue;
      for (const arr of m[1].matchAll(/\[\s*((?:["'][^"'\]]+["']\s*,?\s*){2,})\]/g)) {
        for (const q of arr[1].matchAll(/["']([^"']+)["']/g)) {
          try { $(q[1]).each((i, el) => { marked.add(el); }); } catch (e) { /* not a selector */ }
        }
      }
    }
    elements = marked.size;
  }
  return { elements, keyframes, revealScript };
}

/** What the converted document sets: native entrance animations, and a settling banner (g99-settle). */
function motionInDoc(doc) {
  let animations = 0;
  const walk = (e) => {
    const st = (e && e.settings) || {};
    if ((st._animation && st._animation !== "none") || (st.animation && st.animation !== "none")) animations++;
    for (const c of (e && e.elements) || []) walk(c);
  };
  for (const e of (doc && doc.elements) || []) walk(e);
  const css = String(((doc && doc.document_settings) || {}).custom_css || "");
  return { animations, settle: /@keyframes\s+g99-settle/.test(css) };
}

/** A gap worth one repair turn: the source animates and the document carries less than half of it. "" when fine. */
function motionGap(src, out) {
  const want = src.elements || (src.revealScript ? 1 : 0);
  if (!want) return "";
  if (out.animations >= Math.ceil(want / 2)) return "";
  return `the source animates ${src.elements} element(s)${src.revealScript ? " (a reveal-on-scroll script)" : ""}${src.keyframes ? ` and has ${src.keyframes} @keyframes` : ""}, `
    + `but out/elementor.json sets only ${out.animations} entrance animation(s)`;
}

module.exports = { motionInSource, motionInDoc, motionGap, REVEAL_CLASS };
