// Onboarding QA - Readability & Visibility: can a visitor read every piece of
// text, and see every picture, on a computer and on a phone?
//
// The user's list (2026-10-13): dark text on a dark background or light on
// light, text over a picture that cannot be read, text or a button sitting on a
// face, pictures that cannot be seen, and text too small to read.
//
// Measured, not guessed, in a real browser (lib/browser/inspector openPage):
//   - Contrast. Every text's colour against the pixels actually behind it: the
//     page is screenshotted once per device with all text made invisible, so the
//     picture, overlay, gradient or plain colour under each word is what was
//     painted, not what the CSS says. WCAG 2.2: 4.5:1 for normal text, 3:1 for
//     large text (24 px, or 18.66 px bold). Logos are exempt, as in WCAG.
//   - Pictures that cannot be seen: an overlay of 85% or more on a background
//     picture, a picture covered by something solid, shrunk to nothing, faded
//     out, or still showing its lazy-load placeholder after the page was scrolled.
//   - Text smaller than 12 px on computers and tablets (phones are the
//     Responsive check's), and long body text under 14 px.
// Looked at by AI: each picture that has text on it, once per picture and
// device, for text or buttons covering a face or the main subject.
//
// It only looks: nothing is typed, clicked or submitted. Video does not play
// (blocked, as in the Responsive check), so text on a background video is listed
// for a person to check.
"use strict";

const INSPECTOR = require("../browser/inspector");
const PLAIN = require("./plain");
let _sharp = null;
const sharp = () => _sharp || (_sharp = require("sharp"));

// ---- colour arithmetic (WCAG 2.2) ----------------------------------------------------
const chan = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
const luminance = (rgb) => 0.2126 * chan(rgb[0]) + 0.7152 * chan(rgb[1]) + 0.0722 * chan(rgb[2]);
const ratioOf = (l1, l2) => (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
const contrast = (a, b) => ratioOf(luminance(a), luminance(b));
// A text colour with transparency, as it lands on the pixel under it.
const over = (fg, alpha, bg) => [0, 1, 2].map((i) => Math.round(fg[i] * alpha + bg[i] * (1 - alpha)));
const hex = (rgb) => "#" + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
const needFor = (large) => (large ? 3 : 4.5);
const round1 = (x) => Math.round(x * 10) / 10;
// The nearest text colour that reaches `need` on `bg`: the same colour taken
// towards black or white, whichever reads better on that background.
function fixColour(fg, bg, need) {
  const toward = contrast([0, 0, 0], bg) >= contrast([255, 255, 255], bg) ? [0, 0, 0] : [255, 255, 255];
  for (let t = 0.05; t <= 1.0001; t += 0.05) {
    const c = [0, 1, 2].map((i) => fg[i] + (toward[i] - fg[i]) * t);
    if (contrast(c, bg) >= need) return hex(c);
  }
  return hex(toward);
}
const quantile = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))] : 0);

