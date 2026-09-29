"use strict";
/**
 * Render a section (or a whole page) and photograph it.
 *
 * This is the file designgen never had. Every chromium.launch() in designgen was
 * in the reference-scraping path — the engine looked hard at somebody else's
 * website and never once at its own output.
 *
 * Two things come back from here. A screenshot, which is the real verdict and is
 * read by review.js. And three mechanical facts that a screenshot genuinely
 * cannot give you: which images failed to load, whether the layout scrolls
 * sideways, and how tall the thing is. A 404'd image looks like tasteful white
 * space in a photograph; the browser knows it is a 404.
 *
 * Deliberately only three. The thirteen-assertion gate this replaces is the thing
 * that scored a visibly broken Contact page as passing.
 */

const fs = require("fs");
const path = require("path");
const { tokensCss } = require("./tokens.js");

const BASE_CSS = fs.readFileSync(path.join(__dirname, "assets", "base.css"), "utf8");

let _browser = null;
let _launching = null;
// Parallel builds share this browser, so it closes only when the last one lets go.
let _holders = 0;

/** One browser for the whole run. Launching per section costs ~1s each. */
async function browser() {
  if (_browser && _browser.isConnected()) return _browser;
  if (!_launching) {
    const { chromium } = require("playwright");
    _launching = chromium.launch().then((b) => { _browser = b; return b; }).finally(() => { _launching = null; });
  }
  return _launching;
}

function holdBrowser() {
  _holders++;
}

async function closeBrowser() {
  if (_holders > 0) _holders--;
  if (_holders > 0) return;
  if (_browser && _browser.isConnected()) await _browser.close();
  _browser = null;
}

/**
 * Wrap a fragment in a complete document so it can be rendered on its own.
 * The same tokens and the same base.css a real page gets — a section reviewed in
 * a different environment from the one it ships in is not reviewed.
 */
function document(fragment, tokens, { title = "section" } = {}) {
  // Already a whole document? Render it as it ships, untouched.
  //
  // Wrapping one anyway nests <html>/<head>/<body> inside a <body>. The parser
  // discards the inner <head>, so the page loses the stylesheet it declared and
  // is measured wearing base.css instead — a page that exists nowhere. That read
  // as 74% of the copy being invisible on four agent pages whose markup had no
  // opacity, no animation and no observer in it at all, and it cost three repair
  // rounds arguing with a generator that was right.
  if (/^\s*(<!doctype\s+html|<html[\s>])/i.test(String(fragment))) return String(fragment);
  return [
    "<!doctype html><html lang='en'><head><meta charset='utf-8'>",
    "<meta name='viewport' content='width=device-width,initial-scale=1'>",
    `<title>${title}</title>`,
    `<link rel='preconnect' href='https://fonts.googleapis.com'>`,
    `<link rel='preconnect' href='https://fonts.gstatic.com' crossorigin>`,
    `<link rel='stylesheet' href='${tokens.fonts.href}'>`,
    `<style>${tokensCss(tokens)}</style>`,
    `<style>${BASE_CSS}</style>`,
    "</head><body>",
    fragment,
    "</body></html>",
  ].join("");
}

/**
 * @param {string} fragment  HTML for one section, or a whole page body
 * @param {object} tokens
 * @param {object} [opts]  width (default 1440), shotPath to also write the jpeg
 * @returns {{shot: Buffer, height: number, width: number, brokenImages: string[], overflowPx: number}}
 */
