"use strict";
/**
 * Batch service pages from ONE template page (the client's service layout), with no per-page agent and no
 * per-page Elementor conversion.
 *
 * Every service page of a client shares one layout (one template per client); only the copy and the photos
 * differ. So the template page's native Elementor document is the page: its copy and photos become "slots",
 * one JSON call per new page fills them (in parallel), and the slots are written back into a copy of the
 * template document. A 25-minute agent run + conversion per page becomes ~1-2 minutes of parallel calls.
 *
 * Measured why (aiviaesthetics, 2026-12-01): "Build a page" took 20-25 min a page — writing 5-14 min, photo
 * swap ~5 min, Elementor conversion 8-9 min — and 50-70 page sites came to 20+ hours.
 */
const crypto = require("crypto");
const { schemaOf } = require("../oneshot/run");

/** Widget settings that hold copy (string) on a service page. Everything else (style, layout) is the template's. */
const TEXT_FIELDS = { heading: ["title"], "text-editor": ["editor"], button: ["text"] };

/**
 * The copy and photos of an Elementor document, in document order, with where each one lives.
 * @returns {{slots: object, refs: object}} slots = {key: value} the writer fills; refs = {key: locator}
 */
function extractSlots(doc) {
  const slots = {}, refs = {};
  const n = { h: 0, t: 0, b: 0, img: 0, bg: 0, list: 0, faq: 0, x: 0 };
  const walk = (els, at) => (els || []).forEach((e, i) => {
    const here = [...at, i];
    const w = e.widgetType, s = e.settings || {};
    // A section's background photo (the hero) is a photo of the treatment too.
    if (!w && s.background_image && s.background_image.url) {
      const key = "bg" + n.bg++;
      slots[key] = { url: s.background_image.url, alt: "" };
      refs[key] = { path: here, field: "background_image" };
    }
    if (w && TEXT_FIELDS[w]) {
      for (const f of TEXT_FIELDS[w]) {
        if (typeof s[f] !== "string" || !s[f].trim()) continue;
        const key = (w === "heading" ? "h" : w === "button" ? "b" : "t") + n[w === "heading" ? "h" : w === "button" ? "b" : "t"]++;
        slots[key] = s[f]; refs[key] = { path: here, field: f };
      }
    } else if (w === "image" && s.image && s.image.url) {
      const key = "img" + n.img++;
      slots[key] = { url: s.image.url, alt: String(s.alt || s.image.alt || "") };
      refs[key] = { path: here, field: "image" };
    } else if (w === "icon-list" && Array.isArray(s.icon_list) && s.icon_list.length) {
      const key = "list" + n.list++;
      slots[key] = s.icon_list.map((x) => String(x.text || ""));
      refs[key] = { path: here, field: "icon_list" };
    } else if (w === "html" && typeof s.html === "string" && isCopyHtml(s.html)) {
      // A raw HTML block that is copy (a comparison table, a list, an FAQ): left out, it kept the design page's
      // treatment on every new page (tedtest hydrafacial showed "Botox 3 to 5 days", 2026-12-01).
      const key = "x" + n.x++;
      slots[key] = s.html;
      refs[key] = { path: here, field: "html" };
    } else if (w === "nested-accordion" && Array.isArray(s.items) && s.items.length) {
      const key = "faq" + n.faq++;
      slots[key] = s.items.map((x) => String(x.item_title || ""));
      refs[key] = { path: here, field: "items" };
    }
    walk(e.elements, here);
  });
  walk(doc.elements, []);
  return { slots, refs };
}

/** HTML that is page copy: visible text, and no code (scripts, styles, embeds, forms stay exactly as they are). */
function isCopyHtml(html) {
  if (/<(script|style|iframe|form|svg|video|object|embed|noscript)\b/i.test(html)) return false;
  return html.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim().length >= 3;
}

/** The visible words of a page's text spots (headings, paragraphs, lists, HTML blocks), lower case. */
function textOfValues(values) {
  const out = [];
  for (const [k, v] of Object.entries(values || {})) {
    if (/^(img|bg)/.test(k)) continue;
    out.push(Array.isArray(v) ? v.join(" ") : typeof v === "string" ? v : "");
  }
  return out.join(" ").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").toLowerCase();
}

/**
 * The design page's own treatment words (its first heading before " in ", and its title), minus words in the new
 * page's title: when they show up on the new page, it still carries the design page's facts. Words the new page's
 * content doc uses itself are allowed (a Hydrafacial page may compare itself with Botox if its doc says so).
 */
