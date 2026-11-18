// designgen engine — the design-gen methodology, ported into the build tool.
//
// Same pipeline as the standalone design-gen project (scrape a reference site →
// deterministic brand tokens → Gemini writes a design brief → Gemini builds 4
// pages against a vendored premium design system → inject the motion layer), but
// it emits the build tool's GEN/site contract (index/services/about/contact.html
// + assets/site.js) instead of running its own HTTP server, so the existing
// gitops compile → push → PR pipeline ships it unchanged.
//
// The craft (system.css, premium.css, premium.js) is VENDORED in ./assets — it is
// the fixed framework, not per-site output. Everything else is generated fresh
// per job from the reference URL. No dependency on the external design-gen server.
const fs = require("fs");
const path = require("path");

const ASSETS = path.join(__dirname, "assets");
const SYSTEM_CSS = fs.readFileSync(path.join(ASSETS, "system.css"), "utf8");
const PREMIUM_CSS = fs.readFileSync(path.join(ASSETS, "premium.css"), "utf8");
const PREMIUM_JS = fs.readFileSync(path.join(ASSETS, "premium.js"), "utf8");

const KEYS = () => (process.env.GEMINI_KEYS || "").split(",").map((s) => s.trim()).filter(Boolean);
const MODELS = ["gemini-flash-latest", "gemini-3.6-flash", process.env.GEMINI_MODEL || "gemini-3.1-flash-lite"];
// Statuses worth asking again about. 503 is Gemini's "model overloaded" and is
// the one that actually kills builds: it clears in seconds, but the loop below
// used to treat it exactly like a 400 and report "failed on every model/key"
// after retrying 12 times inside 4 seconds. 429 is rate limiting, 5xx is theirs.
const RETRYABLE = new Set([408, 409, 425, 429, 500, 502, 503, 504]);
const WAVE_BASE_MS = Number(process.env.DESIGNGEN_WAVE_MS || 20000);
const WAVE_MAX_MS = Number(process.env.DESIGNGEN_WAVE_MAX_MS || 90000);
// Stock-image fallback pool (build tool's image-pool). Only used when the
// reference site is image-poor. The pool base URL must be publicly reachable by
// the live WP site — set DESIGNGEN_POOL_BASE to enable; otherwise stock is off
// (a localhost URL would 404 on the deployed site).
const POOL_DIR = path.join(__dirname, "..", "..", "image-pool");
const POOL_BASE = process.env.DESIGNGEN_POOL_BASE || "";

const noop = () => {};

// ---- provider chain ---------------------------------------------------------
// designgen predates the Claude provider and reached Gemini directly, which meant
// every designgen build ran wholly on metered keys no matter what credential the
// server held — the chain in server.js never saw these calls at all.
//
// Claude is injected rather than required here, for two reasons: the cost meter
// lives in server.js (so the wrapper it passes can bump it), and a designgen used
// without that wiring keeps its original behaviour exactly.
//
// Only the CLAUDE attempt is injected. The fallback stays geminiDirect below
// rather than server.js's geminiCall, because this module's key rotation is not
// decoration: keyOffset pins each parallel page to a different key so four
// concurrent generations do not collide on one key's per-minute limit. Routing
// the fallback through the server would quietly throw that away.
let CLAUDE_CALL = null;
function setClaudeCall(fn) { CLAUDE_CALL = typeof fn === "function" ? fn : null; }

async function gemini(parts, opts = {}) {
  if (CLAUDE_CALL) {
    try {
      const text = await CLAUDE_CALL(parts, {
        temperature: opts.temperature ?? 0.6,
        maxOutputTokens: opts.maxTokens ?? 20000,
        timeoutMs: opts.timeoutMs,
      });
      if (text && text.trim()) return { text, model: "claude" };
    } catch (e) {
      console.warn("[designgen] claude failed — falling back to Gemini:", String(e.message).slice(0, 110));
    }
  }
  return geminiDirect(parts, opts);
}

// ---- gemini (key rotation + model fallback + waves) — ported verbatim --------
async function geminiDirect(parts, { temperature = 0.6, maxTokens = 20000, models = MODELS, waves = 1, keyOffset = 0 } = {}) {
  const rawKeys = KEYS();
  if (!rawKeys.length) throw new Error("designgen: GEMINI_KEYS not set");
  // keyOffset pins each parallel page to a DIFFERENT key first (page i starts on
  // key i), so 4 concurrent generations don't collide on one key's per-minute
  // rate limit. The remaining keys still follow as fallback, so a 429 or quota
  // hit on the primary key degrades gracefully instead of failing the page.
  const off = ((keyOffset % rawKeys.length) + rawKeys.length) % rawKeys.length;
  const keys = rawKeys.slice(off).concat(rawKeys.slice(0, off));
  let last, transient = 0, permanent = 0;
  for (let wave = 0; wave < waves; wave++) {
    // Exponential with jitter, not a flat 25s. A 503 is "model overloaded" and
    // clears on its own; the point of waiting is to stop asking while it does.
    if (wave) {
      const base = Math.min(WAVE_BASE_MS * Math.pow(2, wave - 1), WAVE_MAX_MS);
      await new Promise((r) => setTimeout(r, Math.round(base * (0.75 + Math.random() * 0.5))));
    }
    for (const model of models) {
      for (const key of keys) {
        try {
          const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": key },
            body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { temperature, maxOutputTokens: maxTokens } }),
          });
          const d = await r.json();
          if (!r.ok) {
            last = `${model} → ${r.status}`;
            // A 400/401/403 is the request or the credential and will fail
            // identically on every other model and key — burning the retry budget
            // on it is what let a genuine overload look "exhausted" in 4 seconds.
            if (RETRYABLE.has(r.status)) transient++; else permanent++;
            continue;
          }
          const t = ((d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || []).map((p) => p.text || "").join("");
          if (t) return { text: t, model };
          last = `${model} → empty (${(d.candidates && d.candidates[0] && d.candidates[0].finishReason) || "?"})`;
          transient++;                                   // an empty candidate is worth one more ask
        } catch (e) { last = `${model} → ${e.message.slice(0, 60)}`; transient++; }
      }
    }
    // Nothing retryable happened — every attempt failed for a reason that waiting
    // cannot change. Stop now rather than sleeping through the remaining waves.
    if (transient === 0 && permanent > 0) break;
  }
  const err = new Error("Gemini failed on every model/key — last: " + last);
  // The caller needs to tell "the provider was busy" from "this request is wrong":
  // only the first is worth falling back to another engine over.
  err.transient = transient > 0;
  throw err;
}

/**
 * Whether a generated page is actually a page, measured by what it contains.
 *
 * This replaces a `length >= 14kb` test, which measured the wrong thing. This
 * module injects ~29kb of shared CSS into every page after generation
 * (system.css + premium.css, see withMotionLayer), so the model is meant to emit
 * lean markup against those classes. A byte threshold therefore rewarded a model
 * that duplicated CSS inline and rejected one that used the design system
 * correctly — the rejected pages measured here carried 5-6 sections, a heading
 * hierarchy and 7-14 real images in 7-10kb, and reached 39kb once the shared CSS
 * was in.
 *
 * Counting structure instead means a page passes when it has the parts a page
 * needs, whoever wrote it and however verbosely.
 */
function isRichEnough(html) {
  const n = (re) => (html.match(re) || []).length;
  return n(/<section\b/gi) >= 4
    && n(/<h1\b/gi) >= 1
    && n(/<h2\b/gi) >= 3
    && n(/<img\b/gi) >= 3;
}

// ---- stock pool (only when POOL_BASE is configured) --------------------------
function poolPick(category, n) {
  if (!POOL_BASE) return [];
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(POOL_DIR, "manifest.json"), "utf8"));
    const items = manifest.filter((m) => m.category === category);
    const out = [];
    const step = Math.max(1, Math.floor(items.length / n));
    for (let i = 0; i < items.length && out.length < n; i += step) out.push(items[i]);
    return out.map((m) => ({ src: `${POOL_BASE.replace(/\/$/, "")}/pool/${m.file}`, w: m.w, h: m.h, alt: m.alt || "", stock: true }));
  } catch (e) { return []; }
}

// ---- overlay killer — ported verbatim ----------------------------------------
async function killOverlays(p) {
  await p.keyboard.press("Escape").catch(() => {});
  await p.evaluate(() => {
    const vw = innerWidth, vh = innerHeight;
    for (const el of document.querySelectorAll("button, a, [role=button], [class*=close], [aria-label]")) {
      const t = (el.textContent || "").trim(), al = el.getAttribute("aria-label") || "";
      const r = el.getBoundingClientRect();
      if (!r.width || r.width > 90 || r.height > 90) continue;
      if (/^(×|x|✕|✖|close|no thanks|dismiss)$/i.test(t) || /close|dismiss/i.test(al)) { try { el.click(); } catch (e) {} }
    }
    const pts = [[vw / 2, vh / 2], [vw / 2, vh * 0.25], [vw / 2, vh * 0.75], [vw * 0.25, vh / 2], [vw * 0.75, vh / 2]];
    for (let round = 0; round < 8; round++) {
      let removed = false;
      for (const [x, y] of pts) {
        let el = document.elementFromPoint(x, y), victim = null;
        while (el && el !== document.body && el !== document.documentElement) {
          const cs = getComputedStyle(el), r = el.getBoundingClientRect();
          const big = r.width > vw * 0.35 && r.height > vh * 0.35;
          if ((cs.position === "fixed" || cs.position === "absolute") && big &&
              (parseInt(cs.zIndex || "0") > 10 || /modal|popup|overlay|dialog|lightbox/i.test(el.className + " " + el.id) || el.matches("dialog,[role=dialog],[aria-modal=true]"))) victim = el;
          el = el.parentElement;
        }
        // Same guard as below: a fixed/absolute wrapper that holds most of the
        // page (sticky-header themes) is the site, not a popup over it.
        if (victim && victim.querySelectorAll("*").length <= (document.querySelectorAll("body *").length || 1) * 0.5) { victim.remove(); removed = true; }
      }
      // Never the page itself. Avada puts a class containing "modal" on <body>,
      // so [class*=modal] matched it and this removed the whole document on
      // Elevate — every read after it (painted palette, theme palette, fonts,
      // images) came back empty and the brand fell through to a plugin
      // stylesheet's #65bc7b. An element holding most of the page is a layout
      // wrapper, not an overlay, whatever its class says.
      const total = document.querySelectorAll("body *").length || 1;
      for (const el of document.querySelectorAll("dialog[open],[role=dialog],[aria-modal=true],[class*=popup],[id*=popup],[class*=modal],[id*=modal]")) {
        if (el === document.body || el === document.documentElement) continue;
        if (el.querySelectorAll("*").length > total * 0.5) continue;
        const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
        if (r.width > vw * 0.3 && r.height > vh * 0.3 && cs.visibility !== "hidden" && cs.display !== "none") { el.remove(); removed = true; }
      }
      if (!removed) break;
    }
    document.body.style.overflow = "auto";
    document.documentElement.style.overflow = "auto";
  }).catch(() => {});
  await p.waitForTimeout(400);
}

// The headers a real Chrome sends. The old request announced itself as
// "Mozilla/5.0 DesignGen", which is not a browser any bot-detector has heard of,
// and a UA alone with none of its usual companions is a strong bot signal.
// Cloudflare let it through from a laptop and refused it 403 from the deployed
// tool's datacenter IP — same code, same site, different address.
const BROWSER_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Cache-Control": "no-cache",
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Sec-Fetch-User": "?1",
  "Upgrade-Insecure-Requests": "1",
};

// ---- liveness probe — ported verbatim ----------------------------------------
async function checkUrl(u) {
  const probe = async (method, headers) => {
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 7000);
    try {
      const r = await fetch(u, { method, headers: { ...BROWSER_HEADERS, ...headers }, redirect: "follow", signal: ac.signal });
      return r.status;
    } catch (e) { return 0; } finally { clearTimeout(t); }
  };
  let st = await probe("HEAD", {});
  if (st === 405 || st === 501 || st === 403) st = await probe("GET", { Range: "bytes=0-256" });
  return (st >= 200 && st < 300) || st === 206;
}


/**
 * The reference site's HTML, by whichever route the site will actually allow.
 *
 * A plain fetch is tried first because it is cheap and it is all most sites
 * need. When the site refuses it — a bot wall answering 403, or the request
 * failing outright — we ask the browser this function's caller was about to
 * launch anyway: real Chrome, real TLS fingerprint, real headers. That is the
 * request Cloudflare is looking for, and it is the difference between "this
 * client's site cannot be used as a reference" and a build.
 *
 * Only the HTML comes from here. Screenshots, palette and image harvesting are
 * unchanged downstream.
 *
 * @returns {Promise<{html: string, finalUrl: string, via: string}>}
 */
