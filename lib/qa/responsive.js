// Onboarding QA - Responsive: every page, at every screen width that matters,
// measured in a real browser.
//
// The QA skill asks for desktop, tablet and phone on the complete site, never a
// sample, plus the team's own Basecamp QA items: "check for smaller resolution
// screen", "check for false breaking point", "the header should be sticky", and
// "all the tabs, social links, email, number, Book now working the same as the
// desktop view on hamburger devices".
//
// So each page is opened once (lib/browser/inspector openPage: network quiet,
// fonts in, lazy images loaded, animations stilled) and the window is then
// resized through a list of widths built from the site's own Elementor
// breakpoints - phone sizes down to 320 px, and one pixel either side of each
// breakpoint, which is where a layout breaks. At each width the page itself is
// measured; nothing is judged from a picture:
//   - the page scrolls sideways, and the elements that push it out;
//   - words cut off at the screen edge, or by the box they sit in;
//   - words sitting on top of other words;
//   - on phones: text under 12 px, and links/buttons under 24 x 24 px (WCAG 2.2);
//   - the header stays on screen while scrolling down;
//   - headings shown on a computer but missing on a phone.
// Once per header design, the phone menu is opened (one tap on the menu button,
// in a real phone browser) and its links compared with the computer's menu.
//
// It only looks: nothing is typed or submitted, and the one click is the menu
// button. A screenshot with the problem outlined is kept for the first sighting
// of each problem, to attach to the TED subtask.
"use strict";

const INSPECTOR = require("../browser/inspector");

// ---- widths --------------------------------------------------------------------------
// bp: Elementor's { mobile, tablet } (largest phone / tablet width). Each width is
// labelled with the layout the site serves at it.
function widthsFor(bp) {
  const m = (bp && bp.mobile) || 767, t = Math.max((bp && bp.tablet) || 1024, m + 1);
  const device = (w) => (w <= m ? "phone" : w <= t ? "tablet" : "desktop");
  // Five sizes (user, 2026-10-06): two phones, a tablet, a laptop, a desktop.
  // Each is labelled with the layout the site serves at that width - btyco's
  // tablet layout runs to 1320 px, so its 1320 laptop gets the tablet layout.
  const list = [380, 440, 768, 1320, 1440];
  return list.sort((a, b) => b - a).map((w) => ({ w, device: device(w) }));
}

