"use strict";

const fs = require("node:fs");
const path = require("node:path");

const SNIPPET_PATH = "resources/cpt/elementor_snippet/g99-google-site-verification/cpt.json";

function extractGoogleTag(input) {
  const text = String(input || "")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&quot;|&#34;/gi, '"').replace(/&#39;|&apos;/gi, "'");
  const found = [];
  for (const match of text.matchAll(/<meta\b([^>]*)>/gi)) {
    const attributes = match[1].replace(/\/\s*$/, "");
    const values = {};
    const leftover = attributes.replace(/\b([a-z][\w-]*)\s*=\s*(["'])(.*?)\2/gi, (_, key, _quote, value) => {
      values[key.toLowerCase()] = value;
      return " ";
    });
    if (leftover.trim() || Object.keys(values).length !== 2) continue;
    if (values.name !== "google-site-verification" || !/^[A-Za-z0-9_-]{20,200}$/.test(values.content || "")) continue;
    found.push(`<meta name="google-site-verification" content="${values.content}" />`);
  }
  return found.length === 1 ? found[0] : null;
}

function isHeadVerificationItem(item) {
  const words = [item && item.title, item && item.quote, item && item.instruction].filter(Boolean).join(" ");
  return /google(?:[ -]site)?[ -]verification|google-site-verification/i.test(words)
    && /\b(?:head|header|wpcode|elementor|meta\s+tag|custom\s+code)\b|google-site-verification/i.test(words);
}

function promoteTedItems(request, items) {
  // Elementor Custom Code is site-wide. A checklist model can ask "which page?"
  // even when the request supplies the exact tag and head location. Promote only
  // that unambiguous case before the caller filters the checklist to "do" items.
  if (!extractGoogleTag(request)) return 0;
  let promoted = 0;
  for (const item of items || []) {
    // A request the guardrails blocked (lib/ted/guardrails.js) stays blocked.
    if (!item || item.blocked || !["question", "person"].includes(item.action) || !isHeadVerificationItem(item)) continue;
    item.action = "do";
    item.question = "";
    item.owner = "";
    item.reason = "";
    promoted++;
  }
  return promoted;
}

function upsertGoogleSnippet(root, tag) {
  if (extractGoogleTag(tag) !== tag) throw new Error("A single valid Google verification meta tag is required");
  const abs = path.join(root, ...SNIPPET_PATH.split("/"));
  const existing = fs.existsSync(abs) ? JSON.parse(fs.readFileSync(abs, "utf8")) : null;
  const doc = existing || {
    schema_version: 1,
    git_id: "cpt-elementor_snippet-g99-google-site-verification",
    type: "elementor_snippet",
    slug: "g99-google-site-verification",
    title: "Google Site Verification",
    content: "",
    taxonomies: [],
    media: [],
  };
  doc.status = "publish";
  doc.meta = {
    ...(doc.meta || {}),
    _elementor_conditions: ["include/general"],
    _elementor_location: "elementor_head",
    _elementor_priority: "10",
    _elementor_code: tag,
    _elementor_extra_options: (doc.meta && doc.meta._elementor_extra_options) || [],
    _elementor_page_assets: (doc.meta && doc.meta._elementor_page_assets) || [],
  };
  const content = JSON.stringify(doc, null, 4) + "\n";
  if (fs.existsSync(abs) && fs.readFileSync(abs, "utf8") === content) return { changed: false, path: SNIPPET_PATH };
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return { changed: true, path: SNIPPET_PATH };
}

function removeGoogleSnippet(root, tag) {
  if (extractGoogleTag(tag) !== tag) throw new Error("A single valid Google verification meta tag is required");
  const changed = [];
  for (const type of ["elementor_snippet", "wpcode"]) {
    const base = path.join(root, "resources", "cpt", type);
    if (!fs.existsSync(base)) continue;
    for (const slug of fs.readdirSync(base, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
      const rel = `resources/cpt/${type}/${slug.name}/cpt.json`;
      const abs = path.join(base, slug.name, "cpt.json");
      if (!fs.existsSync(abs)) continue;
      const doc = JSON.parse(fs.readFileSync(abs, "utf8"));
      const holder = type === "elementor_snippet" ? doc.meta : doc;
      const field = type === "elementor_snippet" ? "_elementor_code" : "content";
      if (!holder || typeof holder[field] !== "string") continue;
      const before = holder[field];
      const after = before.replace(/<meta\b[^>]*>/gi, (match) => extractGoogleTag(match) === tag ? "" : match).trim();
      if (after === before) continue;
      holder[field] = after;
      if (!after) doc.status = "draft";
      fs.writeFileSync(abs, JSON.stringify(doc, null, 4) + "\n");
      changed.push(rel);
    }
  }
  return changed;
}

function isRemoval(item, request) {
  const itemWords = [item.title, item.quote, item.instruction].filter(Boolean).join(" ");
  const removal = /\b(?:remove|delete|disable|take\s+out)\b/i;
  const addition = /\b(?:add|insert|place|install)\b/i;
  return removal.test(itemWords) || (!addition.test(itemWords) && removal.test(request));
}

function applyTedItems(root, request, items) {
  const swaps = [], handled = new Set();
  (items || []).forEach((item, index) => {
    if (!isHeadVerificationItem(item)) return;
    const n = index + 1;
    handled.add(n);
    const tag = extractGoogleTag(request);
    if (!tag) {
      item.result = { status: "not_done", note: "The request needs one exact Google verification <meta> tag" };
      return;
    }
    try {
      if (isRemoval(item, request)) {
        const files = removeGoogleSnippet(root, tag);
        if (!files.length) {
          item.result = { status: "not_done", note: "The exact tag was not found in managed Elementor or WPCode snippets; check the live site's custom-code source" };
          return;
        }
        item.headVerificationRemovedTag = tag;
        swaps.push({ n, what: item.title, replaces: tag, literal: "", files: files.map((rel) => ({ rel, count: 1 })) });
        return;
      }
      const applied = upsertGoogleSnippet(root, tag);
      if (!applied.changed) {
        item.result = { status: "checked", note: "The tag is already in the site's repository; check deployment or caching if it is absent from page source" };
        return;
      }
      item.headVerificationTag = tag;
      swaps.push({ n, what: item.title, replaces: "", literal: tag, files: [{ rel: applied.path, count: 1 }] });
    } catch (error) {
      item.result = { status: "not_done", note: `Could not change the head snippet: ${String(error.message).slice(0, 140)}` };
    }
  });
  return { swaps, handled };
}

function verifyHeadTag(html, tag) {
  const head = (String(html || "").match(/<head\b[^>]*>([\s\S]*?)<\/head>/i) || [])[1];
  if (head == null) return { ok: false, note: "The page source has no readable <head> section" };
  const tags = [...head.matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0])
    .filter((m) => /\bname\s*=\s*["']google-site-verification["']/i.test(m));
  if (tags.length !== 1) return { ok: false, note: `Expected one Google verification tag in <head>; found ${tags.length}` };
  if (extractGoogleTag(tags[0]) !== tag) return { ok: false, note: "The Google verification tag in <head> does not match the requested value" };
  return { ok: true, note: "The exact Google verification tag appears once inside <head>" };
}

async function verifyLiveGoogleTag(baseUrl, tag, fetcher = globalThis.fetch) {
  let checked = 0;
  for (const pagePath of ["/", "/contact-us/"]) {
    const url = new URL(pagePath, baseUrl).href;
    let response;
    try {
      response = await fetcher(url, { headers: { "Cache-Control": "no-cache" }, signal: AbortSignal.timeout(20000) });
      if (pagePath !== "/" && response.status === 404) continue;
      if (!response.ok) return { status: "unsure", note: `Could not read ${url} (HTTP ${response.status})` };
      const verdict = verifyHeadTag(await response.text(), tag);
      if (!verdict.ok) return { status: "not_done", note: `${url}: ${verdict.note}` };
      checked++;
    } catch (error) {
      return { status: "unsure", note: `Could not read ${url}: ${String(error.message).slice(0, 100)}` };
    }
  }
  return { status: "done", note: `Exact tag found once inside <head> on ${checked} live page${checked === 1 ? "" : "s"}` };
}

async function verifyLiveGoogleTagRemoved(baseUrl, tag, fetcher = globalThis.fetch) {
  let checked = 0;
  for (const pagePath of ["/", "/contact-us/"]) {
    const url = new URL(pagePath, baseUrl).href;
    try {
      const response = await fetcher(url, { headers: { "Cache-Control": "no-cache" }, signal: AbortSignal.timeout(20000) });
      if (pagePath !== "/" && response.status === 404) continue;
      if (!response.ok) return { status: "unsure", note: `Could not read ${url} (HTTP ${response.status})` };
      const head = ((await response.text()).match(/<head\b[^>]*>([\s\S]*?)<\/head>/i) || [])[1];
      if (head == null) return { status: "unsure", note: `${url}: no readable <head> section` };
      if ([...head.matchAll(/<meta\b[^>]*>/gi)].some((match) => extractGoogleTag(match[0]) === tag)) {
        return { status: "not_done", note: `The exact Google verification tag is still in ${url}'s <head>` };
      }
      checked++;
    } catch (error) {
      return { status: "unsure", note: `Could not read ${url}: ${String(error.message).slice(0, 100)}` };
    }
  }
  return { status: "done", note: `Exact tag absent from <head> on ${checked} live page${checked === 1 ? "" : "s"}` };
}

module.exports = { SNIPPET_PATH, extractGoogleTag, isHeadVerificationItem, promoteTedItems, upsertGoogleSnippet, removeGoogleSnippet, applyTedItems, verifyHeadTag, verifyLiveGoogleTag, verifyLiveGoogleTagRemoved };
