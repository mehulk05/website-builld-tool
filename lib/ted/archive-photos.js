"use strict";
// Photos that come in bulk: a .zip attached to the request, or a Google Drive
// folder shared by link. Each photo becomes a numbered picture the publish step
// can put on the site, and each zip or folder gets ONE contact sheet - every
// photo as a numbered tile - which is what the models see. Fifty-four photos sent
// one by one would be slow and costly, and a sheet lets the planner follow "man,
// woman, man, woman" at a glance (Gentle Giant, TED 95719 comment 84139: two zips,
// 5 and 54 photos, with duplicates and iPhone HEIC files).
//
// Fetching, unzipping and image work are passed in or required lazily, so this
// stays testable without a network.

const crypto = require("crypto");
const UNZIP = require("../unzip");

const MAX_PHOTOS = 60;          // across every zip and folder in one request
const SHEET_TILES = 30;         // per contact sheet
const TILE = 220, LABEL = 26, GAP = 8, COLS = 6;
const MAX_SIDE = 2560;          // the image SOP's largest side
const MAX_ZIP_BYTES = 150e6, MAX_FILE_BYTES = 30e6;

// ---- Google Drive folders ------------------------------------------------------------

/** A Drive FOLDER link ("/drive/folders/<id>", "/drive/u/0/folders/<id>", "open?id=" of a folder) -> its id. */
function driveFolderId(url) {
  let u;
  try { u = new URL(url); } catch (_) { return null; }
  if (u.hostname !== "drive.google.com") return null;
  const m = u.pathname.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  return m ? m[1] : null;
}

const PICTURE_NAME = /\.(jpe?g|png|webp|gif|heic|heif|avif|tiff?)$/i;

/**
 * A shared folder's files: [{ id, name }]. With a Drive API key the API lists it;
 * without one, Drive's own embeddable folder page does (it works for any folder
 * shared "anyone with the link", and lists the first files).
 */
async function listDriveFolder(id, { fetch, apiKey = "" }) {
  if (apiKey) {
    const q = encodeURIComponent(`'${id}' in parents and trashed = false`);
    const r = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,mimeType,size)&pageSize=200&key=${encodeURIComponent(apiKey)}`);
    if (!r.ok) throw new Error(r.status === 404 || r.status === 403 ? "the folder is not shared by link" : `Drive API HTTP ${r.status}`);
    const j = JSON.parse(r.buf.toString("utf8"));
    return (j.files || []).filter((f) => f.id && f.name).map((f) => ({ id: f.id, name: f.name, folder: f.mimeType === "application/vnd.google-apps.folder" }));
  }
  const r = await fetch(`https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(id)}#list`);
  const html = r.ok ? r.buf.toString("utf8") : "";
  if (!r.ok || /accounts\.google\.com\/ServiceLogin|<title>[^<]*Sign[- ]in/i.test(html)) throw new Error("the folder is not shared by link");
  return parseFolderView(html);
}