// ---- in the page ---------------------------------------------------------------------
// Runs inside the page at one width. Every element it reports is tagged
// data-g99qa="<n>" so a screenshot can find it again.
function measureInPage(arg) {
  const html = document.documentElement, body = document.body;
  const vw = html.clientWidth;
  const phone = arg.device === "phone";
  let mark = arg.mark;
  const css = (el) => getComputedStyle(el);
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const tagEl = (el) => { if (!el.dataset.g99qa) el.dataset.g99qa = String(mark++); return el.dataset.g99qa; };
  const describe = (el) => {
    const d = el.closest("[data-elementor-type]"), w = el.closest("[data-widget_type]"), idEl = el.closest("[data-id]");
    const r = el.getBoundingClientRect();
    return {
      mark: tagEl(el), tag: el.tagName.toLowerCase(),
      text: String(el.innerText || el.getAttribute("aria-label") || el.getAttribute("alt") || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 80),
      id: idEl ? idEl.getAttribute("data-id") : "", widget: w ? String(w.getAttribute("data-widget_type") || "").replace(/\.default$/, "") : "",
      doc: d ? { type: d.getAttribute("data-elementor-type") || "", id: d.getAttribute("data-elementor-id") || "" } : null,
      box: { x: Math.round(r.left), y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height) },
    };
  };
  const inFixed = (el) => { for (let a = el; a && a !== body; a = a.parentElement) if (css(a).position === "fixed") return true; return false; };
  // A box that hides what spills out of it. For words, that can be the element
  // holding them (a title cut with "..."); for an element, only its ancestors.
  const clipBox = (el, self) => {
    for (let a = self ? el : el.parentElement; a && a !== body && a !== html; a = a.parentElement) {
      const s = css(a);
      if (/hidden|clip|auto|scroll/.test(s.overflowX + " " + s.overflowY)) return a;
    }
    return null;
  };
  // Sliders and carousels show a slice of the next slide on purpose; ellipsis and
  // line-clamp cut text on purpose.
  const meantToCut = (el, box) => !!(el.closest(".swiper, .swiper-container, .slick-list, .elementor-slides-wrapper, .e-n-carousel, marquee")
    || (box && (css(box).textOverflow === "ellipsis" || css(box).webkitLineClamp !== "none"))
    || css(el).textOverflow === "ellipsis" || (css(el).webkitLineClamp && css(el).webkitLineClamp !== "none"));
  const hidX = (el) => /hidden|clip/.test(css(el).overflowX);

  const out = { vw, docWidth: html.scrollWidth, sideScroll: html.scrollWidth > vw + 1 && !hidX(html) && !hidX(body),
    offenders: [], cut: [], overlaps: [], smallText: [], smallTargets: [], headings: [] };

  // Sideways scroll: which element makes the page too wide? Found by taking things
  // away, not by geometry - an overflow:hidden box does not clip an absolutely
  // positioned child placed from further up, so "past the edge and not clipped"
  // missed the real culprit on half of btyco's pages. Hide a block, see whether
  // the page stops being too wide, step down into that block, repeat; restore all.
  if (out.sideScroll) {
    const SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|BR|LINK|META)$/i;
    const saved = [];
    // Shrunk to nothing with a transform, not removed: removing a card lets the
    // others reflow and the real culprit move (btyco's Treatments grid blamed its
    // "LASER" heading for the SkinPen card's title). A transform moves nothing else.
    // Inline elements ignore transforms; they are removed instead.
    const hide = (el) => {
      saved.push([el, el.getAttribute("style")]);
      if (getComputedStyle(el).display === "inline") el.style.setProperty("display", "none", "important");
      else { el.style.setProperty("transform", "scale(0)", "important"); el.style.setProperty("transform-origin", "0 0", "important"); }
    };
    const restore = (n) => { while (saved.length > n) { const [el, st] = saved.pop(); if (st === null) el.removeAttribute("style"); else el.setAttribute("style", st); } };
    const tooWide = () => html.scrollWidth > vw + 1;
    let tests = 0;
    let base = html.scrollWidth;
    const fixes = (el) => { tests++; const n = saved.length; hide(el); const ok = !tooWide() || html.scrollWidth < base - 1; restore(n); return ok; };
    const found = [];
    for (let round = 0; round < 3 && tooWide() && tests < 400; round++) {
      base = html.scrollWidth;
      let level = [...body.children], hit = null;
      for (let depth = 0; depth < 25 && tests < 400; depth++) {
        // The "Skip to content" link is hidden off-screen on purpose (screen readers).
        const next = level.find((el) => !SKIP.test(el.tagName) && !/skip-link|screen-reader/i.test(typeof el.className === "string" ? el.className : "") && fixes(el));
        if (!next) break;
        hit = next;
        level = [...next.children];
      }
      if (!hit) break;
      found.push(hit);
      hide(hit);              // look for a second culprit with this one gone
    }
    restore(0);
    // What the visitor sees go past the edge: the words themselves ("MICRONEEDLING"
    // on btyco's SkinPen card), or - when no word does - a box set wider than the
    // screen with negative side margins (btyco's "YOUR GLOW, OUR PASSION" strip, -16 px).
    const sticking = (el) => {
      const words = [];
      const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const rg = document.createRange();
      for (let n = tw.nextNode(); n && words.length < 4; n = tw.nextNode()) {
        rg.selectNodeContents(n);
        if (![...rg.getClientRects()].some((r) => r.right > vw + 1 || r.left < -1)) continue;
        const s = n.textContent;
        for (const m of s.matchAll(/\S+/g)) {
          rg.setStart(n, m.index); rg.setEnd(n, m.index + m[0].length);
          const r = rg.getBoundingClientRect();
          if (r.width > 0 && (r.right > vw + 1 || r.left < -1) && !words.includes(m[0])) words.push(m[0]);
          if (words.length >= 4) break;
        }
      }
      return words.join(" ");
    };
    out.offenders = found.map((el) => {
      const s = css(el), r = el.getBoundingClientRect();
      const neg = Math.round(Math.max(-parseFloat(s.marginLeft) || 0, -parseFloat(s.marginRight) || 0, 0));
      return { ...describe(el), right: Math.round(r.right), left: Math.round(r.left), words: sticking(el), negMargin: neg, boxW: el.matches(".e-con, .e-con-inner, .elementor-section, .elementor-container, .elementor-column, [data-element_type=container], [data-element_type=section], [data-element_type=column]") ? Math.round(r.width) : 0 };
    });
  }

  // A ticker / marquee: a moving strip that runs off the screen on purpose (the
  // "MEDICAL CLINIC IN RALEIGH" strip on btyco.gogroth.com). Its text is not cut.
  const moving = (el) => {
    for (let a = el, i = 0; a && a !== body && i < 8; a = a.parentElement, i++) {
      const s = css(a);
      if (s.animationName && s.animationName !== "none") return true;
      if (/marquee|ticker|e-con-marquee|elementor-marquee/i.test(typeof a.className === "string" ? a.className : "")) return true;
      if (a.scrollWidth > vw * 1.6 && a.getBoundingClientRect().width > vw * 1.6) return true;
    }
    return false;
  };

  // Words, as the browser laid them out: one box per LINE. A link that wraps over
  // two lines has one box per line - its overall box would cover words that only
  // sit beside it ("Privacy Policy | Terms & Conditions" in btyco's footer).
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.textContent.trim().length > 1 ? 1 : 2) });
  const runs = [];
  const range = document.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION|TEXTAREA)$/i.test(el.tagName) || !visible(el)) continue;
    range.selectNodeContents(n);
    const lines = [...range.getClientRects()].filter((r) => r.width >= 1 && r.height >= 1).map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }));
    if (lines.length) runs.push({ el, lines });
  }

  // Words past their widget's edge are only a problem a visitor can see when they
  // land on the next item, sit under the floating buttons (Book / Chat / Reviews,
  // a 48 px column 5 px from the right edge; words more than 50 px from the edge
  // are clear of them), or are centred text - the spill pushes
  // the line off-centre. Left-aligned words spilling into empty space look fine:
  // the user checked btyco's "FREQUENTLY ASKED QUESTIONS", "KELLY - FOUNDER/OWNER"
  // and HydraFacial card titles by eye (2026-10-07) and all of them were false alarms.
  // Measured on btyco (2026-10-07): buttons at vw-53..vw-5. VISIA / "A MORE COMPREHENSIVE
  // APPROACH" ended 58-61 px from the edge, inside their card, clear of the buttons - fine;
  // "COMPREHENSIVE" on Full-Face at 768 ended 46 px from it, under the buttons.
  const FLOAT_ZONE = 50;
  let widgetBoxes = null;
  const spillShows = (el, w, r, wr) => {
    const over = r.right > wr.right + 3 ? { left: wr.right, right: r.right } : { left: r.left, right: wr.left };
    if (!widgetBoxes) widgetBoxes = [...body.querySelectorAll("[data-widget_type]")].filter(visible).map((o) => ({ o, b: o.getBoundingClientRect() }));
    const onNext = widgetBoxes.some(({ o, b }) => o !== w && !o.contains(w) && !w.contains(o)
      && Math.min(b.right, over.right) - Math.max(b.left, over.left) > 2 && Math.min(b.bottom, r.bottom) - Math.max(b.top, r.top) > 2);
    if (onNext) return "next item";
    if (r.right > vw - FLOAT_ZONE) return "floating buttons";
    if (/center|right|end/.test(css(el).textAlign) && over.right - over.left >= 4) return "off-centre";
    return "";
  };

  // Cut off: a line of words that straddles the screen edge (when the page cannot
  // scroll to it) or the edge of the box that holds it.
  const cutSeen = new Set();
  for (const { el, lines } of runs) {
    if (cutSeen.has(el) || inFixed(el) || meantToCut(el, null) || moving(el)) continue;
    let why = "", how = "";
    const b = clipBox(el, true);
    const br = b && !meantToCut(el, b) ? b.getBoundingClientRect() : null;
    for (const r of lines) {
      if (!out.sideScroll && ((r.left < vw - 1 && r.right > vw + 2) || (r.left < -2 && r.right > 1))) { why = "screen edge"; break; }
      if (br && br.width > 1 && br.height > 1) {
        const sx = (r.left < br.right - 1 && r.right > br.right + 2) || (r.right > br.left + 1 && r.left < br.left - 2);
        const sy = (r.top < br.bottom - 1 && r.bottom > br.bottom + 2) || (r.bottom > br.top + 1 && r.top < br.top - 2);
        if (sx || sy) { why = "its box"; break; }
      }
      // Words that spill out of their own Elementor widget sideways: nothing clips
      // them, they run over the gap or the next card (btyco's Laser cards:
      // "RESURFACING", "REJUVENATION" under the neighbouring photo).
      const w = el.closest("[data-widget_type]");
      const wr = w && !el.closest(".swiper, .slick-list") ? w.getBoundingClientRect() : null;
      if (wr && wr.width > 20 && (r.right > wr.right + 3 || r.left < wr.left - 3) && r.right > wr.left && r.left < wr.right) {
        how = spillShows(el, w, r, wr);
        if (how) { why = "outside its box"; break; }
      }
    }
    if (why) { cutSeen.add(el); out.cut.push({ ...describe(el), why, ...(how ? { how } : {}) }); }
    if (out.cut.length >= 12) break;
  }

  // Words on top of other words: a line from one element over a line from
  // another, by more than a quarter of the smaller line.
  // Each line only as far as the box that clips it: a title cut with "..." has
  // hidden words that overlap nothing (btyco's previous / next post links).
  // And only as tall as its letters: a line's box includes the line spacing above
  // and below, so a big title with roomy lines "touched" the menu above it.
  const lineList = [];
  for (const x of runs) {
    if (x.el.closest("[data-elementor-type=popup]") || moving(x.el)) continue;
    const b = clipBox(x.el, true), br = b ? b.getBoundingClientRect() : null;
    const fs = parseFloat(css(x.el).fontSize) || 16;
    for (const r1 of x.lines) {
      const mid = (r1.top + r1.bottom) / 2, half = Math.min((r1.bottom - r1.top) / 2, fs * 0.55);
      const r0 = { left: r1.left, right: r1.right, top: mid - half, bottom: mid + half };
      const r = br ? { left: Math.max(r0.left, br.left), right: Math.min(r0.right, br.right), top: Math.max(r0.top, br.top), bottom: Math.min(r0.bottom, br.bottom) } : r0;
      if (r.right - r.left > 1 && r.bottom - r.top > 1) lineList.push({ el: x.el, r });
    }
  }
  lineList.sort((a, b) => a.r.top - b.r.top);
  const pairSeen = new Set();
  for (let i = 0; i < lineList.length && out.overlaps.length < 10; i++) {
    const A = lineList[i];
    for (let j = i + 1; j < lineList.length && lineList[j].r.top < A.r.bottom; j++) {
      const B = lineList[j];
      if (A.el === B.el || A.el.contains(B.el) || B.el.contains(A.el)) continue;
      const w = Math.min(A.r.right, B.r.right) - Math.max(A.r.left, B.r.left), h = Math.min(A.r.bottom, B.r.bottom) - Math.max(A.r.top, B.r.top);
      if (w <= 2 || h <= 2) continue;
      const small = Math.min((A.r.right - A.r.left) * (A.r.bottom - A.r.top), (B.r.right - B.r.left) * (B.r.bottom - B.r.top));
      if (small <= 0 || (w * h) / small < 0.25) continue;
      const key = [tagEl(A.el), tagEl(B.el)].sort().join("|");
      if (pairSeen.has(key)) continue;
      pairSeen.add(key);
      out.overlaps.push({ a: describe(A.el), b: describe(B.el) });
      if (out.overlaps.length >= 10) break;
    }
  }

  if (phone) {
    // Text under 12 px.
    const small = new Set();
    for (const { el } of runs) {
      if (small.has(el)) continue;
      const fs = parseFloat(css(el).fontSize);
      if (fs && fs < 12) { small.add(el); out.smallText.push({ ...describe(el), size: Math.round(fs * 10) / 10 }); }
      if (out.smallText.length >= 20) break;
    }
    // Links and buttons under 24 x 24 px, as WCAG 2.2 (2.5.8) counts them: a small
    // one still passes when a 24 px circle centred on it touches no other target
    // (and no other small one's circle); a link inside a sentence is exempt.
    const targets = [...body.querySelectorAll("a[href], button, input[type=submit], input[type=button], [role=button]")]
      .filter((el) => visible(el) && !inFixed(el)).map((el) => ({ el, r: el.getBoundingClientRect() }));
    const smallOnes = targets.filter(({ el, r }) => {
      if (r.width >= 24 && r.height >= 24) return false;
      const host = el.closest("p, li, td, figcaption, blockquote");
      return !(host && css(el).display === "inline" && (host.innerText || "").trim().length > (el.innerText || "").trim().length + 10);
    });
    const centre = (r) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });
    const distToRect = (p, r) => Math.hypot(Math.max(r.left - p.x, 0, p.x - r.right), Math.max(r.top - p.y, 0, p.y - r.bottom));
    for (const s of smallOnes) {
      const c = centre(s.r);
      const crowded = targets.some((t) => t.el !== s.el && !t.el.contains(s.el) && !s.el.contains(t.el) && distToRect(c, t.r) < 12)
        || smallOnes.some((o) => o.el !== s.el && Math.hypot(centre(o.r).x - c.x, centre(o.r).y - c.y) < 24);
      if (!crowded) continue;
      out.smallTargets.push({ ...describe(s.el), size: `${Math.round(s.r.width)} x ${Math.round(s.r.height)}` });
      if (out.smallTargets.length >= 20) break;
    }
  }

  // Headings in the page itself (not header, footer or pop-ups), with whether they show.
  for (const el of body.querySelectorAll("h1, h2, h3, h4, h5, h6, .elementor-heading-title")) {
    if (el.closest("[data-elementor-type=header], [data-elementor-type=footer], [data-elementor-type=popup], header, footer")) continue;
    const t = String(el.textContent || "").replace(/\s+/g, " ").trim();
    if (t.length < 3) continue;
    out.headings.push({ text: t.slice(0, 120), shown: visible(el), mark: tagEl(el) });
  }
  out.mark = mark;
  return out;
}

