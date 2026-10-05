"use strict";
/**
 * Site Inspector: open a real page in a real browser and read what a visitor gets.
 *
 * The after-deploy check used to photograph a page and ask a vision model to read
 * the photo (lib/ted/visual.js). That was the weak link in October 2026: the model
 * mistook the Breadcrumbs template's page title for a heading the edit had removed
 * (TED 86122), could not open an accordion, a tab or a pop-up, saw desktop only and
 * stopped photographing after ~9,600 px. Pre-release had the opposite gap: it read
 * raw HTML with fetch, so anything built by JavaScript was invisible.
 *
 * Here the verdict material is the rendered DOM itself, at desktop, tablet and
 * mobile: every element's text, its Elementor id and widget, which Elementor
 * document owns it (the page, or the header/footer/a pop-up/a shared template),
 * whether it is visible, where it sits, its key computed styles, links and images
 * (and whether each image actually loaded), plus failed requests and console
 * errors. Content that is in the page but folded away - a collapsed accordion, an
 * inactive tab, a pop-up, a slider's other slides - is read and labelled as such
 * rather than missed.
 *
 * It only looks. Nothing is clicked that could change the site, nothing is
 * submitted, and every change to a site still goes through Git.
 */

const VIEWPORTS = {
  desktop: { width: 1280, height: 900 },
  tablet: { width: 768, height: 1024, isMobile: true, hasTouch: true,
    userAgent: "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" },
  mobile: { width: 390, height: 844, isMobile: true, hasTouch: true,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" },
};
const DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 G99SiteInspector/1.0";
const NAV_TIMEOUT = Number(process.env.BROWSER_NAV_TIMEOUT_MS || 45000);
// Analytics and chat bubbles: they slow a page down, never carry the site's own
// content, and a chat bubble can sit on top of the very button being checked.
const BLOCK = /googletagmanager\.com|google-analytics\.com|doubleclick\.net|connect\.facebook\.net|hotjar\.com|clarity\.ms|sleeknote\.com|tawk\.to|intercom(cdn)?\.io|widget\.trustpilot|static\.zdassets/i;
// Nothing may be caught mid-fade: Elementor's entrance animations start hidden
// (.elementor-invisible) and only show once scrolled past and animated in.
const STILL_CSS = "*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important;scroll-behavior:auto!important}"
  + ".elementor-invisible{visibility:visible!important;opacity:1!important}";

// ---- one browser per process ----------------------------------------------------
let _browser = null, _launching = null;
async function browser() {
  if (_browser && _browser.isConnected()) return _browser;
  if (!_launching) {
    const { chromium } = require("playwright");
    _launching = chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage"] })
      .then((b) => { _browser = b; b.on("disconnected", () => { if (_browser === b) _browser = null; }); return b; })
      .finally(() => { _launching = null; });
  }
  return _launching;
}
async function closeBrowser() {
  const b = _browser; _browser = null;
  if (b && b.isConnected()) await b.close().catch(() => {});
}
/** Whether a browser can run here at all (Playwright installed, Chromium present). */
function available() {
  try { const { chromium } = require("playwright"); return require("fs").existsSync(chromium.executablePath()); }
  catch (_) { return false; }
}

// A page is a few hundred MB of browser: only so many at once on a shared server.
const LIMIT = Math.max(1, Number(process.env.BROWSER_CONCURRENCY || 3));
let _active = 0;
const _queue = [];
async function slot(fn) {
  if (_active >= LIMIT) await new Promise((r) => _queue.push(r));
  _active++;
  try { return await fn(); }
  finally { _active--; const next = _queue.shift(); if (next) next(); }
}

const bust = (url) => url + (url.includes("?") ? "&" : "?") + "g99check=" + Date.now();

// ---- open a page ------------------------------------------------------------------
// Navigation, settled: network quiet, fonts in, every lazy image scrolled into
// view and decoded, animations stilled. Two retries on a failed navigation (not on
// an HTTP error: a 404 is an answer).
async function openPage(url, viewport, opts = {}) {
  const vp = VIEWPORTS[viewport] || VIEWPORTS.desktop;
  const b = await browser();
  const ctx = await b.newContext({
    viewport: { width: vp.width, height: vp.height }, isMobile: !!vp.isMobile, hasTouch: !!vp.hasTouch,
    userAgent: vp.userAgent || DESKTOP_UA, reducedMotion: "reduce", ignoreHTTPSErrors: true,
  });
  const net = { failed: [], console: [] };
  if (opts.block !== false) await ctx.route(BLOCK, (route) => route.abort()).catch(() => {});
  // Light: reading the page's words and markup only (pre-release). Pictures, video
  // and fonts are not downloaded - their tags and addresses are still in the page.
  if (opts.lite) await ctx.route("**/*", (route) => (/^(image|media|font)$/.test(route.request().resourceType()) ? route.abort() : route.continue())).catch(() => {});
  const page = await ctx.newPage();
  page.on("response", (r) => {
    const type = r.request().resourceType();
    if (r.status() >= 400 && /^(image|stylesheet|script|font|media)$/.test(type)) net.failed.push({ url: r.url(), status: r.status(), type });
  });
  page.on("requestfailed", (rq) => {
    const err = (rq.failure() || {}).errorText || "failed";
    if (/ERR_ABORTED|ERR_BLOCKED|ERR_FAILED/i.test(err) && (BLOCK.test(rq.url()) || opts.lite)) return;   // ours
    if (/^(image|stylesheet|script|font|media)$/.test(rq.resourceType())) net.failed.push({ url: rq.url(), status: 0, type: rq.resourceType(), error: err });
  });
  page.on("console", (m) => { if (m.type() === "error") net.console.push(m.text().slice(0, 300)); });
  page.on("pageerror", (e) => net.console.push(String(e.message || e).slice(0, 300)));

  let response = null, lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      // Light reads wait for the page's own load, not for every third-party script to go quiet.
      response = await page.goto(opts.noBust ? url : bust(url), { waitUntil: opts.lite ? "load" : "networkidle", timeout: opts.lite ? Math.min(NAV_TIMEOUT, 30000) : NAV_TIMEOUT });
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
      // A page that never goes network-quiet (a live chat, a ticker) has still loaded.
      if (/Timeout/i.test(String(e.message)) && page.url() !== "about:blank") { lastErr = null; break; }
      if (attempt < 3) await page.waitForTimeout(1500 * attempt);
    }
  }
  if (lastErr) { await ctx.close().catch(() => {}); throw lastErr; }
  await page.addStyleTag({ content: STILL_CSS }).catch(() => {});
  await page.evaluate(async (lite) => {
    try { if (!lite) await document.fonts.ready; } catch (_) { /* no fonts API */ }
    const step = Math.max(400, Math.floor(window.innerHeight * 0.8));
    for (let y = 0; y < document.body.scrollHeight; y += step) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, lite ? 20 : 90)); }
    window.scrollTo(0, 0);
    // Folded content stays where it is, but <details> is opened so its text has
    // a size and a position like everything else (opening one changes nothing on the site).
    document.querySelectorAll("details:not([open])").forEach((d) => { d.setAttribute("open", ""); d.dataset.g99Opened = "1"; });
    if (lite) return;
    const imgs = [...document.images].filter((i) => !i.complete);
    await Promise.race([Promise.all(imgs.map((i) => new Promise((r) => { i.addEventListener("load", r, { once: true }); i.addEventListener("error", r, { once: true }); }))),
      new Promise((r) => setTimeout(r, 6000))]);
  }, !!opts.lite).catch(() => {});
  await page.waitForTimeout(300);
  return { page, ctx, net, status: response ? response.status() : 0, finalUrl: page.url() };
}

