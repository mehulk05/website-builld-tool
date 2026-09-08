// Minimal, dependency-free ZIP writer.
//
// Why not shell out: the two existing zip routes call `powershell.exe
// Compress-Archive`, which does not exist in the deployed container (the image is
// mcr.microsoft.com/playwright:*-jammy — Ubuntu), so they only ever worked on a
// Windows dev box. And why not a library: `zip` is a short, frozen format and
// zlib already ships the only hard part (deflate), so a dependency buys nothing.
//
// DETERMINISTIC BY DESIGN. Every entry gets a fixed DOS timestamp and the entries
// are sorted by path, so identical input bytes produce an identical archive. The
// gitops push depends on this: it decides "nothing to commit" by comparing the
// staged tree against the repo, and a zip carrying real mtimes would differ on
// every run and manufacture an empty PR each time.
"use strict";

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

// 1980-01-01 00:00:00 — the earliest the DOS format can represent, so there is no
// timezone in the output at all.
const DOS_TIME = 0;
const DOS_DATE = (1 << 5) | 1; // year 1980, month 1, day 1

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

/** Every file under dir, as repo-relative POSIX paths, sorted for determinism. */
function walk(dir, base = dir) {
  const out = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const abs = path.join(dir, name);
    const st = fs.statSync(abs);
    if (st.isDirectory()) out.push(...walk(abs, base));
    else if (st.isFile()) out.push(path.relative(base, abs).split(path.sep).join("/"));
  }
  return out.sort();
}

/**
 * Zip a directory tree into a Buffer.
 *
 * @param {string} srcDir  directory to archive
 * @param {string} [prefix] top-level folder name inside the archive, so the zip
 *   expands into one directory instead of scattering files into the cwd
 * @returns {Buffer}
 */
function zipDir(srcDir, prefix = "") {
  if (!fs.existsSync(srcDir) || !fs.statSync(srcDir).isDirectory()) {
    throw new Error("zipDir: not a directory: " + srcDir);
  }
  const pre = prefix ? prefix.replace(/[\\/]+$/, "") + "/" : "";
  const local = [];   // local file headers + data, in order
  const central = []; // central directory records
  let offset = 0;

  for (const rel of walk(srcDir)) {
    const raw = fs.readFileSync(path.join(srcDir, rel));
    const deflated = zlib.deflateRawSync(raw, { level: 9 });
    // Deflate can exceed the input on already-compressed or tiny files; store those.
    const useDeflate = deflated.length < raw.length;
    const data = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const name = Buffer.from(pre + rel, "utf8");
    const crc = crc32(raw);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);            // version needed
    lh.writeUInt16LE(0x800, 6);         // flags: bit 11 = names are UTF-8
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(DOS_TIME, 10);
    lh.writeUInt16LE(DOS_DATE, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);            // no extra field
    local.push(lh, name, data);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);            // version made by
    cd.writeUInt16LE(20, 6);            // version needed
    cd.writeUInt16LE(0x800, 8);         // flags, must match the local header
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(DOS_TIME, 12);
    cd.writeUInt16LE(DOS_DATE, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt16LE(0, 30);            // extra len
    cd.writeUInt16LE(0, 32);            // comment len
    cd.writeUInt16LE(0, 34);            // disk number start
    cd.writeUInt16LE(0, 36);            // internal attrs
    // External attrs: regular file, 0644. `<< 16` alone overflows into a negative
    // signed 32-bit int, which writeUInt32LE rejects — coerce back to unsigned.
    cd.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    cd.writeUInt32LE(offset, 42);       // offset of the local header
    central.push(cd, name);

    offset += lh.length + name.length + data.length;
  }

  if (!local.length) throw new Error("zipDir: nothing to archive in " + srcDir);

  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  const count = central.length / 2; // one header + one name per entry
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);           // this disk
  eocd.writeUInt16LE(0, 6);           // disk with central dir
  eocd.writeUInt16LE(count, 8);
  eocd.writeUInt16LE(count, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);          // no archive comment

  return Buffer.concat([...local, cdBuf, eocd]);
}

module.exports = { zipDir, crc32 };
