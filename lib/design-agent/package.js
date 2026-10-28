"use strict";
// A design approved as a zip in TED: TED saved the zip's files in the client's Docs and lists them
// on the request's /work as package.files [{path, size, contentType, url}]. This downloads them into
// one folder, keeping their paths ("about.html", "assets/hero.webp"), so the pages still find their
// css and images. Paths come from TED but are checked like a zip's entries: nothing outside the folder.
// Videos stay in TED's Docs: they are not used to restyle and nothing uploads them to WordPress.

const fs = require("fs");
const path = require("path");

const MAX_FILES = 3000;
const MAX_TOTAL = 400 * 1024 * 1024;
// TED limits each API token (120/min, burst 60) and answers 429 with Retry-After when a token is over.
// A design is one request per file, so a big one — or a retry right after a failed one — runs into it.
// Wait as TED asks and try the same file again, up to this much waiting in total for the whole design.
const MAX_RATE_WAIT_MS = 120 * 1000;
const DEFAULT_RETRY_MS = 5000;

/** fetchRaw, but a 429 waits (Retry-After, else 5 s) and asks again while the design's wait budget lasts. */
async function fetchPatiently(fetchRaw, url, budget, sleep) {
  for (;;) {
    const r = await fetchRaw(url);
    if (r.status !== 429) return r;
    const secs = Number(r.retryAfter);
    const wait = Number.isFinite(secs) && secs > 0 ? Math.min(secs * 1000, 60000) : DEFAULT_RETRY_MS;
    if (budget.left < wait) return r;
    budget.left -= wait;
    await sleep(wait);
  }
}
const realSleep = (ms) => new Promise((res) => setTimeout(res, ms));
const VIDEO = /\.(mp4|webm|mov|m4v|avi|mkv|mp3|wav|ogg)$/i;

/** "assets/./hero.webp" → "assets/hero.webp"; null for anything that could leave the folder. */
function safeRel(p) {
  const s = String(p || "").replace(/\\/g, "/");
  if (!s || s.includes("\0") || s.startsWith("/") || /^[a-z]:/i.test(s)) return null;
  const parts = [];
  for (const seg of s.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") return null;
    parts.push(seg);
  }
  return parts.length ? parts.join("/") : null;
}

/**
 * @param {Array<{path:string,size?:number,url:string}>} files TED's list
 * @param {string} dir where to write (made if missing)
 * @param {(url:string) => Promise<{status:number, body:Buffer, retryAfter?:string|null}>} fetchRaw reads one file from TED
 * @param {{maxRateWaitMs?:number, sleep?:(ms:number)=>Promise<void>}} [opt] tests shorten the waits
 * @returns {Promise<{dir:string, written:string[], videos:string[]}>}
 */
async function download(files, dir, fetchRaw, opt = {}) {
  const budget = { left: opt.maxRateWaitMs ?? MAX_RATE_WAIT_MS };
  const sleep = opt.sleep || realSleep;
  if (!Array.isArray(files) || !files.length) throw new Error("the approved design has no files");
  if (files.length > MAX_FILES) throw new Error(`the approved design has ${files.length} files (at most ${MAX_FILES})`);
  const root = path.resolve(dir);
  fs.mkdirSync(root, { recursive: true });
  const written = [];
  const videos = [];
  const seen = new Set();
  let total = 0;
  for (const f of files) {
    const rel = safeRel(f && f.path);
    if (!rel) throw new Error(`not a file path inside the design: ${String(f && f.path)}`);
    if (seen.has(rel.toLowerCase())) continue;
    seen.add(rel.toLowerCase());
    if (VIDEO.test(rel)) { videos.push(rel); continue; }
    const url = String((f && f.url) || "");
    if (!/^\/api\/design-agent\/requests\/\d+\/package\/\d+$/.test(url)) throw new Error(`not a TED design file link: ${url}`);
    const r = await fetchPatiently(fetchRaw, url, budget, sleep);
    if (r.status === 429) throw new Error(`TED kept answering HTTP 429 (too many requests) for ${rel} after waiting ${Math.round((opt.maxRateWaitMs ?? MAX_RATE_WAIT_MS) / 1000)} s — try again in a minute`);
    if (r.status !== 200) throw new Error(`TED answered HTTP ${r.status} for ${rel}`);
    total += r.body.length;
    if (total > MAX_TOTAL) throw new Error(`the approved design is larger than ${MAX_TOTAL / 1048576} MB without its videos`);
    const abs = path.resolve(root, rel);
    if (!abs.startsWith(root + path.sep)) throw new Error(`not a file path inside the design: ${rel}`);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, r.body);
    written.push(rel);
  }
  if (!written.some((w) => /\.html?$/i.test(w))) throw new Error("the approved design has no HTML page");
  return { dir: root, written, videos };
}

/** Every file under dir that is not a page: the css, js, images and fonts the pages use. */
function assetsOf(dir) {
  const out = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const n of fs.readdirSync(d)) {
      const full = path.join(d, n);
      if (fs.statSync(full).isDirectory()) walk(full);
      else if (!/\.html?$/i.test(n)) out.push(path.relative(dir, full).split(path.sep).join("/"));
    }
  };
  walk(dir);
  return out;
}

/**
 * The design's videos, for a ship that puts them in the Media Library (Embodied build audit #14: the
 * training videos stayed in TED Docs and the page kept a raw <video> to nothing). download() skips them
 * because the restyle never needs them; a ship asks for them here. Each is capped: the file goes into
 * the client's git repo (GitHub refuses a file over 100 MB).
 * @param {Array<{path:string,size?:number,url:string}>} files TED's package list
 * @param {string[]} wanted the video paths the pages use
 * @returns {Promise<{written:string[], skipped:string[]}>}
 */
async function fetchVideos(files, dir, fetchRaw, wanted, maxBytes = MAX_VIDEO, opt = {}) {
  const budget = { left: opt.maxRateWaitMs ?? MAX_RATE_WAIT_MS };
  const sleep = opt.sleep || realSleep;
  const root = path.resolve(dir);
  const want = new Set((wanted || []).map((w) => safeRel(w)).filter(Boolean));
  const written = [], skipped = [];
  for (const f of files || []) {
    const rel = safeRel(f && f.path);
    if (!rel || !VIDEO.test(rel) || !want.has(rel)) continue;
    const abs = path.resolve(root, rel);
    if (!abs.startsWith(root + path.sep)) { skipped.push(`${rel} (outside the design)`); continue; }
    if (fs.existsSync(abs) && fs.statSync(abs).size > 0) { written.push(rel); continue; }
    if (Number(f.size) > maxBytes) { skipped.push(`${rel} (${Math.round(f.size / 1048576)} MB, over ${maxBytes / 1048576} MB)`); continue; }
    const url = String((f && f.url) || "");
    if (!/^\/api\/design-agent\/requests\/\d+\/package\/\d+$/.test(url)) { skipped.push(`${rel} (not a TED design file link)`); continue; }
    const r = await fetchPatiently(fetchRaw, url, budget, sleep);
    if (r.status !== 200) { skipped.push(`${rel} (TED answered HTTP ${r.status})`); continue; }
    if (r.body.length > maxBytes) { skipped.push(`${rel} (${Math.round(r.body.length / 1048576)} MB, over ${maxBytes / 1048576} MB)`); continue; }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, r.body);
    written.push(rel);
  }
  return { written, skipped };
}
const MAX_VIDEO = 90 * 1024 * 1024;

module.exports = { download, fetchVideos, safeRel, assetsOf, VIDEO, MAX_FILES, MAX_TOTAL, MAX_VIDEO, MAX_RATE_WAIT_MS };
