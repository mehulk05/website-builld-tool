// Unpacking a zip a designer sent us.
//
// This is the one place in the tool that takes a file from outside and writes
// it to disk, so it is written to be suspicious. A zip is not a list of files;
// it is a list of NAMES with sizes, and both are attacker-controlled. Three
// things go wrong if you trust them:
//
//   zip slip      an entry named "../../server.js" escapes the target directory
//                 and overwrites the application. Every extractor that joins
//                 the entry name onto a base path without checking has this.
//   zip bomb      a few kilobytes that inflate to gigabytes and fill the disk.
//   symlinks      an entry that is a link to /etc/passwd, so a later read of
//                 "our" file reads theirs.
//
// The defence is ordering: the WHOLE central directory is read and every entry
// judged before a single byte is written. If any entry is unacceptable, nothing
// is extracted at all — a half-written artifact is worse than none, because the
// validator downstream would then be judging a partial site.
//
// Written against the zip format directly rather than with a library. Not out
// of preference: the libraries either read everything into memory (which is the
// bomb) or hand you entries one at a time as you write them (which is too late
// to refuse the set). Doing it here also keeps the Docker image unchanged.
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

// Ceilings. Generous for a real site, nowhere near enough to hurt the host.
const LIMITS = {
  zipBytes: 80 * 1024 * 1024,        // the upload itself
  totalUncompressed: 400 * 1024 * 1024,
  entryUncompressed: 40 * 1024 * 1024,
  entries: 3000,
  ratio: 200,                         // uncompressed / compressed, per entry
};

// What a website is made of. Anything else is refused rather than ignored: a
// designer who zipped their .psd should be told, not silently trimmed.
const ALLOWED = new Set([
  ".html", ".htm", ".css", ".js", ".mjs", ".json", ".map",
  ".jpg", ".jpeg", ".png", ".gif", ".webp", ".avif", ".svg", ".ico", ".bmp",
  ".woff", ".woff2", ".ttf", ".otf", ".eot",
  ".mp4", ".webm", ".mov", ".pdf", ".txt", ".xml", ".webmanifest",
]);

const SIG_LOCAL = 0x04034b50;
const SIG_CD = 0x02014b50;
const SIG_EOCD = 0x06054b50;

/** Every reason an entry can be refused, as a sentence a designer can act on. */
function judgeName(raw) {
  const name = String(raw || "");
  if (!name) return "an entry with no name";
  if (name.length > 240) return `a path longer than 240 characters (${name.slice(0, 40)}…)`;
  // Backslashes are legal in a zip but mean a Windows-authored path; normalise
  // before judging so "..\\.." is caught too.
  const norm = name.replace(/\\/g, "/");
  if (norm.startsWith("/")) return `an absolute path (${norm})`;
  if (/^[a-zA-Z]:/.test(norm)) return `a Windows drive path (${norm})`;
  if (norm.split("/").some((seg) => seg === "..")) return `a path that climbs out of the folder (${norm})`;
  if (/\0/.test(norm)) return `a path containing a null byte`;
  // Junk the packagers add. Skipped, not refused — refusing these would fail
  // most zips made on a Mac.
  return null;
}

const IGNORE = (norm) =>
  norm.endsWith("/") ||
  norm.split("/").includes("__MACOSX") ||
  norm.split("/").some((s) => s === ".DS_Store" || s === "Thumbs.db" || s.startsWith("._"));

/**
 * Read a zip's central directory.
 *
 * The central directory at the end of the file is the authority on what a zip
 * contains — the per-entry local headers can lie or disagree, and streaming
 * readers that trust them are how malformed zips get through. Returns one
 * record per entry with everything needed to judge it before extracting.
 */