// Does the header stay on screen after scrolling down? (Runs in the page.)
async function stickyInPage() {
  const h = document.querySelector("[data-elementor-type=header]") || document.querySelector(".elementor-location-header") || document.querySelector("body > header, header");
  if (!h) return { found: false };
  const max = document.documentElement.scrollHeight - window.innerHeight;
  if (max < 700) return { found: true, short: true };
  window.scrollTo(0, Math.min(1400, max));
  window.dispatchEvent(new Event("scroll"));
  const parts = [h, ...h.querySelectorAll("[data-id]")];
  const shows = () => parts.some((el) => {
    const s = getComputedStyle(el), r = el.getBoundingClientRect();
    return r.height > 10 && r.width > 50 && r.bottom > 5 && r.top < 80 && s.visibility !== "hidden" && Number(s.opacity) > 0.1;
  });
  // Elementor's sticky script answers the scroll on its own time; with three pages
  // loading at once it took over 0.45 s, and 30 btyco pages were called "not sticky"
  // (2026-10-07). Look again for up to 2 s before saying the header scrolled away.
  let onScreen = false;
  for (let t = 0; t < 2000 && !onScreen; t += 250) { await new Promise((r) => setTimeout(r, 250)); onScreen = shows(); }
  window.scrollTo(0, 0);
  window.dispatchEvent(new Event("scroll"));
  await new Promise((r) => setTimeout(r, 150));
  return { found: true, sticky: onScreen, doc: h.getAttribute("data-elementor-id") || "" };
}