async function render(fragment, tokens, opts = {}) {
  const width = opts.width || 1440;
  const viewportHeight = opts.height || 950;
  const br = await browser();
  const ctx = await br.newContext({ viewport: { width, height: viewportHeight }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();

  try {
    await page.setContent(document(fragment, tokens, opts), { waitUntil: "load", timeout: 45000 });
    // Webfonts and hotlinked photography both arrive after load. Without this the
    // screenshot catches the fallback face and half the images still blank, and
    // the reviewer then reports defects that do not exist in the shipped page.
    await page.waitForLoadState("networkidle", { timeout: 30000 }).catch(() => {});
    await page.evaluate(() => (document.fonts ? document.fonts.ready : null)).catch(() => {});
    await page.waitForTimeout(600);

    const facts = await page.evaluate(() => {
      const broken = [...document.images]
        .filter((i) => !i.complete || i.naturalWidth === 0)
        .map((i) => i.currentSrc || i.src || "(no src)");
      const de = document.documentElement;
      return {
        // body, NOT documentElement. documentElement.scrollHeight never reports
        // less than the viewport, so a 76px section came back as 950px — which
        // made maxVh unsatisfiable for every short section and put ~870px of
        // white into its screenshot, which the reviewer then correctly reported
        // as a dead area the generator had no way to remove. Measured, and it
        // cost Milestone B three of its four sections plus the footer.
        height: document.body.scrollHeight,
        // Anything wider than the viewport is a horizontal scrollbar on a real
        // site. Mechanical, and invisible in a full-page screenshot.
        overflowPx: Math.max(0, de.scrollWidth - de.clientWidth),
        brokenImages: broken,
        imageCount: document.images.length,
        // How much of the copy is invisible at rest.
        //
        // A free-agent page opened two of four bands at opacity:0 and revealed
        // them with an IntersectionObserver on scroll. At load — which is what
        // the screenshot sees, and what a reader with a failed script sees — the
        // page was coloured bands with no words in them. Nothing in the pipeline
        // caught it, because every check assumed the markup it can read is the
        // markup a visitor gets. Measured at rest, deliberately: this runs
        // before any scrolling, so a reveal-on-scroll effect is still closed.
        hiddenText: (() => {
          // opacity is not inherited as a value but its effect is: a parent at
          // opacity:0 hides its children whatever they declare, and
          // getComputedStyle on the child still reports 1. So walk up.
          const invisible = (el) => {
            for (let n = el; n && n !== document.body; n = n.parentElement) {
              const s = getComputedStyle(n);
              if (+s.opacity === 0 || s.visibility === "hidden" || s.display === "none") return true;
            }
            return false;
          };
          let hidden = 0, total = 0;
          for (const el of document.querySelectorAll("body *")) {
            if (el.children.length) continue;   // leaves only, else every ancestor recounts the same words
            const n = (el.textContent || "").trim().length;
            if (!n) continue;
            total += n;
            if (invisible(el)) hidden += n;
          }
          return { hidden, total };
        })(),
        // Per-band vertical padding, in document order. The page reviewer keeps
        // reporting that "vertical rhythm lurches" and it keeps not being fixed,
        // because a screenshot can show a reviewer THAT the cadence breaks but
        // never which band or by how much. These are the numbers that make it
        // actionable, and they come free from a render that already happens.
        sectionPadding: [...document.querySelectorAll("body > section, main > section")].map((el) => {
          const s = getComputedStyle(el);
          return {
            top: Math.round(parseFloat(s.paddingTop) || 0),
            bottom: Math.round(parseFloat(s.paddingBottom) || 0),
            height: Math.round(el.getBoundingClientRect().height),
          };
        }),
      };
    });

    // Clipped to the content for the same reason: an unclipped fullPage shot of a
    // short section is mostly blank viewport, and the reviewer judges what it is
    // shown. The clip is what actually ships, so it is what gets reviewed.
    const shot = await page.screenshot({
      fullPage: true,
      type: "jpeg",
      quality: 74,
      clip: { x: 0, y: 0, width, height: Math.max(1, facts.height) },
    });
    if (opts.shotPath) {
      fs.mkdirSync(path.dirname(opts.shotPath), { recursive: true });
      fs.writeFileSync(opts.shotPath, shot);
    }
    return { shot, width, viewportHeight, ...facts };
  } finally {
    await ctx.close();
  }
}

module.exports = { render, document, holdBrowser, closeBrowser, BASE_CSS };