/** The embeddable folder page's entries. */
function parseFolderView(html) {
  const out = [];
  const seen = new Set();
  const re = /<div[^>]*class="flip-entry"[^>]*id="entry-([a-zA-Z0-9_-]{10,})"[\s\S]*?<div class="flip-entry-title">([\s\S]*?)<\/div>/g;
  let m;
  while ((m = re.exec(String(html || "")))) {
    if (seen.has(m[1])) continue;
    seen.add(m[1]);
    const name = m[2].replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();
    out.push({ id: m[1], name, folder: /\/folders\//.test(m[0]) });
  }
  return out;
}

// ---- turning bytes into photos ----------------------------------------------------------

/** A photo as the site can use it: JPEG/PNG/WebP, at most 2560 px. HEIC and TIFF become JPEG. */
async function normalizePhoto(sharp, buf, mime) {
  if (!sharp) {
    // No image library: only the formats every browser and model reads, as they came.
    if (/^image\/(jpeg|png|webp|gif)$/.test(mime) && buf.length <= 8e6) return { buf, mime };
    return null;
  }
  const img = sharp(buf, { failOn: "none" }).rotate();
  const meta = await img.metadata();
  if (!meta.width || !meta.height) return null;
  const big = Math.max(meta.width, meta.height) > MAX_SIDE;
  const keep = /^image\/(jpeg|png|webp)$/.test(mime) && !big && buf.length <= 8e6;
  if (keep) return { buf, mime, width: meta.width, height: meta.height };
  const out = img.resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true });
  const png = mime === "image/png" && meta.hasAlpha;
  const b = png ? await out.png().toBuffer() : await out.jpeg({ quality: 88, mozjpeg: true }).toBuffer();
  const m2 = await sharp(b).metadata();
  return { buf: b, mime: png ? "image/png" : "image/jpeg", width: m2.width, height: m2.height };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/** One image with every photo as a tile, labelled with its picture number. */
async function contactSheet(sharp, photos, title) {
  const rows = Math.ceil(photos.length / COLS);
  const head = 40;
  const width = COLS * (TILE + GAP) + GAP;
  const height = head + rows * (TILE + LABEL + GAP) + GAP;
  const layers = [{ input: Buffer.from(`<svg width="${width}" height="${head}" xmlns="http://www.w3.org/2000/svg"><text x="${GAP}" y="27" font-family="Arial, sans-serif" font-size="20" font-weight="bold" fill="#111">${esc(title).slice(0, 110)}</text></svg>`), left: 0, top: 0 }];
  for (let i = 0; i < photos.length; i++) {
    const x = GAP + (i % COLS) * (TILE + GAP), y = head + Math.floor(i / COLS) * (TILE + LABEL + GAP);
    const tile = await sharp(photos[i].buf).rotate().resize({ width: TILE, height: TILE, fit: "contain", background: "#eeeeee" }).jpeg({ quality: 80 }).toBuffer();
    layers.push({ input: Buffer.from(`<svg width="${TILE}" height="${LABEL}" xmlns="http://www.w3.org/2000/svg"><rect width="${TILE}" height="${LABEL}" fill="#111"/><text x="6" y="19" font-family="Arial, sans-serif" font-size="15" font-weight="bold" fill="#fff">Screenshot ${photos[i].n}</text></svg>`), left: x, top: y });
    layers.push({ input: tile, left: x, top: y + LABEL });
  }
  return sharp({ create: { width, height, channels: 3, background: "#ffffff" } }).composite(layers).jpeg({ quality: 82 }).toBuffer();
}

/**
 * Gather the photos from zips and Drive folders.
 * @param {object} o
 *   zips:     [{ name, url? , buf? }]  a zip attached to the task or a comment
 *   folders:  [url]                    Drive folder links
 *   fetch:    (url) => Promise<{ ok, status, type, buf }>
 *   sharp:    the sharp module, or null
 *   apiKey:   Google Drive API key (optional)
 * @returns {Promise<{ groups: {source: string, photos: {name, mime, buf, width?, height?}[]}[], problems: string[] }>}
 */
async function gatherPhotos({ zips = [], folders = [], fetch, sharp = null, apiKey = "" }) {
  const groups = [], problems = [];
  const seen = new Set();
  let total = 0;
  const addGroup = async (source, files) => {
    const photos = [];
    let dupes = 0, failed = [], over = 0;
    for (const f of files) {
      const hash = crypto.createHash("sha1").update(f.buf).digest("hex");
      if (seen.has(hash)) { dupes++; continue; }
      if (total >= MAX_PHOTOS) { over++; continue; }
      let p = null;
      try { p = await normalizePhoto(sharp, f.buf, f.mime); } catch (e) { p = null; }
      if (!p) { failed.push(f.name); continue; }
      seen.add(hash);
      total++;
      photos.push({ name: f.name, ...p });
    }
    if (photos.length) groups.push({ source, photos });
    if (dupes) problems.push(`${source}: ${dupes} duplicate photo(s) left out`);
    if (failed.length) problems.push(`${source}: ${failed.length} file(s) could not be read as a photo (${failed.slice(0, 3).join(", ")}${failed.length > 3 ? ", …" : ""})`);
    if (over) problems.push(`${source}: ${over} photo(s) over the limit of ${MAX_PHOTOS} per request were left out - send the rest in another request`);
  };

  for (const z of zips) {
    const source = `the zip "${z.name}"`;
    try {
      let buf = z.buf;
      if (!buf) {
        const r = await fetch(z.url);
        if (!r.ok) throw new Error(`could not be downloaded (HTTP ${r.status})`);
        buf = r.buf;
      }
      if (buf.length > MAX_ZIP_BYTES) throw new Error(`is ${Math.round(buf.length / 1e6)} MB, more than ${MAX_ZIP_BYTES / 1e6} MB`);
      const { images, skipped } = UNZIP.imagesFromZip(buf, { max: MAX_PHOTOS * 2 });
      const notPictures = skipped.filter((s) => s.why === "not a picture").length;
      if (notPictures) problems.push(`${source}: ${notPictures} file(s) that are not photos were left out`);
      await addGroup(source, images.map((i) => ({ name: i.base, mime: i.mime, buf: i.buf })));
      if (!images.length) problems.push(`${source} has no photos in it`);
    } catch (e) { problems.push(`${source} ${String(e.message).slice(0, 120)}`); }
  }

  for (const url of folders) {
    const id = driveFolderId(url);
    if (!id) continue;
    const source = `the Google Drive folder ${url}`;
    try {
      const files = (await listDriveFolder(id, { fetch, apiKey })).filter((f) => !f.folder && PICTURE_NAME.test(f.name));
      if (!files.length) { problems.push(`${source} has no photos the tool can see (it may hold only sub-folders, or not be shared by link)`); continue; }
      const got = [];
      for (const f of files.slice(0, MAX_PHOTOS)) {
        try {
          const r = await fetch(`https://drive.google.com/uc?export=download&id=${encodeURIComponent(f.id)}`);
          if (!r.ok || !r.buf.length || /text\/html/i.test(r.type || "")) throw new Error(`HTTP ${r.status}`);
          if (r.buf.length > MAX_FILE_BYTES) throw new Error("too large");
          got.push({ name: f.name, mime: String(r.type || "").split(";")[0].toLowerCase() || "image/jpeg", buf: r.buf });
        } catch (e) { problems.push(`${source}: "${f.name}" could not be downloaded`); }
      }
      await addGroup(source, got.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
    } catch (e) { problems.push(`${source}: ${String(e.message).slice(0, 120)}`); }
  }
  return { groups, problems };
}

/**
 * Number the photos and their contact sheets after the request's own pictures.
 * Sheets come first, then every photo, so the pictures the models are sent stay
 * one run of numbers and a photo's number is its place in the request.
 * @param {number} last  the request's highest picture number so far
 * @returns {{ sheets: {n, title, photos}[], photos: {n, name, mime, buf, source}[], text: string }}
 */
async function numberPhotos(groups, last, sharp) {
  const chunks = [];
  for (const g of groups) {
    for (let i = 0; i < g.photos.length; i += SHEET_TILES) chunks.push({ source: g.source, photos: g.photos.slice(i, i + SHEET_TILES), part: Math.floor(i / SHEET_TILES) + 1, parts: Math.ceil(g.photos.length / SHEET_TILES) });
  }
  const sheets = [], photos = [];
  let n = last;
  for (const c of chunks) sheets.push({ n: sharp ? ++n : null, ...c });
  for (const s of sheets) for (const p of s.photos) photos.push({ ...p, n: ++n, source: s.source });
  const lines = [];
  for (const s of sheets) {
    const nums = s.photos.map((p) => photos.find((x) => x === p || (x.name === p.name && x.buf === p.buf)).n);
    const range = `[Screenshot ${nums[0]}]${nums.length > 1 ? ` to [Screenshot ${nums[nums.length - 1]}]` : ""}`;
    s.title = `${s.source.replace(/^the /, "")}${s.parts > 1 ? ` (part ${s.part} of ${s.parts})` : ""}: ${nums.length} photo(s), Screenshot ${nums[0]}-${nums[nums.length - 1]}`;
    if (s.n) {
      lines.push(`[Screenshot ${s.n}] is a CONTACT SHEET of the ${nums.length} photo(s) in ${s.source}${s.parts > 1 ? ` (part ${s.part} of ${s.parts})` : ""}: each tile is labelled with its number. Those photos are ${range} - PHOTOS the sender gave to put on the site, not screenshots of it. They are not attached one by one: look at the contact sheet, and to use a photo put its number in "publish". The file names, in order: ${s.photos.map((p, i) => `${nums[i]} = ${p.name}`).join("; ")}.`);
    } else {
      lines.push(`${range} are the ${nums.length} photo(s) in ${s.source} - PHOTOS the sender gave to put on the site (to use one, put its number in "publish"). The file names, in order: ${s.photos.map((p, i) => `${nums[i]} = ${p.name}`).join("; ")}.`);
    }
  }
  if (sharp) for (const s of sheets) s.buf = await contactSheet(sharp, s.photos.map((p) => ({ ...p, n: photos.find((x) => x.name === p.name && x.buf === p.buf).n })), s.title);
  return { sheets: sheets.filter((s) => s.n), photos, text: lines.join("\n\n") };
}

module.exports = { driveFolderId, listDriveFolder, parseFolderView, normalizePhoto, contactSheet, gatherPhotos, numberPhotos, MAX_PHOTOS, SHEET_TILES };
