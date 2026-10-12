"use strict";
// The product push's site-side work, around lib/products/migrate.js:
//   - the push guard: what a product push may change in the beta repo, checked on the staged files before
//     the commit (pushGuard);
//   - the shop stylesheet: Claude writes WooCommerce-only CSS from the beta site's own design sources
//     (SHOP-STYLE.md), code keeps only rules scoped to WooCommerce pages and ships them as one Elementor
//     Custom Code snippet (scopeShopCss, shopSnippetDoc);
//   - the Shop menu item, appended only when the main menu has no link to the shop (ensureShopMenuItem);
//   - the header check after the deploy: a structural signature of the home page's header (headerSignature).
// Why (tedtest.gogroth.com, 12 Oct 2026): after 150 products were pushed the shop pages used the system font,
// pink titles and grey 3px buttons next to a Tenor Sans/Roboto site, and the store had no menu entry. The push
// itself must never touch anything else of the site — pages, header, kit — so the guard is a hard stop.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const SHOP_SNIPPET_SLUG = "g99-shop-style";
const SHOP_SNIPPET_PATH = `resources/cpt/elementor_snippet/${SHOP_SNIPPET_SLUG}/cpt.json`;
const COMING_SOON_PATH = "plugins.woocommerce.options.woocommerce_coming_soon";

// ---- push guard ------------------------------------------------------------------------------------------
const ALLOWED = [
  (f) => f.startsWith("resources/products/"),
  (f) => f.startsWith("resources/media/"),
  (f) => f === "resources/product-attributes.json",
  (f) => f === "resources/plugin-settings.json",
  (f) => f.startsWith(`resources/cpt/elementor_snippet/${SHOP_SNIPPET_SLUG}/`),
  (f) => f === "resources/menus.json",
];

/** Every leaf path whose value differs between two parsed JSON values ("a.b.c"). */
function changedPaths(a, b, at = "") {
  const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
  if (isObj(a) && isObj(b)) {
    const out = [];
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) out.push(...changedPaths(a[k], b[k], at ? `${at}.${k}` : k));
    return out;
  }
  return JSON.stringify(a) === JSON.stringify(b) ? [] : [at || "(root)"];
}

/** null when `after` is `before` with exactly one item appended to the end of one menu; else what differs. */
function menuAppendProblem(before, after) {
  if (!before || !after) return "menus.json is missing or not JSON";
  const strip = (doc) => ({ ...doc, menus: undefined });
  if (JSON.stringify(strip(before)) !== JSON.stringify(strip(after))) return "menus.json changed outside its menus";
  const bm = before.menus || [], am = after.menus || [];
  if (bm.length !== am.length) return "a menu was added or removed";
  let appended = 0;
  for (let i = 0; i < bm.length; i++) {
    const bi = bm[i].items || [], ai = am[i].items || [];
    if (JSON.stringify({ ...bm[i], items: undefined }) !== JSON.stringify({ ...am[i], items: undefined })) return `menu ${bm[i].slug} changed its own fields`;
    if (ai.length === bi.length) { if (JSON.stringify(ai) !== JSON.stringify(bi)) return `menu ${bm[i].slug}: an existing item changed`; continue; }
    if (ai.length !== bi.length + 1) return `menu ${bm[i].slug}: ${ai.length - bi.length} items added (only one may be)`;
    if (JSON.stringify(ai.slice(0, bi.length)) !== JSON.stringify(bi)) return `menu ${bm[i].slug}: an existing item was edited or reordered`;
    appended++;
  }
  return appended === 1 ? null : `${appended} menus gained an item (only one may)`;
}

/**
 * The hard stop before a product push commits. Pure: the caller passes the staged file list and the parsed
 * before/after of the two shared files it is allowed to touch a little.
 * @returns {string[]} problems; empty = safe to commit
 */
function pushGuard({ staged, settingsBefore, settingsAfter, menusBefore, menusAfter }) {
  const problems = [];
  const files = (staged || []).map((f) => String(f).replace(/\\/g, "/")).filter(Boolean);
  const outside = files.filter((f) => !ALLOWED.some((ok) => ok(f)));
  if (outside.length) problems.push(`staged outside the product push's files: ${outside.slice(0, 10).join(", ")}${outside.length > 10 ? ` (+${outside.length - 10})` : ""}`);
  if (files.includes("resources/plugin-settings.json")) {
    const changed = changedPaths(settingsBefore, settingsAfter);
    const other = changed.filter((p) => p !== COMING_SOON_PATH);
    if (other.length) problems.push(`plugin-settings.json changed more than ${COMING_SOON_PATH}: ${other.slice(0, 10).join(", ")}`);
  }
  if (files.includes("resources/menus.json")) {
    const p = menuAppendProblem(menusBefore, menusAfter);
    if (p) problems.push(`menus.json: ${p}`);
  }
  return problems;
}

