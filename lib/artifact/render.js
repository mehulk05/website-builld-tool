// Flatten a self-extracting export into plain HTML.
//
// Some design tools export a "standalone" page that is 99.9% JavaScript: the
// real document is base64'd and gzipped inside a script and unpacked at load
// time. A browser shows it perfectly. compileGitops does not — it reads the
// file statically and, worse, DELETES every <script> before conversion
// (Elementor's kses strips them anyway and their text would print onto the
// page). So what shipped from a Renovo export was the loader stub: an SVG
// reading "R" and the word "Unpacking...".
//
// Measured on that export: 69 characters of static text against 3,953 once
// rendered, and 2,189,032 of the file's 2,190,982 bytes inside <script>.
//
// This runs the page in a real browser, waits for the unpack, and writes back
// the DOM the browser ended up with. Two things make it more than a snapshot:
// the unpacker hands images to the DOM as blob: URLs that exist only in that
// tab, so they have to be read back out and written as files; and the bundle
// script must go, or the converter deletes it anyway and we have shipped a
// page that half-works.
"use strict";
const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");

// A page that needs no JavaScript to say anything has at least this much text.
// Renovo's stub had 69 characters; a real page has thousands.
const MIN_STATIC_TEXT = 400;
// A script this large is carrying content, not behaviour.
const BUNDLE_SCRIPT_BYTES = 20000;

const TYPES = {
  ".html": "text/html", ".htm": "text/html", ".css": "text/css", ".js": "text/javascript",
  ".mjs": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon", ".bmp": "image/bmp",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
  ".mp4": "video/mp4", ".webm": "video/webm", ".pdf": "application/pdf", ".txt": "text/plain",
};
const EXT_FOR = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif", "image/svg+xml": ".svg" };

/** The visible text a parser sees WITHOUT running anything. */
function staticText(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ").trim();
}

/**
 * Does this page only exist once JavaScript has run?
 *
 * Both halves matter. A page with little text but no big script is just a
 * sparse page and rendering it would change nothing; a page with a big script
 * but plenty of text is a normal page with a library on it, and re-rendering
 * that risks catching an animation mid-flight for no gain.
 */
function isBundled(html) {
  const text = staticText(html);
  const scripts = [...String(html).matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1].length);
  const biggest = scripts.length ? Math.max(...scripts) : 0;
  return { bundled: text.length < MIN_STATIC_TEXT && biggest >= BUNDLE_SCRIPT_BYTES, textLength: text.length, biggestScript: biggest };
}

/** Which of an artifact's pages need rendering. */
function survey(dir, pages) {
  const out = [];
  for (const pg of pages) {
    const f = path.join(dir, pg.file);
    if (!fs.existsSync(f)) continue;
    const v = isBundled(fs.readFileSync(f, "utf8"));
    out.push({ ...pg, ...v });
  }
  return out;
}

/** Serve the artifact so relative paths and the bundle both resolve. */
function serve(dir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let p = decodeURIComponent(String(req.url).split("?")[0]);
      if (p === "/") p = "/index.html";
      const f = path.join(dir, p);
      if (!path.resolve(f).startsWith(path.resolve(dir))) { res.writeHead(403); return res.end(); }
      fs.readFile(f, (e, b) => {
        if (e) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { "content-type": TYPES[path.extname(f).toLowerCase()] || "application/octet-stream" });
        res.end(b);
      });
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

/**
 * Render the bundled pages of an artifact in place.
 *
 * Only the pages `survey` flagged are touched; a page that already says
 * something without JavaScript is left exactly as the designer wrote it.
 *
 * @returns {Promise<{rendered: string[], skipped: string[], images: number, note: string}>}
 */