function leftoverWords(templateSlots, template, target) {
  const firstH = Object.keys(templateSlots).find((k) => /^h\d/.test(k));
  const src = [String(firstH ? templateSlots[firstH] : "").split(/\s+in\s+/i)[0], String(template.title || "").split(/\s+in\s+/i)[0]].join(" ");
  const stop = new Set(["the", "and", "for", "with", "your", "our", "page", "test", "design", "agent", "treatment", "treatments", "services", "service", "about", "what", "near"]);
  const mine = new Set(String(target.title || "").toLowerCase().split(/[^a-z0-9]+/));
  const doc = String(target.doc || "").toLowerCase();
  const words = src.replace(/<[^>]+>/g, " ").toLowerCase().split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !stop.has(w) && !mine.has(w) && !new RegExp("\\b" + w + "\\b").test(doc));
  return [...new Set(words)];
}

/** Slot keys that are photos (img = image widget, bg = a section's background). */
const isPhotoKey = (k) => /^(img|bg)\d/.test(k);

function at(doc, p) {
  let e = { elements: doc.elements };
  for (const i of p) e = e.elements[i];
  return e;
}

/** A fresh Elementor element id (7 hex chars, like Elementor's own). */
const newId = () => crypto.randomBytes(4).toString("hex").slice(0, 7);

/**
 * A copy of the template document with the filled slots written in and every element id renewed (two pages
 * must never share element ids: Elementor's per-page CSS is keyed by them).
 */
function applySlots(doc, refs, values) {
  const out = JSON.parse(JSON.stringify(doc));
  for (const [key, ref] of Object.entries(refs)) {
    if (!(key in values)) continue;
    const e = at(out, ref.path), s = (e.settings ||= {}), v = values[key];
    if (ref.field === "image") {
      if (v && v.url) { s.image = { ...(s.image || {}), url: v.url, id: "", alt: v.alt || "" }; s.alt = v.alt || ""; }
    } else if (ref.field === "background_image") {
      if (v && v.url) s.background_image = { ...(s.background_image || {}), url: v.url, id: "" };
    } else if (ref.field === "icon_list") {
      const items = s.icon_list || [];
      s.icon_list = (Array.isArray(v) ? v : []).map((text, i) => ({ ...(items[i] || items[items.length - 1] || {}), _id: newId(), text }));
    } else if (ref.field === "items") {
      const items = s.items || [];
      // Accordion item titles only: each item's answer lives in its child container (a text-editor slot).
      (Array.isArray(v) ? v : []).forEach((t, i) => { if (items[i]) items[i] = { ...items[i], item_title: t }; });
    } else if (ref.field === "html") {
      if (typeof v === "string" && isCopyHtml(v)) s.html = v;
    } else if (typeof v === "string") {
      s[ref.field] = v;
    }
  }
  // Element ids stay the template's: the page's custom CSS targets them (.elementor-element-<id>: aivi's boxed
  // checklist rows lost their boxes when ids were renewed, 2026-12-01), and Elementor scopes each page's CSS by
  // its own post id, so two pages sharing element ids never clash.
  return out;
}