// The links a visitor can see now in the header, pop-ups and any menu: { text, href, kind }.
function menuLinksInPage(arg) {
  const visible = (el) => {
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < window.innerHeight * 3;
  };
  const scope = arg && arg.headerOnly
    ? [...document.querySelectorAll("[data-elementor-type=header], .elementor-location-header, body > header")]
    : [...document.querySelectorAll("[data-elementor-type=header], .elementor-location-header, body > header, [data-elementor-type=popup], nav, [role=dialog], .elementor-nav-menu--dropdown, .hfe-nav-menu, .menu-toggle + *")];
  const seen = new Set(), out = [];
  for (const root of scope) for (const a of root.querySelectorAll("a[href]")) {
    if (seen.has(a) || !visible(a)) continue;
    seen.add(a);
    const href = a.href || "";
    const text = String(a.innerText || a.getAttribute("aria-label") || a.getAttribute("title") || "").replace(/\s+/g, " ").trim();
    if (!text && !/^(tel|mailto):/i.test(href) && !/facebook|instagram|tiktok|youtube|twitter|x\.com|linkedin|pinterest|yelp/i.test(href)) continue;
    if (/^#|^javascript:|#elementor-action/i.test(a.getAttribute("href") || "")) continue;
    out.push({ text: text.slice(0, 60), href });
  }
  return out;
}

// Finds and tags the phone menu button. (Runs in the page.)
function findMenuButtonInPage() {
  const sel = [".elementor-menu-toggle", ".hfe-nav-menu__toggle", ".menu-toggle", "[aria-label*=menu i]", "[aria-controls*=menu i]",
    "a[href*='elementor-action'][href*='popup']", "button[aria-expanded]", ".e-n-menu-toggle", ".elementor-icon[href*='popup']"];
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 4 && r.height > 4 && s.visibility !== "hidden" && Number(s.opacity) > 0.1 && r.top < window.innerHeight; };
  const header = document.querySelector("[data-elementor-type=header], .elementor-location-header, body > header") || document.body;
  for (const s of sel) {
    const el = [...header.querySelectorAll(s)].find(visible) || null;
    if (el) { el.setAttribute("data-g99qa-menu", "1"); return { found: true, how: s }; }
  }
  return { found: false };
}

