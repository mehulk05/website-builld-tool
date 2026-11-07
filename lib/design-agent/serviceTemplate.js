"use strict";
// One service template per client (Mehul, 6 Nov 2026): Claude designs the service page once, as HTML with
// marked slots and no words of its own (SERVICE-TEMPLATE.md); every service page is that template filled
// with its own content, in the page's own order. Drip Docx's restyle gave each service page its own layout
// (Botox 11 sections, Dermal Fillers 8, Semaglutide 6, each styled differently).
//
// The word check holds by construction: the template adds no words, and a page's words go into it in the
// order they were. A page is only taken from the template when textDifference says its words are unchanged;
// any other page (content the template cannot carry, a template that broke the rules) is left to the
// per-page restyle exactly as before.
const cheerio = require("cheerio");

// Pages that are never a single service: the site's own pages and the category hubs ("skin-services").
const NOT_A_SERVICE = new Set(["home", "about", "about-us", "contact", "contact-us", "services", "blog", "faq", "faqs",
  "brand-guide", "gallery", "reviews", "testimonials", "specials", "pricing", "team", "careers",
  "privacy-policy", "terms", "terms-of-service", "appointment-cancellation-policy"]);
const isHub = (slug) => /(^|-)services?$/.test(slug) || /(^|-)treatments$/.test(slug);

const SKIP = new Set(["script", "style", "noscript", "template", "svg"]);
const INLINE = new Set(["a", "abbr", "b", "br", "cite", "code", "em", "i", "mark", "small", "span", "strong",
  "sub", "sup", "time", "u", "s", "q", "wbr", "label", "img"]);
const RAW = new Set(["form", "iframe", "table", "select", "video", "audio", "object", "embed", "canvas", "picture"]);
const BLOCKS = ["hero", "section", "section-image", "faq", "cta"];

/**
 * The service pages to build from one template: the ones TED named, else the pages the services page links
 * to, among the pages this restyle changes. Hubs, core pages and exact copies are never in it.
 * @param {object} o {rest: [slug] to restyle, pages: [{slug, html}], given: [slug | {slug}] from TED, skip: [slug]}
 */
