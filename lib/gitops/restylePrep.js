// A restyle ship's pages, made fit for WordPress before the Elementor agent converts them (Embodied
// build audit, 2026-10-19). Everything here edits the HTML in the ship's site folder, BEFORE the
// conversion: the agent's documents are matched to their page by a hash of that HTML (readAgentDocs).
//
//  - Fake forms (#25): a design's consultation form has no action and a script that says "sent" and
//    throws the lead away. It becomes the client's real Growth99 form (TED /api/clients/{id}/g99-form).
//  - Links (#22): a zip page links to its own file names (training-foundation.html), which are not the
//    slugs it ships as (sex-therapy); index.html#how became /index/#how. _links.json maps them.
//  - The mockup's second mobile menu (#6): the restyled site header has its own; the mockup's copy
//    shipped too, and the header's menu comes from a WordPress menu now.
//  - Broken images (#26): /_blob/<hash> is a path inside the design tool, never a file in the zip.
"use strict";
const fs = require("fs");
const path = require("path");
const cheerio = require("cheerio");

const LINKS_FILE = "_links.json";

/** {file → path} for the zip's pages that ship under another slug, plus index.html → "/". */
function linkMap(copies) {
  const map = { "index.html": "/" };
  for (const c of copies || []) {
    if (!c || !/\.html?$/i.test(String(c.file || "")) || !c.slug) continue;
    map[path.basename(String(c.file))] = c.slug === "home" ? "/" : `/${c.slug}/`;
  }
  return map;
}
function writeLinkMap(siteDir, map) {
  fs.mkdirSync(path.join(siteDir, "assets"), { recursive: true });
  fs.writeFileSync(path.join(siteDir, "assets", LINKS_FILE), JSON.stringify(map, null, 2));
}
function readLinkMap(siteDir) {
  try { return JSON.parse(fs.readFileSync(path.join(siteDir, "assets", LINKS_FILE), "utf8")); } catch (e) { return {}; }
}
/** href="file.html" / "file.html#x" → the page's WordPress path. Before compile's own rewrite. */
function applyLinkMap(html, map) {
  let h = String(html);
  for (const [file, to] of Object.entries(map || {})) {
    const esc = file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    h = h.replace(new RegExp(`href=(["'])(?:\\./)?${esc}(#[^"']*)?\\1`, "g"), (m, q, hash) => `href=${q}${to}${hash || ""}${q}`);
  }
  return h;
}

const visibleInputs = ($, form) => $(form).find("input, select, textarea").filter((i, el) => {
  const t = String($(el).attr("type") || "").toLowerCase();
  return !["hidden", "submit", "button", "reset"].includes(t);
}).length;

/** A form that sends nowhere: no action (or "#"/javascript:), or a submit handler that cancels it. */
function isFakeForm($, form) {
  const action = String($(form).attr("action") || "").trim();
  if (action && action !== "#" && !/^javascript:/i.test(action)) return false;
  return true;
}

/**
 * Replace every fake form. The consultation form (a textarea or three or more fields) becomes the
 * contact embed; a one-field email form becomes the newsletter embed when the business has one, else
 * it goes (its heading and text stay). The wrapper keeps the form's id so the page's own script, when
 * it still ships (an html-widget page), finds an element and does not throw before its other parts run.
 * @returns {{html:string, replaced:string[], removed:string[]}}
 */
function replaceFakeForms(html, form) {
  const $ = cheerio.load(String(html), { decodeEntities: false }, true);
  const replaced = [], removed = [];
  $("form").each((i, el) => {
    if (!isFakeForm($, el)) return;
    const fields = visibleInputs($, el);
    const contact = $(el).find("textarea").length > 0 || fields >= 3;
    const id = $(el).attr("id") || "";
    const name = id || ($(el).attr("class") || "form").split(/\s+/)[0];
    const embed = contact ? form && form.embedHtml : form && form.newsletterEmbedHtml;
    if (embed) {
      $(el).replaceWith(`<div class="g99-form-embed"${id ? ` id="${id}"` : ""} data-g99-form="${contact ? "contact" : "newsletter"}">${embed}</div>`);
      replaced.push(`${name} → Growth99 ${contact ? "contact" : "newsletter"} form`);
    } else {
      $(el).remove();
      removed.push(`${name} (${contact ? "no Growth99 contact form found" : "no newsletter form"})`);
    }
  });
  return { html: replaced.length || removed.length ? $.html() : String(html), replaced, removed };
}

