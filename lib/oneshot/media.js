// The one-shot pages' photos into the client's WordPress Media Library.
//
// The agent builds with the photos' absolute URLs on the client's live site, so a beta page that ships
// them as-is hotlinks the live site (reviewer finding, tedtest 2026-10-09). This hands them to the same
// path a designer's artifact uses (lib/artifact/media.js): each photo becomes a WebP in
// <siteDir>/assets/_media + a line in assets/_media.json; the push writes them to resources/media as
// <ref>.webp + <ref>.json and anchors every ref on ONE page (writeArtifactMedia), so WordPress imports
// them; the pages point at the uploads URL WordPress serves them from.
"use strict";
const fs = require("fs");
const path = require("path");
const AM = require("../artifact/media");

// An image URL anywhere in a document: image controls, html widgets, custom CSS url(...).
const IMG_URL = /https?:\/\/[^"'\s()<>\\]+?\.(?:jpe?g|png|webp|gif|avif)(?:\?[^"'\s()<>\\]*)?(?=["'\s()<>\\]|$)/gi;

async function fetchBuf(url) {
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return Buffer.from(await r.arrayBuffer());
}

/**
 * Localise every remote photo in `docs` ({slug: elementorDoc}), in place.
 * Merges into an existing manifest, so a later services job keeps the build's images anchored.
 * @returns {{added: number, reused: number, rewritten: number, skipped: string[]}}
 */
async function localiseDocs(siteDir, docs, { businessName = "", location = "", log = () => {} } = {}) {
  const sharp = (() => { try { return require("sharp"); } catch (e) { return null; } })();
  const manFile = path.join(siteDir, "assets", "_media.json");
  const mdir = path.join(siteDir, "assets", "_media");
  fs.mkdirSync(mdir, { recursive: true });
  let man = { monthPath: AM.currentMonthPath(), media: [] };
  try { man = JSON.parse(fs.readFileSync(manFile, "utf8")); } catch (e) { /* first run */ }
  man.media = man.media || [];
  const bySrc = new Map(man.media.filter((m) => m.src).map((m) => [m.src, m.ref]));
  const taken = new Set(man.media.map((m) => m.ref));
  const out = { added: 0, reused: 0, rewritten: 0, skipped: [] };

  // Alt text per URL, from image controls that carry one.
  const alts = new Map();
  const walk = (n) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== "object") return;
    if (typeof n.url === "string" && n.alt) alts.set(n.url, n.alt);
    Object.values(n).forEach(walk);
  };
  const urls = new Set();
  for (const doc of Object.values(docs)) {
    walk(doc);
    for (const u of JSON.stringify(doc).match(IMG_URL) || []) urls.add(u);
  }

  for (const u of urls) {
    if (bySrc.has(u)) { out.reused++; continue; }
    if (!sharp) { out.skipped.push(u + " (sharp unavailable)"); continue; }
    let buf;
    try {
      const raw = await fetchBuf(u);
      buf = await sharp(raw).rotate().resize({ width: 2000, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
      for (const q of [70, 60, 50]) {
        if (buf.length <= AM.MAX_BYTES) break;
        buf = await sharp(raw).rotate().resize({ width: 2000, withoutEnlargement: true }).webp({ quality: q }).toBuffer();
      }
    } catch (e) { out.skipped.push(u + " (" + String(e.message).slice(0, 60) + ")"); continue; }
    const alt = alts.get(u) || "";
    const ref = AM.refName(alt, path.basename(u.split("?")[0]), businessName, location, taken);
    fs.writeFileSync(path.join(mdir, ref + ".webp"), buf);
    man.media.push({ ref, file: ref + ".webp", alt, src: u });
    bySrc.set(u, ref);
    out.added++;
  }

  // Point every document at the uploads URL ({{SITE_URL}} is filled in at deploy).
  for (const slug of Object.keys(docs)) {
    let s = JSON.stringify(docs[slug]);
    const before = s;
    s = s.replace(IMG_URL, (u) => {
      const ref = bySrc.get(u);
      if (!ref) return u;
      out.rewritten++;
      return AM.uploadsUrl(ref, man.monthPath);
    });
    if (s !== before) docs[slug] = JSON.parse(s);
  }
  fs.writeFileSync(manFile, JSON.stringify(man, null, 2));
  log(`one-shot media: ${out.added} new + ${out.reused} reused image(s) → resources/media, ${out.rewritten} URL(s) repointed`
    + (out.skipped.length ? `, ${out.skipped.length} skipped` : ""));
  return out;
}

module.exports = { localiseDocs, IMG_URL };
