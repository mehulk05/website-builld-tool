"use strict";
// Read the files out of a .zip, in memory - the reading half of lib/zip.js.
//
// A request often comes as "add these before and afters" with the photos in a
// zip (Gentle Giant, TED 95719 comment 84139, 16 Nov: 2.7 MB and 45.7 MB of
// before/after photos). The tool skipped anything that was not an image.
//
// Only what a zip of photos needs: stored (0) and deflated (8) entries, no
// encryption, no ZIP64 (Google Drive's zips of photos are well under 4 GB).
// Nothing is written to disk and entry paths are never used as paths, so a
// hostile name ("../../x") is just a name. Limits keep a zip bomb from using
// up memory: entries, each file's size, and the total.

const zlib = require("zlib");

const LIMITS = { maxEntries: 2000, maxFileBytes: 60e6, maxTotalBytes: 400e6 };

const EOCD = 0x06054b50, CEN = 0x02014b50, LOC = 0x04034b50;

/** The archive's entries: { name, size, compressed, method, offset, encrypted, dir }. */
function listEntries(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error("not a zip file");
  // The end-of-central-directory record is in the last 64 KB (+22 bytes).
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip file (no central directory)");
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new Error("ZIP64 archives are not supported");
  if (count > LIMITS.maxEntries) throw new Error(`the zip has ${count} files (more than ${LIMITS.maxEntries})`);
  const out = [];
  let p = cdOffset;
  for (let k = 0; k < count; k++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CEN) throw new Error("the zip's directory is damaged");
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compressed = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    // Bit 11: the name is UTF-8; otherwise it is CP437, read here as latin1.
    const name = buf.toString(flags & 0x800 ? "utf8" : "latin1", p + 46, p + 46 + nameLen);
    out.push({ name, size, compressed, method, offset, encrypted: !!(flags & 1), dir: /\/$/.test(name) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** One entry's bytes. */
function readEntry(buf, e) {
  if (e.encrypted) throw new Error("password-protected");
  if (e.size > LIMITS.maxFileBytes) throw new Error(`too large (${Math.round(e.size / 1e6)} MB)`);
  const p = e.offset;
  if (p + 30 > buf.length || buf.readUInt32LE(p) !== LOC) throw new Error("damaged entry");
  const start = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28);
  const data = buf.subarray(start, start + e.compressed);
  if (data.length !== e.compressed) throw new Error("truncated entry");
  if (e.method === 0) return Buffer.from(data);
  if (e.method === 8) {
    const out = zlib.inflateRawSync(data, { maxOutputLength: Math.max(1, e.size) + 1024 });
    if (out.length !== e.size) throw new Error("size does not match");
    return out;
  }
  throw new Error(`compression method ${e.method} is not supported`);
}

const IMAGE = /\.(jpe?g|png|webp|gif|heic|heif|avif|tiff?)$/i;
const MIME = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", heic: "image/heic", heif: "image/heif", avif: "image/avif", tif: "image/tiff", tiff: "image/tiff" };
// macOS and Windows litter: never a photo the sender chose.
const JUNK = /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini)(\/|$)|(^|\/)\._/i;
// "Before 2.jpg" before "Before 10.jpg": the order a person sees in a folder.
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/**
 * The pictures in a zip, in folder order.
 * @returns {{ images: {name: string, base: string, mime: string, buf: Buffer}[], skipped: {name: string, why: string}[] }}
 */
function imagesFromZip(buf, { max = 40 } = {}) {
  const entries = listEntries(buf);
  const images = [], skipped = [];
  let total = 0;
  for (const e of entries.filter((x) => !x.dir && !JUNK.test(x.name)).sort((a, b) => natural(a.name, b.name))) {
    if (!IMAGE.test(e.name)) { skipped.push({ name: e.name, why: "not a picture" }); continue; }
    if (images.length >= max) { skipped.push({ name: e.name, why: `more than ${max} pictures` }); continue; }
    if (total + e.size > LIMITS.maxTotalBytes) { skipped.push({ name: e.name, why: "the zip is too large to open in full" }); continue; }
    try {
      const data = readEntry(buf, e);
      total += data.length;
      const base = e.name.split("/").pop();
      images.push({ name: e.name, base, mime: MIME[base.split(".").pop().toLowerCase()] || "application/octet-stream", buf: data });
    } catch (err) { skipped.push({ name: e.name, why: err.message }); }
  }
  return { images, skipped };
}

module.exports = { listEntries, readEntry, imagesFromZip, LIMITS };
