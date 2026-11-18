// Can a visitor read a shipped page? The h1 and the body text against the background they really sit
// on, as WCAG contrast. Measured on the live page, not the source: on 2026-10-13 infratest's
// /request-an-appointment/ was dark-on-dark in nobody's file — its native Elementor document dropped
// the source's body{background:var(--bg)}, WordPress drew white behind light text, and the h1 read 1.1:1.

const MIN_RATIO = 3;   // WCAG AA for large text; an h1 below it is unreadable, body text even more so

/** "#abc", "#aabbcc", "rgb(…)", "rgba(…)" → {r,g,b,a} (0-255, a 0-1), or null. */
function parseColor(s) {
  const v = String(s || "").trim().toLowerCase();
  let m = v.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = h.split("").map((c) => c + c).join("");
    if (h.length !== 6 && h.length !== 8) return null;
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 };
  }
  m = v.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/);
  if (m) {
    const a = m[4] === undefined ? 1 : /%$/.test(m[4]) ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return { r: +m[1], g: +m[2], b: +m[3], a };
  }
  if (v === "white") return { r: 255, g: 255, b: 255, a: 1 };
  if (v === "black") return { r: 0, g: 0, b: 0, a: 1 };
  if (v === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  return null;
}

const hex = (c) => "#" + [c.r, c.g, c.b].map((x) => Math.round(x).toString(16).padStart(2, "0")).join("");

function luminance(c) {
  const ch = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
  return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
}

/** WCAG contrast ratio of two colours (strings or {r,g,b}); null when either is unreadable. */
function contrast(a, b) {
  const x = typeof a === "string" ? parseColor(a) : a, y = typeof b === "string" ? parseColor(b) : b;
  if (!x || !y) return null;
  const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p);
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

/**
 * The page-level background a source page sets on html/body, resolved through :root variables.
 * @returns {string|null} "#rrggbb", or null when the page sets none (the browser's white stands)
 */
function pageBackground(html) {
  const css = [...String(html || "").matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const vars = {};
  for (const m of css.matchAll(/(?:^|[}\s,]):root\s*\{([^}]*)\}/g)) {
    for (const d of m[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) vars[d[1]] = d[2].trim();
  }
  // Innermost var() first, so a fallback that is itself a var() resolves too.
  const resolve = (v) => {
    let s = String(v);
    for (let i = 0; i < 10 && /var\(/.test(s); i++) {
      s = s.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g, (all, name, fb) => (vars[name] !== undefined ? vars[name] : (fb || "").trim()));
    }
    return s.trim();
  };
  let found = null;
  // Outside @media only: a print or dark-mode rule is not what most visitors get.
  const top = css.replace(/@media[^{]*\{(?:[^{}]*\{[^}]*\})*[^}]*\}/g, "");
  for (const m of top.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const sels = m[1].split(",").map((s) => s.trim());
    if (!sels.some((s) => s === "body" || s === "html")) continue;
    for (const d of m[2].matchAll(/background(?:-color)?\s*:\s*([^;]+)/g)) {
      const val = resolve(d[1]);
      const c = parseColor(val) || parseColor((val.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/i) || [])[0]);
      if (c && c.a > 0) found = hex(c);   // later rules win, as in the browser
    }
  }
  return found;
}

/**
 * Does an agent-written Elementor document carry the source page's background? Either the page
 * Style settings (document_settings.background_color) or a body/html rule in its custom CSS.
 */
function docKeepsBackground(doc, bg) {
  if (!bg) return true;
  const want = parseColor(bg);
  const same = (v) => { const c = parseColor(v); return !!c && contrast(c, want) < 1.05; };
  const ds = (doc && doc.document_settings) || {};
  if (same(ds.background_color)) return true;
  return same(pageBackground(`<style>${ds.custom_css || ""}</style>`));
}