function servicePagesOf({ rest = [], pages = [], given = null, skip = [] }) {
  const ok = (s) => rest.includes(s) && !skip.includes(s) && !NOT_A_SERVICE.has(s) && !isHub(s);
  if (Array.isArray(given) && given.length) return [...new Set(given.map((g) => String((g && g.slug) || g)))].filter(ok);
  const linked = new Set();
  for (const hub of pages.filter((p) => p.slug === "services" || isHub(p.slug))) {
    const $ = cheerio.load(hub.html || "");
    const body = $("main").length ? $("main") : $("body");
    // Stored pages link "botox.html" (Drip Docx, 6 Nov); live ones "/botox/" or a full URL.
    body.find("a[href]").each((i, a) => {
      const m = String($(a).attr("href")).match(/^(?:https?:\/\/[^/]+)?\/?([a-z0-9]+(?:-[a-z0-9]+)*)(?:\.html?|\/)?(?:[?#].*)?$/i);
      if (m) linked.add(m[1].toLowerCase());
    });
  }
  return rest.filter((s) => linked.has(s) && ok(s));
}

// A wrapper whose words are all inside links ("Book now" / "View all treatments"): taken as a paragraph,
// its links kept the page's own button classes and the template's link colour made Drip Docx's hero
// button cream on cream (local run, 7 Nov).
const onlyLinks = ($, el) => el.tagName !== "a" && $(el).children("a").length > 0
  && $(el).contents().toArray().every((x) => (x.type === "text" && !x.data.trim()) || (x.type === "tag" && x.tagName === "a"));
const hasBlock = ($, el) => $(el).find("*").toArray().some((x) => !INLINE.has(x.tagName) && !SKIP.has(x.tagName));

/** A page's content, section by section, as items in the order a visitor reads them. null: no <main>. */
function sectionsOf(html) {
  const $ = cheerio.load(String(html || ""));
  const main = $("main").first();
  if (!main.length) return null;
  const collect = (node, items) => {
    for (const c of $(node).contents().toArray()) {
      if (c.type === "text") { if (c.data.trim()) items.push({ t: "p", html: $.html(c).trim() }); continue; }
      if (c.type !== "tag") continue;
      const tag = c.tagName, el = $(c);
      if (SKIP.has(tag)) continue;
      if (/^h[1-6]$/.test(tag)) items.push({ t: "h", level: Number(tag[1]), html: el.html().trim() });
      else if (tag === "p" || tag === "blockquote" || tag === "figcaption" || tag === "address") items.push({ t: "p", html: el.html().trim() });
      else if (tag === "ul" || tag === "ol") items.push({ t: "list", ordered: tag === "ol", items: el.children("li").toArray().map((li) => $(li).html().trim()) });
      else if (tag === "details") {
        const sum = el.children("summary").first();
        const q = sum.html() || "";
        sum.remove();
        items.push({ t: "faq", q: q.trim(), a: el.html().trim() });
      } else if (tag === "img") items.push({ t: "img", src: el.attr("src") || "", alt: el.attr("alt") || "" });
      else if (RAW.has(tag) || tag === "hr") items.push({ t: "raw", html: $.html(c) });
      else if (tag === "a" && !hasBlock($, c)) {
        if (el.text().trim()) items.push({ t: "btn", href: el.attr("href") || "", html: el.html().trim() });
        else {
          // A linked photo (Drip's Instagram grid): its images keep the link.
          const from = items.length;
          collect(c, items);
          for (const x of items.slice(from)) if (x.t === "img") x.href = el.attr("href") || "";
        }
      } else if (onlyLinks($, c)) collect(c, items);   // a row of buttons: each becomes the template's button
      else if (INLINE.has(tag) || !hasBlock($, c)) { if (el.text().trim()) items.push({ t: "p", html: el.html().trim() }); else collect(c, items); }
      else collect(c, items);
    }
  };
  const out = [];
  main.children().toArray().forEach((el) => {
    if (el.type !== "tag" || SKIP.has(el.tagName)) return;
    const items = [];
    if (/^h[1-6]$/.test(el.tagName) || el.tagName === "p" || el.tagName === "img") { const w = cheerio.load("<div></div>"); w("div").append($.html(el)); collect(w("div")[0], items); }
    else collect(el, items);
    if (items.length) out.push({ items });
  });
  return out;
}

/** "" when the template keeps the rules, else what is wrong. */
function checkTemplate(tpl) {
  const { wordsOf } = require("./index");
  const $ = cheerio.load(String(tpl || ""));
  const main = $("main").first();
  if (!main.length) return "the template has no <main>";
  if (!$("header").length || !$("footer").length) return "the template has no header or footer";
  if (!main.find('[data-g99-block="section"]').length) return 'the template has no data-g99-block="section"';
  for (const b of BLOCKS) {
    const el = main.find(`[data-g99-block="${b}"]`).first();
    if (!el.length) continue;
    if (!el.find('[data-g99-slot="content"]').length) return `block ${b} has no content slot`;
    const pos = (s) => { const x = el.find(`[data-g99-slot="${s}"]`).first(); return x.length ? el.html().indexOf(`data-g99-slot="${s}"`) : -1; };
    // Words go in the page's order: a block's heading comes before its content, its questions after it.
    if (pos("heading") > pos("content")) return `block ${b}: the heading slot must come before the content slot`;
    if (b === "faq") {
      const item = el.find("[data-g99-item]").first();
      if (!item.length || !item.find('[data-g99-slot="question"]').length || !item.find('[data-g99-slot="answer"]').length) return "the faq block has no item with question and answer slots";
      if (el.html().indexOf("data-g99-item") < pos("content")) return "the faq block: questions must come after the content slot";
    }
  }
  const bare = cheerio.load(main.html() || "");
  bare("[data-g99-slot]").empty();
  const words = wordsOf(bare.html());
  if (words.length) return `the template's main has words of its own (${words.slice(0, 6).join(" ")}): every word must come from a page`;
  return "";
}

/** The block a section goes into. */
function kindOf(sec, i, n, have) {
  const items = sec.items;
  const lead = items[0] && items[0].t === "h" ? 1 : 0;
  const rest = items.slice(lead);
  const firstFaq = rest.findIndex((x) => x.t === "faq");
  if (i === 0 && have.has("hero")) return "hero";
  if (have.has("faq") && firstFaq >= 0 && rest.slice(0, firstFaq).every((x) => x.t === "p") && rest.slice(firstFaq).every((x) => x.t === "faq")) return "faq";
  if (i === n - 1 && n > 1 && have.has("cta") && items.some((x) => x.t === "btn")) return "cta";
  if (have.has("section-image") && items.some((x) => x.t === "img")) return "section-image";
  return "section";
}

/** The items as plain HTML the template's CSS styles under its content slot. */
function itemsHtml(items) {
  let out = "", buttons = "";
  const flush = () => { if (buttons) { out += `<div class="g99-buttons">${buttons}</div>`; buttons = ""; } };
  for (const x of items) {
    if (x.t === "btn") { buttons += `<a class="g99-btn" href="${String(x.href).replace(/"/g, "&quot;")}">${x.html}</a>`; continue; }
    flush();
    if (x.t === "h") out += `<h${Math.max(2, x.level)}>${x.html}</h${Math.max(2, x.level)}>`;
    else if (x.t === "p") out += `<p>${x.html}</p>`;
    else if (x.t === "list") { const tag = x.ordered ? "ol" : "ul"; out += `<${tag}>${x.items.map((li) => `<li>${li}</li>`).join("")}</${tag}>`; }
    else if (x.t === "faq") out += `<details class="g99-faq"><summary>${x.q}</summary><div>${x.a}</div></details>`;
    else if (x.t === "img") {
      const img = `<img src="${String(x.src).replace(/"/g, "&quot;")}" alt="${String(x.alt).replace(/"/g, "&quot;")}" loading="lazy">`;
      out += x.href ? `<a href="${String(x.href).replace(/"/g, "&quot;")}">${img}</a>` : img;
    }
    else if (x.t === "raw") out += x.html;
  }
  flush();
  return out;
}

/**
 * The template filled with one page's content. {html} or {why} when the page cannot be carried.
 * The caller still runs the word check; this only builds the page.
 * chrome: a restyled service page that passed the word check. Its header and footer are used and the
 * template gives only <main> and its styles: the template copies the anchor's header, and Drip Docx's
 * anchor (an exact copy of the mockup) carried an address bar the site's pages do not have, so all five
 * filled pages failed the word check by 23 header words (6 Nov rerun).
 */
function fill(tpl, pageHtml, { chrome = "" } = {}) {
  const secs = sectionsOf(pageHtml);
  if (!secs || !secs.length) return { why: "the page has no <main> to take its content from" };
  const $ = cheerio.load(String(tpl));
  const main = $("main").first();
  const blocks = {};
  for (const b of BLOCKS) { const el = main.find(`[data-g99-block="${b}"]`).first(); if (el.length) blocks[b] = $.html(el); }
  const have = new Set(Object.keys(blocks));
  const parts = secs.map((sec, i) => {
    const kind = kindOf(sec, i, secs.length, have);
    const b = cheerio.load(`<div id="g99-wrap">${blocks[kind]}</div>`);
    const root = b("#g99-wrap");
    let items = sec.items.slice();
    const heading = root.find('[data-g99-slot="heading"]').first();
    if (heading.length && items[0] && items[0].t === "h") heading.html(items.shift().html);
    else heading.remove();
    const imgSlot = root.find('[data-g99-slot="image"]').first();
    const firstImg = items.findIndex((x) => x.t === "img" && !x.href);   // a linked photo stays in the content, with its link
    if (imgSlot.length && firstImg >= 0) {
      const im = items.splice(firstImg, 1)[0];
      const tgt = imgSlot.is("img") ? imgSlot : imgSlot.find("img").first();
      if (tgt.length) tgt.attr("src", im.src).attr("alt", im.alt);
      else imgSlot.html(`<img src="${String(im.src).replace(/"/g, "&quot;")}" alt="${String(im.alt).replace(/"/g, "&quot;")}">`);
    } else if (imgSlot.length) imgSlot.remove();
    if (kind === "faq") {
      const item = root.find("[data-g99-item]").first();
      const faqs = items.filter((x) => x.t === "faq");
      items = items.filter((x) => x.t !== "faq");
      const tplItem = b.html(item);
      for (const f of faqs) {
        const one = cheerio.load(`<div id="i">${tplItem}</div>`);
        one('[data-g99-slot="question"]').first().html(f.q);
        one('[data-g99-slot="answer"]').first().html(f.a);
        item.before(one("#i").html());
      }
      item.remove();
    }
    root.find('[data-g99-slot="content"]').first().html(itemsHtml(items));
    return root.html();
  });
  main.html(parts.join("\n"));
  if (chrome) {
    const c = cheerio.load(String(chrome));
    if (!c("main").length) return { why: "the restyled service page has no <main>" };
    c("main").first().replaceWith($.html(main));
    // The template's own CSS styles its blocks; it goes after the page's, so it wins on the blocks.
    const have = c("head").html() || "";
    $("head style, head link[rel='stylesheet']").each((i, el) => { const tag = $.html(el); if (!have.includes(tag)) c("head").append(tag); });
    return fillHead(c, pageHtml);
  }
  return fillHead($, pageHtml);
}

/** The page keeps its own title and description; the template's are the first service's. */
function fillHead($, pageHtml) {
  const page = cheerio.load(String(pageHtml));
  const title = page("title").first().html();
  if (title !== null) { if ($("title").length) $("title").first().html(title); else $("head").append(`<title>${title}</title>`); }
  const desc = page('meta[name="description"]').attr("content");
  if (desc !== undefined) { if ($('meta[name="description"]').length) $('meta[name="description"]').attr("content", desc); else $("head").append(`<meta name="description" content="${desc.replace(/"/g, "&quot;")}">`); }
  return { html: "<!doctype html>\n" + $.html().replace(/^<!doctype html>\s*/i, "") };
}

module.exports = { servicePagesOf, sectionsOf, checkTemplate, fill, kindOf, itemsHtml, NOT_A_SERVICE };