// ---- in Node -------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Where an element lives: the shared header/footer/pop-up/template once, or the page.
const SHARED = { header: "Header", footer: "Footer", popup: "Popup", "single-post": "Blog post template", single: "Post template", "single-page": "Page template", product: "Product template", archive: "Archive template", "loop-item": "Card template" };
function whereOf(el, page) {
  const d = el && el.doc;
  if (d && SHARED[d.type]) return { siteWide: true, label: d.type === "header" || d.type === "footer" ? SHARED[d.type] : `${SHARED[d.type]} ${d.id}`.trim(), key: `${d.type}:${d.id}` };
  return { siteWide: false, label: page.label, key: page.url };
}

// A screenshot of the problem, outlined in red - only when a visitor would see
// it there. Text on a slide that is not showing (btyco's hero slider) gets its
// slide brought in first; anything still hidden or covered gets no picture
// rather than a picture of something else. The picture is the part of the
// screen around the problem, not the whole screen.
async function shoot(page, mark) {
  try {
    const box = await page.evaluate(async (m) => {
      const el = document.querySelector(`[data-g99qa="${m}"]`);
      if (!el) return null;
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const slide = el.closest(".swiper-slide");
      const sw = slide && slide.closest(".swiper, .swiper-container");
      if (sw && sw.swiper) {
        const real = Number(slide.getAttribute("data-swiper-slide-index"));
        const i = Number.isFinite(real) ? real : [...slide.parentElement.children].indexOf(slide);
        try { if (sw.swiper.params && sw.swiper.params.loop && sw.swiper.slideToLoop) sw.swiper.slideToLoop(i, 0); else sw.swiper.slideTo(i, 0); } catch (_) { /* not a Swiper we can drive */ }
        try { sw.swiper.autoplay && sw.swiper.autoplay.stop && sw.swiper.autoplay.stop(); } catch (_) { /* no autoplay */ }
        await wait(400);
      }
      el.scrollIntoView({ block: "center", inline: "nearest" });
      await wait(150);
      const r = el.getBoundingClientRect();
      const shown = !el.checkVisibility || el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      // On top at some point of itself: not hidden behind another slide or a cover.
      const pts = [[0.5, 0.5], [0.15, 0.5], [0.85, 0.5], [0.5, 0.2], [0.5, 0.8]]
        .map(([fx, fy]) => [r.left + r.width * fx, r.top + r.height * fy])
        .filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
      const onTop = pts.some(([x, y]) => { const t = document.elementFromPoint(x, y); return !!t && (t === el || el.contains(t) || t.contains(el)); });
      if (!shown || !onTop) return null;
      el.dataset.g99qaOutline = el.style.outline || "";
      el.style.outline = "3px solid #e3001b";
      el.style.outlineOffset = "2px";
      return { top: r.top, bottom: r.bottom, vw: innerWidth, vh: innerHeight };
    }, mark);
    if (!box) return null;
    await sleep(120);
    const y = Math.max(0, Math.floor(box.top - 160));
    const h = Math.min(box.vh - y, 700, Math.max(320, Math.ceil(box.bottom - box.top + 320)));
    const buf = await page.screenshot({ type: "jpeg", quality: 55, clip: { x: 0, y, width: box.vw, height: Math.max(1, h) } });
    await page.evaluate((m) => {
      const el = document.querySelector(`[data-g99qa="${m}"]`);
      if (el) { el.style.outline = el.dataset.g99qaOutline || ""; el.style.outlineOffset = ""; }
      window.scrollTo(0, 0);
    }, mark).catch(() => {});
    return buf;
  } catch (_) { return null; }
}

/**
 * runResponsive({ pages: [{ url, label, kind }], concurrency, shots, onProgress })
 *   -> { widths, breakpoints, findings, menus, sticky, shots: [{ name, buf }], unread, pagesChecked, ms }
 */
