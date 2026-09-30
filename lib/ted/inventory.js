// Every page a TED request could mean, so "both locations" and "all service
// pages" can become a real list instead of a guess.
//
// Read from the live beta site's WordPress REST API first: it is what the
// sender was looking at, and it needs no repository — a client whose repo is
// not linked to this tool can still be understood. The repository's resources
// tree is the fallback, and is also what an item's pages are later mapped onto
// for editing.
//
// A page is { path, title, type, slug }: path is the URL path ("/services/nad-
// therapy-in-grimes-ia/"), slug its last segment, which is also the folder name
// under resources/<tier>/ in a GitOps repository.
"use strict";

const fs = require("fs");
const path = require("path");

// Page-like content types worth listing. Posts (blog articles) are left out:
// a revision is about the site's pages, and a blog of hundreds would bury them.
const REST_TYPES = [["pages", "page"], ["astra-portfolio", "service"]];
const MAX_PER_TYPE = 500;

const strip = (s) => String(s || "").replace(/<[^>]+>/g, "")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'").trim();
const slugOf = (p) => (String(p).replace(/\/+$/, "").split("/").pop() || "home");

async function fromLiveSite(liveUrl, fetchImpl = fetch, timeoutMs = 20000) {
  const base = String(liveUrl || "").replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base)) return [];
  const out = [];
  for (const [rest, type] of REST_TYPES) {
    for (let page = 1; page <= Math.ceil(MAX_PER_TYPE / 100); page++) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      let rows;
      try {
        const r = await fetchImpl(`${base}/wp-json/wp/v2/${rest}?per_page=100&page=${page}&_fields=slug,link,title`, { signal: ctl.signal });
        if (!r.ok) break;                         // 400 past the last page, 404 for a type the site lacks
        rows = await r.json();
      } catch (e) { break; }
      finally { clearTimeout(timer); }
      if (!Array.isArray(rows) || !rows.length) break;
      for (const x of rows) {
        let p = "/";
        try { p = new URL(x.link).pathname; } catch (e) { p = "/" + (x.slug || "") + "/"; }
        out.push({ path: p, title: strip(x.title && x.title.rendered), type: p === "/" ? "home" : type, slug: x.slug || slugOf(p) });
      }
      if (rows.length < 100) break;
    }
  }
  return out;
}

// The repository's view of the same thing: one folder per resource under
// resources/<tier>/. Titles come from resource.json when it has one.
const TIERS = [["pages", "page"], ["astra-portfolios", "service"], ["templates", "template"]];
function fromRepo(root) {
  const out = [];
  for (const [dir, type] of TIERS) {
    const abs = path.join(root, "resources", dir);
    if (!fs.existsSync(abs)) continue;
    for (const slug of fs.readdirSync(abs)) {
      if (!fs.statSync(path.join(abs, slug)).isDirectory()) continue;
      let title = slug;
      try { title = JSON.parse(fs.readFileSync(path.join(abs, slug, "resource.json"), "utf8")).title || slug; } catch (e) { /* no title */ }
      out.push({ path: type === "template" ? `(template) ${slug}` : slug === "home" ? "/" : `/${slug}/`, title, type: slug === "home" ? "home" : type, slug, tier: dir });
    }
  }
  return out;
}

// Where a page lives in a GitOps repository, if it lives there at all.
function repoDirFor(root, slug) {
  for (const [dir] of TIERS) {
    const p = path.join("resources", dir, slug);
    if (fs.existsSync(path.join(root, p))) return p.replace(/\\/g, "/");
  }
  return null;
}

// Pages a structural change may copy FROM, other than the pages it edits. Two
// kinds: a page the request links to ("use the design of
// .../iv-therapy-in-west-des-moines/"), and the same page at the site's other
// location — "same structure as the other location's page" is the most common
// structural ask there is, and the sender rarely links it. Location pages are
// "<service>-in-<place>", and one location's service slug may be a longer form
// of the other's (iv-therapy vs iv-therapy-and-vitamin-injections), so a
// prefix counts as the same service.
const LOCATION_SLUG = /^(.+)-in-([a-z0-9-]+?)(?:-[a-z]{2})?$/;
function relatedPages(item, pages, max = 2) {
  const all = pages || [];
  const editing = new Set(item.pages || []);
  const out = [];
  const add = (p) => { if (p && !editing.has(p.path) && !out.includes(p.slug)) out.push(p.slug); };
  const text = `${item.quote || ""} ${item.instruction || ""}`;
  for (const m of text.matchAll(/https?:\/\/[^\s"'<>)]+/g)) {
    let p;
    try { p = new URL(m[0]).pathname; } catch (e) { continue; }
    if (!p.endsWith("/")) p += "/";
    add(all.find((x) => x.path === p) || all.find((x) => x.slug === slugOf(p)));
  }
  // A page named in words: "the photo used on the Contact page" (TED #75633).
  // Without it the images view showed only the page being edited, and the
  // model invented a media name for a picture it had never been shown.
  const named = (p) => {
    const names = [p.title, String(p.slug || "").replace(/-/g, " ")].filter((s) => s && s.length >= 3);
    return names.some((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s+us)?\\s+page\\b`, "i").test(text))
      || (p.path && p.path !== "/" && new RegExp(`(^|[\\s("'])${p.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(text));
  };
  for (const p of all) if (named(p)) add(p);
  for (const path_ of editing) {
    const page = all.find((x) => x.path === path_);
    const m = page && String(page.slug).match(LOCATION_SLUG);
    if (!m) continue;
    const stem = m[1];
    for (const other of all) {
      const o = String(other.slug).match(LOCATION_SLUG);
      // A twin is at ANOTHER place. On a one-location site every service page
      // ends "-in-raleigh-nc", and hydrafacial-body-treatments is not the same
      // page as hydrafacial.
      if (!o || other.slug === page.slug || other.type !== page.type || o[2] === m[2]) continue;
      if (o[1] === stem || o[1].startsWith(stem + "-") || stem.startsWith(o[1] + "-")) add(other);
    }
  }
  return out.slice(0, max);
}

// The compact form the model reads. Grouped by type so a list of 200 concern
// pages does not bury the 18 real pages above it.
function inventoryText(pages) {
  const groups = {};
  for (const p of pages) (groups[p.type] = groups[p.type] || []).push(p);
  const order = ["home", "page", "service", "template"];
  const names = { home: "HOME PAGE", page: "PAGES", service: "SERVICE / CONCERN PAGES", template: "SHARED TEMPLATES (header, footer, reusable sections)" };
  return Object.keys(groups).sort((a, b) => (order.indexOf(a) + 99) % 99 - (order.indexOf(b) + 99) % 99)
    .map((t) => `${names[t] || t.toUpperCase()} (${groups[t].length}):\n` + groups[t].map((p) => `  ${p.path}  —  ${p.title}`).join("\n"))
    .join("\n\n");
}

module.exports = { fromLiveSite, fromRepo, repoDirFor, inventoryText, slugOf, relatedPages };
