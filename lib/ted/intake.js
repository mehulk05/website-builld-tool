// A TED task description, turned into something a model can read.
//
// TED stores a description as the HTML its editor produced. A screenshot the
// sender pasted is not an attachment: it is an <img> whose src is the whole
// picture as base64, sitting inside that HTML. Task 74386 was 409 KB of
// description holding five screenshots, and all of it was handed to the model
// as TEXT — the pictures reached it as a wall of base64 it could not see, and
// the words arrived wrapped in spans and inline styles.
//
// So this splits the description into what it actually is:
//   text    — readable prose, with each screenshot replaced by a numbered marker
//             ("[Screenshot 2]") exactly where it sat, because "the section
//             below" only means something next to the picture it points at;
//   images  — the pictures themselves, numbered to match;
//   links   — every URL the sender gave (a store link, a Loom video).
//
// Pure: no network, no disk. The caller decides where images are stored.
"use strict";

const MAX_IMAGES = 16;

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
function decode(s) {
  return String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&([a-z#0-9]+);/gi, (m, k) => (k.toLowerCase() in ENTITIES ? ENTITIES[k.toLowerCase()] : m));
}

function attr(tag, name) {
  const m = String(tag).match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i"));
  return m ? (m[2] != null ? m[2] : m[3]) : "";
}

const TED_BASE_DEFAULT = "https://ted.growth99.com";

/**
 * Where a pasted picture lives. TED now stores a pasted screenshot as a file
 * and writes its src as a path on TED itself ("/api/public/comment-media/<id>"),
 * not as base64 or a full URL. Those were dropped without a word: Gig Harbor
 * TED 95343 (6 Nov 2026) had ten screenshots and the run read none of them, so
 * the photo to use, the text to replace and the answer to remove were all lost.
 * A path is resolved against TED; "//host/x" gets https.
 */
function imageUrl(src, base) {
  const s = decode(String(src || "").trim());
  if (/^https?:\/\//i.test(s)) return s;
  if (/^\/\/[^/]/.test(s)) return "https:" + s;
  if (/^\/[^/]/.test(s)) return String(base || TED_BASE_DEFAULT).replace(/\/+$/, "") + s;
  return "";
}

/**
 * @param {string} html  a TED description or comment body
 * @param {{ base?: string }} [opts]  base: TED's address, for pictures stored on TED by path
 * @returns {{ text: string, images: {n:number, mime:string, buf:Buffer}[], imageUrls: {n:number, url:string}[], links: string[], dropped: number }}
 */
function parseTedHtml(html, { base = TED_BASE_DEFAULT } = {}) {
  const images = [], imageUrls = [], links = [];
  let n = 0, dropped = 0;
  let s = String(html || "");

  // Pictures first, while they are still whole tags: each becomes a marker in
  // the text at the spot it was pasted.
  s = s.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = attr(tag, "src");
    const data = src.match(/^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i);
    if (data) {
      if (images.length + imageUrls.length >= MAX_IMAGES) { dropped++; return ""; }
      n++;
      images.push({ n, mime: data[1].toLowerCase(), buf: Buffer.from(data[2].replace(/\s+/g, ""), "base64") });
      return `\n[Screenshot ${n}]\n`;
    }
    const url = imageUrl(src, base);
    if (url) {
      if (images.length + imageUrls.length >= MAX_IMAGES) { dropped++; return ""; }
      n++;
      imageUrls.push({ n, url });
      return `\n[Screenshot ${n}]\n`;
    }
    return "";
  });

  // A mention is a person being addressed, not part of the request.
  s = s.replace(/<span\b[^>]*class="[^"]*comment-mention[^"]*"[^>]*>([\s\S]*?)<\/span>\s*<\/span>|<span\b[^>]*class="[^"]*comment-mention[^"]*"[^>]*>([\s\S]*?)<\/span>/gi,
    (_, a, b) => " " + (a || b || "").replace(/<[^>]+>/g, "") + " ");

  // Links keep their destination: "replace the store link with this one"
  // is useless without the URL, and the visible text is often not it.
  s = s.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_, attrs, inner) => {
    // A file chip's href is "javascript:void(0)" - not a destination worth printing.
    const href = decode(attr(`<a ${attrs}>`, "href")).replace(/^javascript:.*$/i, "");
    const text = decode(inner.replace(/<[^>]+>/g, "")).trim();
    if (href && /^https?:\/\//i.test(href)) links.push(href);
    if (!href || text === href || !text) return text || href;
    return `${text} (${href})`;
  });

  s = s
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/(p|div|h[1-6]|li|ul|ol|blockquote|tr|section)>/gi, "\n")
    .replace(/<(p|div|h[1-6]|ul|ol|blockquote|tr|section)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  s = decode(s)
    .replace(/[​-‍﻿]/g, "")
    .replace(/ /g, " ")
    .split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  // Bare URLs typed as text are requests too.
  for (const m of s.matchAll(/https?:\/\/[^\s)]+/g)) links.push(m[0].replace(/[.,;:!?]+$/, ""));
  return { text: s, images, imageUrls, links: [...new Set(links)], dropped };
}

module.exports = { parseTedHtml, imageUrl, MAX_IMAGES, TED_BASE_DEFAULT };