async function renderBundledPages(dir, pages, { log = () => {}, timeoutMs = 90000 } = {}) {
  const found = survey(dir, pages);
  const need = found.filter((p) => p.bundled);
  if (!need.length) {
    return { rendered: [], skipped: found.map((p) => p.slug), images: 0, note: "no bundled pages — nothing to flatten" };
  }

  let chromium;
  try { ({ chromium } = require("playwright")); }
  catch (e) { return { rendered: [], skipped: need.map((p) => p.slug), images: 0, note: "playwright unavailable — bundled pages cannot be flattened" }; }

  const { server, port } = await serve(dir);
  const assetsDir = path.join(dir, "assets");
  fs.mkdirSync(assetsDir, { recursive: true });
  const rendered = [];
  let images = 0;
  let browser;

  try {
    browser = await chromium.launch();
    for (const pg of need) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      const tab = await ctx.newPage();
      try {
        await tab.goto(`http://127.0.0.1:${port}/${pg.file}`, { waitUntil: "load", timeout: timeoutMs });
        // Wait for the unpack to finish, not for a fixed time: these bundles
        // decompress megabytes and a timer would either be too short on a busy
        // box or waste a minute on every page.
        try {
          await tab.waitForFunction((min) => {
            const loading = document.getElementById("__bundler_loading");
            const gone = !loading || !document.body.contains(loading) || loading.offsetParent === null;
            return gone && document.body.innerText.trim().length > min;
          }, MIN_STATIC_TEXT, { timeout: timeoutMs });
        } catch (e) { log(`${pg.slug}: the loader never cleared — capturing what is there`); }
        await tab.waitForTimeout(2000);

        // blob: URLs resolve only inside this tab, so read the bytes out here.
        const found2 = await tab.evaluate(async () => {
          const urls = new Set();
          for (const el of [...document.querySelectorAll("*")]) {
            for (const a of [...el.attributes]) {
              for (const m of String(a.value).matchAll(/blob:[^\s"')]+/g)) urls.add(m[0]);
            }
          }
          const out = [];
          for (const url of urls) {
            try {
              const b = await (await fetch(url)).blob();
              const bytes = new Uint8Array(await b.arrayBuffer());
              let bin = "";
              for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
              out.push({ url, type: b.type || "image/png", b64: btoa(bin) });
            } catch (e) { out.push({ url, error: String(e).slice(0, 80) }); }
          }
          return out;
        });

        const map = {};
        for (const f of found2) {
          if (!f.b64) continue;
          const buf = Buffer.from(f.b64, "base64");
          const name = "unpacked-" + crypto.createHash("sha1").update(buf).digest("hex").slice(0, 12) + (EXT_FOR[f.type] || ".png");
          const dest = path.join(assetsDir, name);
          if (!fs.existsSync(dest)) { fs.writeFileSync(dest, buf); images++; }
          map[f.url] = "assets/" + name;
        }

        const html = await tab.evaluate((m) => {
          // Point every attribute at the file we just wrote. A blob: left
          // anywhere ships an image that dies with the tab.
          for (const el of [...document.querySelectorAll("*")]) {
            for (const a of [...el.attributes]) {
              if (!/blob:/.test(a.value)) continue;
              el.setAttribute(a.name, a.value.replace(/blob:[^\s"')]+/g, (u) => m[u] || u));
            }
            if (el.tagName === "IMG") el.removeAttribute("srcset");
          }
          for (const id of ["__bundler_thumbnail", "__bundler_loading"]) {
            const el = document.getElementById(id); if (el) el.remove();
          }
          // The bundle itself. compileGitops strips every script anyway, so
          // leaving it would only bloat the artifact and the preview.
          for (const s of [...document.querySelectorAll("script")]) {
            if ((s.textContent || "").length > 20000) s.remove();
          }
          if (!document.querySelector("meta[name='viewport']")) {
            const v = document.createElement("meta");
            v.setAttribute("name", "viewport");
            v.setAttribute("content", "width=device-width, initial-scale=1");
            document.head.appendChild(v);
          }
          return "<!DOCTYPE html>\n" + document.documentElement.outerHTML;
        }, map);

        fs.writeFileSync(path.join(dir, pg.file), html);
        const after = staticText(html).length;
        log(`${pg.slug}: ${pg.textLength} → ${after} chars of static text, ${Object.keys(map).length} image(s) extracted`);
        rendered.push(pg.slug);
      } finally { await ctx.close(); }
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.close();
  }

  // Cross-page links carry the export's own filenames, which do not survive
  // into the four we ship, so every one of them is dead until it is repointed.
  const links = relinkPages(dir, pages);

  return {
    rendered, images, relinked: links.relinked, unmatchedLinks: links.unmatched,
    skipped: found.filter((p) => !p.bundled).map((p) => p.slug),
    note: `${rendered.length} bundled page(s) flattened · ${images} image(s) extracted`
      + (links.relinked ? ` · ${links.relinked} link(s) repointed` : "")
      + (links.unmatched.length ? ` · ${links.unmatched.length} link target(s) not in the artifact` : ""),
  };
}

// The four slugs the pipeline ships, and the words that identify each one in a
// design tool's own page name.
const SLUG_WORDS = {
  "index.html": ["home", "homepage"],
  "services.html": ["service", "services", "treatment", "treatments", "specials"],
  "about.html": ["about"],
  "contact.html": ["contact"],
};

/**
 * Point the pages at each other again.
 *
 * A bundled export links between its own files — "Renovo Homepage.dc.html",
 * "Renovo About Us.dc.html" — and those names do not survive into the four the
 * pipeline ships, so every cross-page link in a flattened artifact is dead.
 *
 * Matched on WORDS, not on similarity: a name containing "about" is the about
 * page and nothing else. A link that matches none of the four — Renovo's export
 * also links to a Financing page that was never in the zip — is deliberately
 * left alone, because inventing a destination for it would silently send a
 * visitor somewhere the designer did not choose. The validator reports those.
 *
 * @returns {{relinked: number, unmatched: string[]}}
 */
function relinkPages(dir, pages) {
  const have = new Set(pages.map((p) => String(p.file).toLowerCase()));
  let relinked = 0;
  const unmatched = new Set();

  const target = (href) => {
    const [pathPart, ...rest] = String(href).split("#");
    const hash = rest.length ? "#" + rest.join("#") : "";
    const file = decodeURIComponent(pathPart).split("/").pop();
    if (!file || !/\.html?$/i.test(file)) return null;
    if (have.has(file.toLowerCase())) return null;            // already one of ours
    // Strip the tool's own suffixes before looking for words.
    const base = file.replace(/\.dc\.html?$/i, "").replace(/\s*standalone\s*/i, "")
      .replace(/\.html?$/i, "").toLowerCase();
    const hits = Object.entries(SLUG_WORDS)
      .filter(([, words]) => words.some((w) => new RegExp("(^|[^a-z])" + w + "([^a-z]|$)").test(base)));
    if (hits.length !== 1) { unmatched.add(file); return null; }
    return hits[0][0] + hash;
  };

  for (const pg of pages) {
    const f = path.join(dir, pg.file);
    if (!fs.existsSync(f)) continue;
    const before = fs.readFileSync(f, "utf8");
    const after = before.replace(/(<a\b[^>]*\bhref\s*=\s*)(["'])([^"']+)\2/gi, (m, pre, q, href) => {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(href)) return m;
      const to = target(href);
      if (!to) return m;
      relinked++;
      return `${pre}${q}${to}${q}`;
    });
    if (after !== before) fs.writeFileSync(f, after);
  }
  return { relinked, unmatched: [...unmatched] };
}

module.exports = { renderBundledPages, relinkPages, survey, isBundled, staticText, SLUG_WORDS, MIN_STATIC_TEXT, BUNDLE_SCRIPT_BYTES };