// ---- in the page ---------------------------------------------------------------------
// Runs inside the page at one size. Every element it reports is tagged
// data-g99rd="<n>" so a screenshot can find it again. Box positions are page
// coordinates (the page is at the top when this runs).
function collectInPage(arg) {
  const html = document.documentElement, body = document.body;
  const vw = html.clientWidth, sy = window.scrollY;
  let mark = arg.mark;
  const css = (el, p) => getComputedStyle(el, p || null);
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const tagEl = (el) => { if (!el.dataset.g99rd) el.dataset.g99rd = String(mark++); return el.dataset.g99rd; };
  const describe = (el) => {
    const d = el.closest("[data-elementor-type]"), w = el.closest("[data-widget_type]"), idEl = el.closest("[data-id]");
    const r = el.getBoundingClientRect();
    return {
      mark: tagEl(el), tag: el.tagName.toLowerCase(),
      text: String(el.innerText || el.getAttribute("aria-label") || el.getAttribute("alt") || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 80),
      id: idEl ? idEl.getAttribute("data-id") : "", widget: w ? String(w.getAttribute("data-widget_type") || "").replace(/\.default$/, "") : "",
      doc: d ? { type: d.getAttribute("data-elementor-type") || "", id: d.getAttribute("data-elementor-id") || "" } : null,
      box: { x: Math.round(r.left), y: Math.round(r.top + sy), w: Math.round(r.width), h: Math.round(r.height) },
    };
  };
  // rgb(), rgba() and color(srgb ...) as [r, g, b, a] in 0-255 / 0-1.
  const parse = (s) => {
    const str = String(s || "");
    let m = str.match(/^rgba?\(([^)]+)\)/i);
    if (m) { const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; }
    m = str.match(/^color\(srgb\s+([^)]+)\)/i);
    if (m) { const p = m[1].split(/[\s/]+/).filter(Boolean).map(Number); return [p[0] * 255, p[1] * 255, p[2] * 255, p.length > 3 ? p[3] : 1]; }
    return null;
  };
  const opacityOf = (el) => { let o = 1; for (let a = el; a && a !== html; a = a.parentElement) o *= Number(css(a).opacity); return o; };
  const inFixed = (el) => { for (let a = el; a && a !== body; a = a.parentElement) if (css(a).position === "fixed") return true; return false; };
  const bgUrl = (s) => { const m = String(s || "").match(/url\(\s*["']?([^"')]+)["']?\s*\)/i); return m ? m[1] : ""; };
  const overlaps = (a, b) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;

  // The picture a text sits on, if any: a background picture on the text or a box
  // around it (or its ::before / ::after), or a picture / video layer placed
  // under it inside one of those boxes (Elementor's slide backgrounds, background
  // video, image layers). Stops at the first solid background: nothing below shows.
  const hosts = new Map();   // element -> host record
  const overlayOf = (host) => {
    // Elementor: a .elementor-background-overlay layer over the picture, or the
    // container's own ::before.
    let best = 0;
    const scope = host.parentElement || host;
    const hr = host.getBoundingClientRect();
    for (const o of [...host.querySelectorAll(":scope > .elementor-background-overlay, :scope > .elementor-background-slideshow__slide__image + .elementor-background-overlay"), ...scope.querySelectorAll(":scope > .elementor-background-overlay")]) {
      const c = parse(css(o).backgroundColor);
      if (c && overlaps(o.getBoundingClientRect(), hr)) best = Math.max(best, c[3] * Number(css(o).opacity));
    }
    for (const p of ["::before", "::after"]) {
      const ps = css(host, p);
      if (ps.content === "none") continue;
      const c = parse(ps.backgroundColor);
      if (c && (ps.backgroundImage === "none" || !ps.backgroundImage)) best = Math.max(best, c[3] * Number(ps.opacity));
    }
    return Math.round(best * 100) / 100;
  };
  const hostOf = (el, kind, src) => {
    if (!hosts.has(el)) {
      const r = el.getBoundingClientRect();
      hosts.set(el, { ...describe(el), kind, src: String(src || "").slice(0, 400), overlay: kind === "photo" ? overlayOf(el) : 0,
        page: { x: Math.round(r.left), y: Math.round(r.top + sy), w: Math.round(r.width), h: Math.round(r.height) }, texts: 0 });
    }
    return hosts.get(el);
  };
  const pictureUnder = (el, r) => {
    for (let a = el, depth = 0; a && a !== html && depth < 16; a = a.parentElement, depth++) {
      const s = css(a);
      for (const p of [null, "::before", "::after"]) {
        const ps = p ? css(a, p) : s;
        if (p && ps.content === "none") continue;
        const bi = ps.backgroundImage;
        if (bi && bi !== "none") { const src = bgUrl(bi); return hostOf(a, src ? "photo" : "gradient", src); }
      }
      for (const c of a.children) {
        if (c === el || c.contains(el)) continue;
        const cs = css(c);
        if (!/absolute|fixed/.test(cs.position) || !visible(c)) continue;
        if (!overlaps(c.getBoundingClientRect(), r)) continue;
        const media = c.matches("img, video, iframe, picture, canvas") ? c : c.querySelector("img, video, iframe, canvas");
        if (media) {
          const video = media.matches("video, iframe");
          return hostOf(video ? c : media, video ? "video" : "photo", media.currentSrc || media.src || "");
        }
        const cbi = cs.backgroundImage;
        if (cbi && cbi !== "none") { const src = bgUrl(cbi); return hostOf(c, src ? "photo" : "gradient", src); }
      }
      const bc = parse(s.backgroundColor);
      if (bc && bc[3] >= 0.99) return null;
    }
    return null;
  };

  // Logos are exempt from contrast (WCAG 1.4.3); so is text hidden from everyone
  // (screen-reader-only labels, aria-hidden decoration), and the text of a
  // disabled control - WooCommerce's "Add to cart" stays faded until a variation
  // is chosen (prodteam 2026-10-22: "1.2:1" for a button that cannot be pressed).
  const EXEMPT = "svg, [aria-hidden=true], .screen-reader-text, .sr-only, .elementor-screen-only, [data-widget_type^='theme-site-logo'], [data-widget_type^='site-logo'], .site-logo, .custom-logo-link, .site-title, "
    + "button:disabled, input:disabled, [aria-disabled=true], a.disabled, button.disabled, .button.disabled, .wc-variation-selection-needed";
  // A label painted in its own button's colour is hidden on purpose: the Call Now
  // Button plugin names its button that way (prodteam /cart/, 2026-10-22). Only
  // inside a link or button that carries the name as aria-label or title - the
  // same colour anywhere else is text nobody can read, and stays a finding.
  const hiddenLabel = (el, c) => {
    const ctl = el.closest("a[aria-label], button[aria-label], a[title], button[title]");
    if (!ctl) return false;
    for (let a = el; a && a !== ctl.parentElement; a = a.parentElement) {
      const bc = parse(css(a).backgroundColor);
      if (bc && bc[3] >= 0.99) return [0, 1, 2].every((i) => Math.abs(bc[i] - c[i]) <= 4);
    }
    return false;
  };
  // The part of a line that shows: a box with overflow hidden cuts off what runs
  // past it. On prodteam's /shop/ phone layout the cards are narrower than their
  // "SHOP NOW" buttons, and the white page beside each card was read as the
  // button's background ("1:1", twelve Must fix items, 2026-10-22).
  const clipOf = (el) => {
    let c = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };
    for (let a = el.parentElement; a && a !== body && a !== html; a = a.parentElement) {
      const s = css(a);
      if (s.position === "fixed") break;
      if (s.overflowX === "visible" && s.overflowY === "visible") continue;
      const r = a.getBoundingClientRect();
      if (s.overflowX !== "visible") c = { ...c, left: Math.max(c.left, r.left), right: Math.min(c.right, r.right) };
      if (s.overflowY !== "visible") c = { ...c, top: Math.max(c.top, r.top), bottom: Math.min(c.bottom, r.bottom) };
    }
    return c;
  };
  const texts = [];
  const seen = new Set();
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.textContent.trim().length > 1 ? 1 : 2) });
  const range = document.createRange();
  for (let n = walker.nextNode(); n && texts.length < (arg.max || 800); n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || seen.has(el)) continue;
    seen.add(el);
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION|TEXTAREA|SELECT)$/i.test(el.tagName) || el.closest(EXEMPT)) continue;
    if (!visible(el)) continue;
    const s = css(el);
    const fs = parseFloat(s.fontSize) || 16, fw = parseInt(s.fontWeight, 10) || 400;
    const lines = [];
    const clip = clipOf(el);
    for (const c of el.childNodes) {
      if (c.nodeType !== 3 || c.textContent.trim().length < 2) continue;
      range.selectNodeContents(c);
      for (const r of range.getClientRects()) {
        const q = { left: Math.max(r.left, clip.left, 0), top: Math.max(r.top, clip.top), right: Math.min(r.right, clip.right, vw), bottom: Math.min(r.bottom, clip.bottom) };
        q.width = q.right - q.left; q.height = q.bottom - q.top;
        if (q.width >= 2 && q.height >= 2 && lines.length < 6) lines.push(q);
      }
    }
    if (!lines.length) continue;   // a slide parked off to the side, or nothing drawn
    const words = String(el.innerText || "").replace(/\s+/g, " ").trim();
    const rec = { ...describe(el), size: Math.round(fs * 10) / 10, weight: fw, long: words.length > 40,
      inBody: !!el.closest("p, li, td, blockquote, .elementor-text-editor, [data-widget_type^='text-editor']") };
    if (arg.sizeOnly) { texts.push(rec); continue; }
    const color = parse(s.webkitTextFillColor) || parse(s.color);
    if (!color || color[3] === 0) continue;   // gradient text, or nothing to read
    if (hiddenLabel(el, color)) continue;
    const op = opacityOf(el);
    if (op < 0.1) continue;
    const host = pictureUnder(el, el.getBoundingClientRect());
    if (host) host.texts++;
    texts.push({ ...rec, color: color.slice(0, 3).map(Math.round), alpha: Math.round(color[3] * op * 100) / 100,
      large: fs >= 24 || (fs >= 18.66 && fw >= 700), shadow: !!(s.textShadow && s.textShadow !== "none"), fixed: inFixed(el),
      lines: lines.map((q) => ({ x: Math.round(q.left), y: Math.round(q.top + sy), w: Math.round(q.width), h: Math.round(q.height) })),
      under: host ? host.kind : "", host: host ? host.mark : "" });
  }
  if (arg.sizeOnly) return { vw, texts, mark };

  // Boxes fixed to the screen (floating buttons, a fixed header): in the
  // screenshot they cover whatever the page has under them at the top.
  const fixedRects = [];
  for (const el of body.querySelectorAll("*")) {
    if (fixedRects.length > 40) break;
    if (css(el).position !== "fixed" || !visible(el) || (el.parentElement && inFixed(el.parentElement))) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 20 && r.height > 20) fixedRects.push({ x: r.left, y: r.top + sy, w: r.width, h: r.height });
  }

  // Pictures a visitor cannot see. Covered is tested where the picture is on
  // screen (elementFromPoint only answers for the visible part of the page).
  const pictures = [];
  const solid = (t) => {
    if (t.matches("img, video, iframe, canvas, picture")) return true;
    const c = parse(css(t).backgroundColor);
    return !!(c && c[3] >= 0.9);
  };
  for (const img of document.images) {
    if (pictures.length >= 40) break;
    if (img.closest(".swiper-slide:not(.swiper-slide-active), [aria-hidden=true]") || inFixed(img)) continue;
    const parent = img.parentElement;
    if (!parent || !visible(parent)) continue;
    const r = img.getBoundingClientRect();
    if (r.right <= 0 || r.left >= vw) continue;
    const src = img.currentSrc || img.src || "";
    const shownByCss = !img.checkVisibility || img.checkVisibility({ visibilityProperty: true });
    if (!shownByCss) continue;   // hidden on purpose (e.g. on this device)
    const lazy = img.getAttribute("data-src") || img.getAttribute("data-lazy-src") || img.getAttribute("data-lazy");
    if (lazy && (/^data:|blank\.gif|placeholder|lazy[-_]?load/i.test(src) || !src)) { pictures.push({ ...describe(img), problem: "lazy", src: lazy.slice(0, 300) }); continue; }
    if (img.complete && img.naturalWidth > 20 && img.naturalHeight > 20 && (r.width <= 2 || r.height <= 2) && parent.getBoundingClientRect().width > 40) {
      pictures.push({ ...describe(img), problem: "collapsed", src: src.slice(0, 300), size: `${Math.round(r.width)} x ${Math.round(r.height)}` }); continue;
    }
    if (r.width < 80 || r.height < 60) continue;
    const op = opacityOf(img);
    // A hover layer is not a faded picture: WooCommerce's zoom copy of the product
    // photo waits at opacity 0 on top of the real one (prodteam 2026-10-22).
    if (op < 0.25 && (img.classList.contains("zoomImg") || (css(img).position === "absolute"
      && [...parent.querySelectorAll("img")].some((o) => o !== img && opacityOf(o) >= 0.25 && overlaps(o.getBoundingClientRect(), r))))) continue;
    if (op < 0.25) { pictures.push({ ...describe(img), problem: "faded", src: src.slice(0, 300), opacity: Math.round(op * 100) }); continue; }
    window.scrollTo(0, Math.max(0, r.top + sy - innerHeight / 2 + Math.min(r.height, innerHeight) / 2));
    const v = img.getBoundingClientRect();
    const pts = [[0.5, 0.5], [0.25, 0.3], [0.75, 0.3], [0.25, 0.7], [0.75, 0.7]].map(([fx, fy]) => [v.left + v.width * fx, v.top + v.height * fy])
      .filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
    let covered = 0, by = null;
    for (const [x, y] of pts) {
      const t = document.elementFromPoint(x, y);
      // An invisible layer on top covers nothing: WooCommerce's zoom picture sits
      // over the product photo at opacity 0 until hovered (prodteam 2026-10-22).
      if (!t || t === img || t.contains(img) || inFixed(t) || !solid(t) || opacityOf(t) < 0.25 || css(t).visibility === "hidden") continue;
      covered++; by = by || t;
    }
    if (pts.length >= 4 && covered >= pts.length - 1) pictures.push({ ...describe(img), problem: "covered", src: src.slice(0, 300), by: describe(by) });
  }
  window.scrollTo(0, 0);
  return { vw, scrollH: Math.max(html.scrollHeight, body.scrollHeight), texts, hosts: [...hosts.values()], pictures, fixedRects, mark };
}