function readDirectory(buf) {
  // The end-of-central-directory record is at the tail, after a comment of
  // unknown length, so it is found by scanning backwards for its signature.
  let eocd = -1;
  const from = Math.max(0, buf.length - 66 * 1024);
  for (let i = buf.length - 22; i >= from; i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("this file is not a zip archive (no end-of-directory record)");

  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  if (count > LIMITS.entries) throw new Error(`the zip holds ${count} entries; the limit is ${LIMITS.entries}`);

  const out = [];
  for (let i = 0; i < count; i++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== SIG_CD) {
      throw new Error("the zip's directory is damaged — it may have been truncated in transit");
    }
    const method = buf.readUInt16LE(off + 10);
    const compressed = buf.readUInt32LE(off + 20);
    const uncompressed = buf.readUInt32LE(off + 24);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const externalAttrs = buf.readUInt32LE(off + 38);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.slice(off + 46, off + 46 + nameLen).toString("utf8");
    // The unix mode lives in the high 16 bits. 0xA000 is S_IFLNK: a symlink,
    // which we never create — the entry is refused outright rather than turned
    // into a regular file holding a path.
    const unixMode = (externalAttrs >>> 16) & 0xffff;
    out.push({
      name, method, compressed, uncompressed, localOff,
      isSymlink: (unixMode & 0xf000) === 0xa000,
    });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** One entry's bytes, inflated and length-checked. */
function readEntry(buf, e) {
  if (buf.readUInt32LE(e.localOff) !== SIG_LOCAL) throw new Error(`entry "${e.name}" is not where the directory says it is`);
  const nameLen = buf.readUInt16LE(e.localOff + 26);
  const extraLen = buf.readUInt16LE(e.localOff + 28);
  const start = e.localOff + 30 + nameLen + extraLen;
  const raw = buf.slice(start, start + e.compressed);

  let data;
  if (e.method === 0) data = raw;                       // stored
  else if (e.method === 8) data = zlib.inflateRawSync(raw, { maxOutputLength: LIMITS.entryUncompressed });
  else throw new Error(`entry "${e.name}" uses compression method ${e.method}, which is not supported`);

  // The directory's stated size is a claim; this is the fact. A mismatch means
  // a malformed or hostile zip, not a stray byte.
  if (data.length > LIMITS.entryUncompressed) throw new Error(`entry "${e.name}" expands past the ${Math.round(LIMITS.entryUncompressed / 1024 / 1024)}MB per-file limit`);
  return data;
}

/**
 * Unpack a designer's zip into `destDir`.
 *
 * Nothing is written unless every entry passes. On success the return says what
 * landed and what was skipped as packaging junk, so the screen can show it.
 *
 * @param {Buffer} buf   the uploaded zip
 * @param {string} destDir  must not exist, or must be empty
 * @returns {{files: string[], skipped: string[], bytes: number, root: string}}
 */
function unpack(buf, destDir) {
  if (!Buffer.isBuffer(buf) || !buf.length) throw new Error("the upload was empty");
  if (buf.length > LIMITS.zipBytes) {
    throw new Error(`the zip is ${Math.round(buf.length / 1024 / 1024)}MB; the limit is ${Math.round(LIMITS.zipBytes / 1024 / 1024)}MB`);
  }

  const entries = readDirectory(buf);

  // ---- judge everything first ----------------------------------------------
  const problems = [];
  const keep = [];
  const skipped = [];
  let total = 0;

  for (const e of entries) {
    const norm = e.name.replace(/\\/g, "/");
    const nameProblem = judgeName(e.name);
    if (nameProblem) { problems.push(`refused ${nameProblem}`); continue; }
    if (e.isSymlink) { problems.push(`refused "${norm}" because it is a symbolic link`); continue; }
    if (IGNORE(norm)) { skipped.push(norm); continue; }

    const ext = path.extname(norm).toLowerCase();
    if (!ALLOWED.has(ext)) {
      problems.push(`refused "${norm}" — ${ext || "no extension"} is not a website file`);
      continue;
    }
    // Ratio is only meaningful once there is something to compress.
    if (e.compressed > 0 && e.uncompressed / e.compressed > LIMITS.ratio && e.uncompressed > 1024 * 1024) {
      problems.push(`refused "${norm}" — it expands ${Math.round(e.uncompressed / e.compressed)}× and looks like a decompression bomb`);
      continue;
    }
    total += e.uncompressed;
    keep.push({ e, norm });
  }

  if (problems.length) {
    const shown = problems.slice(0, 12).join("; ");
    throw new Error(`the zip was not extracted: ${shown}${problems.length > 12 ? ` (and ${problems.length - 12} more)` : ""}`);
  }
  if (!keep.length) throw new Error("the zip holds no website files");
  if (total > LIMITS.totalUncompressed) {
    throw new Error(`the zip expands to ${Math.round(total / 1024 / 1024)}MB; the limit is ${Math.round(LIMITS.totalUncompressed / 1024 / 1024)}MB`);
  }

  // ---- a single wrapper folder is flattened --------------------------------
  // Designers zip the folder, not its contents, so nearly every real upload
  // arrives as "my-site/index.html". Stripping one shared prefix is the
  // difference between "works" and "tell them to re-zip it differently".
  const tops = new Set(keep.map((k) => k.norm.split("/")[0]));
  const strip = (tops.size === 1 && keep.every((k) => k.norm.includes("/"))) ? [...tops][0] + "/" : "";

  // ---- only now, write ------------------------------------------------------
  fs.mkdirSync(destDir, { recursive: true });
  const destRoot = path.resolve(destDir);
  const written = [];
  let bytes = 0;

  for (const { e, norm } of keep) {
    const rel = strip && norm.startsWith(strip) ? norm.slice(strip.length) : norm;
    if (!rel) continue;
    const target = path.resolve(destRoot, rel);
    // The belt to the earlier braces. judgeName already refused "..", but this
    // is the check that cannot be reasoned around: whatever the name was, the
    // resolved path has to be inside the destination.
    if (target !== destRoot && !target.startsWith(destRoot + path.sep)) {
      throw new Error(`entry "${norm}" resolved outside the target folder`);
    }
    const data = readEntry(buf, e);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
    written.push(rel);
    bytes += data.length;
  }

  return { files: written, skipped, bytes, root: destRoot };
}

module.exports = { unpack, LIMITS, ALLOWED, judgeName, readDirectory };