// ---- read a page --------------------------------------------------------------------
// Runs inside the page. One record per element that holds words, a link, an image
// or is an Elementor element; enough to answer "is X there, where, and does it look
// as asked" without a picture.
function readInPage() {
  const css = (el) => getComputedStyle(el);
  const visible = (el) => {
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const docOf = (el) => {
    const d = el.closest("[data-elementor-type]");
    return d ? { type: d.getAttribute("data-elementor-type"), id: d.getAttribute("data-elementor-id") || "" } : null;
  };
  // Where folded content lives, so "present but collapsed" is not "missing".
  const fold = (el) => {
    if (el.closest("[data-elementor-type=popup]")) return "popup";
    if (el.closest(".swiper-slide, .slick-slide, .elementor-slide")) return "slider";
    if (el.closest("details, .elementor-tab-content, .elementor-toggle-item, .e-n-accordion-item, .elementor-accordion-item")) return "accordion";
    if (el.closest("[role=tabpanel], .e-n-tabs-content, .elementor-tabs-content-wrapper")) return "tabs";
    return "";
  };
  const chain = (el) => { const ids = []; for (let e = el; e; e = e.parentElement) { const id = e.getAttribute && e.getAttribute("data-id"); if (id) ids.push(id); } return ids; };
  const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  const TEXTY = /^(H[1-6]|P|LI|A|BUTTON|LABEL|TD|TH|FIGCAPTION|BLOCKQUOTE|SUMMARY|DT|DD)$/;
  const out = [];
  let i = 0;
  const scrollY = window.scrollY;
  for (const el of document.body.querySelectorAll("*")) {
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SVG|PATH|IFRAME|META|LINK)$/i.test(el.tagName)) continue;
    const isWidget = el.hasAttribute("data-element_type") && el.hasAttribute("data-id");
    const isImg = el.tagName === "IMG";
    const isHeading = el.classList.contains("elementor-heading-title");
    if (!isWidget && !isImg && !isHeading && !TEXTY.test(el.tagName) && !(ownText(el) && /^(SPAN|DIV|STRONG|EM|B|I|SMALL)$/.test(el.tagName))) continue;
    const s = css(el);
    const r = el.getBoundingClientRect();
    const rec = {
      i: i++, tag: el.tagName.toLowerCase(),
      id: (el.closest("[data-id]") || {}).getAttribute ? el.closest("[data-id]").getAttribute("data-id") : "",
      ids: chain(el),
      widget: ((el.closest("[data-widget_type]") || { getAttribute: () => "" }).getAttribute("data-widget_type") || "").replace(/\.default$/, ""),
      kind: isWidget ? (el.getAttribute("data-element_type") || "") : "",
      doc: docOf(el), fold: fold(el), visible: visible(el),
      box: { x: Math.round(r.left), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) },
      style: { color: s.color, background: s.backgroundColor, fontSize: s.fontSize, fontWeight: s.fontWeight, fontFamily: s.fontFamily.split(",")[0].replace(/["']/g, "").trim(),
        textAlign: s.textAlign, display: s.display },
    };
    if (!isWidget || ownText(el)) {
      const t = (rec.visible ? el.innerText : el.textContent) || "";
      rec.text = t.replace(/\s+/g, " ").trim().slice(0, 2000);
    }
    if (el.tagName === "A") { rec.href = el.href || ""; rec.target = el.getAttribute("target") || ""; }
    if (isImg) rec.img = { src: el.getAttribute("src") || "", current: el.currentSrc || el.src || "", w: el.naturalWidth, h: el.naturalHeight, loaded: el.complete && el.naturalWidth > 0, alt: el.getAttribute("alt") || "" };
    if (isWidget) {
      const bg = s.backgroundImage && s.backgroundImage !== "none" ? (s.backgroundImage.match(/url\(["']?([^"')]+)/) || [])[1] : "";
      if (bg) rec.bg = bg;
    }
    out.push(rec);
  }
  const docs = [...document.querySelectorAll("[data-elementor-type]")].map((d) => ({ type: d.getAttribute("data-elementor-type"), id: d.getAttribute("data-elementor-id") || "" }));
  const bodyClass = document.body.className || "";
  const postId = (bodyClass.match(/\b(?:page-id|postid)-(\d+)/) || [])[1] || "";
  return { title: document.title, height: document.documentElement.scrollHeight, docs, postId, elements: out };
}

/**
 * snapshot(url, { viewports, screenshot }) -> {
 *   url, status, finalUrl, error?,
 *   views: { desktop|tablet|mobile: { title, height, docs, postId, elements, failed, console, shot? } }
 * }
 */
async function snapshot(url, opts = {}) {
  const viewports = opts.viewports || ["desktop", "tablet", "mobile"];
  const out = { url, at: new Date().toISOString(), views: {} };
  // The viewports load side by side (each in its own slot).
  await Promise.all(viewports.map((vp) =>
    slot(async () => {
      let opened = null;
      try {
        opened = await openPage(url, vp, opts);
        const read = await opened.page.evaluate(readInPage);
        const view = { ...read, failed: opened.net.failed, console: opened.net.console };
        if (opts.screenshot && vp === "desktop") view.shot = await opened.page.screenshot({ type: "jpeg", quality: 70 }).catch(() => null);
        out.views[vp] = view;
        out.status = out.status || opened.status;
        out.finalUrl = out.finalUrl || opened.finalUrl;
      } catch (e) {
        out.views[vp] = { error: String(e.message || e).slice(0, 200), elements: [] };
        out.error = out.error || out.views[vp].error;
      } finally { if (opened) await opened.ctx.close().catch(() => {}); }
    })));
  return out;
}

/** The page's HTML after its JavaScript ran (pre-release reads this instead of the raw source). */
async function renderedHtml(url, opts = {}) {
  return slot(async () => {
    let opened = null;
    try {
      opened = await openPage(url, opts.viewport || "desktop", opts);
      const html = await opened.page.content();
      return { status: opened.status, html, failed: opened.net.failed, console: opened.net.console, finalUrl: opened.finalUrl };
    } catch (e) {
      return { status: 0, html: null, error: String(e.message || e).slice(0, 200) };
    } finally { if (opened) await opened.ctx.close().catch(() => {}); }
  });
}

module.exports = { snapshot, renderedHtml, openPage, closeBrowser, available, VIEWPORTS };