// What a visitor sees once they reach each part of the page: entrance
// animations ended, and Elementor's scroll effects (fade in / out as the page
// scrolls) at full strength. Measured at the top of the page instead, a button
// half-way through fading in reads as tan text on a tan button (btyco
// /kai-ramirez/, 2026-10-13: "contrast 1:1" for white text that reads fine).
const FINAL_STATE_CSS = ".elementor-motion-effects-element, .elementor-motion-effects-layer, .elementor-motion-effects-container, .elementor-invisible, .animated { opacity: 1 !important; filter: none !important; } .elementor-invisible { visibility: visible !important; }";
const finishAnimations = (page) => page.evaluate(() => {
  for (const a of document.getAnimations ? document.getAnimations() : []) {
    try { if (a.effect && a.effect.getTiming && a.effect.getTiming().iterations !== Infinity) a.finish(); } catch (_) { /* one that cannot end (a ticker) */ }
  }
}).catch(() => {});

// Every background picture on the page, loaded before anything is measured. A
// picture still arriving is an empty box in the screenshot: vibe-aesthetics'
// /cancellation-policy/ hero (2026-10-27, live server) was white behind its white
// heading and reported "contrast 1:1". Returns the pictures that did not load in
// time; text on them is not judged rather than judged against the empty box.
async function waitForBackgrounds(page, limitMs = 10000) {
  return page.evaluate(async (limit) => {
    const urls = new Set();
    for (const el of document.querySelectorAll("body *")) {
      if (urls.size >= 150) break;
      for (const p of [null, "::before", "::after"]) {
        const bi = getComputedStyle(el, p).backgroundImage;
        if (bi && bi !== "none") for (const m of bi.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) urls.add(m[1]);
      }
    }
    const loaded = new Set();
    await Promise.race([
      Promise.all([...urls].map((u) => new Promise((done) => {
        const i = new Image();
        i.onload = () => { loaded.add(u); (i.decode ? i.decode().catch(() => {}) : Promise.resolve()).then(done); };
        i.onerror = () => done();
        i.src = u;
      }))),
      new Promise((r) => setTimeout(r, limit)),
    ]);
    return { total: urls.size, failed: [...urls].filter((u) => !loaded.has(u)) };
  }, limitMs).catch(() => ({ total: 0, failed: [] }));
}

