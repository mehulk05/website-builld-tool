"use strict";
// Template mode: a service page built on a base page the team chose (the migration's LAYOUT reference). The
// page must BE the base page's design — its sections in its order, its banner background, its components —
// with this page's own words in them (Mehul, 12 Nov 2026: "all the service pages with the same design").
//
// Code only measures and reports; Claude repairs from the report (a repair turn), and the run shows it.
//  - wordsCheck: every text block of the page's own content is still on the page (moved into the closest base
//    section is fine, dropped is not); any other text must come from the base page (its shared sections:
//    providers, review, why-us, the closing call to action). Order may change — content moves into sections.
//  - structureCheck: the built page's sections against the base page's: count and order by role, the banner's
//    background image, the classes each section carries.

const cheerio = require("cheerio");
const { wordsOf } = require("../design-agent");

const bare = (w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").toLowerCase();
const norm = (html) => wordsOf(html).map(bare).filter(Boolean).join(" ");

/** The page body between the site header and footer (the chrome is the anchor's, not the page's). */
function bodyOf(html) {
  const s = String(html || "");
  const a = s.search(/<\/header>/i), b = s.search(/<footer\b[^>]*>(?![\s\S]*<footer\b)/i);
  return s.slice(a >= 0 ? a : 0, b > a ? b : s.length);
}

/** Text blocks a visitor reads: headings, paragraphs, list items, buttons/links, labels, FAQ summaries. */
function blocksOf(html) {
  const out = [];
  const re = /<(h[1-6]|p|li|a|button|summary|blockquote|figcaption|dt|dd|label|span)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(bodyOf(html)))) {
    if (/<(h[1-6]|p|li|div|ul|ol|section)\b/i.test(m[2])) continue; // a wrapper: its children are blocks
    const t = norm(m[2]);
    if (t && t.split(" ").length >= 1) out.push(t);
  }
  return [...new Set(out)];
}

/**
 * Words: own = the page as it was (site/<page>.html), out = what was built, base = the base page.
 * Returns {ok, missing: [blocks], foreign: [blocks], report}.
 */