async function fetchReferenceHtml(full, log) {
  // A Cloudflare challenge page is ~5 KB, over the size bar below: checked by its markers, never built from.
  const { isChallengeBody } = require("../coverage/access");
  let challenged = false;
  const real = (html) => { if (isChallengeBody(html)) { challenged = true; return false; } return true; };
  let firstProblem = "";
  try {
    const r = await fetch(full, { redirect: "follow", headers: BROWSER_HEADERS });
    if (r.ok) {
      const html = await r.text();
      // A bot wall can answer 200 with a challenge page. Real pages have a body
      // worth reading; a challenge is a few kilobytes of script.
      if (html.length > 2000 && real(html)) return { html, finalUrl: r.url, via: "fetch" };
      firstProblem = challenged ? "HTTP 200 but a Cloudflare challenge page" : `HTTP 200 but only ${html.length} bytes — looks like a challenge page`;
    } else {
      firstProblem = `HTTP ${r.status}`;
      if (r.status === 403 && real(await r.text().catch(() => ""))) { /* plain 403 */ } else if (challenged) firstProblem += " (Cloudflare challenge)";
    }
  } catch (e) {
    firstProblem = e.message;
  }

  log(`direct fetch refused (${firstProblem}) — retrying through a real browser`);

  // Browserless first, local Playwright second — the same order the rest of the
  // tool uses for browsers, and for the same reason: Render's node runtime has
  // the playwright package but not a usable Chromium (render-build.sh installs
  // no browser, and the sandbox has none of Chromium's shared libraries), so on
  // the deployed tool this hosted route is the only one that runs. On a laptop
  // it is the other way round and the local browser takes over.
  const blToken = process.env.BROWSERLESS_TOKEN || process.env.BROWSERLESS_API_KEY || "";
  let blProblem = "not configured (BROWSERLESS_TOKEN)";
  if (blToken) {
    const base = String(process.env.BROWSERLESS_URL || "https://production-sfo.browserless.io").replace(/\/+$/, "");
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 45000);
    try {
      const res = await fetch(`${base}/content?token=${encodeURIComponent(blToken)}`, {
        method: "POST", signal: ctl.signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: full,
          gotoOptions: { waitUntil: "networkidle2", timeout: 40000 },
          waitForTimeout: 3500,   // let a Cloudflare interstitial resolve itself
          bestAttempt: true,
        }),
      });
      const body = await res.text();
      if (res.ok && body.length > 2000 && real(body)) {
        log(`browserless fetch worked (${Math.round(body.length / 1024)}kb)`);
        return { html: body, finalUrl: full, via: "browserless" };
      }
      blProblem = res.ok ? (challenged ? "still the Cloudflare challenge page" : `only ${body.length} bytes`) : `HTTP ${res.status}`;
    } catch (e) {
      blProblem = e.message;
    } finally { clearTimeout(timer); }
    log(`browserless refused (${blProblem}) — trying a local browser`);
  }

  let b;
  try {
    const { chromium } = require("playwright");
    b = await chromium.launch();
    const p = await b.newPage({
      viewport: { width: 1280, height: 1400 },
      userAgent: BROWSER_HEADERS["User-Agent"],
      locale: "en-US",
    });
    const resp = await p.goto(full, { waitUntil: "domcontentloaded", timeout: 60000 });
    // Cloudflare's interstitial resolves itself after a moment; give it one.
    await p.waitForTimeout(3500);
    const html = await p.content();
    const finalUrl = p.url();
    const status = resp ? resp.status() : 0;
    if (!html || html.length < 2000) {
      throw new Error(`browser got HTTP ${status} and ${html ? html.length : 0} bytes`);
    }
    if (!real(html)) throw new Error(`browser got HTTP ${status} and the Cloudflare challenge page`);
    log(`browser fetch worked (HTTP ${status}, ${Math.round(html.length / 1024)}kb)`);
    return { html, finalUrl, via: "browser" };
  } catch (e) {
    const err = new Error(`${challenged ? "Live site blocked by Cloudflare — ask the site owner to allow the build tool's server IP. " : ""}reference site could not be read — direct fetch: ${firstProblem}; browserless: ${blProblem}; local browser: ${e.message}`);
    if (challenged) err.blocked = "challenge";
    throw err;
  } finally {
    if (b) await b.close().catch(() => {});
  }
}