// Every glyph invisible, everything else as it was: the screenshot then shows
// exactly what sits behind each word.
const HIDE_TEXT_CSS = "*, *::before, *::after { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; text-decoration-color: transparent !important; caret-color: transparent !important; }";

// ---- in Node -------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_SHOT_H = 14000;   // Chromium draws up to 16384 px in one picture

// The pixels behind one text, as contrast ratios against its colour.
function sampleText(img, t, fixedRects) {
  const { data, width: W, height: H } = img;
  const ratios = [], lums = [], px = [];
  const blocked = (x, y) => !t.fixed && fixedRects.some((f) => x >= f.x && x < f.x + f.w && y >= f.y && y < f.y + f.h);
  for (const ln of t.lines) {
    const cols = Math.max(2, Math.min(14, Math.round(ln.w / 10)));
    for (const fy of [0.3, 0.5, 0.7]) for (let i = 0; i < cols; i++) {
      const x = Math.floor(ln.x + ((i + 0.5) / cols) * ln.w), y = Math.floor(ln.y + fy * ln.h);
      if (x < 0 || y < 0 || x >= W || y >= H || blocked(x, y)) continue;
      const k = (y * W + x) * 3;
      const bg = [data[k], data[k + 1], data[k + 2]];
      const fg = t.alpha < 1 ? over(t.color, t.alpha, bg) : t.color;
      ratios.push(contrast(fg, bg)); lums.push(luminance(bg)); px.push(bg);
    }
  }
  if (ratios.length < 3) return null;
  const sr = ratios.slice().sort((a, b) => a - b), sl = lums.slice().sort((a, b) => a - b);
  // The background most of the text sits on, for the report's colour pair.
  const mid = sl[Math.floor(sl.length / 2)];
  const bgMid = px[lums.indexOf(mid)];
  return { median: quantile(sr, 0.5), worst: quantile(sr, 0.2), spread: quantile(sl, 0.9) - quantile(sl, 0.1), bg: bgMid, n: ratios.length };
}

// One text's verdict on one device, or null. Plain backgrounds are judged on the
// colour most of the text sits on; pictures and gradients also on their worst
// fifth, since a heading half over a bright sky is half unreadable.
function judgeText(t, st) {
  if (!st) return null;
  const need = needFor(t.large);
  // Judged by the pixels, not the CSS: a background picture or gradient that is
  // one flat colour behind the text (btyco's cream sections, 2026-10-13) is a plain
  // background, and its colour pair is listed with the others.
  const flat = st.spread <= 0.06;
  const busy = !flat && (t.under === "photo" || t.under === "gradient" || st.spread > 0.25);
  const fgHex = hex(t.alpha < 1 ? over(t.color, t.alpha, st.bg) : t.color), bgHex = hex(st.bg);
  if (!busy) {
    if (st.median >= need) return null;
    // Must fix when it is close to invisible; below the WCAG line but readable
    // with effort is Should fix (btyco's brand tan on cream, 2.2:1, is the second).
    const level = st.median < (t.large ? 1.6 : 2) ? 1 : 2;
    return { sub: "plain", level, ratio: round1(st.median), need, fgHex, bgHex, fix: fixColour(t.color, st.bg, need) };
  }
  const sub = t.under === "photo" ? "photo" : "busy";
  // Over a picture, only what a visitor would struggle with: most of the text
  // hard to read, or a part of it close to invisible. vibe-aesthetics' "BOOK AN
  // APPOINTMENT" over skin tones, 3.5:1 on most of it and 2.6:1 at its worst, reads
  // fine (user, 2026-10-27) and is not listed.
  let level = 0;
  if (st.median < (t.large ? 1.6 : 2)) level = 1;
  else if (st.median < (t.large ? 2.2 : 3) || st.worst < (t.large ? 1.3 : 1.5)) level = 2;
  if (!level) return null;
  // A text shadow is the usual remedy on a photo; with one, a person decides.
  if (t.shadow) level = Math.min(3, level + 1);
  return { sub, level, ratio: round1(st.median), worst: round1(st.worst), need, fgHex, bgHex };
}

// Where an element lives: the shared header/footer/pop-up/template once, or the page.
const SHARED = { header: "Header", footer: "Footer", popup: "Popup", "single-post": "Blog post template", single: "Post template", "single-page": "Page template", product: "Product template", archive: "Archive template", "loop-item": "Card template" };
function whereOf(el, page) {
  const d = el && el.doc;
  // Named by kind only ("Product template"); the id keys the grouping, not the words.
  if (d && SHARED[d.type]) return { siteWide: true, label: SHARED[d.type], key: `${d.type}:${d.id}` };
  return { siteWide: false, label: page.label, key: page.url };
}

