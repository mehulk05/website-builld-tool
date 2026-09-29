// Shared blocks: the templates a page embeds, and how many pages share each.
//
// Every page on the fleet's sites pulls in shared blocks — a CTA, a logo strip,
// a form, the maps, a breadcrumb (58 of 58 pages on Beauty Co, 272 of 272 on
// Optimize) — and provider bios often live in popups. None of that text is in
// the page's own file, so a request about "the CTA at the bottom of the pages"
// or a provider's bio found nothing to change.
//
// A page names a template two ways, both by the exporting site's post id, which
// is the numeric suffix of the template's git_id ("template-cta-332" is 332):
//   - a `template` widget: settings.template_id "332"
//   - a popup opened by a button: a url-encoded dynamic tag, {"popup":"15760"}
// The reconciler remaps those numbers on deploy, so they are never edited —
// only followed, to find the file.
"use strict";
const fs = require("fs");
const path = require("path");

const cache = new Map();   // root -> { at, byId, usage }

function readJson(f) { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return null; } }

// Ids a document refers to, in the order they appear.
function referencedIds(text) {
  const ids = [];
  for (const m of String(text).matchAll(/"template_id":\s*"?(\d+)"?/g)) ids.push(m[1]);
  // %7B%22popup%22%3A%2215760%22%7D is {"popup":"15760"}, inside an Elementor dynamic tag.
  for (const m of String(text).matchAll(/%22popup%22%3A%22(\d+)%22/gi)) ids.push(m[1]);
  return [...new Set(ids)];
}

/**
 * Every template in the repository by its id, and how many pages use each.
 * Cached per repository for a minute: a job reads it once per item.
 */
function index(root) {
  const hit = cache.get(root);
  if (hit && Date.now() - hit.at < 60000) return hit;
  const byId = new Map();
  const tdir = path.join(root, "resources", "templates");
  for (const slug of fs.existsSync(tdir) ? fs.readdirSync(tdir) : []) {
    const r = readJson(path.join(tdir, slug, "resource.json"));
    const m = r && String(r.git_id || "").match(/-(\d+)$/);
    if (!m || !fs.existsSync(path.join(tdir, slug, "elementor.json"))) continue;
    byId.set(m[1], { id: m[1], slug, dir: `resources/templates/${slug}`, title: String(r.title || slug), type: String(r.elementor_template_type || "") });
  }
  const usage = new Map();
  for (const coll of ["pages", "astra-portfolios", "posts"]) {
    const d = path.join(root, "resources", coll);
    for (const slug of fs.existsSync(d) ? fs.readdirSync(d) : []) {
      const f = path.join(d, slug, "elementor.json");
      if (!fs.existsSync(f)) continue;
      for (const id of referencedIds(fs.readFileSync(f, "utf8"))) usage.set(id, (usage.get(id) || 0) + 1);
    }
  }
  const out = { at: Date.now(), byId, usage };
  cache.set(root, out);
  return out;
}

/**
 * The shared blocks a page shows, with how many pages share each. Follows one
 * level of nesting (a template that embeds another). Header, footer and the
 * global kit are left out: they have their own path, and editing the kit is
 * never a revision.
 * @param {string} root  repository root
 * @param {string} pageDir  e.g. "resources/pages/home"
 */
function embedded(root, pageDir) {
  const { byId, usage } = index(root);
  const seen = new Set(), out = [];
  const follow = (dir, depth) => {
    const f = path.join(root, dir, "elementor.json");
    if (!fs.existsSync(f) || depth > 1) return;
    for (const id of referencedIds(fs.readFileSync(f, "utf8"))) {
      const t = byId.get(id);
      if (!t || seen.has(id) || /^(header|footer|kit)$/.test(t.type)) continue;
      seen.add(id);
      out.push({ ...t, pages: usage.get(id) || 0 });
      follow(t.dir, depth + 1);
    }
  };
  follow(pageDir, 0);
  return out;
}

module.exports = { embedded, index, referencedIds };
