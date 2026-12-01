// The site's title and tagline follow WordPress, never the other way round.
//
// A deploy applies resources/site.json with nobody logged in, and WordPress
// (Elementor's Kit) refuses a new site title for that user - so a deploy that
// would rename the site is refused WHOLE: "Access denied.", nothing goes live.
// People are told to set the title in WP admin (a deploy cannot), and when the
// repository never hears of it, every later deploy tries to rename the site
// back: The Derm Institute of West Michigan's title was set in WP admin, the
// repo still said "derminstituteofwmi.gogroth.com", and edit-1796107962126
// merged but never deployed (1 Dec 2026).
//
// So before a push the live site's own values are read (its public REST index:
// name = blogname, description = blogdescription, as stored) and written into
// site.json when they differ. Unreadable live site: nothing is changed.
"use strict";
const fs = require("fs");
const path = require("path");

const FIELDS = [["blogname", "name"], ["blogdescription", "description"]];

/** { blogname, blogdescription } as the live WordPress has them, or null. */
async function readLive(siteUrl, { fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {}) {
  const base = String(siteUrl || "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base) || typeof fetchImpl !== "function") return null;
  try {
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    const r = await fetchImpl(`${base}/wp-json/`, { headers: { accept: "application/json" }, signal: ctl ? ctl.signal : undefined });
    if (timer) clearTimeout(timer);
    if (!r || !r.ok) return null;
    const j = await r.json();
    if (!j || typeof j !== "object" || typeof j.name !== "string") return null;
    const out = {};
    for (const [opt, key] of FIELDS) if (typeof j[key] === "string") out[opt] = j[key];
    return out;
  } catch (e) {
    return null;
  }
}

/**
 * Writes the live values into <repo>/resources/site.json where they differ.
 * Only those fields' values change; the rest of the file stays byte for byte.
 * @returns {{ file: string|null, changed: {field:string, from:string, to:string}[] }}
 */
function align(repoDir, live) {
  const rel = "resources/site.json";
  const abs = path.join(repoDir, rel);
  if (!live || !fs.existsSync(abs)) return { file: null, changed: [] };
  let text = fs.readFileSync(abs, "utf8");
  let site;
  try { site = JSON.parse(text); } catch (e) { return { file: null, changed: [] }; }
  const changed = [];
  // Written as the exporter writes it: non-ASCII as \uXXXX unless the file
  // already holds raw UTF-8 (see stringifyLike in gitops-json.js).
  const raw = /[^\x00-\x7f]/.test(text);
  const enc = (v) => (raw ? JSON.stringify(v) : JSON.stringify(v).replace(/[\u0080-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")));
  for (const [field] of FIELDS) {
    if (typeof live[field] !== "string" || !(field in site) || site[field] === live[field]) continue;
    // A blank live title is not a title to copy; WordPress never shows one.
    if (field === "blogname" && !live[field].trim()) continue;
    const re = new RegExp(`("${field}"\\s*:\\s*)"(?:[^"\\\\]|\\\\.)*"`);
    if (!re.test(text)) continue;
    text = text.replace(re, (_, head) => head + enc(live[field]));
    changed.push({ field, from: site[field], to: live[field] });
  }
  if (!changed.length) return { file: null, changed };
  try { JSON.parse(text); } catch (e) { return { file: null, changed: [] }; }
  fs.writeFileSync(abs, text);
  return { file: rel, changed };
}

/** readLive + align: the site.json path to add to the commit, or null. */
async function followLive(repoDir, siteUrl, opts = {}) {
  const live = await readLive(siteUrl, opts);
  const r = align(repoDir, live);
  return { ...r, live };
}

module.exports = { readLive, align, followLive };