// A screenshot of the problem, outlined in red, cut to the part of the screen
// around it. null when the element is not on show (a hidden slide).
async function shoot(page, mark) {
  try {
    const box = await page.evaluate(async (m) => {
      const el = document.querySelector(`[data-g99rd="${m}"]`);
      if (!el) return null;
      el.scrollIntoView({ block: "center", inline: "nearest" });
      await new Promise((r) => setTimeout(r, 150));
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight) return null;
      el.dataset.g99rdOutline = el.style.outline || "";
      el.style.outline = "3px solid #e3001b";
      el.style.outlineOffset = "2px";
      return { top: r.top, bottom: r.bottom, vw: innerWidth, vh: innerHeight };
    }, mark);
    if (!box) return null;
    await sleep(120);
    const y = Math.max(0, Math.floor(box.top - 160));
    const h = Math.min(box.vh - y, 700, Math.max(320, Math.ceil(box.bottom - box.top + 320)));
    const buf = await page.screenshot({ type: "jpeg", quality: 60, clip: { x: 0, y, width: box.vw, height: Math.max(1, h) } });
    await page.evaluate((m) => {
      const el = document.querySelector(`[data-g99rd="${m}"]`);
      if (el) { el.style.outline = el.dataset.g99rdOutline || ""; el.style.outlineOffset = ""; }
      window.scrollTo(0, 0);
    }, mark).catch(() => {});
    return buf;
  } catch (_) { return null; }
}
// The picture with its text on it, for the AI to look at: the picture's box on
// screen, with the sticky header and floating buttons out of the way. Scrolled
// to the top of the screen, vibe-aesthetics' sticky header sat over the top of
// the "LASER HAIR REMOVAL" photo, and the AI reported the model's head as cut
// off (2026-10-27); it is not.
async function shootHost(page, mark) {
  try {
    const box = await page.evaluate(async (m) => {
      const el = document.querySelector(`[data-g99rd="${m}"]`);
      if (!el) return null;
      for (const o of document.querySelectorAll("body *")) {
        if (o.contains(el) || el.contains(o) || !/^(fixed|sticky)$/.test(getComputedStyle(o).position)) continue;
        o.dataset.g99rdHid = o.style.visibility || "-";
        o.style.setProperty("visibility", "hidden", "important");
      }
      el.scrollIntoView({ block: "start" });
      await new Promise((r) => setTimeout(r, 150));
      const r = el.getBoundingClientRect();
      return { x: Math.max(0, r.left), y: Math.max(0, r.top), w: Math.min(r.width, innerWidth - Math.max(0, r.left)), h: Math.min(r.height, innerHeight - Math.max(0, r.top)) };
    }, mark);
    const unhide = () => page.evaluate(() => {
      for (const o of document.querySelectorAll("[data-g99rd-hid]")) {
        if (o.dataset.g99rdHid === "-") o.style.removeProperty("visibility"); else o.style.visibility = o.dataset.g99rdHid;
        delete o.dataset.g99rdHid;
      }
      window.scrollTo(0, 0);
    }).catch(() => {});
    if (!box || box.w < 60 || box.h < 60) { await unhide(); return null; }
    const buf = await page.screenshot({ type: "jpeg", quality: 70, clip: { x: box.x, y: box.y, width: box.w, height: box.h } });
    await unhide();
    return await sharp()(buf).resize({ width: 900, height: 900, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer();
  } catch (_) { return null; }
}

// Settle the page after a resize: other pictures load for a phone layout
// (Elementor serves a mobile background), lazy ones only once scrolled to.
async function settle(page) {
  await page.evaluate(async () => {
    window.dispatchEvent(new Event("resize"));
    const step = Math.max(400, Math.floor(innerHeight * 0.8));
    for (let y = 0; y < document.body.scrollHeight; y += step) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); }
    window.scrollTo(0, 0);
    const imgs = [...document.images].filter((i) => !i.complete);
    await Promise.race([Promise.all(imgs.map((i) => new Promise((r) => { i.addEventListener("load", r, { once: true }); i.addEventListener("error", r, { once: true }); }))), new Promise((r) => setTimeout(r, 4000))]);
  }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
  await sleep(250);
}

// The AI's question for each picture that has text on it: a face hidden under
// the text, or a head cut off by the picture's edge as this screen shows it.
// "Text covers the main subject" was dropped (user, 2026-10-27: the three found on
// vibe-aesthetics - a heading over a seating area, "MORPHEUS8" over a neck,
// "LASER HAIR REMOVAL" over legs - all look fine).
function facePrompt(batch) {
  return [
    "You check parts of a medical spa's web pages. Each PICTURE below is one photo exactly as the page shows it on that screen, with the text, buttons or boxes the page places on top of it.",
    "For each picture answer:",
    `- "people": true if a person can be seen in the photo, else false.`,
    `- "faceCovered": true only if text, a button, a box or a logo sits on top of a person's eyes, nose or mouth, so part of the face is hidden. Text beside a face, or over hair, shoulders, the body, sky or an empty part of the photo, is false.`,
    `- "headCut": true only if a person's head or face is cut off by the edge of this picture as shown - the top of the head, the eyes or the chin outside the frame. A photo that is meant as a close-up of part of a face is false.`,
    `- "what": one short plain sentence a website editor understands, naming what is wrong, e.g. "The 'BOTOX' heading covers the woman's eyes" or "The woman's head is cut off at the top". "" when both are false.`,
    `Answer JSON only: {"results":[{"n":1,"people":true,"faceCovered":false,"headCut":false,"what":""}]}`,
    ...batch.map((b) => `PICTURE ${b.n}: on the page "${b.page}", seen on a ${b.device === "phone" ? "phone" : "computer"}.`),
  ].join("\n");
}
async function judgeFaces(cands, ai, parseJson, onProgress) {
  const out = new Map();
  for (let i = 0; i < cands.length; i += 4) {
    const batch = cands.slice(i, i + 4).map((c, k) => ({ ...c, n: k + 1 }));
    const parts = [{ text: facePrompt(batch) }, ...batch.map((b) => ({ inlineData: { mimeType: "image/jpeg", data: b.buf.toString("base64") } }))];
    let res = [];
    try { const d = parseJson(await ai(parts, { json: true, temperature: 0.1, maxOutputTokens: 2000, timeoutMs: 180000 })); res = d && Array.isArray(d.results) ? d.results : []; } catch (_) { /* unanswered: no verdict */ }
    for (const b of batch) {
      const v = res.find((x) => Number(x.n) === b.n);
      if (v) out.set(b.key, { people: !!v.people, faceCovered: v.faceCovered === true, headCut: v.headCut === true, what: String(v.what || "").slice(0, 200) });
    }
    if (onProgress) onProgress(Math.min(i + 4, cands.length), cands.length);
  }
  return out;
}

/**
 * runReadability({ pages: [{ url, label, kind }], ai, parseJson, concurrency, shots, faceLimit, onProgress, onVisionProgress })
 *   -> { devices, findings, faces, shots: [{ id, name, buf }], unread, pagesChecked, aiLooked, ms }
 */
const DEVICES = [{ device: "desktop", w: 1440, h: 900 }, { device: "tablet", w: 768, h: 1024, sizeOnly: true }, { device: "phone", w: 380, h: 844 }];
async function runReadability(opts) {
  const t0 = Date.now();
  const pages = opts.pages || [];
  const LIMIT = Math.max(1, Number(opts.concurrency || process.env.BROWSER_CONCURRENCY || 3));
  const SHOT_BUDGET = opts.shots == null ? 60 : opts.shots;
  const FACE_LIMIT = opts.faceLimit == null ? 80 : opts.faceLimit;
  const shots = [], unread = [], faceCands = new Map(), notLoaded = [];
  let checked = 0;

  // Where findings go: the run's own list, or - for the second look below - a
  // list of its own. One problem is one item, whatever devices and pages it shows
  // on: one Elementor element (its id) or, without one, the same words in the same place.
  const sinkOf = () => {
    const groups = new Map(), pairShot = new Map();
    const add = (type, sub, device, el, page, extra) => {
      const where = whereOf(el, page);
      const tpl = where.siteWide && /template/i.test(where.key) && !/^(header|footer|popup):/.test(where.key);
      const sig = el.id ? `${el.id}${tpl ? `|${el.text}` : ""}` : `${where.key}|${el.tag}|${el.text}`;
      const key = `${type}|${sub}|${sig}`;
      if (!groups.has(key)) groups.set(key, { type, sub, sig, el, where, devices: new Set(), pages: [], ...extra });
      const g = groups.get(key);
      g.devices.add(device);
      if (!g.pages.some((p) => p.url === page.url)) g.pages.push({ label: page.label, url: page.url, kind: page.kind });
      // The worst sighting is the one reported.
      if (extra.ratio != null && (g.ratio == null || extra.ratio < g.ratio)) Object.assign(g, extra);
      if (extra.level && extra.level < g.level) g.level = extra.level;
      return g;
    };
    // One screenshot per problem - and one per colour pair: the report lists a
    // colour pair once, however many elements use it.
    const pairOf = (g) => (g.type === "contrast" && g.sub === "plain" ? `${g.fgHex}|${g.bgHex}|${g.need}` : "");
    const take = async (g, page, mark, device) => {
      if (g.shot || !mark) return;
      const pair = pairOf(g);
      if (pair && pairShot.has(pair)) { g.shot = pairShot.get(pair); return; }
      if (shots.length >= SHOT_BUDGET) return;
      const buf = await shoot(page, mark);
      if (buf) { g.shot = `V${shots.length + 1}`; shots.push({ id: g.shot, name: `${g.shot}-${device}.jpg`, buf }); if (pair) pairShot.set(pair, g.shot); }
    };
    return { groups, add, take };
  };
  const main = sinkOf();

  async function onePage(pg, sink = main, mode = {}) {
    const { add, take } = sink;
    let opened = null;
    try {
      opened = await INSPECTOR.openPage(pg.url, "desktop", { block: true, noMedia: true, width: DEVICES[0].w, height: DEVICES[0].h });
      if (opened.status >= 400 && !INSPECTOR.isOwn404(pg, opened.status)) { if (!mode.recheck) unread.push({ ...pg, why: `HTTP ${opened.status}` }); return false; }
      const page = opened.page;
      await page.addStyleTag({ content: FINAL_STATE_CSS }).catch(() => {});
      let mark = 1;
      for (const D of DEVICES) {
        if (mode.recheck && D.sizeOnly) continue;
        if (D !== DEVICES[0]) { await page.setViewportSize({ width: D.w, height: D.h }); await settle(page); }
        await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
        await finishAnimations(page);
        const bg = D.sizeOnly ? { failed: [] } : await waitForBackgrounds(page);
        const failedBg = new Set(bg.failed);
        if (!D.sizeOnly) await sleep(200);
        let m = await page.evaluate(collectInPage, { mark, sizeOnly: !!D.sizeOnly });
        mark = m.mark;
        // Text too small to read: computers and tablets (phones: the Responsive check).
        if (D.device !== "phone" && !mode.recheck) for (const t of m.texts) {
          if (t.size < 12) await take(add("small", "under12", D.device, t, pg, { size: t.size, level: 2 }), page, t.mark, D.device);
          else if (t.size < 14 && t.long && t.inBody) await take(add("small", "body", D.device, t, pg, { size: t.size, level: 3 }), page, t.mark, D.device);
        }
        if (D.sizeOnly) continue;

        // Contrast, against what is really painted behind each word. The picture
        // must show the page as it was measured: a page still settling (pictures
        // arriving late on a phone layout, three pages loading at once) moved
        // btyco's footer 2026-10-13, and its cream text was compared with the white
        // section that took its place. So the positions are checked after the
        // screenshot; if anything moved, measure and shoot again (3 tries), and
        // text that still moves is not judged at all.
        let img = null, H = 0, moved = new Set();
        for (let attempt = 1; attempt <= 3; attempt++) {
          if (attempt > 1) { await sleep(1500); await finishAnimations(page); m = await page.evaluate(collectInPage, { mark, sizeOnly: false }); mark = m.mark; }
          H = Math.min(m.scrollH, MAX_SHOT_H);
          const style = await page.addStyleTag({ content: HIDE_TEXT_CSS });
          // Back at the top: a sticky header settles after the scrolling above.
          await page.evaluate(() => { window.scrollTo(0, 0); window.dispatchEvent(new Event("scroll")); }).catch(() => {});
          await sleep(300);
          let shot = null;
          try { shot = await page.screenshot({ type: "png", fullPage: true, clip: { x: 0, y: 0, width: m.vw, height: H } }); }
          finally { await style.evaluate((n) => n.remove()).catch(() => {}); }
          const raw = await sharp()(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
          img = { data: raw.data, width: raw.info.width, height: raw.info.height };
          moved = new Set(await page.evaluate((list) => list.filter(([k, y]) => {
            const e = document.querySelector(`[data-g99rd="${k}"]`);
            return e && Math.abs(e.getBoundingClientRect().top + window.scrollY - y) > 2;
          }).map(([k]) => k), m.texts.map((t) => [t.mark, t.box.y])).catch(() => []));
          if (!moved.size) break;
        }
        const videoHosts = new Set(m.hosts.filter((h) => h.kind === "video").map((h) => h.mark));
        const unloadedHosts = new Set(m.hosts.filter((h) => h.src && failedBg.has(h.src)).map((h) => h.mark));
        for (const h of m.hosts) if (unloadedHosts.has(h.mark) && h.texts && !mode.recheck) notLoaded.push({ page: pg, device: D.device, src: h.src });
        for (const t of m.texts) {
          if (moved.has(t.mark) || t.lines.every((l) => l.y >= H) || unloadedHosts.has(t.host)) continue;
          if (videoHosts.has(t.host)) {
            const h = m.hosts.find((x) => x.mark === t.host);
            add("video", "", D.device, h, pg, { level: 3, example: t.text });
            continue;
          }
          const v = judgeText(t, sampleText(img, t, m.fixedRects));
          if (v) await take(add("contrast", v.sub, D.device, t, pg, v), page, t.mark, D.device);
        }
        // Pictures that cannot be seen.
        if (!mode.recheck) for (const h of m.hosts) if (h.kind === "photo" && h.overlay >= 0.85 && h.page.w >= 120 && h.page.h >= 80) await take(add("picture", "overlay", D.device, h, pg, { overlay: h.overlay, level: 2 }), page, h.mark, D.device);
        if (!mode.recheck) for (const p of m.pictures) await take(add("picture", p.problem, D.device, p, pg, { src: p.src, size: p.size, opacity: p.opacity, by: p.by, level: 2 }), page, p.mark, D.device);
        // Pictures with text on them, for the AI: once per picture and device.
        if (!mode.recheck) for (const h of m.hosts) {
          if (h.kind !== "photo" || !h.texts || h.page.w < 200 || h.page.h < 120 || unloadedHosts.has(h.mark)) continue;
          const key = `${D.device}|${h.src || `${pg.url}#${h.id || h.mark}`}`;
          if (faceCands.has(key)) { const c = faceCands.get(key); if (!c.pages.some((p) => p.url === pg.url)) c.pages.push(pg); continue; }
          if (faceCands.size >= FACE_LIMIT) continue;
          // Claimed before the screenshot: another page running alongside may have the same picture.
          const cand = { key, device: D.device, page: pg.label, url: pg.url, el: h, where: whereOf(h, pg), pages: [pg], buf: null };
          faceCands.set(key, cand);
          cand.buf = await shootHost(page, h.mark);
          if (!cand.buf) faceCands.delete(key);
        }
      }
      if (!mode.recheck) checked++;
      return true;
    } catch (e) {
      if (!mode.recheck) unread.push({ ...pg, why: INSPECTOR.shortError(e) });
      return false;
    } finally {
      if (opened) await opened.ctx.close().catch(() => {});
      if (opts.onProgress && !mode.recheck) opts.onProgress(checked + unread.length, pages.length);
    }
  }

  const queue = pages.slice();
  await Promise.all(Array.from({ length: LIMIT }, async () => { while (queue.length) await onePage(queue.shift()); }));
  await INSPECTOR.retryUnread(unread, (pg) => onePage(pg));

  // A second look at text that measured as nearly its own background colour,
  // on a fresh load of that page alone: on a busy server a background still
  // arriving reads as "white on white". Kept only if the second look agrees -
  // with the second look's numbers and screenshot; a page that cannot be opened
  // again keeps the first look.
  const NEAR = 1.25;
  const suspects = [...main.groups.entries()].filter(([, g]) => g.type === "contrast" && g.ratio != null && g.ratio < NEAR);
  const again = new Map();   // page url -> that page's second-look groups (null: could not open)
  for (const [, g] of suspects) for (const p of g.pages) if (!again.has(p.url)) again.set(p.url, p);
  for (const [url, p] of again) {
    const sink = sinkOf();
    again.set(url, (await onePage(p, sink, { recheck: true })) ? sink.groups : null);
  }
  for (const [key, g] of suspects) {
    let fresh = null;
    g.pages = g.pages.filter((p) => {
      const second = again.get(p.url);
      if (!second) return true;
      const same = [...second.values()].find((x) => x.type === "contrast" && x.sig === g.sig);
      if (same && (!fresh || same.ratio < fresh.ratio)) fresh = same;
      return !!same;
    });
    if (!g.pages.length) { main.groups.delete(key); continue; }
    if (fresh) for (const k of ["sub", "level", "ratio", "worst", "need", "fgHex", "bgHex", "fix", "shot"]) if (fresh[k] !== undefined) g[k] = fresh[k];
  }

  // The AI looks at each picture that has text on it. A head the Images & Videos
  // check already reported as cut off is not listed here again.
  const cropped = new Set((opts.croppedAlready || []).map(fileKey).filter(Boolean));
  const faces = [];
  const cands = [...faceCands.values()];
  if (opts.ai && cands.length) {
    const verdicts = await judgeFaces(cands, opts.ai, opts.parseJson || JSON.parse, opts.onVisionProgress);
    for (const c of cands) {
      const v = verdicts.get(c.key);
      if (!v) continue;
      const kinds = [...(v.faceCovered ? ["face"] : []), ...(v.headCut && !cropped.has(fileKey(c.el && c.el.src)) ? ["head"] : [])];
      if (!kinds.length) continue;
      const id = `F${faces.length + 1}`;
      shots.push({ id, name: `${id}-${c.device}.jpg`, buf: c.buf });
      for (const kind of kinds) faces.push({ ...c, ...v, kind, shot: id, buf: undefined });
    }
  }
  const findings = [...main.groups.values()].map((g) => ({ ...g, devices: [...g.devices] }));
  return { devices: DEVICES.map((d) => ({ device: d.device, w: d.w, sizeOnly: !!d.sizeOnly })), findings, faces, shots, unread, notLoaded,
    rechecked: again.size, pagesChecked: checked, aiLooked: opts.ai ? cands.length : 0, aiSkipped: !opts.ai, ms: Date.now() - t0 };
}
// A picture file the same whatever size WordPress serves it at: "botox-300x200.webp" = "botox.webp".
function fileKey(src) {
  const name = String(src || "").split(/[?#]/)[0].split("/").pop().toLowerCase();
  return name.replace(/-\d+x\d+(?=\.[a-z0-9]+$)/, "").replace(/-scaled(?=\.[a-z0-9]+$)/, "");
}

// ---- the report's items --------------------------------------------------------------
const DEV_WORD = { phone: "phones", tablet: "tablets", desktop: "computers" };
const VIEW = { phone: "Mobile", tablet: "Tablet", desktop: "Desktop" };
const ORDER = { desktop: 0, tablet: 1, phone: 2 };
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
// Plain words, no Elementor ids (user, 2026-10-27): 'the "Book Now" button'.
const elText = (el) => PLAIN.plainElement(el);
// Must fix / Should fix / Needs verification items, each with where, what was
// measured, the screenshot and what to do - the shape the other QA reports use.
function itemsOf(r) {
  const items = [];
  // Text on a plain background: one item per colour pair. The same two colours
  // across a site are one decision - usually a global colour - not 14 edits
  // (btyco 2026-10-13: 46 items were 8 colour pairs).
  const pairs = new Map(), rest = [];
  for (const g of r.findings || []) {
    if (!(g.type === "contrast" && g.sub === "plain")) { rest.push(g); continue; }
    const k = `${g.fgHex}|${g.bgHex}|${g.need}`;
    if (!pairs.has(k)) pairs.set(k, []);
    pairs.get(k).push(g);
  }
  for (const list of pairs.values()) {
    const g = list.slice().sort((a, b) => a.ratio - b.ratio)[0];
    const devs = [...new Set(list.flatMap((x) => x.devices))].sort((a, b) => ORDER[a] - ORDER[b]);
    const on = devs.map((d) => DEV_WORD[d]).join(" and "), view = devs.map((d) => VIEW[d]).join(" and ");
    // Every place it shows: shared parts (header, footer, template) once, then pages.
    const at = [], seenAt = new Set();
    for (const x of list) {
      if (x.where.siteWide) { if (!seenAt.has(x.where.key)) { seenAt.add(x.where.key); at.push({ label: x.where.label, url: "", siteWide: true, pages: x.pages.length, example: x.pages[0] }); } continue; }
      for (const p of x.pages) if (!seenAt.has(p.url)) { seenAt.add(p.url); at.push(p); }
    }
    const MAX = 10;
    const shown = at.length > MAX ? [...at.slice(0, MAX), { label: `and ${at.length - MAX} more`, url: "", heading: true }] : at;
    const els = list.slice(0, 8).map((x) => elText(x.el));
    items.push({ level: Math.min(...list.map((x) => x.level || 2)), area: "contrast", at: shown, seenAt: on,
      shot: (list.find((x) => x.shot) || {}).shot,
      element: `${els.join("; ")}${list.length > 8 ? `; and ${list.length - 8} more` : ""}`,
      name: `Text ${g.fgHex} on ${g.bgHex} is hard to read: contrast ${g.ratio}:1 (needs ${g.need}:1)${list.length > 1 ? ` - ${plural(list.length, "element")}` : ""}`,
      measured: `Text ${g.fgHex} on background ${g.bgHex} - contrast ${g.ratio}:1; the minimum for ${g.need === 3 ? "large" : "normal"} text is ${g.need}:1 (WCAG 2.2).`,
      action: `Change the text colour to ${g.fix} - the nearest shade of it that reaches ${g.need}:1 on ${g.bgHex} - or change the background. If ${g.fgHex} is one of the site's global colours (Elementor > Site Settings > Global Colors), decide it there once; otherwise in each element's Style > Text Color, in Elementor's ${view} view.` });
  }
  for (const g of rest) {
    const devs = g.devices.slice().sort((a, b) => ORDER[a] - ORDER[b]);
    const on = devs.map((d) => DEV_WORD[d]).join(" and ");
    const view = devs.map((d) => VIEW[d]).join(" and ");
    const tpl = g.where.siteWide && /template/i.test(g.where.label);
    const at = tpl && g.pages.length <= 10 ? [{ label: `${g.where.label}, on ${plural(g.pages.length, "page")}:`, url: "", heading: true }, ...g.pages]
      : g.where.siteWide ? [{ label: g.where.label, url: "", siteWide: true, pages: g.pages.length, example: g.pages[0] }] : g.pages;
    const base = { at, seenAt: on, shot: g.shot, element: elText(g.el), level: g.level || 2 };
    if (g.type === "contrast") items.push({ ...base, area: "contrast-picture",
      name: `Text over a ${g.sub === "photo" ? "picture" : "gradient or pattern"} is hard to read (contrast ${g.ratio}:1${g.worst != null && g.worst < g.ratio ? `, ${g.worst}:1 on its worst part` : ""})`,
      measured: `Text ${g.fgHex} over a ${g.sub === "photo" ? "picture" : "background"} that is mostly ${g.bgHex}: contrast ${g.ratio}:1 for most of the text, ${g.worst}:1 where it is lowest (aim for ${g.need}:1).`,
      action: `In Elementor's ${view} view, add or darken the section's Background Overlay, give the text a shadow (Style > Text Shadow), or move the text off the ${/^#[0-7]/.test(g.bgHex) ? "dark" : "bright"} part of the ${g.sub === "photo" ? "picture" : "background"}.` });
    else if (g.type === "video") items.push({ ...base, area: "video", level: 3, element: `${elText(g.el)}${g.example ? `; text on it: "${g.example}"` : ""}`,
      name: "Text on a background video: the video was not played, so check by hand that the text can be read",
      action: "Play the page and check the text stays readable over every part of the video; if not, add a Background Overlay." });
    else if (g.type === "small" && g.sub === "under12") items.push({ ...base, area: "small", name: `Text smaller than 12 px on ${on} (${g.size} px)`,
      action: `Set this text to at least 12 px - 14 px or more for reading text - in Elementor's ${view} view (Style > Typography > Size).` });
    else if (g.type === "small") items.push({ ...base, area: "small", name: `Reading text under 14 px on ${on} (${g.size} px)`,
      action: `Confirm this is meant to be small print; if it is text people read, set it to 14 px or more in Elementor's ${view} view.` });
    else if (g.type === "picture") {
      const P = {
        overlay: [`Picture almost hidden by a ${Math.round((g.overlay || 0) * 100)}% overlay`, `Lower the Background Overlay opacity in Elementor's ${view} view (Style > Background Overlay > Opacity) so the picture can be seen.`],
        covered: [`Picture covered by another element${g.by && g.by.text ? ` ("${g.by.text.slice(0, 40)}")` : ""}`, `Move or resize the element on top of it in Elementor's ${view} view so the picture can be seen.`],
        collapsed: [`Picture shrunk to nothing (${g.size || "0 x 0"} px)`, `Give the picture a width and height in Elementor's ${view} view (Style > Width / Height).`],
        faded: [`Picture faded out (opacity ${g.opacity}%)`, `Set the picture's opacity back to 100% in Elementor's ${view} view (Style > Opacity), unless it is meant to be faint.`],
        lazy: ["Picture never appears: it still shows its lazy-load placeholder after the page was scrolled", "Check the picture's link, or turn off lazy loading for it (the image optimisation plugin's settings)."],
      }[g.sub] || [`Picture cannot be seen (${g.sub})`, "Check the picture in Elementor."];
      items.push({ ...base, area: "picture", name: P[0], action: P[1], element: `${elText(g.el)}${g.src ? ` - ${String(g.src).split("/").pop().slice(0, 80)}` : ""}` });
    }
  }
  for (const f of r.faces || []) items.push({
    level: 2, area: f.kind === "head" ? "head" : "face", shot: f.shot, seenAt: DEV_WORD[f.device],
    at: f.where.siteWide ? [{ label: f.where.label, url: "", siteWide: true, pages: f.pages.length, example: f.pages[0] }] : f.pages.slice(0, 10),
    name: f.kind === "head" ? `A person's head is cut off at the edge of the picture (${DEV_WORD[f.device]})` : `Text covers a person's face (${DEV_WORD[f.device]})`,
    element: f.what || "",
    action: f.kind === "head"
      ? `In Elementor's ${VIEW[f.device]} view, change the picture's focus point (Background > Position, or the image's Object Position) or its height, so the whole head shows.`
      : `In Elementor's ${VIEW[f.device]} view, move the text or button, or change the picture's focus point (Background > Position, or the image's Object Position), so the face is clear.` });
  return items.sort((a, b) => a.level - b.level);
}

module.exports = { runReadability, itemsOf, fileKey, collectInPage, sampleText, judgeText, fixColour, contrast, luminance, hex, HIDE_TEXT_CSS, DEVICES };