/** Photos the client's site already uses (its media library), logos and icons left out. */
function sitePhotos(docs) {
  const bad = /logo|icon|badge|banner|sprite|favicon|-menu\.|thumb|150x150|300x300|\.svg/i;
  const seen = new Set();
  for (const d of docs) {
    for (const m of JSON.stringify(d).matchAll(/https?:\\?\/\\?\/[^"'\s)]+?\.(?:jpe?g|png|webp)/gi)) {
      const u = m[0].replace(/\\\//g, "/");
      if (!bad.test(u)) seen.add(u);
    }
  }
  return [...seen];
}

function prompt({ target, template, slots, facts, photos, rules }) {
  return [
    `Write the service page "${target.title}" (slug ${target.slug}) for this clinic's website as JSON with exactly the`,
    `same keys and shape as the EXAMPLE, which is the clinic's own "${template.title}" page in the same layout.`,
    "Each key is one spot on the page (h = heading, t = paragraph HTML, b = button label, img = photo, bg = a section's",
    "background photo (the first is the page hero: pick a wide photo of this treatment), list = bullet",
    "points, faq = FAQ questions, x = an HTML block such as a comparison table, a list or an FAQ: keep every tag, class and",
    "attribute and the same rows/items count, rewrite only the visible text). Keep each field's role, length, tone and HTML tags; replace its facts with this",
    "treatment's. A FAQ question list and the paragraph(s) that answer it stay in the same order and must match.",
    "Facts only from the CONTENT DOC, the team's notes and the clinic facts below; no number (years, prices, counts,",
    "percentages) that is not there; cautious medical wording (may, can, results vary). Button labels that book or",
    "call stay as they are. Photos: pick from the PHOTOS list the ones whose file names fit this treatment best, never",
    "reuse the example's photo when a fitting one exists, never a logo or icon; alt text describes the photo.",
    ...(rules ? ["", rules] : []),
    ...(target.doc ? ["", target.mode === "mine"
      ? "CONTENT DOC FOR THIS PAGE, given by the team to publish as written: put its sentences into the spots word for word (cut to fit a spot, never reword, never add facts it does not have; a spot it has nothing for gets a short line from its own words):"
      : target.mode === "ai"
        ? "CONTENT DOC FOR THIS PAGE (source facts: rewrite them in the clinic's voice to fit each spot, keep every fact, add none):"
        : "CONTENT DOC FOR THIS PAGE (use its wording wherever a spot fits it):", String(target.doc).slice(0, 60000)] : []),
    ...(target.notes ? ["", "NOTES FROM THE CONTENT TEAM:", target.notes] : []),
    "", "CLINIC FACTS:", JSON.stringify(facts || {}, null, 1),
    "", "EXAMPLE:", JSON.stringify(slots, null, 1),
    ...(photos ? ["", "PHOTOS:", photos.join("\n") || "(none — keep the example's photos)"] : []),
  ].join("\n");
}

/** Runs fn over items with at most `limit` at a time; results in item order. */
async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * New service pages in the template's layout, as client-repo files.
 * @param {object} o
 *   template {slug, title, doc, resource, seo}  — a service page already on the site (resources/pages/<slug>/*)
 *   targets  [{slug, title, doc?, notes?}]      — the pages to add
 *   photos   string[]                           — photo URLs the writer may use (sitePhotos of the repo's pages)
 *   facts    object                             — clinic facts (name, location, phone…)
 *   callJSON (parts, schema) => Promise<object> — one Claude JSON call
 *   concurrency (default 7), rules (TED content guidelines), log
 * @returns {Promise<{pages: [{slug, ok, secs, error?, files?}], minutes}>} files = {"resources/pages/<slug>/x.json": text}
 */
async function buildBatch(o) {
  const log = o.log || (() => {});
  const t0 = Date.now();
  const { slots: all, refs } = extractSlots(o.template.doc);
  // keepPhotos: new pages keep the template page's own photos (images and section backgrounds) exactly; only the
  // words are written. The photo spots never reach the writer, so applySlots leaves them as the template has them.
  const slots = o.keepPhotos ? Object.fromEntries(Object.entries(all).filter(([k]) => !isPhotoKey(k))) : all;
  const schema = schemaOf(slots);
  log(`batch: ${o.targets.length} page(s) from ${o.template.slug} (${Object.keys(slots).length} spots), ${o.concurrency || 7} at a time`);
  const pages = await pool(o.targets, o.concurrency || 7, async (target) => {
    const s0 = Date.now();
    let lastErr = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const banned = leftoverWords(slots, o.template, target);
        const extra = attempt > 1 && lastErr && lastErr.leftover ? `\n\nYOUR LAST VERSION STILL NAMED ${lastErr.leftover.join(", ")} FROM THE EXAMPLE PAGE. This page is about "${target.title}" only: rewrite every spot, tables and lists included.` : "";
        const values = await o.callJSON([{ text: prompt({ target, template: o.template, slots, facts: o.facts, photos: o.keepPhotos ? null : o.photos || [], rules: o.rules }) + extra }], schema);
        const text = textOfValues(values);
        const left = banned.filter((w) => new RegExp("\\b" + w + "\\b").test(text));
        if (left.length) { const e = new Error(`still has the design page's text (${left.join(", ")})`); e.leftover = left; throw e; }
        const doc = applySlots(o.template.doc, refs, values);
        const resource = { ...o.template.resource, git_id: `page-${target.slug}-g99gen`, slug: target.slug, title: target.title, excerpt: target.title };
        delete resource.wp_post_id; delete resource.id;
        const h1 = Object.keys(values).find((k) => k.startsWith("t")) || null;
        const desc = String(h1 ? values[h1] : target.title).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 155);
        const site = String((o.template.seo && o.template.seo.fields && o.template.seo.fields.rank_math_title) || "").split(" | ").slice(1).join(" | ");
        const seo = { ...(o.template.seo || { schema_version: 1, provider: "rank_math" }),
          fields: { ...((o.template.seo && o.template.seo.fields) || {}), rank_math_title: site ? `${target.title} | ${site}` : target.title, rank_math_description: desc } };
        const dir = `resources/pages/${target.slug}`;
        const files = { [`${dir}/elementor.json`]: JSON.stringify(doc, null, 4), [`${dir}/resource.json`]: JSON.stringify(resource, null, 4), [`${dir}/seo.json`]: JSON.stringify(seo, null, 4) };
        const secs = Math.round((Date.now() - s0) / 1000);
        log(`batch: ${target.slug} written in ${secs}s`);
        return { slug: target.slug, ok: true, secs, files, values };
      } catch (e) { lastErr = e; }
    }
    log(`batch: ${target.slug} failed — ${lastErr && lastErr.message}`);
    return { slug: target.slug, ok: false, secs: Math.round((Date.now() - s0) / 1000), error: String(lastErr && lastErr.message || lastErr) };
  });
  return { pages, minutes: (Date.now() - t0) / 60000, spots: Object.keys(slots).length };
}

module.exports = { isPhotoKey, extractSlots, applySlots, sitePhotos, prompt, pool, buildBatch, TEXT_FIELDS, isCopyHtml, leftoverWords, textOfValues };
