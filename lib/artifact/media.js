// Put a designer's own images where a client's WordPress can serve them.
//
// Proven against the live beta site before any of this was written:
//
//   - committing to resources/media is NOT enough. Twenty-nine pairs sat in the
//     repo and four were in the media library — only the ones a page referenced.
//   - a "media:<ref>" inside a raw <img src> does NOT resolve. The deploy went
//     green and the page shipped src="media:…" verbatim to the browser.
//   - a STRUCTURED ref does ingest it: an image widget whose image.id is
//     "media:<ref>" put the file in the library as media id 137.
//   - and once it is there, ANY raw HTML can point at
//     {{SITE_URL}}/wp-content/uploads/<yyyy>/<mm>/<file>.webp — the placeholder
//     is substituted inside an html widget too.
//
// So each image needs two things that look unrelated: a structured anchor
// somewhere to get it ingested, and a plain uploads URL everywhere it is
// actually used. Both can ship in the same commit; there is no need to deploy
// the media first and read the URL back.
"use strict";
const fs = require("fs");
const path = require("path");

// WordPress refuses SVG uploads by default, so an SVG is drawn as a WebP (transparent background kept) and
// shipped like any other picture. Left alone before, every design mark drawn as an SVG went missing: White
// Orchid, 9 Nov 2026, "skipped: assets/mark-gold.svg (.svg is not converted)" — the orchid marks and the large
// "W" watermark were gone from every page.
const CONVERTIBLE = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".bmp", ".svg"]);
const SVG_MAX_WIDTH = 2000;   // an SVG drawn larger than this would only add bytes
const MAX_BYTES = 300 * 1024;

let sharpModule = null, sharpTried = false;
function codec() {
  if (!sharpTried) {
    sharpTried = true;
    try { sharpModule = require("sharp"); }
    catch (e) { sharpModule = null; console.warn("artifact media: sharp not installed — images cannot be converted"); }
  }
  return sharpModule;
}

const STOPWORDS = new Set(["the", "and", "for", "with", "our", "your", "from", "this", "that",
  "image", "img", "photo", "picture", "png", "jpg", "jpeg", "webp", "final", "copy", "asset"]);

