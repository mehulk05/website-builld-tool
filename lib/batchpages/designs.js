"use strict";
/**
 * What TED's "Rebuild in a design" offers for a site: the designs (pages a batch can copy the layout of) and the
 * service pages it can rebuild in one of them. Read from the site repo, so only pages Git holds are listed: a page
 * that exists only in WordPress cannot be updated from Git without risking a second copy (aiviaesthetics, 2026-12-01).
 */
const fs = require("fs");
const path = require("path");
const D = require("./dedupe");
const { CORE } = require("./job");

/** The visible text of an Elementor document (headings, paragraphs, buttons, lists, FAQ titles), for a content doc. */
function textOf(doc) {
  const t = [];
  const w = (els) => (els || []).forEach((e) => {
    const s = e.settings || {};
    for (const k of ["title", "editor", "text"]) if (typeof s[k] === "string") t.push(s[k].replace(/<[^>]+>/g, " "));
    (s.icon_list || []).forEach((x) => t.push(x.text));
    (s.items || []).forEach((x) => t.push(x.item_title));
    w(e.elements);
  });
  w((doc && doc.elements) || []);
  return t.join("\n").replace(/[ \t]+/g, " ").replace(/\n{2,}/g, "\n").trim();
}

function count(doc) { let n = 0; const w = (els) => (els || []).forEach((e) => { n++; w(e.elements); }); w((doc && doc.elements) || []); return n; }

/**
 * @param {string} repoDir a checkout of the site repo (deploy branch)
 * @returns {{designs: Array, pages: Array}}
 *   designs: [{url, slug, kind, title, elements}] — service pages and portfolio items with a real layout
 *   pages:   [{url, slug, kind, title}] — published service pages that can be rebuilt (core pages left out)
 */
function listDesigns(repoDir) {
  const all = D.readPages(repoDir).filter((p) => p.status !== "draft" && !CORE.includes(p.slug));
  const read = (p) => { try { return JSON.parse(fs.readFileSync(path.join(repoDir, "resources", p.kind, p.dir, "elementor.json"), "utf8")); } catch (e) { return null; } };
  const designs = [], pages = [];
  for (const p of all) {
    const doc = read(p);
    if (!doc) continue;
    const n = count(doc);
    pages.push({ url: p.url, slug: p.slug, kind: p.kind, title: p.title });
    // A design has a real layout: enough elements to be a service page, not a stub or a redirect target.
    if (n >= 40) designs.push({ url: p.url, slug: p.slug, kind: p.kind, title: p.title, elements: n });
  }
  const byTitle = (a, b) => String(a.title).localeCompare(String(b.title));
  return { designs: designs.sort(byTitle), pages: pages.sort(byTitle) };
}

module.exports = { listDesigns, textOf };