// ---- Shop menu item ----------------------------------------------------------------------------------------
/** The menu the header's nav-menu shows: g99-main when the one-shot build made it, else the first. */
function mainMenu(doc) {
  const menus = (doc && doc.menus) || [];
  return menus.find((m) => m.slug === "g99-main") || menus[0] || null;
}

const isShopUrl = (u) => /\/shop\/?(?:[?#].*)?$/i.test(String(u || "").trim());

/**
 * Appends one top-level "Shop" item to the main menu when no item in it links to /shop/. Existing items are
 * never edited, renamed or reordered. Returns a new doc (the input is not modified).
 * @returns {{ changed: boolean, doc: object, reason: string }}
 */
function ensureShopMenuItem(doc, { title = "Shop", url = "{{SITE_URL}}/shop/" } = {}) {
  const out = JSON.parse(JSON.stringify(doc || {}));
  const menu = mainMenu(out);
  if (!menu) return { changed: false, doc: out, reason: "no menu in menus.json" };
  const items = menu.items || (menu.items = []);
  const hit = items.find((i) => isShopUrl(i.url));
  if (hit) return { changed: false, doc: out, reason: `menu ${menu.slug} already links to the shop ("${hit.title}")` };
  // A "SHOP" dropdown parent links to "#" (NUVO on tedtest, 12 Oct 2026): it IS the shop entry, and a second
  // "Shop" beside it would change the header the build made. A menu item named Shop counts as present.
  const named = items.find((i) => String(i.title || "").trim().toLowerCase() === String(title).toLowerCase());
  if (named) return { changed: false, doc: out, reason: `menu ${menu.slug} already has "${named.title}" — not adding another` };
  const ids = (out.menus || []).flatMap((m) => (m.items || []).map((i) => Number(i.source_id) || 0));
  const item = { source_id: Math.max(0, ...ids) + 1, parent_source_id: 0,
    menu_order: Math.max(0, ...items.map((i) => Number(i.menu_order) || 0)) + 1, title, url,
    type: "custom", object: "custom", object_git_id: null, object_slug: null, target: "",
    attr_title: "", description: "", classes: [], xfn: "", elementskit_settings: null };
  items.push(item);
  return { changed: true, doc: out, reason: `"${title}" added at the end of menu ${menu.slug}` };
}

// ---- Shop stylesheet ---------------------------------------------------------------------------------------
const SCOPES = ["body.woocommerce", "body.woocommerce-page", ".woocommerce ", ".woocommerce-page "];
// `.woocommerce` alone (no descendant) is accepted too: it is WooCommerce's own wrapper class.
const scoped = (sel) => {
  const s = sel.trim().replace(/\s+/g, " ");
  return SCOPES.some((p) => s.startsWith(p) && (p.endsWith(" ") || s.length === p.length || /^[\s.:#[>~+]/.test(s.slice(p.length))))
    || s === ".woocommerce" || s === ".woocommerce-page";
};

/** Split a stylesheet into top-level blocks: { prelude, body } or { atStatement }. Comments removed. */
function splitRules(css) {
  const src = String(css || "").replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  let i = 0;
  while (i < src.length) {
    while (i < src.length && /\s/.test(src[i])) i++;
    if (i >= src.length) break;
    let j = i, quote = null;
    while (j < src.length) {
      const c = src[j];
      if (quote) { if (c === "\\") j++; else if (c === quote) quote = null; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === "{" || c === ";") break;
      j++;
    }
    if (j >= src.length) { out.push({ broken: src.slice(i).trim() }); break; }
    if (src[j] === ";") { out.push({ atStatement: src.slice(i, j + 1).trim() }); i = j + 1; continue; }
    let depth = 0, k = j;
    for (quote = null; k < src.length; k++) {
      const c = src[k];
      if (quote) { if (c === "\\") k++; else if (c === quote) quote = null; continue; }
      if (c === '"' || c === "'") quote = c;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) break;
    }
    if (k >= src.length) { out.push({ broken: src.slice(i).trim() }); break; }
    out.push({ prelude: src.slice(i, j).trim(), body: src.slice(j + 1, k) });
    i = k + 1;
  }
  return out;
}

/**
 * Keeps only what can affect WooCommerce pages and nothing else: rules whose every selector starts with a
 * WooCommerce body/wrapper class, @media/@supports blocks filtered the same way, @font-face, and @import of
 * Google Fonts only. Everything else is dropped and counted.
 * @returns {{ css: string, kept: number, dropped: number, droppedSamples: string[] }}
 */
function scopeShopCss(css) {
  let kept = 0, dropped = 0;
  const droppedSamples = [];
  const drop = (what) => { dropped++; if (droppedSamples.length < 8) droppedSamples.push(String(what).slice(0, 120)); };
  const walk = (text, indent) => {
    const parts = [];
    for (const b of splitRules(text)) {
      if (b.broken) { drop(b.broken); continue; }
      if (b.atStatement) {
        if (/^@import\s+(url\()?\s*["']?https:\/\/fonts\.googleapis\.com\//i.test(b.atStatement)) { parts.push(indent + b.atStatement); kept++; }
        else drop(b.atStatement);
        continue;
      }
      if (/^@(media|supports)\b/i.test(b.prelude)) {
        const inner = walk(b.body, indent + "  ");
        if (inner) parts.push(`${indent}${b.prelude} {\n${inner}\n${indent}}`);
        continue;
      }
      if (/^@font-face$/i.test(b.prelude)) { parts.push(`${indent}@font-face {${b.body}}`); kept++; continue; }
      if (b.prelude.startsWith("@")) { drop(b.prelude); continue; }
      const sels = b.prelude.split(",").map((s) => s.trim()).filter(Boolean);
      if (sels.length && sels.every(scoped) && !/[<>]\s*\/?\s*style/i.test(b.body)) { parts.push(`${indent}${sels.join(",\n" + indent)} {${b.body}}`); kept++; }
      else drop(b.prelude);
    }
    return parts.join("\n");
  };
  const out = walk(css, "");
  // @import is only valid before every other rule.
  const imports = out.split("\n").filter((l) => /^@import/i.test(l));
  const rest = out.split("\n").filter((l) => !/^@import/i.test(l)).join("\n");
  return { css: [...imports, rest].filter(Boolean).join("\n").trim(), kept, dropped, droppedSamples };
}

/** The Elementor Custom Code snippet carrying the shop CSS in <head> on every page (the CSS is scoped). */
function shopSnippetDoc(css) {
  const code = `<style id="g99-shop-style">\n${String(css).replace(/<\/?style\b[^>]*>/gi, "")}\n</style>`;
  return { schema_version: 1, git_id: `cpt-elementor_snippet-${SHOP_SNIPPET_SLUG}`, type: "elementor_snippet",
    slug: SHOP_SNIPPET_SLUG, title: "G99 shop style (WooCommerce pages)", status: "publish", content: "",
    meta: { _elementor_conditions: ["include/general"], _elementor_location: "elementor_head", _elementor_priority: "10",
      _elementor_code: code, _elementor_extra_options: [], _elementor_page_assets: [] },
    taxonomies: [], media: [] };
}

/** The beta site's own design, as files for the brief: header template, front page, theme kit, custom CSS. */
function designSources(repoDir, { cap = 80000 } = {}) {
  const res = path.join(repoDir, "resources");
  const out = [];
  const add = (rel) => {
    const abs = path.join(repoDir, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return;
    let text = fs.readFileSync(abs, "utf8");
    try { text = JSON.stringify(JSON.parse(text)); } catch (e) { /* not JSON: as it is */ }
    out.push({ path: rel, text: text.length > cap ? text.slice(0, cap) + `\n…(truncated, ${text.length} chars in all)` : text });
  };
  const tdir = path.join(res, "templates");
  const templates = fs.existsSync(tdir) ? fs.readdirSync(tdir) : [];
  for (const t of templates.filter((t) => /header/i.test(t))) add(`resources/templates/${t}/elementor.json`);
  let front = null;
  try {
    const site = JSON.parse(fs.readFileSync(path.join(res, "site.json"), "utf8"));
    const pdir = path.join(res, "pages");
    for (const p of fs.existsSync(pdir) ? fs.readdirSync(pdir) : []) {
      try { if (JSON.parse(fs.readFileSync(path.join(pdir, p, "resource.json"), "utf8")).git_id === site.front_page_git_id) front = p; } catch (e) { /* no resource */ }
    }
  } catch (e) { /* no site.json */ }
  if (front) add(`resources/pages/${front}/elementor.json`);
  for (const f of fs.existsSync(path.join(tdir, "default-kit")) ? fs.readdirSync(path.join(tdir, "default-kit")) : []) add(`resources/templates/default-kit/${f}`);
  add("resources/custom-css.css");
  return out;
}

const SHOP_CSS_SCHEMA = { type: "object", additionalProperties: false, required: ["css", "notes"],
  properties: { css: { type: "string" }, notes: { type: "string" } } };

/** The brief: SHOP-STYLE.md with the design sources appended. */
function shopStyleBrief(sources) {
  const md = fs.readFileSync(path.join(__dirname, "SHOP-STYLE.md"), "utf8");
  return md + "\n\n## The site's design sources\n\n"
    + (sources.length ? sources.map((s) => `### ${s.path}\n\`\`\`\n${s.text}\n\`\`\``).join("\n\n") : "(none found — use a neutral, readable style)");
}

/**
 * Asks Claude for the shop CSS and keeps only the scoped part.
 * @param {{ repoDir: string, callJSON: (parts, schema) => Promise<{css: string, notes: string}> }} o
 */
async function generateShopCss({ repoDir, callJSON }) {
  const sources = designSources(repoDir);
  const answer = await callJSON([{ text: shopStyleBrief(sources) }], SHOP_CSS_SCHEMA);
  const scopedCss = scopeShopCss(answer && answer.css);
  return { ...scopedCss, notes: String((answer && answer.notes) || "").slice(0, 500), sources: sources.map((s) => s.path) };
}

// ---- header signature ---------------------------------------------------------------------------------------
/** The outer HTML of the first element carrying data-elementor-type="header", or "". */
function headerBlock(html) {
  const s = String(html || "");
  const at = s.search(/<(\w+)[^>]*\bdata-elementor-type=["']header["']/i);
  if (at < 0) return "";
  const tag = s.slice(at + 1).match(/^\w+/)[0].toLowerCase();
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
  re.lastIndex = at;
  let depth = 0, m;
  while ((m = re.exec(s))) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return s.slice(at, m.index + m[0].length);
  }
  return s.slice(at);
}

/**
 * A structural signature of the header: element ids, widget types, link labels + hrefs, and hashes of inline
 * styles. Two fetches of an unchanged header give the same `hash`; `parts` says what differs.
 */
function headerSignature(html) {
  const h = headerBlock(html);
  const sha = (x) => crypto.createHash("sha1").update(x).digest("hex").slice(0, 10);
  const text = (x) => x.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
  // Cache-busting and nonce query strings would change on every fetch without the header changing.
  const href = (u) => String(u).replace(/[?&](ver|nonce|_wpnonce|g99hdr)=[^&#]*/gi, "");
  const parts = {
    ids: [...h.matchAll(/\bdata-id=["']([^"']+)["']/g)].map((m) => m[1]),
    widgets: [...h.matchAll(/\bdata-widget_type=["']([^"']+)["']/g)].map((m) => m[1]),
    links: [...h.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].map((m) => `${text(m[2])} -> ${href((m[1].match(/\bhref=["']([^"']*)["']/i) || [, ""])[1])}`),
    styles: [...h.matchAll(/\bstyle=["']([^"']*)["']/gi)].map((m) => sha(m[1])).concat([...h.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => sha(m[1]))),
  };
  return { found: !!h, parts, hash: sha(JSON.stringify(parts)) };
}

/**
 * What differs between two signatures, in words ("" when the same). `ignoreAddedLink` drops new links whose
 * "label -> href" matches it — the Shop item this push added on purpose is not a header change.
 */
function headerDiff(a, b, { ignoreAddedLink = null } = {}) {
  if (!a || !b) return "";
  if (ignoreAddedLink && b.parts) {
    const links = b.parts.links.filter((l) => a.parts.links.includes(l) || !ignoreAddedLink.test(l));
    b = { ...b, parts: { ...b.parts, links } };
    b.hash = crypto.createHash("sha1").update(JSON.stringify(b.parts)).digest("hex").slice(0, 10);
  }
  if (a.hash === b.hash) return "";
  if (a.found !== b.found) return b.found ? "the header appeared" : "the header is gone";
  return Object.keys(a.parts).filter((k) => JSON.stringify(a.parts[k]) !== JSON.stringify(b.parts[k]))
    .map((k) => {
      const gone = a.parts[k].filter((x) => !b.parts[k].includes(x)), added = b.parts[k].filter((x) => !a.parts[k].includes(x));
      return `${k}${gone.length ? ` -${gone.slice(0, 3).join(" | ")}` : ""}${added.length ? ` +${added.slice(0, 3).join(" | ")}` : ""}${!gone.length && !added.length ? " reordered" : ""}`;
    }).join("; ");
}

module.exports = { pushGuard, changedPaths, menuAppendProblem, mainMenu, ensureShopMenuItem, splitRules, scopeShopCss,
  shopSnippetDoc, designSources, shopStyleBrief, generateShopCss, headerBlock, headerSignature, headerDiff,
  SHOP_SNIPPET_PATH, SHOP_CSS_SCHEMA, COMING_SOON_PATH };