// Runs inside the page: the h1 and the first real paragraph, each with its colour and the colour
// actually behind it (ancestors' backgrounds composited down to the canvas). Text over a picture
// cannot be measured from colours, so it is reported as such and never judged.
function readInPage() {
  const parse = (s) => { const m = String(s).match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] === undefined ? 1 : p[3] }; };
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const visible = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" && (el.textContent || "").trim().length > 0; };
  const measure = (el) => {
    if (!el) return null;
    const layers = [];
    let image = false;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage && cs.backgroundImage !== "none") image = true;
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0) layers.push(c);
      if (c && c.a >= 1) break;
    }
    // A picture or video drawn BEHIND the text (a hero <video>/<img> positioned under it, not a CSS background):
    // White Orchid's cream hero headline sits over a video and read 1:1 against the cream page (18 Nov 2026), so
    // Home, About and Contact were re-shipped as html widgets and lost their layout.
    if (!image) {
      // Elementor's background video sits in a pointer-events:none layer, so hit-testing misses it: look for a
      // visible picture/video under the text's centre among the containers it sits in, up to the first opaque one.
      const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      const under = (m) => { const b = m.getBoundingClientRect(), cs = getComputedStyle(m);
        return !el.contains(m) && b.width >= r.width * 0.5 && b.left <= x && b.right >= x && b.top <= y && b.bottom >= y
          && cs.display !== "none" && cs.visibility !== "hidden" && Number(cs.opacity) > 0.1; };
      for (let n = el.parentElement; n && n.nodeType === 1 && !image; n = n.parentElement) {
        image = [...n.querySelectorAll("img, video, canvas, picture, iframe")].some(under);
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c.a >= 1) break;
      }
    }
    if (image) return { text: (el.textContent || "").trim().slice(0, 80), overImage: true };
    let bg = { r: 255, g: 255, b: 255, a: 1 };   // the canvas
    for (let i = layers.length - 1; i >= 0; i--) bg = over(layers[i], bg);
    let fg = parse(getComputedStyle(el).color) || { r: 0, g: 0, b: 0, a: 1 };
    if (fg.a < 1) fg = over(fg, bg);
    const h = (c) => "#" + [c.r, c.g, c.b].map((x) => Math.round(x).toString(16).padStart(2, "0")).join("");
    return { text: (el.textContent || "").trim().slice(0, 80), fg: h(fg), bg: h(bg) };
  };
  const h1 = [...document.querySelectorAll("h1")].find(visible);
  const inChrome = (el) => !!el.closest("header, footer, nav, [data-elementor-type=header], [data-elementor-type=footer]");
  // The first paragraph after the h1: a native Elementor header is a plain container, not <header>,
  // so "outside the chrome" alone picked infratest's top bar.
  const after = (el) => !h1 || !!(h1.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
  const p = [...document.querySelectorAll("p, li")].find((el) => visible(el) && !inChrome(el) && after(el) && (el.textContent || "").trim().length >= 40);
  return { h1: measure(h1), body: measure(p) };
}

/** Ratios + verdict from what readInPage found. */
function judge(read, min = MIN_RATIO) {
  const out = { ok: true, problems: [] };
  for (const k of ["h1", "body"]) {
    const r = read && read[k];
    if (!r || r.overImage) { out[k] = r || null; continue; }
    const ratio = contrast(r.fg, r.bg);
    out[k] = { ...r, ratio };
    if (ratio !== null && ratio < min) { out.ok = false; out.problems.push(`${k} ${r.fg} on ${r.bg} is ${ratio}:1`); }
  }
  return out;
}

/**
 * Open each live page and judge it. A page that cannot be opened is reported, not judged.
 * @param {{slug:string,url:string}[]} pages
 * @param {{openPage?:Function, min?:number}} [o] openPage defaults to the shared browser (lib/browser/inspector)
 * @returns {Promise<Array<{slug,url,ok,problems,h1,body,error?}>>}
 */
async function checkPages(pages, o = {}) {
  const openPage = o.openPage || require("../browser/inspector").openPage;
  return Promise.all(pages.map(async (pg) => {
    let opened;
    try {
      opened = await openPage(pg.url, "desktop", { lite: true });
      const read = await opened.page.evaluate(readInPage);
      return { slug: pg.slug, url: pg.url, ...judge(read, o.min) };
    } catch (e) {
      return { slug: pg.slug, url: pg.url, ok: true, unchecked: true, problems: [], error: String(e.message || e).split("\n")[0].slice(0, 200) };
    } finally {
      if (opened && opened.ctx) await opened.ctx.close().catch(() => {});
    }
  }));
}

/**
 * After a ship: check every page; a page that fails and shipped as native widgets ships again as html
 * widgets (its own CSS, page background included), then is checked again. What still fails is returned.
 * @param {object} o
 * @param {{slug,url}[]} o.pages     the pages just shipped, with their live URLs
 * @param {Function} o.check         (pages) => Promise<result[]> (checkPages)
 * @param {Function} o.isNative      (slug) => boolean: shipped from an agent document
 * @param {Function} o.reshipAsHtml  (slugs) => Promise<void>: drop their documents, push, merge, deploy
 * @param {Function} [o.log]
 * @returns {Promise<{results, reshipped: string[], unreadable: object[]}>}
 */
async function shipUntilReadable(o) {
  const log = o.log || (() => {});
  const results = await o.check(o.pages);
  const bad = results.filter((r) => !r.ok);
  const native = bad.filter((r) => o.isNative(r.slug)).map((r) => r.slug);
  let unreadable = bad;
  if (native.length) {
    log(`unreadable as native widgets, shipping as html widgets: ${bad.filter((r) => native.includes(r.slug)).map((r) => `${r.slug} (${r.problems.join("; ")})`).join(", ")}`);
    await o.reshipAsHtml(native);
    const again = await o.check(o.pages.filter((p) => native.includes(p.slug)));
    for (const r of again) results[results.findIndex((x) => x.slug === r.slug)] = { ...r, reshipped: true };
    unreadable = results.filter((r) => !r.ok);
  }
  return { results, reshipped: native, unreadable };
}

module.exports = { MIN_RATIO, shipUntilReadable, parseColor, contrast, pageBackground, docKeepsBackground, readInPage, judge, checkPages };