/** A url-safe slug, trimmed to something a filename can hold. */
function slug(s, max = 60) {
  return String(s || "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/, "");
}

/**
 * The ref name for one image.
 *
 * Named the way every existing pair in these repos is named — subject, then
 * business, then location — because the filename becomes the media item's title
 * in the client's library and "unpacked-023188aca50d" tells nobody anything.
 */
function refName(alt, fileName, biz, loc, taken) {
  const words = slug(alt || "", 200).split("-")
    .filter((w) => w.length > 2 && !STOPWORDS.has(w)).slice(0, 6).join("-");
  const subject = words || slug(path.basename(fileName, path.extname(fileName)).replace(/^unpacked-/, ""), 40) || "image";
  let base = [subject, slug(biz, 40), slug(loc, 24)].filter(Boolean).join("-").slice(0, 90).replace(/-+$/, "");
  let ref = base, n = 2;
  while (taken.has(ref)) ref = base.slice(0, 86) + "-" + n++;
  taken.add(ref);
  return ref;
}

/** url(...) in CSS: [whole, quote, address]. */
const CSS_URL = /url\(\s*(['"]?)([^'")]+?)\1\s*\)/gi;

/** A design file's path inside the artifact, or null for an address that already resolves (http:, data:, //, #). */
function localRel(src) {
  const s = String(src || "").trim();
  if (!s || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(s)) return null;
  const rel = s.split("?")[0].split("#")[0].replace(/^\.\//, "").replace(/^\//, "");
  return /\.(?:jpe?g|png|webp|gif|avif|bmp|svg)$/i.test(rel) ? rel : null;
}

/** Where a ref is served from once WordPress has ingested it. */
function uploadsUrl(ref, monthPath) {
  return "{{SITE_URL}}/wp-content/uploads/" + monthPath + "/" + ref + ".webp";
}

/** The year/month folder WordPress will file today's upload under. */
function currentMonthPath(d = new Date()) {
  return d.getUTCFullYear() + "/" + String(d.getUTCMonth() + 1).padStart(2, "0");
}

/**
 * Convert an artifact's local images to WebP and rewrite the pages at it.
 *
 * Reads the pages in `siteDir`, finds every LOCAL image they reference (a
 * remote one already has a working URL and is left alone), converts it once,
 * and returns everything the caller needs to commit.
 *
 * @returns {Promise<{media: Array<{ref,file,alt,buf}>, rewritten: number, skipped: string[], monthPath: string}>}
 */
async function localiseArtifactImages(siteDir, pages, { businessName = "", location = "", monthPath = currentMonthPath() } = {}) {
  const sharp = codec();
  const taken = new Set();
  const media = [];
  const byPath = new Map();     // artifact-relative path -> ref
  const skipped = [];
  let rewritten = 0;

  // Pass 1: find every local image reference across all the pages, with its alt
  // text, so one file used on three pages is converted once.
  const wanted = new Map();     // rel path -> alt
  for (const pg of pages) {
    const f = path.join(siteDir, pg.file);
    if (!fs.existsSync(f)) continue;
    const html = fs.readFileSync(f, "utf8");
    for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
      const tag = m[0];
      const src = (tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i) || [])[1] || "";
      if (!src || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(src)) continue;   // already resolvable
      const rel = src.split("?")[0].split("#")[0].replace(/^\.\//, "").replace(/^\//, "");
      if (!rel) continue;
      const alt = (tag.match(/\balt\s*=\s*["']([^"']*)["']/i) || [])[1] || "";
      if (!wanted.has(rel) || (!wanted.get(rel) && alt)) wanted.set(rel, alt);
    }
    // A picture the design's CSS draws (a texture, a watermark, a section background): url(...) in a <style>
    // block or a style attribute. Collected the same way, with no alt text (it is decoration). Magnolia's silk
    // texture and White Orchid's dark and marble backgrounds were never uploaded before (9 Nov 2026).
    for (const m of html.matchAll(CSS_URL)) {
      const rel = localRel(m[2]);
      if (rel && !wanted.has(rel)) wanted.set(rel, "");
    }
  }

  // Pass 2: convert.
  for (const [rel, alt] of wanted) {
    const abs = path.join(siteDir, rel);
    const ext = path.extname(rel).toLowerCase();
    if (!fs.existsSync(abs)) { skipped.push(rel + " (not in the artifact)"); continue; }
    if (!CONVERTIBLE.has(ext)) { skipped.push(rel + " (" + (ext || "no extension") + " is not converted)"); continue; }
    if (!sharp) { skipped.push(rel + " (sharp unavailable)"); continue; }
    let buf;
    try {
      const raw = fs.readFileSync(abs);
      // An SVG is drawn at a density that gives a sharp picture, then capped in width.
      const open = () => ext === ".svg"
        ? sharp(raw, { density: 300 }).resize({ width: SVG_MAX_WIDTH, withoutEnlargement: true })
        : sharp(raw);
      buf = await open().webp({ quality: 82 }).toBuffer();
      // Step quality down rather than width: a designer chose these crops.
      for (const q of [70, 60, 50]) {
        if (buf.length <= MAX_BYTES) break;
        buf = await open().webp({ quality: q }).toBuffer();
      }
    } catch (e) { skipped.push(rel + " (" + e.message.slice(0, 60) + ")"); continue; }
    const ref = refName(alt, rel, businessName, location, taken);
    media.push({ ref, file: ref + ".webp", alt, buf, src: rel });   // src: the design's own path, so the ship can tell its logo
    byPath.set(rel, ref);
  }

  // Pass 3: point the pages at the uploads URL. Not at "media:<ref>" — that was
  // measured and it ships to the browser unresolved.
  for (const pg of pages) {
    const f = path.join(siteDir, pg.file);
    if (!fs.existsSync(f)) continue;
    let html = fs.readFileSync(f, "utf8");
    const before = html;
    html = html.replace(/\b(src|data-src|poster)\s*=\s*(["'])([^"']*)\2/gi, (m, attr, q, src) => {
      const rel = src.split("?")[0].split("#")[0].replace(/^\.\//, "").replace(/^\//, "");
      const ref = byPath.get(rel);
      if (!ref) return m;
      rewritten++;
      return `${attr}=${q}${uploadsUrl(ref, monthPath)}${q}`;
    });
    // The same for pictures the CSS draws: url(assets/x.webp) -> the uploads URL ({{SITE_URL}} is resolved by
    // the deploy inside custom CSS as well: the control plugin rewrites every string of a page's document).
    html = html.replace(CSS_URL, (m, q, src) => {
      const ref = byPath.get(localRel(src));
      if (!ref) return m;
      rewritten++;
      return `url(${q}${uploadsUrl(ref, monthPath)}${q})`;
    });
    // srcset would point at the same file at several widths; we ship one, so
    // drop it rather than leave entries aimed at files that no longer exist.
    html = html.replace(/\s\b(?:data-)?srcset\s*=\s*(["'])[^"']*\1/gi, "");
    if (html !== before) fs.writeFileSync(f, html);
  }

  return { media, rewritten, skipped, monthPath };
}

/** The sidecar WordPress reads next to the binary. */
function sidecar(item) {
  return JSON.stringify({ ref: item.ref, file: item.file, alt: item.alt || "", caption: "" }, null, 4) + "\n";
}

/**
 * One Elementor image widget per ref — the structured anchor that gets the
 * image ingested. Nothing renders these for a visitor; they exist so WordPress
 * imports the file and gives it a URL.
 */
function anchorWidgets(media, monthPath) {
  return media.map((m, i) => ({
    id: "g99med" + String(i).padStart(3, "0"),
    elType: "widget",
    widgetType: "image",
    elements: [],
    settings: {
      image: { url: uploadsUrl(m.ref, monthPath), id: "media:" + m.ref, size: "", alt: m.alt || "", source: "library" },
    },
  }));
}

module.exports = {
  localiseArtifactImages, sidecar, anchorWidgets, uploadsUrl, currentMonthPath, refName, slug,
  CONVERTIBLE, MAX_BYTES, CSS_URL, localRel,
};