/** The mockup's own mobile menu outside the header (the header keeps the site's), and images the zip never had. */
function stripMockupLeftovers(html) {
  const $ = cheerio.load(String(html), { decodeEntities: false }, true);
  const gone = [];
  $("[id], .mobile-menu").each((i, el) => {
    const id = $(el).attr("id") || "";
    const isMenu = /^mockup-?mobile-?menu$/i.test(id) || ($(el).hasClass("mobile-menu") && !$(el).closest("header").length);
    if (isMenu && !$(el).closest("header").length) { gone.push(`#${id || "mobile-menu"}`); $(el).remove(); }
  });
  $("img").each((i, el) => {
    const src = String($(el).attr("src") || "");
    if (/^\/?_blob\//.test(src)) { gone.push(`image ${src}`); $(el).remove(); }
  });
  return { html: gone.length ? $.html() : String(html), gone };
}

/**
 * The site header's main menu as a tree [{label, href, children}], for a WordPress menu (#20). The
 * first <nav> in the <header> that is not the mobile one; a parent with a button (no link) gets "#",
 * which a WordPress menu shows as an unlinked parent. Group labels inside a dropdown are skipped.
 */
function menuFromHeader(html, map = {}) {
  const $ = cheerio.load(String(html), { decodeEntities: true });
  const header = $("header").first();
  if (!header.length) return [];
  const nav = header.find("nav").filter((i, el) => !/mobile/i.test(`${$(el).attr("aria-label") || ""} ${$(el).parent().attr("class") || ""} ${$(el).parent().attr("id") || ""}`)).first();
  if (!nav.length) return [];
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const href = (h) => {
    let v = String(h || "#").trim();
    const base = v.split("#")[0], hash = v.includes("#") ? v.slice(v.indexOf("#")) : "";
    if (map[base]) return map[base] + hash;
    if (/^[a-z0-9][a-z0-9-]*\.html?$/i.test(base)) return `/${base.replace(/\.html?$/i, "")}/${hash}`;
    if (!base && hash && hash !== "#") return "/" + hash;   // an anchor on the home page, from any page
    return v || "#";
  };
  const label = (el) => clean($(el).find("b").first().text() || $(el).clone().children("svg,span.ic").remove().end().text());
  const list = nav.find("ul").first();
  const items = [];
  if (list.length) {
    list.children("li").each((i, li) => {
      const a = $(li).children("a").first();
      const sub = $(li).find("ul, .sub").first();
      const node = { label: clean(a.length ? label(a) : $(li).children("button, span").first().text()), href: a.length ? href(a.attr("href")) : "#" };
      if (sub.length) node.children = sub.find("a").map((j, x) => ({ label: label(x), href: href($(x).attr("href")) })).get().filter((c) => c.label);
      if (node.label) items.push(node);
    });
  } else {
    nav.children("a, div").each((i, el) => {
      const a = $(el).is("a") ? $(el) : $(el).children("a").first();
      if (!a.length) return;
      const node = { label: label(a), href: href(a.attr("href")) };
      const sub = $(el).is("a") ? null : $(el).find(".sub a, [role=menu] a");
      if (sub && sub.length) node.children = sub.map((j, x) => ({ label: label(x), href: href($(x).attr("href")) })).get().filter((c) => c.label);
      if (node.label) items.push(node);
    });
  }
  return items;
}

/**
 * Prepare every page of a restyle ship in place. `form` is TED's answer for the client (or null).
 * @returns {{notes:string[], menu:Array}} what changed, for the job; the menu from the home page's header
 */
function prepareRestylePages(siteDir, pages, { copies = [], form = null } = {}) {
  const map = linkMap(copies);
  writeLinkMap(siteDir, map);
  const notes = [];
  let menu = [];
  for (const pg of pages) {
    const f = path.join(siteDir, pg.file);
    if (!fs.existsSync(f)) continue;
    let html = fs.readFileSync(f, "utf8");
    const forms = replaceFakeForms(html, form);
    html = forms.html;
    const left = stripMockupLeftovers(html);
    html = left.html;
    fs.writeFileSync(f, html);
    if (pg.slug === "home") menu = menuFromHeader(html, map);
    const bits = [...forms.replaced, ...forms.removed.map((r) => `form removed: ${r}`), ...left.gone.map((g) => `removed ${g}`)];
    if (bits.length) notes.push(`${pg.slug}: ${bits.join(", ")}`);
  }
  return { notes, menu, linkMap: map };
}

module.exports = { prepareRestylePages, replaceFakeForms, stripMockupLeftovers, menuFromHeader, linkMap, applyLinkMap, readLinkMap, writeLinkMap, LINKS_FILE };