function wordsCheck(own, out, base, opts = {}) {
  const outText = " " + norm(bodyOf(out)) + " ";
  const baseText = " " + norm(bodyOf(base)) + " ";
  const ownText = " " + norm(bodyOf(own)) + " ";
  const missing = blocksOf(own).filter((b) => !outText.includes(" " + b + " "));
  // Foreign = text with WORDS that are neither this page's nor the base page's: invented copy. Judged by word, not by
  // phrase, so the page's own words regrouped into one element are not foreign (Magnolia migration 12: its two labels
  // "Integrative Medicine" and "What integrative means" in one element read as a phrase found nowhere, and were refused).
  // opts.facts (content mode "write"): this page's facts (onboarding answers, KOC notes, the team's instructions and
  // context) may be written into the template's sections the page had no content for, so their words count too.
  const factsText = opts.facts ? " " + norm(String(opts.facts)) + " " : "";
  const known = new Set(`${ownText} ${baseText} ${factsText}`.split(" ").filter(Boolean));
  const foreign = blocksOf(out).filter((b) => b.split(" ").filter((w) => w.length >= 3 && !known.has(w)).length >= 2);
  // Never the template page's own subject on this page (Mehul, 24 Nov 2026: Botox text on the Xeomin page): a block that
  // names the base page's service, when this page and its facts never do, is the base's copy, not this page's.
  const baseName = String(opts.baseName || "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !GENERIC_NAME.has(w));
  const borrowed = baseName.length ? blocksOf(out).filter((b) => baseName.some((w) => (" " + b + " ").includes(" " + w + " ")
    && !ownText.includes(" " + w + " ") && !factsText.includes(" " + w + " "))) : [];
  const report = [
    ...missing.slice(0, 12).map((b) => `- missing (this page's own words, keep them, in the closest base section): "${b.slice(0, 140)}"`),
    ...foreign.slice(0, 12).map((b) => `- not from this page${opts.facts ? ", its facts" : ""} nor the base page (remove or use the page's/base's words): "${b.slice(0, 140)}"`),
    ...borrowed.slice(0, 12).map((b) => `- the template page's subject, not this page's (rewrite it about this page or leave the section out): "${b.slice(0, 140)}"`),
  ].join("\n");
  return { ok: !missing.length && !foreign.length && !borrowed.length, missing, foreign, borrowed, report };
}
// Words a page title shares with any service page: never a sign of the base page's own subject.
const GENERIC_NAME = new Set(["agoura", "hills", "treatment", "treatments", "services", "service", "therapy", "clinic", "aesthetics",
  "medical", "spa", "medspa", "with", "near", "best", "your", "page"]);

/**
 * Top-level sections of a page, with what identifies their design: a built page's <section>s, or an Elementor
 * page's top-level containers (.e-con.e-parent / .elementor-top-section). Header and footer are left out.
 */
function sectionsOf(html) {
  const $ = cheerio.load(String(html || ""));
  $("header, footer, [data-elementor-type=header], [data-elementor-type=footer], script, style").remove();
  let tops = $(".e-con.e-parent, .elementor-top-section").toArray();
  if (!tops.length) tops = $("section").toArray().filter((el) => !$(el).parents("section").length);
  return tops.map((el) => {
    const $el = $(el);
    const cls = String($el.attr("class") || "").split(/\s+/).filter((c) => c && !/^(elementor-|e-con|e-parent|e-flex|e-grid|e-lazyloaded)/.test(c));
    const style = [$el.attr("style") || "", ...$el.find("[style]").slice(0, 6).toArray().map((x) => $(x).attr("style") || "")].join(";");
    const bg = (style.match(/url\(\s*['"]?([^'")]+)/i) || [])[1] || $el.attr("data-bg") || "";
    const h = $el.find("h1, h2").first().text();
    return { cls, heading: norm(h).slice(0, 60), bg: bg.split("/").pop() };
  });
}

/**
 * Structure: built page vs base page. Matches by position (template = same order). A section "matches" when it
 * shares the base section's design classes (any non-generic class). Returns {ok, score, rows, report}.
 */
const GENERIC = new Set(["section", "container", "wrap", "inner", "row", "alt", "cream", "dark", "light"]);
function structureCheck(out, base, { bannerImage = "", allowDropped = false } = {}) {
  const A = sectionsOf(base), B = sectionsOf(out);
  // Content modes "skip" and "ask": a base section the page has no content for is left out, so the page may have
  // fewer sections, but each one it has is a base section, in the base's order.
  if (allowDropped) return droppedOk(A, B, out, bannerImage);
  const rows = A.map((a, i) => {
    const b = B[i];
    const design = a.cls.filter((c) => !GENERIC.has(c));
    const same = !!b && (design.length ? design.some((c) => b.cls.includes(c)) : true);
    return { i, base: a.cls.join(" ") || "(no class)", built: b ? b.cls.join(" ") || "(no class)" : "(none)", same };
  });
  const extra = B.slice(A.length).map((b) => b.cls.join(" ") || "(no class)");
  // The base's banner photo, wherever the page sets it: inline on the section, or in a CSS rule of the page's own
  // <style> (Magnolia migration 10, 12 Nov 2026: the banner used the photo from CSS and was refused twice).
  const banner = bannerImage ? !!B[0] && (B[0].bg === bannerImage || String(out || "").includes(bannerImage)) : true;
  const matched = rows.filter((r) => r.same).length;
  const score = A.length ? Math.round((matched / A.length) * 100) : 100;
  const report = [
    ...rows.filter((r) => !r.same).map((r) => `- section ${r.i + 1}: the base's is "${r.base}", the page's is "${r.built}" — use the base section's markup and classes`),
    ...(extra.length ? [`- ${extra.length} section(s) more than the base (${extra.join("; ")}): put that content into the closest base section`] : []),
    ...(banner ? [] : [`- the banner does not use the base page's background image (${bannerImage})`]),
  ].join("\n");
  return { ok: matched === A.length && !extra.length && banner, score, rows, extra, banner, report };
}

function droppedOk(A, B, out, bannerImage) {
  const design = (s) => s.cls.filter((c) => !GENERIC.has(c));
  const matches = (a, b) => { const d = design(a); return d.length ? d.some((c) => b.cls.includes(c)) : true; };
  let j = 0;
  const unmatched = [];
  for (const b of B) {
    while (j < A.length && !matches(A[j], b)) j++;
    if (j >= A.length) unmatched.push(b.cls.join(" ") || "(no class)"); else j++;
  }
  const banner = bannerImage ? !!B[0] && (B[0].bg === bannerImage || String(out || "").includes(bannerImage)) : true;
  const kept = B.length - unmatched.length;
  const score = A.length ? Math.round((kept / A.length) * 100) : 100;
  const report = [
    ...unmatched.map((c) => `- section "${c}" is not one of the base's sections in the base's order: use the base section's markup and classes`),
    ...(banner ? [] : [`- the banner does not use the base page's background image (${bannerImage})`]),
  ].join("\n");
  return { ok: !unmatched.length && banner && B.length > 0, score, rows: [], extra: unmatched, banner, report };
}

/** The base page's banner background image (first section), for the banner rule. */
function bannerImageOf(base) {
  const s = sectionsOf(base)[0];
  if (s && s.bg) return s.bg;
  // An Elementor page keeps it in its CSS: the first top-level container's rule (styles inlined by styledHtml).
  const $ = cheerio.load(String(base || ""));
  const id = $(".e-con.e-parent, .elementor-top-section").not("header *, footer *, [data-elementor-type=header] *, [data-elementor-type=footer] *").first().attr("data-id");
  if (id) {
    const css = $("style").toArray().map((x) => $(x).html() || "").join("\n");
    const r = new RegExp(`elementor-element-${id}[^{]*\\{[^}]*background-image:\\s*url\\(\\s*['"]?([^'")]+)`, "i");
    const m = css.match(r);
    if (m) return m[1].split("/").pop();
  }
  const m = bodyOf(base).slice(0, 8000).match(/url\(\s*['"]?([^'")]+\.(?:webp|jpe?g|png|avif))/i);
  return m ? m[1].split("/").pop() : "";
}

/**
 * Photos in template mode come from the template only (Mehul, 13 Nov 2026: "use the image which is coming on
 * /services/ — this page is taken from the service template"). Magnolia's Nutritional Supplementation got an extra
 * <img> under its banner heading with "assets/img/supplement-wall-1536.webp", copied from the stored home page; that
 * file exists nowhere and sent the page to html widgets. Code, not a repair turn:
 *  - a photo already on the template stays;
 *  - any other <img> in the banner (first section) is removed: the template's banner photo is its background;
 *  - any other <img> elsewhere takes the template's photo from the same section (by position), else the template's
 *    first content photo; with no template photo at all it is removed.
 * @returns {{html: string, changes: string[]}}
 */
function templatePhotos(out, base) {
  const name = (u) => String(u || "").split("?")[0].split("/").pop().toLowerCase();
  const DECOR = /logo|icon|favicon|sprite|\.svg$/i;
  const tops = (q) => {
    let t = q(".e-con.e-parent, .elementor-top-section").toArray().filter((el) => !q(el).closest("header, footer, [data-elementor-type=header], [data-elementor-type=footer]").length);
    if (!t.length) t = q("section").toArray().filter((el) => !q(el).parents("section").length && !q(el).closest("header, footer").length);
    return t;
  };
  const $b = cheerio.load(String(base || ""));
  const baseUrls = new Map();   // file name -> absolute url, every photo of the template (img + backgrounds)
  $b("img[src]").each((_, el) => { const u = $b(el).attr("src"); if (/^https?:/i.test(u)) baseUrls.set(name(u), u); });
  for (const m of String(base || "").matchAll(/url\(\s*['"]?(https?:[^'")]+)/gi)) baseUrls.set(name(m[1]), m[1]);
  const sectionPhoto = tops($b).map((el) => {
    const u = $b(el).find("img[src]").toArray().map((x) => $b(x).attr("src")).find((s) => /^https?:/i.test(s) && !DECOR.test(s));
    return u || "";
  });
  const firstContent = sectionPhoto.slice(1).find(Boolean) || "";

  const $ = cheerio.load(String(out || ""), { decodeEntities: false });
  const changes = [];
  const sections = tops($);
  sections.forEach((sec, i) => {
    $(sec).find("img").each((_, el) => {
      const $i = $(el);
      const src = $i.attr("src") || "";
      if (baseUrls.has(name(src)) && /^https?:/i.test(src)) return;
      if (DECOR.test(src) && /^https?:/i.test(src)) return;
      if (i === 0) { $i.remove(); changes.push(`banner: removed ${name(src) || "(no source)"} (the template's banner photo is its background)`); return; }
      const to = sectionPhoto[i] || firstContent;
      if (!to) { $i.remove(); changes.push(`section ${i + 1}: removed ${name(src) || "(no source)"} (no template photo)`); return; }
      $i.attr("src", to); $i.removeAttr("srcset"); $i.removeAttr("sizes");
      changes.push(`section ${i + 1}: ${name(src) || "(no source)"} → ${name(to)} (the template's photo)`);
    });
  });
  if (!changes.length) return { html: String(out || ""), changes };
  return { html: $.html(), changes };
}

module.exports = { wordsCheck, structureCheck, sectionsOf, blocksOf, bannerImageOf, bodyOf, templatePhotos };