const HOW_ORDER = ["next item", "floating buttons", "off-centre"];
// Text measured before the site's web font arrives is laid out in a wider fallback
// font: btyco's "LEAHLANI PAMPLEMOUSSE BODY OIL" fitted its box once the font
// loaded, but was reported under the floating buttons (2026-10-07). Wait for it (max 5 s).
const fontsReady = (page) => page.evaluate(() => Promise.race([document.fonts ? document.fonts.ready.then(() => true) : true, new Promise((r) => setTimeout(r, 5000))])).catch(() => {});
async function runResponsive(opts) {
  const t0 = Date.now();
  const pages = opts.pages || [];
  const LIMIT = Math.max(1, Number(opts.concurrency || process.env.BROWSER_CONCURRENCY || 3));
  const SHOT_BUDGET = opts.shots == null ? 60 : opts.shots;
  const groups = new Map();   // key -> finding
  const shots = [];
  const unread = [];
  const headers = new Map();  // header doc id -> { page, sticky:{phone,desktop}, menu }
  const headingGaps = [];
  let checked = 0, bp = null, widths = null;

  // A product or blog template fills its title from each page: one long product
  // title is that page's problem, not the template's (btyco 2026-10-07: Sunforgettable's
  // title at 440 px was reported under Leahlani's name). Header/footer text is the same everywhere.
  const contentTemplate = (where) => where.siteWide && /template/i.test(where.label || "");
  const add = (type, device, w, el, page, extra, buf) => {
    const where = whereOf(el, page);
    // One Elementor element is one item: its six slider dots, or one footer link
    // on every page, are one thing to fix.
    const sig = type === "overlap" ? [`${extra.other.id}|${extra.other.text}`, `${el.id}|${el.text}`].sort().join("~")
      : type === "smalltarget" || type === "smalltext" ? `${el.id}|${el.tag}` : `${el.id}|${el.tag}|${where.siteWide && !contentTemplate(where) ? "" : el.text}`;
    const key = `${type}|${device}|${where.key}|${sig}`;
    if (!groups.has(key)) groups.set(key, { type, device, widths: new Set(), el, where, pages: [], ...extra });
    const g = groups.get(key);
    g.widths.add(w);
    if (!g.pages.some((p) => p.url === page.url)) g.pages.push({ label: page.label, url: page.url, kind: page.kind });
    return g;
  };

  async function onePage(pg) {
    let opened = null;
    try {
      opened = await INSPECTOR.openPage(pg.url, "desktop", { block: true, noMedia: true });
      if (opened.status >= 400 && !INSPECTOR.isOwn404(pg, opened.status)) { unread.push({ ...pg, why: `HTTP ${opened.status}` }); return; }
      const page = opened.page;
      if (!bp) {
        const b = await page.evaluate(() => { const x = (((window.elementorFrontendConfig || {}).responsive) || {}).breakpoints || {}; const v = (k) => (x[k] && x[k].is_enabled !== false && Number(x[k].value)) || 0; return { mobile: v("mobile"), tablet: v("tablet") }; }).catch(() => ({}));
        bp = { mobile: b.mobile || INSPECTOR.DEFAULT_BP.mobile, tablet: b.tablet || INSPECTOR.DEFAULT_BP.tablet };
        widths = widthsFor(bp);
      }
      let mark = 1;
      const shown = { desktop: null, phone: null };
      for (const { w, device } of widths) {
        await page.setViewportSize({ width: w, height: device === "phone" ? 844 : device === "tablet" ? 1024 : 900 });
        await page.evaluate(() => window.dispatchEvent(new Event("resize"))).catch(() => {});
        await sleep(200);
        if (w === widths[0].w) await fontsReady(page);
        const m = await page.evaluate(measureInPage, { device, mark });
        mark = m.mark;
        // Screenshots come from the confirming load below, not from this resized page.
        const take = async () => {};
        if (m.sideScroll) {
          const el = m.offenders[0] || { id: "", tag: "page", text: "", doc: null };
          const g = add("sidescroll", device, w, el, pg, { docWidth: m.docWidth, vw: m.vw, others: m.offenders.slice(1, 4) });
          if (!g.words && el.words) g.words = el.words;
          if (el.negMargin) g.negMargin = Math.max(g.negMargin || 0, el.negMargin);
          // The culprit itself set wider than the screen (btyco Home strip: 800 px on 768).
          if (el.boxW > m.vw + 1 && (!g.wide || el.boxW > g.wide.box)) g.wide = { box: el.boxW, screen: m.vw };
          g.maxOver = Math.max(g.maxOver || 0, m.docWidth - m.vw);
          if (m.offenders[0]) await take(g, m.offenders[0].mark);
        }
        for (const c of m.cut) {
          const g = add("cut", device, w, c, pg, { why: c.why });
          // The plainest reason a visitor sees it, of all widths it showed at.
          if (c.how && (!g.how || HOW_ORDER.indexOf(c.how) < HOW_ORDER.indexOf(g.how))) g.how = c.how;
          await take(g, c.mark);
        }
        for (const o of m.overlaps) await take(add("overlap", device, w, o.a, pg, { other: o.b }), o.a.mark);
        for (const s of m.smallText) { const g = add("smalltext", device, w, s, pg, {}); g.size = Math.min(g.size || 99, s.size); await take(g, s.mark); }
        for (const s of m.smallTargets) { const g = add("smalltarget", device, w, s, pg, {}); g.size = s.size; await take(g, s.mark); }
        // Headings: the widest computer width and the narrowest phone width.
        if (device === "desktop" && !shown.desktop) shown.desktop = m.headings;
        if (device === "phone") shown.phone = m.headings;
      }
      if (shown.desktop && shown.phone) {
        const onPhone = new Set(shown.phone.filter((h) => h.shown).map((h) => h.text.toLowerCase()));
        const gone = [...new Set(shown.desktop.filter((h) => h.shown && !onPhone.has(h.text.toLowerCase())).map((h) => h.text))];
        if (gone.length) headingGaps.push({ ...pg, headings: gone });
      }
      // The header: sticky on a computer and on a phone, once per header design.
      await page.setViewportSize({ width: widths.find((x) => x.device === "desktop").w, height: 900 });
      await sleep(250);
      const sd = await page.evaluate(stickyInPage).catch(() => ({ found: false }));
      await page.setViewportSize({ width: Math.min(380, bp.mobile), height: 844 });
      await page.evaluate(() => window.dispatchEvent(new Event("resize"))).catch(() => {});
      await sleep(300);
      const sp = await page.evaluate(stickyInPage).catch(() => ({ found: false }));
      const hid = sd.doc || sp.doc || "none";
      if (!headers.has(hid)) headers.set(hid, { firstPage: pg, pages: [], sticky: { desktop: [], phone: [] } });
      const H = headers.get(hid);
      H.pages.push(pg);
      if (sd.found && !sd.short && !sd.sticky) H.sticky.desktop.push(pg);
      if (sp.found && !sp.short && !sp.sticky) H.sticky.phone.push(pg);
      checked++;
    } catch (e) {
      unread.push({ ...pg, why: INSPECTOR.shortError(e) });
    } finally {
      if (opened) await opened.ctx.close().catch(() => {});
      if (opts.onProgress) opts.onProgress(checked + unread.length, pages.length);
    }
  }

  // The first page alone (it learns the breakpoints), then the rest side by side.
  const queue = pages.slice();
  if (queue.length) await onePage(queue.shift());
  await Promise.all(Array.from({ length: LIMIT }, async () => { while (queue.length) await onePage(queue.shift()); }));
  await INSPECTOR.retryUnread(unread, onePage);

  // Confirm each finding on a page loaded fresh at that width, in that device's
  // own browser. Resizing a loaded page is fast, but it is not always what a
  // visitor at that size gets: btyco's header menu decides its layout once, on
  // load, and resized pages showed a broken header no visitor ever sees.
  const H = { phone: 844, tablet: 1024, desktop: 900 };
  const withFresh = async (url, w, device, fn) => {
    let o = null;
    try {
      o = await INSPECTOR.openPage(url, device === "phone" ? "mobile" : device, { block: true, noMedia: true, width: w, height: H[device] });
      await fontsReady(o.page);
      await sleep(300);
      const m = await o.page.evaluate(measureInPage, { device, mark: 1 });
      return await fn(m, o.page);
    } catch (_) { return fn(null, null); } finally { if (o) await o.ctx.close().catch(() => {}); }
  };
  const same = (a, b) => !!(a && b && ((a.id && a.id === b.id) || (!a.id && a.text === b.text)));
  // The matching record in a fresh measurement (its mark finds it for the screenshot), or null.
  const match = (g, m) => {
    if (g.type === "sidescroll") return m.sideScroll ? (m.offenders[0] || { mark: "" }) : null;
    if (g.type === "overlap") { const o = m.overlaps.find((x) => (same(x.a, g.el) && same(x.b, g.other)) || (same(x.b, g.el) && same(x.a, g.other))); return o ? o.a : null; }
    const list = { cut: m.cut, smalltext: m.smallText, smalltarget: m.smallTargets }[g.type] || [];
    return list.find((x) => same(x, g.el)) || null;
  };
  const COMMON = [380, 440, 768, 1320, 1440];
  const loads = new Map();   // "url|width|device" -> findings to confirm on that one fresh load
  for (const [key, g] of groups) {
    const w = COMMON.find((c) => g.widths.has(c)) || [...g.widths][0];
    const k = `${g.pages[0].url}|${w}|${g.device}`;
    if (!loads.has(k)) loads.set(k, []);
    loads.get(k).push([key, g]);
  }
  // The same grouping the report uses (server.js responsiveItems): element id,
  // or page + words when the element has none.
  const shotKey = (g) => [g.type, g.el && g.el.id ? `${g.el.id}${contentTemplate(g.where) ? `|${g.el.text}` : ""}` : `${g.where.key}|${g.el && g.el.text}`, g.other ? g.other.id || g.other.text : "", g.why || ""].join("|");
  const shotFor = new Map();
  const jobs = [...loads.entries()].map(([k, list]) => async () => {
    const [url, w, device] = k.split("|");
    await withFresh(url, Number(w), device, async (m, page) => {
      for (const [key, g] of list) {
        if (!m) { g.confirmed = "unchecked"; continue; }     // could not re-open it: keep, do not guess
        const x = match(g, m);
        if (!x) { groups.delete(key); continue; }
        g.confirmed = true;
        // One picture per problem: the same element on many pages or at many
        // widths is one item in the report, so it needs one screenshot.
        const sk = shotKey(g);
        if (page && x.mark && !shotFor.has(sk) && shots.length < SHOT_BUDGET) {
          const buf = await shoot(page, x.mark);
          if (buf) { g.shot = `R${shots.length + 1}`; shotFor.set(sk, g.shot); shots.push({ name: `${g.shot}-${device}-${w}.jpg`, buf, id: g.shot }); }
        } else if (shotFor.has(sk)) g.shot = shotFor.get(sk);
      }
    });
  });
  for (const gap of headingGaps) jobs.push(() => withFresh(gap.url, Math.min(380, bp.mobile), "phone", async (m) => {
    if (!m) return;
    const shownOnPhone = new Set(m.headings.filter((h) => h.shown).map((h) => h.text.toLowerCase()));
    gap.headings = gap.headings.filter((h) => !shownOnPhone.has(h.toLowerCase()));
  }));
  const dropped = { before: groups.size };
  await Promise.all(Array.from({ length: LIMIT }, async () => { while (jobs.length) await jobs.shift()(); }));
  dropped.after = groups.size;
  for (let i = headingGaps.length - 1; i >= 0; i--) if (!headingGaps[i].headings.length) headingGaps.splice(i, 1);

  // A header seen scrolling away is confirmed on a page loaded on its own: with
  // three pages loading at once, btyco's sticky header (sticky on every page) was
  // still missed on 3 of 266 (2026-10-07).
  for (const [, HD] of headers) for (const [dev, w] of [["desktop", widths.find((x) => x.device === "desktop").w], ["phone", Math.min(380, bp.mobile)]]) {
    const keep = [];
    for (const pg of HD.sticky[dev]) {
      let o = null, still = true;
      try {
        o = await INSPECTOR.openPage(pg.url, dev === "phone" ? "mobile" : "desktop", { block: true, noMedia: true, width: w, height: dev === "phone" ? 844 : 900 });
        const s = await o.page.evaluate(stickyInPage);
        still = !(s.found && (s.short || s.sticky));
      } catch (_) { /* could not re-open: keep it */ } finally { if (o) await o.ctx.close().catch(() => {}); }
      if (still) keep.push(pg);
    }
    HD.sticky[dev] = keep;
  }

  // The phone menu, once per header design: open it like a visitor and compare.
  const menus = [];
  for (const [hid, H] of headers) {
    if (hid === "none") continue;
    menus.push(await checkMenu(H.firstPage, hid, H.pages.length));
  }

  const findings = [...groups.values()].map((g) => ({ ...g, widths: [...g.widths].sort((a, b) => a - b) }));
  const sticky = [...headers.entries()].map(([hid, H]) => ({ header: hid, pages: H.pages.length, desktop: H.sticky.desktop, phone: H.sticky.phone }));
  return { widths, breakpoints: bp, findings, menus, sticky, headingGaps, shots, unread, pagesChecked: checked, confirmed: dropped, ms: Date.now() - t0 };
}