// ---- scrape — ported verbatim (fetch facts/palette + playwright screenshots) --
async function scrape(url, log) {
  const full = /^https?:\/\//i.test(url) ? url : "https://" + url;
  const fetched = await fetchReferenceHtml(full, log);
  const html = fetched.html;
  // Relative URLs resolve against wherever we actually landed, which may differ
  // from `full` after redirects — and differ again between the two routes.
  const r = { url: fetched.finalUrl };
  const abs = (u) => { try { return new URL(u, r.url).href; } catch (e) { return null; } };
  const textOf = (s) => s.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [, ""])[1].trim();
  const metaDesc = (html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)/i) || [, ""])[1];
  const og1 = html.match(/property=["']og:image(?::secure_url)?["'][^>]*content=["']([^"']+)/i);
  const og2 = html.match(/content=["']([^"']+)["'][^>]*property=["']og:image/i);
  let ogImage = abs(((og1 || og2 || [, ""])[1] || "").replace(/&amp;/g, "&")) || "";

  const headings = [...html.matchAll(/<(h1|h2|h3)[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map((m) => ({ tag: m[1].toLowerCase(), text: textOf(m[2]).slice(0, 90) }))
    .filter((h) => h.text).slice(0, 30);

  const images = [...html.matchAll(/<img\b[^>]*?\b(?:data-lazy-src|data-src|src)=["']([^"']+)["']/gi)]
    .map((m) => abs(m[1])).filter(Boolean)
    .filter((u) => /\.(jpe?g|png|webp|avif)(\?|$)/i.test(u) && !/logo|icon|sprite|favicon|1x1|pixel/i.test(u));
  const uniqImages = [...new Set(images)].slice(0, 20);

  const counts = new Map();
  const countColors = (txt) => {
    for (const m of txt.matchAll(/#([0-9a-f]{6})\b/gi)) { const h = "#" + m[1].toLowerCase(); counts.set(h, (counts.get(h) || 0) + 1); }
    for (const m of txt.matchAll(/rgba?\((\d+),\s*(\d+),\s*(\d+)/g)) { const h = "#" + [m[1], m[2], m[3]].map((v) => (+v).toString(16).padStart(2, "0")).join(""); counts.set(h, (counts.get(h) || 0) + 1); }
  };
  countColors(html);
  const cssLinks = [...new Set([...html.matchAll(/<link[^>]+rel=["']stylesheet["'][^>]*href=["']([^"']+)["']/gi)].map((m) => abs(m[1])).filter(Boolean))].slice(0, 8);
  log(`reading ${cssLinks.length} stylesheet(s) for palette`);
  await Promise.all(cssLinks.map(async (cu) => {
    try { const cr = await fetch(cu, { headers: BROWSER_HEADERS }); if (cr.ok) countColors((await cr.text()).slice(0, 400000)); } catch (e) { /* best effort */ }
  }));
  const palette = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} (×${n})`).slice(0, 20);

  const fonts = [...html.matchAll(/fonts\.googleapis\.com\/css2?\?[^"']+/gi)].map((m) => decodeURIComponent(m[0]));

  let shots = [], liveImages = [], subShots = [], subFacts = [];
  let brand = { logo: "", videoPoster: "", hasHeroVideo: false };
  let computedFonts = { display: "", body: "" };
  let computedPalette = [];
  let themePalette = [];
  try {
    log("capturing screenshots (playwright: top, middle, bottom)");
    const { chromium } = require("playwright");
    const b = await chromium.launch();
    const p = await b.newPage({ viewport: { width: 1280, height: 1400 } });
    // "networkidle" never arrives on a page with a chat widget, a booking iframe
    // and trackers polling (Elevate), so it timed out, the scroll below read
    // document.body before there was one, and the whole browser block was
    // abandoned: no painted palette, no theme palette, no fonts, no shots — and
    // the colour came from the regex fallback (#65bc7b, a plugin stylesheet's
    // green). Wait for the DOM, then give the network a bounded chance to settle.
    await p.goto(full, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
    await p.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
    await p.waitForSelector("body", { timeout: 15000 }).catch(() => {});
    await p.waitForTimeout(2200);
    await p.evaluate(async () => { const s = (ms) => new Promise((r) => setTimeout(r, ms)); const H = () => (document.body || document.documentElement).scrollHeight; for (let y = 0; y < H(); y += 500) { window.scrollTo(0, y); await s(160); } window.scrollTo(0, 0); await s(400); });
    await killOverlays(p);
    brand = await p.evaluate(() => {
      const out = { logo: "", videoPoster: "", hasHeroVideo: false };
      for (const img of document.querySelectorAll("header img, nav img, [class*=logo] img, img[class*=logo], img[alt*=logo i]")) {
        const src = img.currentSrc || img.src || "";
        if (/userway|widget|accessib|gravatar|captcha|chat/i.test(src)) continue;
        if (src && /^https?:/.test(src) && img.naturalWidth > 40) { out.logo = src; break; }
      }
      const v = [...document.querySelectorAll("video")].find((el) => el.getBoundingClientRect().top < 900);
      if (v) { out.hasHeroVideo = true; out.videoPoster = v.poster && /^https?:/.test(v.poster) ? v.poster : ""; }
      return out;
    }).catch(() => ({ logo: "", videoPoster: "", hasHeroVideo: false }));
    // What the reference ACTUALLY renders in, not what it declares. A site that
    // self-hosts its faces (most WordPress installs do) declares no
    // fonts.googleapis.com URL at all, and parsing the HTML for one yields
    // nothing — so tokens.js fell back to the same default pair on every
    // reference. Read it off the live DOM instead; the browser is already here.
    computedFonts = await p.evaluate(() => {
      const GENERIC = /^(sans-serif|serif|monospace|cursive|fantasy|system-ui|ui-sans-serif|ui-serif|ui-monospace|-apple-system|BlinkMacSystemFont|Segoe UI|Roboto|Helvetica Neue|Noto Sans|Noto Color Emoji|Segoe UI Emoji|Segoe UI Symbol|Apple Color Emoji|inherit|initial|unset)$/i;
      const first = (el) => {
        const fam = getComputedStyle(el).fontFamily.split(",")[0].trim().replace(/^["']|["']$/g, "");
        return fam && !GENERIC.test(fam) ? fam : null;
      };
      // Only elements that actually carry visible text — an empty wrapper
      // inherits a stack that nothing is ever painted in.
      const pick = (sel) => {
        const tally = new Map();
        for (const el of [...document.querySelectorAll(sel)].slice(0, 40)) {
          if (!(el.textContent || "").trim()) continue;
          const f = first(el);
          if (f) tally.set(f, (tally.get(f) || 0) + 1);
        }
        return [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
      };
      return { display: pick("h1,h2,h3"), body: pick("p,li,a,td,blockquote") };
    }).catch(() => ({ display: "", body: "" }));
    if (computedFonts.display || computedFonts.body) {
      log(`fonts rendered: ${computedFonts.display || "?"} / ${computedFonts.body || "?"}`);
    }
    // The pages load their faces from Google Fonts, and css2 answers 400 for the
    // WHOLE request when any one family is unknown — so an Adobe/self-hosted face
    // (Elevate renders in dejanire-headline / nobel) would take the body font
    // down with it. Keep a rendered family only if Google actually serves it;
    // otherwise leave it blank and let deriveFonts() use the declared/fallback pair.
    for (const role of ["display", "body"]) {
      const fam = computedFonts[role];
      if (!fam) continue;
      const ok = await fetch("https://fonts.googleapis.com/css2?family=" + encodeURIComponent(fam).replace(/%20/g, "+"))
        .then((r) => r.ok).catch(() => true);   // offline: keep it rather than guess
      if (!ok) { log(`font "${fam}" is not on Google Fonts — using the fallback pair for ${role}`); computedFonts[role] = ""; }
    }

    // What the reference is actually PAINTED in, ranked by area.
    //
    // The regex palette above counts how often a hex literal appears in CSS
    // text, which is not a measure of anything you can see. On a WordPress
    // reference it ranks #000000 top (resets) and fills the next places with
    // Gutenberg's default swatches — declared on every WP page, painted on
    // none — while the colour every heading is actually set in does not place
    // at all. deriveColors() then picks a brand from that list, and the page
    // ships an ink band in a black the reference never uses.
    //
    // Same fix as computedFonts: ask the live page. Emitted in the regex
    // palette's own "#hex (×N)" format so deriveColors() is untouched — only
    // the weight behind N changes, from "times mentioned" to "px² covered".
    computedPalette = await p.evaluate(() => {
      const area = new Map();
      const add = (css, px) => {
        if (!css || px <= 0) return;
        const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(css);
        if (!m) return;
        if (m[4] !== undefined && parseFloat(m[4]) < 0.85) return; // see-through: not what you read
        const hex = "#" + [m[1], m[2], m[3]].map((v) => (+v).toString(16).padStart(2, "0")).join("");
        area.set(hex, (area.get(hex) || 0) + px);
      };
      for (const el of [...document.querySelectorAll("body *")].slice(0, 4000)) {
        // Layout size, not viewport rect — this runs at one scroll position but
        // must account for the whole page.
        const w = el.offsetWidth, h = el.offsetHeight;
        if (!w || !h) continue;
        const s = getComputedStyle(el);
        if (s.visibility === "hidden" || s.display === "none" || +s.opacity === 0) continue;
        add(s.backgroundColor, w * h);
        // Glyphs cover a fraction of their box, but a heading's colour carries
        // far more brand signal per pixel than the band behind it.
        if ((el.textContent || "").trim() && !el.children.length) add(s.color, w * h * 0.4);
      }
      return [...area.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 20)
        .map(([hex, px]) => `${hex} (×${Math.max(1, Math.round(px / 1000))})`);
    }).catch(() => []);
    if (computedPalette.length) log(`palette painted: ${computedPalette.slice(0, 5).join(" ")}`);

    // The palette the theme itself declares, as custom properties. Avada names
    // its brand colours --awb-color1..8, Elementor --e-global-color-*, a block
    // theme --wp--preset--color--<slug>. WordPress core ships its own generic
    // preset list (vivid-red, pale-pink, …) on every site, so those slugs are
    // not the owner's choice and are left out. Resolved through computed style,
    // so var() chains and inline <style> blocks both land as a plain colour.
    themePalette = await p.evaluate(() => {
      const CORE = /^--wp--preset--color--(black|white|cyan-bluish-gray|pale-pink|vivid-red|luminous-vivid-orange|luminous-vivid-amber|light-green-cyan|vivid-green-cyan|pale-cyan-blue|vivid-cyan-blue|vivid-purple)$/;
      const WANT = /^--(awb-color\d+|e-global-color-[a-z0-9]+|wp--preset--color--[a-z0-9-]+)$/;
      const names = new Set();
      for (const sheet of [...document.styleSheets]) {
        let rules; try { rules = sheet.cssRules; } catch (e) { continue; }   // cross-origin sheet
        for (const r of [...(rules || [])]) {
          if (!r.style) continue;
          for (const n of [...r.style]) if (WANT.test(n) && !CORE.test(n)) names.add(n);
        }
      }
      const cs = getComputedStyle(document.documentElement);
      const probe = document.createElement("i"); document.body.appendChild(probe);
      const out = [];
      for (const n of names) {
        const v = cs.getPropertyValue(n).trim();
        if (!v) continue;
        probe.style.color = ""; probe.style.color = v;
        const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(getComputedStyle(probe).color);
        if (!m || (m[4] !== undefined && parseFloat(m[4]) < 0.85)) continue;
        const hex = "#" + [m[1], m[2], m[3]].map((x) => (+x).toString(16).padStart(2, "0")).join("");
        if (!out.includes(hex)) out.push(hex);
      }
      probe.remove();
      return out.slice(0, 16);
    }).catch(() => []);
    if (themePalette.length) log(`theme palette: ${themePalette.join(" ")}`);

    const H = await p.evaluate(() => (document.body || document.documentElement).scrollHeight);
    for (const y of [0, Math.floor(H * 0.4), Math.max(0, H - 1400)]) {
      await p.evaluate((yy) => window.scrollTo(0, yy), y);
      await p.waitForTimeout(1100);
      shots.push((await p.screenshot({ type: "jpeg", quality: 62 })).toString("base64"));
    }
    const collect = () => [...document.images]
      .filter((i) => i.naturalWidth > 250 && !/logo|icon|sprite|favicon/i.test(i.currentSrc || ""))
      .map((i) => ({ src: i.currentSrc, w: i.naturalWidth, h: i.naturalHeight, alt: i.alt || "" }));
    liveImages = await p.evaluate(collect);
    const subs = await p.evaluate(() => [...document.querySelectorAll("a")]
      .map((a) => ({ href: a.href, t: ((a.textContent || "") + " " + a.href).trim().toLowerCase() }))
      .filter((x) => x.href.startsWith(location.origin) && x.href.replace(/[#?].*$/, "") !== location.href.replace(/[#?].*$/, "")));
    const kindOf = (t) => /service|treatment|menu/.test(t) ? "services" : /about|team|meet|staff|provider/.test(t) ? "about" : /contact|location|visit[-_ ]us/.test(t) ? "contact" : /gallery/.test(t) ? "gallery" : null;
    const picked = new Map();
    for (const s2 of subs) { const k = kindOf(s2.t); if (k && !picked.has(k)) picked.set(k, s2.href); }
    for (const [kind, sub] of [...picked].slice(0, 4)) {
      try {
        await p.goto(sub, { waitUntil: "networkidle", timeout: 40000 }).catch(() => {});
        await killOverlays(p);
        await p.evaluate(async () => { const s = (ms) => new Promise((r) => setTimeout(r, ms)); for (let y = 0; y < document.body.scrollHeight; y += 500) { window.scrollTo(0, y); await s(140); } window.scrollTo(0, 0); await s(400); });
        liveImages.push(...await p.evaluate(collect));
        subShots.push({ kind, b64: (await p.screenshot({ type: "jpeg", quality: 55 })).toString("base64") });
        const f = await p.evaluate(() => ({
          headings: [...document.querySelectorAll("h1,h2,h3")].map((h) => (h.textContent || "").trim().replace(/\s+/g, " ").slice(0, 90)).filter(Boolean).slice(0, 25),
          text: (document.body.innerText || "").replace(/\s+/g, " ").slice(0, 3500),
        }));
        subFacts.push({ kind, url: sub, ...f });
        log(`crawled ${kind} page ${sub.replace(full, "/")}`);
      } catch (e) { /* best effort */ }
    }
    await b.close();
    log(`screenshots captured: ${shots.length} shots · ${liveImages.length} live image(s) harvested`);
  } catch (e) { log(`screenshots skipped: ${e.message.slice(0, 80)}`); }

  const seen = new Set();
  const pool = [];
  for (const im of [...liveImages, ...uniqImages.map((u) => ({ src: u, w: 0, h: 0, alt: "" }))]) {
    const key = im.src.split("?")[0];
    if (!im.src || seen.has(key)) continue;
    seen.add(key); pool.push(im);
  }
  // The cap is a budget, not a preference: every image in it has to be assigned to
  // a slot inside a design brief with a fixed 16k output allowance, and each one is
  // a live URL check. But 30 was too tight — a directory-style reference yields 100+
  // and the services grid then ran out mid-row, leaving one image card per row and
  // the rest bare. Four pages need roughly 25-35 slots (hero, ~9 treatments, team,
  // page headers), so this leaves real surplus for the model to choose from.
  const IMAGE_CAP = Math.max(10, Number(process.env.DESIGNGEN_IMAGE_CAP || 60));
  // Cap the JUNK, not the good stuff: biggest content images first, so if the budget
  // does bite it drops thumbnails rather than hero-quality photography. DOM order
  // (the old behaviour) is arbitrary.
  const area = (im) => (im.w || 0) * (im.h || 0);
  pool.sort((a, b) => area(b) - area(a));
  const allImages = pool.slice(0, IMAGE_CAP);
  if (pool.length > allImages.length) {
    log(`image pool: ${pool.length} found, keeping the largest ${allImages.length} (DESIGNGEN_IMAGE_CAP)`);
  }

  log(`validating ${allImages.length} image link(s)`);
  // Chunked rather than one Promise.all over the whole pool: a directory reference
  // spreads its images across a dozen third-party hosts, and 100 simultaneous
  // requests draws rate-limiting that reads back as "broken image".
  const flags = [];
  for (let i = 0; i < allImages.length; i += 12) {
    flags.push(...await Promise.all(allImages.slice(i, i + 12).map((im) => checkUrl(im.src))));
  }
  const validImages = allImages.filter((_, i) => flags[i]);
  const brokenCount = allImages.length - validImages.length;
  if (brokenCount) log(`dropped ${brokenCount} of ${allImages.length} broken image link(s)`);
  if (ogImage && !(await checkUrl(ogImage))) ogImage = "";
  if (brand.logo && !(await checkUrl(brand.logo))) brand.logo = "";
  if (brand.videoPoster && !(await checkUrl(brand.videoPoster))) brand.videoPoster = "";
  if (brand.logo) log(`logo found: ${brand.logo.slice(0, 90)}`);

  const text = textOf(html).slice(0, 9000);
  return { url: r.url, title, metaDesc, headings, images: validImages, palette, computedPalette, themePalette, fonts, computedFonts, text, shots, subShots, subFacts,
    ogImage, logo: brand.logo, videoPoster: brand.videoPoster, hasHeroVideo: brand.hasHeroVideo };
}

// ---- deterministic brand tokens — ported verbatim ----------------------------
function hexRgb(h) { const m = /^#?([0-9a-f]{6})$/i.exec(h || ""); if (!m) return null; const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
function rgbHex(c) { return "#" + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join(""); }
function lum(c) { const f = c.map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]; }
function chroma(c) { return (Math.max(...c) - Math.min(...c)) / 255; }
function hue(c) {
  const [r, g, b] = c.map((v) => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (!d) return 0;
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
function hueDist(a, b) { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }
function mix(a, b, t) { return a.map((v, i) => v + (b[i] - v) * t); }

function brandTokens(palette) {
  const list = palette.map((p) => {
    const m = /^(#[0-9a-f]{6})\s*\(×(\d+)\)/i.exec(p) || /^(#[0-9a-f]{6})/i.exec(p);
    const c = m && hexRgb(m[1]);
    return c ? { hex: m[1].toLowerCase(), c, n: m && m[2] ? +m[2] : 1, L: lum(c), C: chroma(c), H: hue(c) } : null;
  }).filter(Boolean);

  const ink = list.filter((x) => x.L <= .26 && x.C < .3).sort((a, b) => b.n - a.n)[0];
  const INK = ink ? ink.c : hexRgb("#1b1d22");
  const brand = list.filter((x) => x.C >= .06 && x.C <= .45 && x.L > .12 && x.L < .78).sort((a, b) => b.n - a.n)[0];
  const BRAND = brand ? brand.c : hexRgb("#b08d57");
  const BH = hue(BRAND);
  const creamCand = list.filter((x) => x.L >= .84 && x.L <= .975 && x.C >= .02 && x.C <= .22 && hueDist(x.H, BH) <= 42).sort((a, b) => b.n - a.n)[0];
  const CREAM = creamCand ? creamCand.c : mix(hexRgb("#ffffff"), BRAND, .11);
  const BG = mix(hexRgb("#ffffff"), BRAND, .015);
  const ON_BRAND = lum(BRAND) > .52 ? mix(INK, hexRgb("#000000"), .25) : hexRgb("#ffffff");
  return {
    ink: rgbHex(INK), bg: rgbHex(BG), cream: rgbHex(CREAM),
    brand: rgbHex(BRAND), onBrand: rgbHex(ON_BRAND),
    inkBand: rgbHex(mix(INK, hexRgb("#000000"), .28)),
  };
}

// ---- motion layer, adapted for the gitops pipeline ---------------------------
// design-gen links /assets/{system,premium}.css + premium.js. Our gitops compiler
// hoists <style> into WordPress custom_css and strips <script> from html widgets,
// so instead we INLINE the two stylesheets as <style> (system's `.ds` base is
// rewritten to `body`, since the compiler drops the body tag+class), and carry
// premium.js as a page-end <script> for the local preview only (the compiler
// strips it and re-ships it as the site-wide g99-site-js snippet — see the
// assets/site.js the engine writes and compile.js's snippet emission).
const NAV_SHIM = `\n/* mobile nav toggle (design system: .c-nav__links.is-open) */\n(function(){var t=document.querySelector('.c-nav__toggle')||document.getElementById('navToggle');var l=document.querySelector('.c-nav__links')||document.getElementById('navLinks')||document.getElementById('navMenu');if(t&&l)t.addEventListener('click',function(){l.classList.toggle('is-open');l.classList.toggle('is-active');});})();\n`;
const SITE_JS = PREMIUM_JS + NAV_SHIM;
// system.css scopes its base reset + typography under `.ds` (which design-gen puts
// on <body>). The compiler extracts body INNER html and drops the body tag, so the
// `.ds` ancestor would vanish and the base styles with it. `.ds` → `body` keeps the
// exact same intent (whole-page scope) on a selector that survives.
const SYSTEM_CSS_WP = SYSTEM_CSS.replace(/\.ds\b/g, "body");

// Authoritative brand-token block. The build prompt hands the model the exact
// computed tokens, but Gemini still sometimes copies a vendor colour it saw on
// the reference (e.g. ruma.com's #e9e6ed lavender-grey as --cream), which then
// tints every .u-cream band the wrong hue. Appending the real tokens LAST (same
// :root specificity → last wins) makes the palette deterministic regardless.
function tokenOverrideCss(TOK) {
  // 1) lock the six tokens to the computed values (model sometimes copies a vendor
  //    colour into --cream etc.). 2) Palette lock: headings take their band's colour
  //    (white on dark, ink on light — system default) and inline emphasis is the one
  //    brand accent, overriding any off-brand colour the model hardcoded on them
  //    (e.g. a teal heading). h4 is left alone (.c-foot h4 is intentionally #fff).
  return `:root{--ink:${TOK.ink};--bg:${TOK.bg};--cream:${TOK.cream};--brand:${TOK.brand};--on-brand:${TOK.onBrand};--ink-band:${TOK.inkBand};}\n`
    + `body :is(h1,h2,h3){color:inherit!important}\n`
    + `body .u-em{color:var(--brand)!important}`;
}

// ---- deterministic output QC --------------------------------------------------
// Two classes of defect the model reproduces regardless of what the prompt says,
// and both are mechanically checkable — so they are enforced here rather than
// asked for. Site-agnostic: everything is derived from the page's own colours.
const _hex = (h) => { const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(h.trim()); if (!m) return null;
  let s = m[1]; if (s.length === 3) s = s.split("").map((c) => c + c).join("");
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16)); };
const _rgb = (s) => { const h = _hex(s); if (h) return h;
  const m = /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(s); return m ? [+m[1], +m[2], +m[3]] : null; };
const _lum = (c) => { const f = c.map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); });
  return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]; };
const contrastRatio = (a, b) => { const [x, y] = [_lum(a), _lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };

/**
 * Rewrite unreadable literal text colours to the design system's own on-brand token.
 *
 * The tokens block already computes an accessible pairing (brandTokens derives
 * ON_BRAND from the brand's luminance) and is injected last so it wins the
 * cascade — but the model writes literal hexes like `color:#ffffff;
 * background:#c0ccaa` on .c-btn, which bypasses the token entirely. That measured
 * 1.69:1 against a 4.5 requirement: the button text blends into the button. It
 * also differs page to page, because each page is a separate generation, which is
 * why one page's CTA reads fine and another's does not.
 *
 * Only rules that set BOTH colour and background are touched, only when the pair
 * actually fails WCAG AA for its own font size, and the replacement is whichever
 * of the token / ink / white clears the bar best — so the fix works for a light
 * brand or a dark one without knowing which this site has.
 */
function enforceContrast(html, TOK, opts = {}) {
  const onBrand = _hex(TOK.onBrand) || [0, 0, 0];
  const ink = _hex(TOK.ink) || [0, 0, 0];
  let fixed = 0;
  // Every custom property the document defines, not just the six design tokens:
  // pages invent their own (`--white`, `--dark`, `--sage`…) and a pairing written
  // with one is just as unreadable. Collected first so the six authoritative
  // tokens below overwrite any page-local redefinition of the same name.
  const docTokens = {};
  for (const m of html.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6}|rgba?\([^)]*\))/gi)) {
    docTokens[m[1].toLowerCase()] = m[2];
  }
  const out = html.replace(/<style([^>]*)>([\s\S]*?)<\/style>/gi, (whole, attrs, css) => {
    // system/premium are vendored and correct by construction — never touch them.
    if (/data-dg="(system|premium)"/.test(attrs)) return whole;
    // The "tokens" block is only partly vendored: unifyChrome appends home's own
    // chrome rules there with var() already resolved, so real defects live in it.
    // Opt in explicitly, and only for the appended chrome — not the :root lock.
    if (/data-dg="tokens"/.test(attrs)) {
      if (!opts.includeResolvedChrome) return whole;
      const marker = css.indexOf("g99 canonical chrome styles");
      if (marker < 0) return whole;
      const head = css.slice(0, marker), tail = css.slice(marker);
      const r = enforceContrast(`<style>${tail}</style>`, TOK, {});
      fixed += r.fixed;
      return `<style${attrs}>${head}${r.html.replace(/^<style>|<\/style>$/g, "")}</style>`;
    }
    const next = css.replace(/([^{}]+)\{([^{}]*)\}/g, (rule, sel, body) => {
      const fg = /(?:^|[;\s])color\s*:\s*([^;!]+)/i.exec(body);
      const bg = /background(?:-color)?\s*:\s*([^;!]+)/i.exec(body);
      if (!fg || !bg) return rule;
      // Resolve the design tokens by hand: on the HOME page the rule is still
      // `background: var(--brand)` — the literals only appear after unifyChrome
      // runs resolveVars — so a literal-only check would miss the defect exactly
      // where it is authored and only catch the copies.
      const tokenMap = { ...docTokens, "--brand": TOK.brand, "--on-brand": TOK.onBrand,
        "--ink": TOK.ink, "--cream": TOK.cream, "--bg": TOK.bg, "--ink-band": TOK.inkBand };
      const deref = (v) => {
        const m = /var\(\s*(--[a-z0-9-]+)\s*\)/i.exec(v);
        return m ? (tokenMap[m[1].toLowerCase()] || null) : v;
      };
      const fgv = deref(fg[1]), bgv = deref(bg[1]);
      if (!fgv || !bgv) return rule;
      const F = _rgb(fgv), B = _rgb(bgv);
      // A translucent background composites over whatever is behind it, which we
      // cannot know from the stylesheet — leave those alone rather than guess.
      if (!F || !B || /rgba\([^)]*,\s*0?\.\d+\s*\)/i.test(bg[1])) return rule;
      const fs = /font-size\s*:\s*([\d.]+)rem/i.exec(body);
      const px = fs ? parseFloat(fs[1]) * 16 : 16;
      const bold = /font-weight\s*:\s*(?:[6-9]00|bold)/i.test(body);
      const need = (px >= 24 || (px >= 18.66 && bold)) ? 3 : 4.5;
      if (contrastRatio(F, B) >= need) return rule;
      // Preference order, not "highest ratio": the token first, because it is the
      // one value that is identical on every page — swapping in a raw #000000
      // because it scores higher would fix the contrast and keep the
      // page-to-page inconsistency that made one CTA readable and the next not.
      // Ink and white are fallbacks for when the token itself cannot clear the bar.
      const best = [["var(--on-brand)", onBrand], [TOK.ink, ink], ["#ffffff", [255, 255, 255]]]
        .map(([v, c]) => ({ v, r: contrastRatio(c, B) }))
        .find((x) => x.r >= need)
        || null;
      if (!best) return rule;                               // nothing readable — leave as authored
      fixed++;
      return rule.replace(fg[0], fg[0].replace(fg[1], ` ${best.v}`));
    });
    return `<style${attrs}>${next}</style>`;
  });
  return { html: out, fixed };
}

/**
 * Make a failed image collapse its frame instead of leaving an empty box.
 *
 * The model puts `onerror="this.style.display='none'"` on every <img>. That hides
 * the image and leaves its styled wrapper — the aspect-ratio box, the offset
 * brand border, the cream fill — as a blank panel. With a dozen-plus cross-origin
 * images per page, one transient failure is enough for a visitor to see it.
 *
 * Hiding the wrapper is the same one-liner but removes the whole slot, so the
 * layout closes up rather than displaying a hole.
 */
function collapseBrokenImageFrames(html) {
  let fixed = 0;
  const out = html.replace(/onerror\s*=\s*"this\.style\.display='none'"/gi, () => {
    fixed++;
    // Walk up at most two wrappers: enough for figure > div > img, and it stops
    // at the section so a failure never blanks a whole band.
    return `onerror="var e=this,p=e.parentElement;e.style.display='none';` +
      `if(p&&p.children.length===1){p.style.display='none';` +
      `var g=p.parentElement;if(g&&g.children.length===1)g.style.display='none';}"`;
  });
  return { html: out, fixed };
}

/**
 * Contrast, measured on the RENDERED page instead of guessed from the stylesheet.
 *
 * enforceContrast above can only judge a rule that sets colour and background
 * together. Most real failures do not look like that. On job 217 the nav links
 * were `.c-nav__links a{color:#3a3a3a}` — a light-header colour — sitting on
 * `.c-nav{background:var(--ink-band)}`, a dark-header background from the
 * vendored system. Different rules, different elements, 1.85:1, and invisible to
 * any static scan because the background is INHERITED. That page shipped with 51
 * such failures across four pages.
 *
 * So this loads each page in the browser that is already a dependency, walks the
 * text, and resolves the effective background the way a human eye does — up the
 * tree to the first opaque ancestor. Failures are grouped by the selector that
 * can fix them, so ~51 element failures collapse into a handful of override rules
 * rather than 51 inline patches.
 *
 * The replacement is chosen to keep the design's intent: a darkened or lightened
 * version of the ORIGINAL colour is tried first, so a gold-on-white link stays
 * recognisably gold instead of turning black. Only when no variant of the
 * author's colour can pass does it fall back to the tokens.
 */
function pickReadable(fg, bg, TOK, need) {
  const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  const ok = (c) => contrastRatio(c, bg) >= need;
  // 1) the author's own colour, darkened then lightened in steps — keeps the hue.
  for (const target of [[0, 0, 0], [255, 255, 255]]) {
    for (const t of [0.15, 0.3, 0.45, 0.6, 0.75, 0.9]) {
      const c = mix(fg, target, t);
      if (ok(c)) return c;
    }
  }
  // 2) the design tokens, then the absolutes.
  for (const hex of [TOK.onBrand, TOK.ink, "#ffffff", "#000000"]) {
    const c = _hex(hex || "");
    if (c && ok(c)) return c;
  }
  return null;
}

/**
 * Two header defects that only exist once the page is laid out.
 *
 * FULL-BLEED. A sticky header is expected to span the window. On a 2026-09-18
 * build the painted element was `header.c-nav` (1232px) nested inside a
 * max-width `.u-wrap` (1280px) inside a full-width `.c-nav-sticky-wrap` (1440px),
 * so the bar floated with 104px of dark page showing either side. The background
 * was simply on the wrong element — the fix moves it out to the full-width
 * ancestor and makes the inner one transparent, which changes no layout.
 *
 * LOGO INK. The same build put a white-ink SVG on a white header: present,
 * correct, invisible. Whether a logo reads is a question about the rendered
 * pixels, so it is answered here rather than guessed from the markup.
 */
async function auditHeaderRendering(siteDir, log) {
  let browser;
  const totals = { fullBleed: 0, logo: 0, empty: 0, mobileNav: 0, mobileCta: 0 };
  try {
    const { chromium } = require("playwright");
    browser = await chromium.launch();
    for (const pg of PAGE_DEFS) {
      const file = path.join(siteDir, pg.file);
      if (!fs.existsSync(file)) continue;
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      try {
        await page.goto("file:///" + file.split(path.sep).join("/"), { waitUntil: "load", timeout: 30000 });
        const r = await page.evaluate(() => {
          const parse = (s) => { const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(s); return m ? { c: [+m[1], +m[2], +m[3]], a: m[4] === undefined ? 1 : +m[4] } : null; };
          const selOf = (el) => {
            const own = [...el.classList].filter((c) => !/^(is-|has-)/.test(c))[0];
            return own ? `${el.tagName.toLowerCase()}.${CSS.escape(own)}` : el.tagName.toLowerCase();
          };
          const out = { bleed: null, logo: null };
          // The painted header: the topmost sticky/fixed element that draws a
          // background, which is what the eye reads as "the bar".
          let painted = null;
          for (const el of document.querySelectorAll("header, .c-nav-wrap, .c-nav, nav")) {
            const cs = getComputedStyle(el);
            const bg = parse(cs.backgroundColor);
            if (!bg || bg.a < 0.5) continue;
            if (cs.position !== "sticky" && cs.position !== "fixed") {
              const anc = el.closest("[style*=sticky], .c-nav-wrap, .c-nav-sticky-wrap");
              if (!anc) continue;
            }
            painted = { el, cs, bg };
            break;
          }
          if (painted) {
            const b = painted.el.getBoundingClientRect();
            const shortBy = Math.round(window.innerWidth - b.width);
            if (shortBy > 8) {
              // Find the ancestor that does span the window — that is where the
              // background belongs.
              let n = painted.el.parentElement, full = null;
              while (n && n !== document.documentElement) {
                const nb = n.getBoundingClientRect();
                if (Math.round(window.innerWidth - nb.width) <= 2) { full = n; break; }
                n = n.parentElement;
              }
              if (full && full !== document.body) {
                out.bleed = { inner: selOf(painted.el), outer: selOf(full), shortBy,
                  bg: painted.cs.backgroundColor, backdrop: painted.cs.backdropFilter || "",
                  border: painted.cs.borderBottomWidth !== "0px" ? `${painted.cs.borderBottomWidth} ${painted.cs.borderBottomStyle} ${painted.cs.borderBottomColor}` : "" };
              }
            }
            // Logo ink vs the bar it sits on.
            const img = painted.el.querySelector("img") || (painted.el.closest("header") || document).querySelector("header img");
            if (img) {
              let n = img, bg = null;
              while (n && n !== document.documentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0.85) { bg = c.c; break; } n = n.parentElement; }
              out.logo = { sel: selOf(img.closest("a") || img), src: img.currentSrc || img.src, bg };
            }
          }
          return out;
        });

        const rules = [];
        if (r.bleed) {
          // Move the paint outward; the inner element keeps its layout and loses
          // only its background, so nothing shifts.
          rules.push(`${r.bleed.outer}{background:${r.bleed.bg};${r.bleed.backdrop && r.bleed.backdrop !== "none" ? `backdrop-filter:${r.bleed.backdrop};` : ""}${r.bleed.border ? `border-bottom:${r.bleed.border};` : ""}}`);
          rules.push(`${r.bleed.inner}{background:transparent;border-bottom:0}`);
          totals.fullBleed++;
          log(`${pg.label}: header bar was ${r.bleed.shortBy}px short of the window — background moved to ${r.bleed.outer}`);
        }
        if (r.logo && r.logo.bg) {
          // Fetched rather than sampled on canvas: the logo is usually cross-origin,
          // which taints the canvas and makes pixel reads throw.
          const ink = await logoInkLuminance(r.logo.src);
          if (ink !== null) {
            const bgL = _lum(r.logo.bg);
            if (Math.abs(ink - bgL) < 0.22) {
              // Invisible against its own bar. brightness(0) paints it solid dark;
              // adding invert(1) paints it solid light for a dark bar.
              const filter = bgL > 0.5 ? "brightness(0)" : "brightness(0) invert(1)";
              rules.push(`${r.logo.sel} img{filter:${filter}}`);
              totals.logo++;
              log(`${pg.label}: logo ink (${ink.toFixed(2)}) too close to the header (${bgL.toFixed(2)}) — applying ${filter}`);
            }
          }
        }
        // Layout defects that only show at a real viewport, desktop then phone.
        const layout = await page.evaluate(() => {
          const out = { empties: [] };
          const selOf = (el) => {
            const own = [...el.classList].filter((c) => !/^(is-|has-)/.test(c))[0];
            return own ? `${el.tagName.toLowerCase()}.${CSS.escape(own)}` : "";
          };
          // A styled box holding nothing: no text, no media, no background image.
          document.querySelectorAll("div,figure,section").forEach((e) => {
            const q = e.getBoundingClientRect();
            if (q.width < 120 || q.height < 90) return;
            if (e.textContent.trim()) return;
            if ([...e.querySelectorAll("img,svg,video,iframe")].some((x) => x.getBoundingClientRect().height > 4)) return;
            if (getComputedStyle(e).backgroundImage !== "none") return;
            const s = selOf(e);
            if (s) out.empties.push(s);
          });
          return out;
        });
        for (const s of [...new Set(layout.empties)]) {
          rules.push(`${s}:empty{display:none}`);
          totals.empty++;
          log(`${pg.label}: empty styled box ${s} hidden`);
        }

        // Phone width: the nav list and the hamburger must not both be visible,
        // and the header CTA must not crowd them out. Observed at 390px: logo,
        // a full-size BOOK NOW and a hamburger sharing one 390px bar.
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(250);
        const mob = await page.evaluate(() => {
          const vis = (el) => el && getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0;
          const selOf = (el) => { const c = [...el.classList].filter((x) => !/^(is-|has-)/.test(x))[0]; return c ? `${el.tagName.toLowerCase()}.${CSS.escape(c)}` : ""; };
          const hdr = document.querySelector("header");
          if (!hdr) return null;
          const toggle = hdr.querySelector(".c-nav__toggle, button[aria-label*='menu' i], .nav-toggle, .menu-toggle");
          const list = hdr.querySelector(".c-nav__links, nav ul, #menu");
          const cta = hdr.querySelector("a.c-btn, .c-nav__cta a, a[class*='btn']");
          const wide = [...hdr.children].some((c) => c.getBoundingClientRect().right > window.innerWidth + 2);
          return {
            bothVisible: vis(toggle) && vis(list),
            listSel: list ? selOf(list) : "",
            ctaSel: cta ? selOf(cta) : "",
            ctaWidth: cta ? Math.round(cta.getBoundingClientRect().width) : 0,
            overflowing: wide,
          };
        });
        if (mob && mob.bothVisible && mob.listSel) {
          rules.push(`@media (max-width:820px){header ${mob.listSel}:not(.is-open){display:none}}`);
          totals.mobileNav++;
          log(`${pg.label}: nav list and hamburger were both showing at 390px — list hidden until opened`);
        }
        if (mob && mob.ctaSel && (mob.ctaWidth > 120 || mob.overflowing)) {
          rules.push(`@media (max-width:560px){header ${mob.ctaSel}{display:none}}`);
          totals.mobileCta++;
          log(`${pg.label}: header CTA was ${mob.ctaWidth}px wide on a 390px bar — hidden below 560px`);
        }
        await page.setViewportSize({ width: 1440, height: 900 });

        if (rules.length) {
          const css = `<style data-dg="header-fix">\n${rules.join("\n")}\n</style>\n`;
          let html = fs.readFileSync(file, "utf8");
          html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, css + "</head>") : css + html;
          fs.writeFileSync(file, html);
        }
      } finally { await page.close().catch(() => {}); }
    }
  } catch (e) {
    log(`header audit skipped: ${String(e.message).slice(0, 80)}`);
  } finally { if (browser) await browser.close().catch(() => {}); }
  return totals;
}

/** Mean luminance of a logo's actual ink, or null if it cannot be judged. */
async function logoInkLuminance(src) {
  try {
    if (!/^https?:/i.test(src)) return null;
    const r = await fetch(src, { headers: BROWSER_HEADERS });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (/\.svg(\?|$)/i.test(src) || buf.slice(0, 200).toString("utf8").includes("<svg")) {
      // SVG: read the declared paint. Cheaper and more reliable than rasterising,
      // and a wordmark's fill is exactly what decides whether it reads.
      const txt = buf.toString("utf8").slice(0, 60000);
      const cols = [...txt.matchAll(/(?:fill|stroke)\s*[:=]\s*["']?(#[0-9a-fA-F]{3,6}|white|black)/g)]
        .map((m) => m[1].toLowerCase())
        .filter((c) => c !== "none");
      if (!cols.length) return null;
      const vals = cols.map((c) => c === "white" ? 1 : c === "black" ? 0 : (_hex(c) ? _lum(_hex(c)) : null)).filter((v) => v !== null);
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    }
    // Raster: sharp is already a dependency for the image work.
    const sharp = require("sharp");
    const st = await sharp(buf).ensureAlpha().stats();
    // Weight by the alpha channel so transparent padding does not dominate.
    const [rC, gC, bC] = st.channels;
    return _lum([rC.mean, gC.mean, bC.mean]);
  } catch (e) { return null; }
}

async function auditRenderedContrast(siteDir, TOK, log) {
  let browser;
  const totals = { checked: 0, failed: 0, fixed: 0, rules: 0 };
  try {
    const { chromium } = require("playwright");
    browser = await chromium.launch();
    for (const pg of PAGE_DEFS) {
      const file = path.join(siteDir, pg.file);
      if (!fs.existsSync(file)) continue;
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      try {
        await page.goto("file:///" + file.split(path.sep).join("/"), { waitUntil: "load", timeout: 30000 });
        const found = await page.evaluate(() => {
          const parse = (s) => { const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(s); return m ? { c: [+m[1], +m[2], +m[3]], a: m[4] === undefined ? 1 : +m[4] } : null; };
          // What the eye sees behind the text: the nearest ancestor that actually
          // paints. A translucent or unset background shows its parent through.
          // Also report WHICH ancestor painted it. That element's class is what
          // makes an override context-specific: the same `.u-eyebrow` on a cream
          // band and on a dark band needs two different colours, and scoping each
          // rule by its background owner is what lets both exist without one
          // silently overriding the other.
          const bgOf = (el) => {
            let n = el;
            while (n && n !== document.documentElement) {
              const b = parse(getComputedStyle(n).backgroundColor);
              if (b && b.a > 0.85) {
                // Self-painted (a button carrying its own fill): the element's own
                // selector already implies this background, and scoping by it would
                // build an impossible `.c-btn a.c-btn` descendant selector that
                // matches nothing — which is how BOOK NOW stayed white on gold.
                if (n === el) return { c: b.c, owner: "" };
                const cls = [...n.classList].filter((c) => !/^(is-|has-|u-anim)/.test(c))[0] || "";
                return { c: b.c, owner: cls };
              }
              n = n.parentElement;
            }
            return { c: [255, 255, 255], owner: "" };
          };
          // The selector that can fix this element AND its siblings — the element's
          // own class where it has one, otherwise scoped by its nearest classed
          // ancestor so the override cannot leak across the page.
          const selOf = (el) => {
            const own = [...el.classList].filter((c) => !/^(is-|has-|u-anim)/.test(c))[0];
            if (own) return `${el.tagName.toLowerCase()}.${CSS.escape(own)}`;
            let p = el.parentElement;
            while (p && p !== document.body) {
              const pc = [...p.classList].filter((c) => !/^(is-|has-|u-anim)/.test(c))[0];
              if (pc) return `.${CSS.escape(pc)} ${el.tagName.toLowerCase()}`;
              p = p.parentElement;
            }
            return el.tagName.toLowerCase();
          };
          const out = []; let checked = 0;
          document.querySelectorAll("p,a,span,li,h1,h2,h3,h4,h5,button,label,td,th,strong,em,div").forEach((el) => {
            if (el.children.length) return;                         // text-bearing leaves only
            const text = (el.textContent || "").trim();
            if (text.length < 2) return;
            const cs = getComputedStyle(el);
            if (cs.visibility === "hidden" || cs.display === "none" || parseFloat(cs.opacity) < 0.15) return;
            const r = el.getBoundingClientRect();
            if (r.width < 4 || r.height < 4) return;
            const f = parse(cs.color);
            if (!f || f.a < 0.85) return;
            checked++;
            const b = bgOf(el);
            out.push({ sel: selOf(el), fg: f.c, bg: b.c, bgOwner: b.owner,
              px: parseFloat(cs.fontSize), bold: parseInt(cs.fontWeight, 10) >= 600,
              sample: text.slice(0, 30) });
          });
          return { checked, items: out };
        });
        totals.checked += found.checked;

        // Group by SELECTOR, keeping every context it appears in. One selector can
        // land on two different backgrounds — `.u-eyebrow` on cream and again on a
        // dark band — and a single override has to satisfy both, because CSS gives
        // us one declaration per selector. Grouping by (selector+background) instead
        // emits two rules for the same selector, and the second silently wins on
        // both. So the contexts are collected here and the colour is chosen against
        // the hardest of them below.
        // Keyed by selector AND the ancestor that paints behind it, so the same
        // class on two different bands yields two independent, non-colliding rules.
        const groups = new Map();
        for (const it of found.items) {
          const need = (it.px >= 24 || (it.px >= 18.66 && it.bold)) ? 3 : 4.5;
          if (contrastRatio(it.fg, it.bg) >= need) continue;
          totals.failed++;
          const key = `${it.bgOwner}|${it.sel}|${it.fg.join(",")}`;
          if (!groups.has(key)) groups.set(key, { ...it, need, n: 0 });
          const g = groups.get(key);
          g.n++;
          g.need = Math.max(g.need, need);                           // hardest requirement wins
        }
        // An element can match several of these selectors at once — a CTA is both
        // `a.c-btn` and `.u-split a`, and those have EQUAL specificity, so source
        // order alone decided which fix landed. The ancestor-scoped rule was
        // computed for a different background, so it produced gold text on a gold
        // button. An element's own class describes it better than its
        // surroundings do, so those rules are emitted last (winning ties) and
        // carry a doubled class so they also outrank anything more specific that
        // a future selector shape might produce.
        const own = [], scoped = [];
        for (const g of groups.values()) {
          const c = pickReadable(g.fg, g.bg, TOK, g.need);
          if (!c) continue;                                          // nothing readable — leave it
          const isOwn = /^[a-z0-9]+\./i.test(g.sel);                 // "a.c-btn" vs ".u-split a"
          // Own-class rules get their class doubled so they outrank an
          // ancestor-scoped rule of otherwise equal specificity — an element is
          // described better by what it IS than by what it sits inside.
          const base = isOwn ? g.sel + g.sel.slice(g.sel.indexOf(".")) : g.sel;
          const sel = g.bgOwner ? `.${g.bgOwner} ${base}` : base;
          (isOwn ? own : scoped).push(`${sel}{color:${rgbHex(c)} !important}`);
          totals.fixed += g.n;
        }
        const rules = [...scoped, ...own];
        if (rules.length) {
          totals.rules += rules.length;
          const css = `<style data-dg="contrast-fix">\n/* measured on the rendered page; see auditRenderedContrast */\n${rules.join("\n")}\n</style>\n`;
          let html = fs.readFileSync(file, "utf8");
          html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, css + "</head>") : css + html;
          fs.writeFileSync(file, html);
          log(`${pg.label}: ${rules.length} contrast override(s) for ${[...groups.values()].reduce((a, g) => a + g.n, 0)} element(s)`);
        }
      } finally { await page.close().catch(() => {}); }
    }
  } catch (e) {
    log(`rendered-contrast audit skipped: ${String(e.message).slice(0, 80)}`);
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
  return totals;
}

function withMotionLayer(html, tokensCss = "") {
  // system base first (page CSS may override), premium last (only adds).
  if (/<head[^>]*>/i.test(html)) html = html.replace(/<head[^>]*>/i, (m) => `${m}\n<style data-dg="system">\n${SYSTEM_CSS_WP}\n</style>\n`);
  else html = `<style data-dg="system">\n${SYSTEM_CSS_WP}\n</style>\n` + html;
  // premium motion CSS, then the authoritative token override — injected in this
  // order right before </head> so tokens are the very last rule the compiler sees.
  const premiumStyle = `<style data-dg="premium">\n${PREMIUM_CSS}\n</style>\n`
    + (tokensCss ? `<style data-dg="tokens">\n${tokensCss}\n</style>\n` : "");
  html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, premiumStyle + "</head>") : premiumStyle + html;
  // page-end script: preview-only; the gitops compiler strips it and re-ships it as
  // the g99-site-js snippet. Guard against a stray </script> in the JS breaking it.
  const scriptTag = `\n<script>\n${SITE_JS.replace(/<\/script>/gi, "<\\/script>")}\n</script>\n`;
  html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, scriptTag + "</body>") : html + scriptTag;
  return html;
}

// ---- pipeline ----------------------------------------------------------------
const PAGE_DEFS = [
  { key: "", file: "index.html", label: "Home", tokens: 60000, extra: `Build the HOME page: follow the "PAGE: HOME" block of the design prompt exactly — every section, in order, with its assigned images.` },
  { key: "services", file: "services.html", label: "Services", tokens: 50000, extra: `Build the SERVICES page: follow the "PAGE: SERVICES" block of the design prompt exactly — page-header band WITH its assigned background image, every service card WITH its assigned image — image coverage is ALL-OR-NOTHING PER GRID (every card in a grid has its own image, or every card in it is text-only; never one photo beside bare cards) — grouped into categories with an editorial, alternating-band layout. This page must look as designed and premium as the home page — never a flat list. End with the CTA band and the same footer as home.` },
  { key: "about", file: "about.html", label: "About", tokens: 45000, extra: `Build the ABOUT page: follow the "PAGE: ABOUT" block of the design prompt exactly — page-header band with its assigned image, story, values, team grid with each assigned [portrait] matched to its named person (all-or-nothing), stats if specified, CTA band, same footer as home.` },
  { key: "contact", file: "contact.html", label: "Contact", tokens: 40000, extra: `Build the CONTACT page: follow the "PAGE: CONTACT" block of the design prompt exactly — page-header band with its assigned image, contact details ONLY from the data (omit anything missing), a simple contact form (non-functional), an embedded Google Maps iframe ONLY if a street address exists in the data (src="https://maps.google.com/maps?q=<url-encoded address>&output=embed"), same footer as home.` },
];
const MIN_KB = 14;

// Gemini writes each page as an independent document, so the header (nav
// labels, mobile drawer markup, phone/CTA) and footer (columns, hours, socials)
// come out slightly different per page even though they share one design
// system — the site reads as 4 stitched-together sites instead of one. The
// home page's chrome is the canonical version; every other page's <header> and
// <footer> are replaced with it byte-for-byte, keeping only that page's own
// active-nav-link state (aria-current="page" / a matching "is-active" class).
// Brace-aware CSS rule collector: pulls every rule (keeping @media wrappers
// intact) whose selector references one of the given class tokens. Matching
// is substring-based on purpose — a token of "c-btn" also catches the
// "c-btn--light" modifier selector, since ".c-btn--light" contains ".c-btn".
function collectRulesForTokens(css, tokens) {
  if (!tokens.length) return "";
  const testSel = (sel) => tokens.some((t) => sel.includes("." + t));
  const walk = (block) => {
    const out = [];
    let i = 0;
    while (i < block.length) {
      const open = block.indexOf("{", i);
      if (open < 0) break;
      const header = block.slice(i, open).trim();
      let depth = 1, j = open + 1;
      while (j < block.length && depth) { if (block[j] === "{") depth++; else if (block[j] === "}") depth--; j++; }
      const body = block.slice(open + 1, j - 1);
      if (/^@media/.test(header)) { const inner = walk(body); if (inner) out.push(header + "{" + inner + "}"); }
      else if (/^@/.test(header)) { /* @import/@font-face etc — never chrome rules */ }
      else if (testSel(header)) out.push(header + "{" + body + "}");
      i = j;
    }
    return out.join("\n");
  };
  return walk(css);
}

// Merge every :root{...} block in document order, later re-declarations of
// the SAME property winning (mirrors real CSS custom-property cascade) —
// gives one token -> literal-value map for the page.
function collectRootTokens(css) {
  const map = {};
  const rootBlocks = css.match(/:root\s*\{[^}]*\}/g) || [];
  for (const block of rootBlocks) {
    for (const m of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) map[m[1]] = m[2].trim();
  }
  return map;
}

// Resolve simple `var(--token)` references (no fallback arg) to their literal
// value from `tokens`. A rule copied from home can use a custom property that
// is only ever DEFINED on home's own page (e.g. `--dark-band`, a one-off Gemini
// wrote for that page's footer, never added to the shared system tokens) — the
// class-token collector copies the RULE but not the :root declaration behind
// it, so on every other page the property is unset and the value falls back to
// CSS's initial value (transparent, for a background) — the reported bug.
// Resolving to a literal here makes the injected CSS self-contained.
function resolveVars(css, tokens) {
  return css.replace(/var\((--[\w-]+)\)/g, (m, name) => (tokens[name] != null ? tokens[name] : m));
}

function unifyChrome(pages, siteDir, log) {
  const home = pages.home;
  if (!home) return;
  const extract = (html, tag) => {
    const m = html.match(new RegExp(`<${tag}\\b[\\s\\S]*?</${tag}>`, "i"));
    return m ? m[0] : null;
  };
  // The nav bar is NOT reliably a `<header>` tag — one generation used
  // `<header class="c-hero">` for the HOME PAGE'S OWN HERO SECTION (nav was a
  // bare `<nav>`), and blindly copying "the first <header>" replaced every
  // other page's unique hero/pagehead with home's hero, deleting their real
  // nav entirely (reported live: every page but home lost its header). Identify
  // the nav TAG NAME by content (must link to >=2 of the site's own pages, must
  // NOT contain an <h1> — a hero/pagehead always has the page's h1, a nav bar
  // never does) via cheerio, then extract the exact raw substring by REGEX using
  // that tag name — cheerio's serialized re-render is not guaranteed byte-
  // identical to the source, and a substring replace on a near-match silently
  // no-ops, so cheerio here is only ever used to pick which tag to trust, never
  // as the text that gets spliced back in.
  const navTagOf = (html) => {
    const cheerio = require("cheerio");
    const $ = cheerio.load(html);
    const pagePat = /(^|\/)(index\.html|services\.html|about\.html|contact\.html)(#|$|\?)|^\/(services|about|contact)?\/?$/i;
    for (const el of [...$("header, nav")]) {
      const $el = $(el);
      if ($el.find("h1").length) continue;
      const hrefs = new Set($el.find("a[href]").map((_, a) => $(a).attr("href")).get().filter((h) => pagePat.test(h)));
      if (hrefs.size >= 2) return el.tagName && el.tagName.toLowerCase();
    }
    return null;
  };
  const homeNavTag = navTagOf(home);
  const homeHeader = homeNavTag && extract(home, homeNavTag);
  const homeFooterRaw = extract(home, "footer");
  // Defense in depth on footer too: a footer should never carry the page's
  // main heading either.
  const homeFooter = homeFooterRaw && !/<h1\b/i.test(homeFooterRaw) ? homeFooterRaw : null;
  if (homeFooterRaw && !homeFooter) log("unifyChrome: home's <footer> contains an <h1> — skipping footer unification as unsafe");
  if (!homeHeader && !homeFooter) { log("unifyChrome: could not confidently identify a shared nav or footer — skipping chrome unification"); return; }
  // Same markup still renders differently if the SHARED class (.c-btn--light,
  // .c-nav) is styled differently in each page's own <style> block — Gemini
  // writes CSS per page too. Home's header/footer classes are the source of
  // truth; their rules get appended (after the page's own <style>, so equal
  // specificity resolves to home's value) to every other page.
  const classTokens = (html) => [...new Set((html.match(/class="([^"]+)"/g) || [])
    .flatMap((m) => m.slice(7, -1).split(/\s+/)).filter(Boolean)
    .map((c) => c.split("__")[0].split("--")[0]))];
  const chromeTokens = [...new Set([...classTokens(homeHeader || ""), ...classTokens(homeFooter || "")])];
  const homeCss = (home.match(/<style[^>]*>([\s\S]*?)<\/style>/gi) || []).map((s) => s.replace(/^<style[^>]*>|<\/style>$/gi, "")).join("\n");
  const rootTokens = collectRootTokens(homeCss);
  const chromeCss = resolveVars(collectRulesForTokens(homeCss, chromeTokens), rootTokens);
  for (const [key, html] of Object.entries(pages)) {
    if (key === "home") continue;
    let out = html;
    if (homeHeader) {
      // Independently identify THIS page's own nav — it can use a different
      // tag than home's (defensive; same job usually keeps one convention, but
      // guessing wrong here is exactly the bug that shipped last time).
      const pageNavTag = navTagOf(out);
      const pageHeader = pageNavTag && extract(out, pageNavTag);
      if (pageHeader) {
        // carry over ONLY this page's active-link marking, so the nav still
        // highlights the page you're on
        // Scope to the <nav> sub-block: the header also holds a phone link and
        // a "Book a Visit" CTA that can coincidentally share the page's href
        // (a CTA pointing at /contact.html on the contact page itself) — tagging
        // those with aria-current="page" too triggers the site's global
        // `[aria-current]{color:var(--brand)}` rule and recolours the button.
        const pageNav = extract(pageHeader, "nav") || pageHeader;
        const activeHref = (pageNav.match(/<a\b[^>]*\bhref="([^"]+)"[^>]*\baria-current="page"/i) || [])[1];
        // strip HOME's own active marker first — otherwise "Home" stays lit on
        // every page (the bug this replaced: the copied header kept index.html's
        // aria-current, and the new one was only ever added alongside it).
        let header = homeHeader.replace(/\s*aria-current="page"/gi, "");
        if (activeHref) {
          const homeNav = extract(header, "nav") || header;
          const esc = activeHref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const navOut = homeNav.replace(new RegExp(`(<a\\b[^>]*\\bhref="${esc}"[^>]*?)(\\s*/?>)`, "i"), (m, pre, close) => pre + ` aria-current="page"` + close);
          header = header === homeNav ? navOut : header.replace(homeNav, navOut);
        }
        if (out.includes(pageHeader)) out = out.replace(pageHeader, header);
        else log(`unifyChrome: ${key} nav substring not found verbatim — skipping header swap for this page (left as generated)`);
      } else {
        log(`unifyChrome: could not confidently find ${key}'s own nav — leaving its header untouched`);
      }
    }
    if (homeFooter) {
      const pageFooter = extract(out, "footer");
      if (pageFooter && !/<h1\b/i.test(pageFooter)) {
        if (out.includes(pageFooter)) out = out.replace(pageFooter, homeFooter);
      }
    }
    if (chromeCss && !out.includes("g99 canonical chrome styles")) {
      out = out.replace(/<\/style>(?![\s\S]*<\/style>)/i, `\n/* g99 canonical chrome styles (from home) */\n${chromeCss}\n</style>`);
    }
    if (out !== html) {
      pages[key] = out;
      const pg = PAGE_DEFS.find((p) => (p.key || "home") === key);
      if (pg) fs.writeFileSync(path.join(siteDir, pg.file), out);
      log(`unified header/footer on ${key || "home"}`);
    }
  }
}

/**
 * Generate a 4-page site from a reference URL and write it into siteDir in the
 * build tool's GEN/site contract (index/services/about/contact.html + assets/site.js).
 * @param {object} o
 * @param {string} o.referenceUrl   the design reference (e.g. https://ruma.com)
 * @param {string} o.siteDir        GEN/site — where to write the pages
 * @param {string} [o.clientLogoUrl] the CLIENT's own logo, from onboarding
 * @param {string} [o.existingUrl]  the client's own site, to tell "this reference
 *                                  IS the client" from "this reference is someone else"
 * @param {function} [o.log]        progress logger
 * @returns {{pages:object, prompt:string, tokens:object, warnings:string[]}}
 */
async function generateDesigngenSite(o) {
  const log = o.log || noop;
  const referenceUrl = o.referenceUrl;
  const siteDir = o.siteDir;
  if (!referenceUrl) throw new Error("designgen: referenceUrl is required");
  if (!siteDir) throw new Error("designgen: siteDir is required");
  const warnings = [];

  log(`scraping reference site ${referenceUrl}`);
  const s = await scrape(referenceUrl, log);
  log(`scrape complete: "${s.title.slice(0, 60)}" · ${s.headings.length} headings · ${s.images.length} images · ${s.palette.length} colours`);

  // Whose logo is that?
  //
  // The scrape lifts the logo out of the reference's header, which is right when
  // the reference IS the client's existing site and wrong every other time. On a
  // 2026-09-18 build the reference was an inspiration site and the generated NUVO
  // pages shipped with medspa-maps' own logo in the nav — another company's mark
  // on a client's site. That is a branding problem, not a cosmetic one, so the
  // reference's logo is only kept when its host matches the client's own.
  const hostOf = (u) => { try { return new URL(/^https?:\/\//i.test(u) ? u : "https://" + u).hostname.replace(/^www\./, "").toLowerCase(); } catch (e) { return ""; } };
  const clientHost = hostOf(o.existingUrl || "");
  const logoHost = hostOf(s.logo || "");
  if (s.logo && clientHost && logoHost && (logoHost === clientHost || logoHost.endsWith("." + clientHost))) {
    log(`logo: keeping the reference's logo — it is the client's own host (${logoHost})`);
  } else if (o.clientLogoUrl) {
    log(`logo: reference logo is ${logoHost || "third-party"}; using the client's own logo instead`);
    s.logo = o.clientLogoUrl;
  } else if (s.logo) {
    warnings.push(`reference logo (${logoHost || "unknown host"}) belongs to the reference site, not the client — dropped; the design will use a text wordmark`);
    log(`logo: dropping ${logoHost || "the reference logo"} — not the client's, and no client logo was supplied; a wordmark will be designed instead`);
    s.logo = "";
  }

  // top up from stock pool when image-poor (no-op unless DESIGNGEN_POOL_BASE set)
  const portraits = s.images.filter((im) => im.w && im.h > im.w * 1.02).length;
  const wides = s.images.filter((im) => im.w >= 900 && im.w > im.h).length;
  const added = [];
  if (wides < 2) added.push(...poolPick("hero", 2 - wides));
  if (portraits < 3) added.push(...poolPick("providers", 4));
  if (s.images.length + added.length < 10) added.push(...poolPick("services", 10 - s.images.length - added.length));
  if (added.length) { s.images.push(...added); log(`added ${added.length} stock image(s) from the pool`); }
  else if (!POOL_BASE && (wides < 2 || portraits < 3)) warnings.push("reference is image-poor and DESIGNGEN_POOL_BASE is not set — no stock fallback");

  // hero selection (deterministic + vision verify) — ported verbatim
  const logoish = (u) => /logo|social[-_]?share|og[-_]|favicon|icon|badge|ajax|\?action=/i.test(u || "");
  let heroIm = null;
  if (s.videoPoster && !logoish(s.videoPoster)) heroIm = { src: s.videoPoster, w: 0, h: 0, alt: "hero video poster" };
  else if (s.ogImage && !logoish(s.ogImage) && s.images.some((im) => im.src.split("?")[0] === s.ogImage.split("?")[0])) heroIm = { src: s.ogImage, w: 0, h: 0, alt: "og:image" };
  if (heroIm && !s.images.some((im) => im.src.split("?")[0] === heroIm.src.split("?")[0])) s.images.unshift(heroIm);
  const own = s.images.filter((im) => !im.stock && !logoish(im.src));
  const heroSrc = (heroIm
    || own.filter((im) => im.w >= 900 && im.w > im.h).sort((a, b) => b.w * b.h - a.w * a.h)[0]
    || own.filter((im) => im.w >= 600 && im.w >= im.h).sort((a, b) => b.w * b.h - a.w * a.h)[0]
    || own.sort((a, b) => b.w * b.h - a.w * a.h)[0]
    || s.images.filter((im) => im.w >= 900 && im.w > im.h && !logoish(im.src))[0]
    || s.images.find((im) => !logoish(im.src)) || s.images[0] || {}).src;
  let heroFinal = heroSrc;
  if (!heroIm) {
    const shortlist = own.filter((im) => im.w >= 500).sort((a, b) => b.w * b.h - a.w * a.h).slice(0, 6);
    if (shortlist.length > 1) {
      try {
        const parts = [{ text: `Pick the best HERO background image for a premium medical-spa homepage from the attached candidates (in order, 1-indexed).
Reject any image that is a logo, wordmark, device/brand graphic, text banner, screenshot, chart, or product packaging shot.
Prefer a wide, atmospheric photograph: clinic interior, treatment room, lifestyle, or a person receiving care.
Reply ONLY JSON: {"best": <1-based index of the best usable photo, or 0 if none qualify>}` }];
        const bufs = [];
        for (const im of shortlist) {
          try {
            const rr = await fetch(im.src, { headers: BROWSER_HEADERS });
            if (!rr.ok) continue;
            const buf = Buffer.from(await rr.arrayBuffer());
            if (buf.length < 6000 || buf.length > 3_500_000) continue;
            const mime = /\.png/i.test(im.src) ? "image/png" : /\.webp/i.test(im.src) ? "image/webp" : "image/jpeg";
            parts.push({ inlineData: { mimeType: mime, data: buf.toString("base64") } });
            bufs.push(im);
          } catch (e) { /* skip */ }
        }
        if (bufs.length > 1) {
          const v = await gemini(parts, { temperature: 0.1, maxTokens: 200, models: MODELS.slice(0, 2), waves: 2 });
          const pick = JSON.parse(v.text.trim().replace(/^```json?/i, "").replace(/```$/, "").trim());
          if (pick.best > 0 && bufs[pick.best - 1]) { heroFinal = bufs[pick.best - 1].src; log(`hero verified by vision: candidate ${pick.best}/${bufs.length}`); }
          else if (pick.best === 0) { const sh = poolPick("hero", 1)[0]; if (sh) { s.images.unshift(sh); heroFinal = sh.src; warnings.push("no usable hero on reference — using stock"); } }
        }
      } catch (e) { log(`hero vision check skipped: ${e.message.slice(0, 60)}`); }
    }
  }
  const heroSrcFinal = heroFinal;
  if (heroSrcFinal) log(`hero image: ${heroSrcFinal.slice(0, 90)}`);

  // step 1 — Gemini writes the design brief
  log("asking Gemini to write the design brief (1st AI call)");
  const metaPrompt = `You are an elite art director. Below is scraped data from a reference website${s.shots.length ? " plus " + s.shots.length + " attached screenshots of its HOME page (top, middle, bottom)" : ""}${s.subShots.length ? " and " + s.subShots.length + " screenshot(s) of its inner pages (" + s.subShots.map((x) => x.kind).join(", ") + ") — study how the reference designs its INNER pages, not just its home" : ""}.

Write a DETAILED DESIGN & BUILD PROMPT that a second AI will follow to build a NEW 4-page website
(Home, Services, About, Contact) that belongs to the same design family as this reference and looks
just as premium. The prompt must specify, concretely:
1. TYPOGRAPHY — exact font pairing (Google Fonts only; if the reference declares fonts use those, else the
   visually nearest Google fonts), the full type scale (hero size → body), weights, letter-spacing, casing.
2. COLOUR SYSTEM — background tints, ink, accent, on-accent, hover states, section band colours. Use the real
   scraped palette below (pick the true brand tones; ignore vendor defaults like Elementor purple/orange).
3. LAYOUT & COMPOSITION — section by section from the screenshots/headings: hero composition (split? full-bleed?
   centered?), image shapes (arches? rounded? sharp?), grid patterns, spacing rhythm, section order.
4. COMPONENTS — nav style, button shapes, cards, dividers/ornament, footer structure.
5. MOTION — reveal style, hover behaviours, timing.
6. IMAGERY — how photos are treated (crops, overlays, frames). Assign SPECIFIC scraped image URLs to specific
   slots: hero, each service card, about, and EACH provider/team member (use the portrait-shaped images —
   marked [portrait] below — for people; match alt text to names where possible).
7. CONTENT — rewrite the reference's actual content (headings below) elegantly; keep its information architecture.
8. SECTION INVENTORY (MANDATORY) — the prompt must enumerate EVERY section the reference has, in order, and the
   built page must include ALL of them. If the screenshots/headings/text show testimonials or reviews, a
   providers/team section, stats, FAQs, or a gallery — they MUST appear in the prompt with their real content
   (pull actual review quotes and provider names from the page text below). Do not drop sections.
9. BRANDING — ${s.logo ? "the nav and footer MUST use the logo image URL given below (an <img>, never recreate it as text)" : "no logo image was found; design a tasteful text wordmark"}.
   The image marked [HERO] below MUST be the hero image${s.hasHeroVideo ? " (the real site uses a background VIDEO in the hero — apply a slow Ken-Burns zoom on the [HERO] image to evoke that motion)" : ""}.
10. PER-PAGE SPECS (MANDATORY) — the prompt MUST contain four blocks titled exactly "PAGE: HOME",
   "PAGE: SERVICES", "PAGE: ABOUT", "PAGE: CONTACT". Each block lists that page's sections IN ORDER with real
   content AND a SPECIFIC image URL assigned to every image slot (no slot left "choose any"). Rules per page:
   - SERVICES: a compact page-header band with an assigned background image, then EVERY service/treatment found
     in the data (home + services-page data below), grouped into categories; assign a treatment-appropriate
     image URL to EVERY service card. IMAGE COVERAGE IS ALL-OR-NOTHING PER GRID: a grid either gives every one
     of its cards its own assigned image, or every card in it is text-only (elegant typographic cards). NEVER
     mix — one card with a photo beside two bare cards reads as a broken layout, not a design choice. Count the
     cards in a grid against the images you have left before you choose, and say which of the two it is for
     every grid. Reuse an image across DIFFERENT grids rather than leaving a grid half-covered.
     Rich, editorial layout — alternating bands, not one flat list.
   - ABOUT: page-header band with assigned image, story, values/process, team grid with each [portrait] image
     assigned to a named person from the data, stats if present.
   - CONTACT: page-header band with assigned image, real contact details from the data only.
   Every page ends with the same pre-footer CTA band + footer as home. These inner pages must feel as
   designed and premium as the home page — mirror the inner-page screenshots where given.

Output ONLY the prompt text (no preamble, no markdown fences). Make it precise enough that the page could be
rebuilt without ever seeing the reference.

SCRAPED DATA
URL: ${s.url}
Title: ${s.title}
Meta: ${s.metaDesc}
Declared fonts: ${s.fonts.join(" | ") || "(none declared — infer nearest Google fonts from screenshots)"}
Logo image: ${s.logo || "(none found)"}
Palette (by frequency): ${s.palette.join(", ")}
Headings in order: ${s.headings.map((h) => `${h.tag}:"${h.text}"`).join(" · ")}
Images (use these EXACT URLs; [portrait] = person-shaped, use for providers/team):
${s.images.map((im) => `${im.src}${im.src === heroSrcFinal ? " [HERO — assign this EXACT image to the hero slot]" : ""}${im.stock ? " [STOCK]" : ""}${im.w && im.h && im.h > im.w ? " [portrait]" : ""}${im.alt ? ` (alt: ${im.alt.slice(0, 60)})` : ""}${im.w ? ` ${im.w}x${im.h}` : ""}`).join("\n")}
NOTE: [STOCK] images are generic med-spa library photos — use them ONLY to fill slots the reference's own images
cannot cover (e.g. missing provider headshots or hero); always prefer the reference's real images first.
Page text (for content — real reviews and provider names are in here): ${s.text.slice(0, 6000)}
${s.subFacts.map((f) => `--- INNER ${f.kind.toUpperCase()} PAGE (${f.url}) ---\nHeadings: ${f.headings.join(" · ")}\nText: ${f.text.slice(0, 2500)}`).join("\n")}`;

  const parts1 = [{ text: metaPrompt }];
  for (const b64 of s.shots) parts1.push({ inlineData: { mimeType: "image/jpeg", data: b64 } });
  for (const ss of s.subShots) parts1.push({ inlineData: { mimeType: "image/jpeg", data: ss.b64 } });
  const p1 = await gemini(parts1, { temperature: 0.5, maxTokens: 16000, models: MODELS.slice(0, 2), waves: 3 });
  const brief = p1.text.trim();
  log(`design brief ready (${p1.model} · ${brief.length} chars)`);

  // step 2 — Gemini builds 4 pages from that brief
  const TOK = brandTokens(s.palette);
  log(`brand tokens: ink ${TOK.ink} · brand ${TOK.brand} · tint ${TOK.cream}`);
  // Nav links use the build tool's page-file convention so the gitops compiler
  // rewrites them to WordPress paths (index.html→/, services.html→/services/, …).
  const NAV = `NAVIGATION (IDENTICAL on every page — same links, same labels, same order, same count): exactly these
  four links and NOTHING else — "Home" → "index.html" · "Services" → "services.html" · "About" → "about.html" ·
  "Contact" → "contact.html" — plus the same booking CTA button on the right on every page. Use these exact
  labels and casing (never "Our Services", never extra links like Shop/Clinics). Mark the current page's link active.`;
  const COMMON = `Build a COMPLETE, production-quality, single-file HTML page following the design prompt below EXACTLY.

=== PREMIUM DESIGN SYSTEM (already loaded — USE IT, do not re-invent it) ===
A stylesheet with fluid type, spacing rhythm and hand-crafted components is linked into this page
automatically. Write SEMANTIC MARKUP USING THESE CLASSES. Only set the six brand tokens plus fonts in your
own <style>; never redefine spacing scales, card/hero/nav/footer CSS, or type sizes it already provides.

Tokens — these hex values are COMPUTED FROM THE CLIENT'S OWN SITE. Copy them EXACTLY; do not substitute your
own colours, do not add extra background/tint colours, and never introduce a grey or tint from outside this set:
  :root{ --ink:${TOK.ink}; --bg:${TOK.bg}; --cream:${TOK.cream}; --brand:${TOK.brand}; --on-brand:${TOK.onBrand};
         --font-display:'<Display Google Font>',Georgia,serif; --font-body:'<Body Google Font>',system-ui,sans-serif; }
Every surface on the page is one of exactly these: --bg, --cream (tint band), or --ink (dark band). No other
background colour may appear anywhere.

Layout:  .u-wrap (page container) · .u-band / .u-band--tight (vertical section rhythm) · .u-cream (tint band)
         .u-dark (dark band) · .u-split (+ --wide-l / --wide-r / --flip) · .u-grid (+ --2/--3/--4/--auto)
         .u-stack · .u-center · .u-read
Type:    .u-eyebrow · .u-display · h1/h2/h3 (already scaled) · .u-lead · .u-sub · .u-em · .u-rule
Nav:     .c-nav (+ --light) > .c-nav__logo, ul.c-nav__links (a[aria-current] marks the active page), .c-nav__toggle
Hero:    .c-hero.c-hero--full > .c-hero__media > img + .c-hero__body   (full-bleed image hero, scrim built in)
         .c-hero.c-hero--split > .u-wrap > .u-split > (.c-hero__body | .c-arch.c-arch--outline > img)
Inner:   .c-pagehead > .c-pagehead__media > img + .c-pagehead__body (+ .c-crumb)
Media:   .c-arch (arched frame) · .c-frame (+ --tall/--wide)
Blocks:  .c-marquee > .c-marquee__row > span (repeat the row TWICE for a seamless loop)
         .c-card > .c-card__media > img + .c-card__body (+ .c-card__link) · .c-card--quiet (text-only variant)
         .c-pillar > .c-arch + text  ·  .c-editorial (+ .c-editorial__num) · .c-chips > .c-chip
         .c-menu > .c-menu__row > (.c-menu__name, .c-menu__desc, .c-menu__price)
         .c-member > .c-member__media > img + .c-member__name + .c-member__role
         .c-quote > .c-quote__mark + .c-quote__text + .c-quote__by  ·  .c-stat > .c-stat__n + .c-stat__l
         details.c-acc__item > summary.c-acc__q + .c-acc__a (wrap in .c-acc)
Forms:   .c-field · .c-panel · .c-map > iframe
Footer:  .c-foot > .u-wrap > grid + .c-foot__logo + .c-social > a + .c-foot__bar
Extra:   .c-btn (+ --ghost / --square) inside .c-btns
         NEVER use .c-book-tab or any other fixed/sticky side booking tab — the header's own "Book a Visit" button is the only persistent booking CTA.

         .c-person > img + .c-person__meta > (.c-person__name + .c-person__role) + .c-person__go  (overlay team card)
         .c-bleed (+ --tall) > img  (full-bleed edge-to-edge photograph)

=== HOUSE STYLE — measured against the best real sites in this category ===
These are not suggestions; ignoring them is what makes a page read as a template.
1. LEFT-ALIGN by default. Big headlines sit left, asymmetric, with the eye led down the page.
   Reserve .u-center for a quote band or one deliberate statement moment — never for every section.
2. ACCENT RESTRAINT. The reference sites colour roughly 5% of their text with the brand tone. Use --brand for
   CTA buttons and at most ONE emphasis per section (an italic word in a headline, a link). Body copy,
   eyebrows, rules, numbers and headings stay ink/muted. Never a gold eyebrow above every heading.
3. LIGHT DISPLAY TYPE at large size — the system already sets weight 200-300 with open tracking. Do not
   override headings to bold. Big and thin reads expensive; big and heavy reads cheap.
4. SQUARE EDGES and BARE IMAGES. No border-radius, no drop shadows, no bordered boxes around everything.
   Photographs sit directly on the page (.c-card is bare by default; .c-card--panel only when a panel is
   genuinely the right call). Use .c-bleed for at least one full-width photograph per page.
5. EMPTINESS IS THE LUXURY. Fewer, larger sections. Let bands breathe; never pack the page.
6. IMAGES AT FULL SIZE. When you have photographs, show them big — a large image beats three small ones.

Compose freely — vary which components each page uses, their order, and the split/grid ratios so no two
sites look alike. But the CSS craft comes from the system, not from you.

Rules:
- One file: inline <style> (tokens + a few page-specific touches only) and inline <script>. Google Fonts <link> allowed.
- Fully responsive (mobile menu included). Semantic HTML.
- DO NOT write your own scroll-reveal / fade-in code and never ship elements at opacity:0. A premium motion
  layer (scroll reveals, split-headline animation, image scroll-scale, hover choreography, sticky-nav
  behaviour, stat counters) is injected into this page automatically — write static, visible markup and let
  it animate. Your job is composition, type, colour and spacing; motion is handled for you.
- Be generous with spacing and scale: major sections get 140-180px vertical padding on desktop, display
  headings 64-104px, section headings 44-64px, generous line-height and letter-spacing on eyebrows.
- Use ONLY the image URLs given in the prompt or raw data (hotlink them; add onerror handlers that hide broken images).
- IMAGE GRIDS ARE ALL-OR-NOTHING: in any card/team/gallery grid, either EVERY card gets a real image or NO
  card gets one (then use a clean text-only card design). Never mix filled and empty image slots.
- USE THE PHOTOGRAPHS YOU HAVE. If the image list can cover a grid, it MUST be illustrated — do not fall back
  to text-only cards while unused images remain. Text-only is for when there genuinely aren't enough photos.
- ${NAV}
- No lorem ipsum — use the content provided. NEVER invent phone numbers, emails, street addresses or reviews;
  omit anything the data doesn't provide.
- NEVER render placeholder or scaffolding labels. Anything of the form "Category A/B/C", "Category 01/02/03",
  "Section 1", "Service 2", "Primary Service 03", "Featured Item", "TBD" must NOT appear — an eyebrow above a
  heading names the real thing ("AESTHETIC INJECTABLES", "FUNCTIONAL WELLNESS"), it never numbers or labels a
  slot. If the design prompt used a placeholder or numbered name, replace it with the real category name.
- LOGO CONTRAST: the logo image may be a light/white variant or a dark variant. Whatever band it sits on
  (nav, footer, mobile menu) MUST contrast with it — a white logo needs a dark or tinted band behind it, a
  dark logo needs a light band. Never leave the logo washed out or invisible; do not apply CSS filters to
  recolour it. Give the nav a solid (not transparent) background wherever the logo would otherwise vanish.
- Output ONLY the HTML document, starting with <!DOCTYPE html>. No markdown fences, no commentary.`;
  // The client's own identity, which the reference scrape cannot supply.
  //
  // Without this the prompt carried only the REFERENCE site's data, so the model
  // had no way to know whose site it was building. Given RUMA Medical's scrape
  // and told to build a med spa, it cannot honestly reuse RUMA's name — so it
  // invents one. A run for "NUVO Aesthetics Clinic" shipped four pages branded
  // "MERIDIAN Aesthetic & Wellness", with the reference's city attached.
  //
  // Placed FIRST and labelled as authoritative, because the reference block that
  // follows is longer and would otherwise read as the source of truth.
  const C = o.client || {};
  const clientLine = (label, v) => (v && String(v).trim() ? `${label}: ${String(v).trim()}\n` : "");
  const CLIENT = Object.keys(C).length ? `=== CLIENT — THIS IS WHOSE SITE THIS IS (AUTHORITATIVE) ===
Every name, place, phone number, service and person on the page comes from HERE.
The reference site below is for DESIGN ONLY — its layout, rhythm and visual language.
NEVER use the reference's business name, city, phone, staff or reviews, and NEVER
invent a business name: if a detail is missing here, omit it rather than inventing it.
${clientLine("Business name", C.name)}${clientLine("Location", C.location)}${clientLine("Phone", C.phone)}${clientLine("About", C.description)}${clientLine("Why patients choose them", C.why)}${clientLine("Ideal patient", C.idealPatient)}${clientLine("Services", C.services)}${clientLine("Headline services", C.revenueServices)}${clientLine("Primary call to action", C.cta)}${clientLine("Brand aesthetic", C.aesthetic)}
` : "";

  const FACTS = `${CLIENT}REFERENCE SITE DATA (DESIGN reference — not the client):
Title: ${s.title}
Headings: ${s.headings.map((h) => h.text).join(" · ")}
Logo: ${s.logo || "(none)"}
Images:
${s.images.map((im) => `${im.src}${im.w && im.h && im.h > im.w ? " [portrait]" : ""}${im.alt ? ` (${im.alt.slice(0, 50)})` : ""}`).join("\n")}
Page text: ${s.text.slice(0, 5000)}
${s.subFacts.map((f) => `--- ${f.kind.toUpperCase()} PAGE DATA ---\n${f.headings.join(" · ")}\n${f.text.slice(0, 2000)}`).join("\n")}`;

  fs.mkdirSync(siteDir, { recursive: true });
  fs.mkdirSync(path.join(siteDir, "assets"), { recursive: true });
  // Build one page (its own retry loop + post-processing). Returns {key, html}.
  const buildPage = async (pg, idx) => {
    void MIN_KB;   // kept for reference; the byte test it backed is gone — see isRichEnough
    log(`building ${pg.label} page (AI call)`);
    const bp = `${COMMON}\n\n${pg.extra}\n\nDESIGN PROMPT:\n${brief}\n\n${FACTS}`;
    let html = "", model = "", attempt = 0;
    while (attempt < 3) {
      attempt++;
      const p2 = await gemini([{ text: bp }], {
        temperature: 0.55, maxTokens: pg.tokens,
        models: attempt < 3 ? MODELS.slice(0, 2) : MODELS,
        // The last attempt used to get waves:1 — no time-based retry at all, on the
        // try that decides whether the whole build lives. It now gets the most,
        // since by then a transient overload is the likeliest remaining cause.
        waves: attempt < 3 ? 2 : 3,
        keyOffset: idx,   // page i starts on key i → no cross-page rate-limit collision
      });
      let h = p2.text.trim().replace(/^```html?/i, "").replace(/```$/, "").trim();
      if (!/^<!doctype/i.test(h)) { const i = h.search(/<!doctype/i); if (i > -1) h = h.slice(i); }
      const ok = /^<!doctype/i.test(h) && /<\/html>/i.test(h) && isRichEnough(h);
      if (ok || attempt === 3) { html = h; model = p2.model; if (ok) break; }
      log(`${pg.label} too thin (${Math.round(h.length / 1024)}kb by ${p2.model}) — rebuilding (attempt ${attempt})`);
      // Diagnostic: "too thin" reports a size, never the bytes, so a provider
      // that answers with prose or a refusal looks identical to one that wrote a
      // short page. Dump the raw reply once per page/attempt so the difference is
      // readable instead of inferred. Cheap, off the happy path, and the only
      // thing that distinguishes the two.
      try {
        const dbg = path.join(require("os").tmpdir(), "g99-designgen-debug");
        fs.mkdirSync(dbg, { recursive: true });
        fs.writeFileSync(path.join(dbg, `${pg.label}-attempt${attempt}-${p2.model}.txt`), p2.text || "(empty)");
      } catch (e) { /* diagnostics must never break a build */ }
    }
    if (!/^<!doctype/i.test(html)) throw new Error(pg.label + " page: model did not return an HTML document");
    // Defense in depth: the prompt now tells Gemini never to write a fixed side
    // booking tab, but strip any it emits anyway — the header's own CTA is the
    // only persistent booking button the design should show.
    html = html.replace(/<a\b[^>]*\bclass="[^"]*\bc-book-tab\b[^"]*"[^>]*>[\s\S]*?<\/a>/gi, "");
    // Deterministic QC, before the vendored CSS is injected so only the page's own
    // rules are rewritten. Both are fail-soft: a throw here must not lose a page
    // that is otherwise complete.
    try {
      const c = enforceContrast(html, TOK);
      if (c.fixed) { html = c.html; log(`${pg.label}: repaired ${c.fixed} unreadable colour pair(s) → var(--on-brand)`); }
    } catch (e) { log(`${pg.label}: contrast pass skipped (${String(e.message).slice(0, 60)})`); }
    try {
      const b = collapseBrokenImageFrames(html);
      if (b.fixed) html = b.html;
    } catch (e) { log(`${pg.label}: image-fallback pass skipped (${String(e.message).slice(0, 60)})`); }
    html = withMotionLayer(html, tokenOverrideCss(TOK));
    fs.writeFileSync(path.join(siteDir, pg.file), html);
    log(`${pg.label} page generated (${Math.round(html.length / 1024)}kb by ${model})`);
    return { key: pg.key || "home", html };
  };
  // Generate all 4 pages IN PARALLEL. The pages are independent (chrome is
  // unified afterward), each pinned to its own Gemini key, so total wall-clock
  // is the slowest single page instead of the sum of all four (~4x faster).
  const results = await Promise.all(PAGE_DEFS.map((pg, i) => buildPage(pg, i)));
  const pages = {};
  for (const r of results) pages[r.key] = r.html;
  // Gemini writes each page's <header>/<footer> from scratch, so nav labels,
  // column layout, and copy drift page to page even though the design system
  // is shared — the site reads as 4 different sites stitched together. The
  // home page's chrome is canonical; every other page gets it byte-for-byte.
  unifyChrome(pages, siteDir, log);

  // Contrast has to run LAST, over the files unifyChrome just rewrote. The chrome
  // CSS it propagates is home's own rules with var() already resolved to literals,
  // appended inside a data-dg <style> — so an unreadable pairing authored on the
  // home page (the .c-foot__submit that measured 1.69:1) is copied verbatim onto
  // every page. Running earlier, per page, cannot see it.
  let repaired = 0;
  for (const pg of PAGE_DEFS) {
    const file = path.join(siteDir, pg.file);
    try {
      if (!fs.existsSync(file)) continue;
      const before = fs.readFileSync(file, "utf8");
      const c = enforceContrast(before, TOK, { includeResolvedChrome: true });
      if (c.fixed) { fs.writeFileSync(file, c.html); repaired += c.fixed; if (pages[pg.key || "home"]) pages[pg.key || "home"] = c.html; }
    } catch (e) { log(`contrast pass skipped for ${pg.file}: ${String(e.message).slice(0, 60)}`); }
  }
  if (repaired) log(`contrast: repaired ${repaired} unreadable colour pair(s) → var(--on-brand)`);

  // Then the same question asked of the RENDERED page, which is the only way to
  // see an inherited background (job 217: nav links coloured for a light header,
  // sitting on the vendored dark nav — 1.85:1, invisible to the static pass).
  try {
    // Header geometry first: it can change what background a text element sits on,
    // and the contrast pass must measure the final arrangement, not the one before.
    const h = await auditHeaderRendering(siteDir, log);
    const hs = Object.entries(h).filter(([,v]) => v).map(([k,v]) => `${k}=${v}`).join(" ");
    if (hs) log(`layout fixes: ${hs}`);
    const t = await auditRenderedContrast(siteDir, TOK, log);
    if (t.failed) log(`contrast (rendered): ${t.fixed}/${t.failed} failing element(s) fixed by ${t.rules} override(s), of ${t.checked} checked`);
    else log(`contrast (rendered): ${t.checked} text element(s) checked, none failing`);
  } catch (e) { log(`rendered-contrast audit failed: ${String(e.message).slice(0, 70)}`); }

  // the site-wide JS (premium motion engine + nav toggle) → g99-site-js snippet
  fs.writeFileSync(path.join(siteDir, "assets", "site.js"), SITE_JS);

  return { pages, prompt: brief, tokens: TOK, warnings };
}

// unifyChrome, fetchReferenceHtml and BROWSER_HEADERS are exported for tests
module.exports = { setClaudeCall, generateDesigngenSite, brandTokens, withMotionLayer, SITE_JS, unifyChrome, fetchReferenceHtml, BROWSER_HEADERS,
  // lib/sitegen reuses the reference scraper as-is. It is input plumbing and it
  // works; the parts of designgen sitegen replaces are the brief and the gate.
  scrape,
  // exported for the QC tests
  enforceContrast, collapseBrokenImageFrames, contrastRatio, pickReadable, auditRenderedContrast,
  auditHeaderRendering, logoInkLuminance };