// One tap on the phone menu button, in a real phone browser (touch, phone user
// agent), then: which of the computer's menu links can the visitor now see?
async function checkMenu(pg, headerId, pagesWithHeader) {
  const out = { header: headerId, page: pg, pages: pagesWithHeader, desktop: [], phone: [], missing: [], button: false, opens: false, error: "" };
  let d = null, m = null;
  try {
    d = await INSPECTOR.openPage(pg.url, "desktop", { lite: true });
    out.desktop = await d.page.evaluate(menuLinksInPage, { headerOnly: true });
  } catch (e) { out.error = String(e.message || e).slice(0, 120); } finally { if (d) await d.ctx.close().catch(() => {}); }
  try {
    m = await INSPECTOR.openPage(pg.url, "mobile", { lite: true });
    const before = await m.page.evaluate(menuLinksInPage, { headerOnly: true });
    const btn = await m.page.evaluate(findMenuButtonInPage);
    out.button = !!btn.found;
    let after = before;
    if (btn.found) {
      await m.page.click("[data-g99qa-menu]", { timeout: 5000 }).catch(() => {});
      await sleep(900);
      after = await m.page.evaluate(menuLinksInPage, { headerOnly: false });
      out.opens = after.length > before.length;
      out.shot = await m.page.screenshot({ type: "jpeg", quality: 60 }).catch(() => null);
    }
    out.phone = after;
  } catch (e) { out.error = out.error || String(e.message || e).slice(0, 120); } finally { if (m) await m.ctx.close().catch(() => {}); }
  // Compared by where a link goes; the phone menu often words things differently.
  const norm = (h) => { try { const u = new URL(h); return /^(tel|mailto):/.test(u.protocol) ? u.href.toLowerCase().replace(/[^a-z0-9@:.]/g, "") : (u.host.replace(/^www\./, "") + u.pathname.replace(/\/+$/, "")).toLowerCase(); } catch (_) { return String(h).toLowerCase(); } };
  const onPhone = new Set(out.phone.map((l) => norm(l.href)));
  const seen = new Set();
  out.missing = out.desktop.filter((l) => { const k = norm(l.href); if (onPhone.has(k) || seen.has(k)) return false; seen.add(k); return true; });
  return out;
}

module.exports = { runResponsive, widthsFor, measureInPage, checkMenu };
