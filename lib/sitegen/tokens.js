"use strict";
/**
 * Design tokens from a reference site.
 *
 * This is the ONLY thing the reference is allowed to contribute. Colours, a font
 * pair, a type scale, a spacing rhythm — the visual language. Not its section
 * order, not its headings, not its staff, not its testimonials, not its phone
 * number.
 *
 * That separation is the whole reason this file exists. designgen's design brief
 * asked a model to describe the reference, and got back a blueprint of the
 * reference: RUMA's six named staff, RUMA's address, "Discover the RUMA
 * Difference", and a 3x3 gallery in section 3. Swapping the client's name in
 * afterwards hid the names but kept the shape, so Contact regenerated that
 * gallery on every single run no matter how explicitly the prompt forbade one.
 *
 * Here the reference reaches the generator as a flat bag of values and nothing
 * else. There is no field on this object that can carry a section.
 */

const path = require("path");

// ---- colours -----------------------------------------------------------------
// Ported from designgen's brandTokens(), which is sound and already tuned against
// real references. Colour derivation was never the broken part.

function hexRgb(h) {
  const m = /^#?([0-9a-f]{6})$/i.exec(h || "");
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbHex(c) {
  return "#" + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
}
function lum(c) {
  const f = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2];
}
function chroma(c) { return (Math.max(...c) - Math.min(...c)) / 255; }
function hue(c) {
  const [r, g, b] = c.map((v) => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (!d) return 0;
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}
function hueDist(a, b) { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }
function mix(a, b, t) { return a.map((v, i) => v + (b[i] - v) * t); }

function deriveColors(palette, themePalette) {
  const list = (palette || []).map((p) => {
    const m = /^(#[0-9a-f]{6})\s*\(×(\d+)\)/i.exec(p) || /^(#[0-9a-f]{6})/i.exec(p);
    const c = m && hexRgb(m[1]);
    return c ? { hex: m[1].toLowerCase(), c, n: m && m[2] ? +m[2] : 1, L: lum(c), C: chroma(c), H: hue(c) } : null;
  }).filter(Boolean);

  // The palette the site's THEME declares (Avada --awb-color*, Elementor
  // --e-global-color-*, a block theme's own --wp--preset--color--*) is what its
  // owner picked as the brand. Painted area alone can be carried by a review
  // widget, a chat bubble or a popup: Elevate's build came out #65bc7b, a green
  // its site never uses, while the theme said teal #365859 and tan #c7a189. So a
  // theme colour in the brand band wins, ranked by how much of it is painted.
  const theme = (themePalette || []).map((h) => hexRgb(h)).filter(Boolean)
    .map((c) => ({ hex: rgbHex(c), c, L: lum(c), C: chroma(c), H: hue(c) }));
  const painted = (hex) => (list.find((x) => x.hex === hex) || { n: 0 }).n;
  const inBand = (x) => x.C >= 0.06 && x.C <= 0.45 && x.L > 0.12 && x.L < 0.78;
  // A theme also declares its neutrals, and the page background is always the
  // most painted: Elevate's beige #cdc5bb (chroma 0.07) cleared the plain band
  // and won on area. A brand has to carry a button, so the theme candidate needs
  // real saturation (≥0.12 — teal #365859 is 0.14, tan #c7a189 0.24). The
  // lightness floor is lower than the painted band's 0.12: a deep brand colour
  // like that teal (luminance 0.09) carries white text fine, and excluding it
  // handed Elevate its tan accent as the brand instead.
  const themeBrand = theme.filter((x) => x.C >= 0.12 && x.C <= 0.45 && x.L > 0.05 && x.L < 0.78)
    .sort((a, b) => painted(b.hex) - painted(a.hex))[0];
  const themeInk = theme.filter((x) => x.L <= 0.26 && x.C < 0.3).sort((a, b) => a.L - b.L)[0];

  const ink = themeInk || list.filter((x) => x.L <= 0.26 && x.C < 0.3).sort((a, b) => b.n - a.n)[0];
  const INK = ink ? ink.c : hexRgb("#1b1d22");
  const brand = themeBrand || list.filter(inBand).sort((a, b) => b.n - a.n)[0];
  // A near-monochrome reference (restore.com: every real colour is blue/navy/
  // white/gray) has nothing in the strict band above — the old fallback was a
  // hardcoded #b08d57 (gold), a color with zero relation to the site it was
  // "derived" from. Relax to the most saturated real colour in the palette,
  // excluding the ink itself, before ever reaching for an unrelated preset.
  const anyColor = list.filter((x) => x.C >= 0.03 && x.L > 0.08 && x.L < 0.9 && x.hex !== (ink && ink.hex))
    .sort((a, b) => b.C - a.C || b.n - a.n)[0];
  const BRAND = brand ? brand.c : anyColor ? anyColor.c : hexRgb("#b08d57");
  const BH = hue(BRAND);
  // A theme's own light neutral (Elevate's #cdc5bb) is the tint it was designed
  // around, whatever hue the brand is; failing that, the painted rule as before.
  const creamCand = theme.filter((x) => x.L >= 0.55 && x.L <= 0.975 && x.C >= 0.02 && x.C <= 0.22)
    .sort((a, b) => painted(b.hex) - painted(a.hex))[0]
    || list
    .filter((x) => x.L >= 0.84 && x.L <= 0.975 && x.C >= 0.02 && x.C <= 0.22 && hueDist(x.H, BH) <= 42)
    .sort((a, b) => b.n - a.n)[0];
  const CREAM = creamCand ? creamCand.c : mix(hexRgb("#ffffff"), BRAND, 0.11);

  return {
    ink: rgbHex(INK),
    bg: rgbHex(mix(hexRgb("#ffffff"), BRAND, 0.015)),
    cream: rgbHex(CREAM),
    brand: rgbHex(BRAND),
    // Whichever of black/white actually reads on the brand colour, rather than a
    // guess — a pale brand with white text on it is the classic invisible CTA.
    onBrand: lum(BRAND) > 0.52 ? rgbHex(mix(INK, hexRgb("#000000"), 0.25)) : "#ffffff",
    inkBand: rgbHex(mix(INK, hexRgb("#000000"), 0.28)),
  };
}

/**
 * The judgment-call version of deriveColors() — instead of numeric chroma/
 * lightness thresholds on a computed pixel-count list (which have no real
 * concept of "brand color" and fall back to an arbitrary preset when a
 * reference has no single saturated hue — see the restore.com case: a
 * near-monochrome blue site with nothing in the "accent" chroma band), this
 * shows the model the actual screenshots and asks the same question a
 * designer would answer by looking at the page.
 *
 * Deliberately separate from deriveColors(), not a replacement: callers opt
 * in and merge the result themselves, and a failed/malformed call means
 * "use the deterministic values already computed" rather than a broken build.
 *
 * @param {string[]} shots base64 JPEG screenshots (scrape()'s s.shots)
 * @param {function} call  a claudeCall()-shaped function — (parts, opts) => Promise<string>.
 *   NOT claudeCallJSON — that path rejects image parts outright.
 * @returns {object|null} {ink, brand, cream, bg, onBrand, inkBand} or null on any failure
 */
async function deriveColorsAI(shots, call) {
  if (!call || !shots || !shots.length) return null;
  try {
    const prompt = [
      "These are screenshots of a website's home page (top, middle, bottom).",
      "Identify this brand's real color palette, the way a designer looking at the",
      "page would — not the loudest color on screen, the one this business actually",
      "uses AS its brand: its ink color (for text and dark bands), its brand/accent",
      "color (buttons, links, highlights — even if it's a quiet, low-saturation",
      "color, that's still the brand color if that's what the site actually uses),",
      "and its cream/light background color (card and section backgrounds).",
      "",
      "Reply with EXACTLY three lines and nothing else — no explanation:",
      "ink: #RRGGBB",
      "brand: #RRGGBB",
      "cream: #RRGGBB",
    ].join("\n");
    const parts = [{ text: prompt }, ...shots.map((b64) => ({ inlineData: { mimeType: "image/jpeg", data: b64 } }))];
    const reply = String(await call(parts, {}));
    const grab = (label) => { const m = reply.match(new RegExp(label + "\\s*:\\s*(#[0-9a-fA-F]{6})", "i")); return m ? m[1].toLowerCase() : null; };
    const ink = grab("ink"), brand = grab("brand"), cream = grab("cream");
    if (!ink || !brand || !cream) return null;
    const INK = hexRgb(ink), BRAND = hexRgb(brand);
    return {
      ink, brand, cream,
      bg: rgbHex(mix(hexRgb("#ffffff"), BRAND, 0.015)),
      onBrand: lum(BRAND) > 0.52 ? rgbHex(mix(INK, hexRgb("#000000"), 0.25)) : "#ffffff",
      inkBand: rgbHex(mix(INK, hexRgb("#000000"), 0.28)),
    };
  } catch (e) { return null; }   // any failure — malformed reply, call error — means "keep the deterministic colors"
}

// ---- type --------------------------------------------------------------------

/**
 * The font pair is decided ONCE, here, for the whole site.
 *
 * designgen handed every page the literal string '<Display Google Font>' and let
 * each of four parallel calls resolve it independently, so the four pages came
 * back in different typefaces. A token that is chosen per page is not a token.
 *
 * The reference declares its fonts as Google Fonts CSS URLs. We read the families
 * out in declaration order: a site loads its display face first far more often
 * than not. We deliberately do NOT try to classify serif vs sans — that needs a
 * font database we do not have, and guessing from the family name is the kind of
 * heuristic that works on the three examples you tested it on.
 */
const FALLBACK_PAIR = { display: "Cormorant Garamond", body: "Jost" };

function parseFamilies(fontUrls) {
  const out = [];
  for (const u of fontUrls || []) {
    for (const m of String(u).matchAll(/family=([^&:]+)/gi)) {
      const fam = decodeURIComponent(m[1]).replace(/\+/g, " ").trim();
      if (fam && !out.includes(fam)) out.push(fam);
    }
  }
  return out;
}

function deriveFonts(fontUrls, computed) {
  const fams = parseFamilies(fontUrls);
  // What the reference renders in beats what it declares. A self-hosted face
  // never appears in a fonts.googleapis.com URL, so the URL parse alone
  // silently handed every reference the same fallback pair.
  const rendered = { display: (computed?.display || "").trim(), body: (computed?.body || "").trim() };
  const display = rendered.display || fams[0] || FALLBACK_PAIR.display;
  const body = rendered.body || fams[1] || (fams[0] ? fams[0] : FALLBACK_PAIR.body);
  const declared = fams.length > 0 || !!(rendered.display || rendered.body);
  const href =
    "https://fonts.googleapis.com/css2?" +
    [display, body]
      .filter((v, i, a) => a.indexOf(v) === i)
      .map((f) => "family=" + encodeURIComponent(f).replace(/%20/g, "+") + ":wght@300;400;500;600;700")
      .join("&") +
    "&display=swap";
  return { display, body, href, declared, found: fams, rendered };
}

// ---- rhythm ------------------------------------------------------------------
// Fixed, not scraped. A type scale and a spacing ladder are craft decisions that
// do not vary usefully per reference, and scraping them yields whatever padding
// the reference's framework happened to emit. A modular scale at 1.25 with an
// 8px spacing base is a defensible default that every section can share.

const SCALE = {
  step: 1.25,
  body: "1.0625rem",
  small: "0.875rem",
  h3: "1.5rem",
  h2: "2.25rem",
  h1: "clamp(2.75rem, 5vw, 4rem)",
  measure: "62ch",
  lineBody: 1.65,
  lineHead: 1.12,
};

const SPACE = {
  base: 8,
  sectionY: "clamp(4.5rem, 8vw, 7.5rem)",
  gutter: "clamp(1.25rem, 4vw, 3rem)",
  maxWidth: "1200px",
  gap: "clamp(1.5rem, 3vw, 2.5rem)",
};

/**
 * @param {object} scraped  the object lib/designgen/index.js scrape() returns
 * @returns {object} tokens — colours, fonts, scale, spacing, and the image pool
 */
function deriveTokens(scraped) {
  const s = scraped || {};
  return {
    source: { url: s.url || "", title: s.title || "" },
    // Painted area beats textual frequency. Both arrive in the same
    // "#hex (×N)" shape, so the selection logic below is unchanged — this only
    // decides which evidence it ranks. Falls back for a scrape taken before
    // computedPalette existed, or one where the browser step failed.
    colors: deriveColors(s.computedPalette?.length ? s.computedPalette : s.palette, s.themePalette),
    fonts: deriveFonts(s.fonts, s.computedFonts),
    scale: SCALE,
    space: SPACE,
    radius: "2px",
    // Hotlinked, per the 2026-09-22 decision. Known risk: the reference can remove
    // an image or start blocking hotlinks and put a hole in the client's live site.
    // Downloading is deliberately one step away — swap this array for local paths
    // and nothing else in sitegen has to change.
    images: (s.images || []).map((im) => ({ src: im.src, w: im.w || 0, h: im.h || 0, alt: im.alt || "" })),
    logo: s.logo || "",
    // Screenshots of the reference, as base64 JPEG.
    //
    // Colours and font names describe a palette; they do not describe a look. A
    // generator handed "#bf9664 and Cormorant Garamond" produces something
    // correct and plain, which is exactly what Milestone B produced — the loop
    // only ever removed faults, so it converged on the safest page with none.
    // Showing the reference transmits density, image scale, white space and type
    // weight in a way no adjective does.
    //
    // For the LOOK only. Never its sections, its words or its people.
    shots: (s.shots || []).filter((x) => typeof x === "string" && x.length > 1000).slice(0, 2),
  };
}

/**
 * The :root block every section is rendered against. Sections never redefine
 * these; they consume them. That is what keeps four independently-generated
 * sections looking like one site.
 */
function tokensCss(t) {
  const c = t.colors, sc = t.scale, sp = t.space;
  return [
    ":root{",
    `--ink:${c.ink};--bg:${c.bg};--cream:${c.cream};`,
    `--brand:${c.brand};--on-brand:${c.onBrand};--ink-band:${c.inkBand};`,
    `--font-display:'${t.fonts.display}',Georgia,serif;`,
    `--font-body:'${t.fonts.body}',system-ui,-apple-system,sans-serif;`,
    `--fs-body:${sc.body};--fs-small:${sc.small};--fs-h3:${sc.h3};--fs-h2:${sc.h2};--fs-h1:${sc.h1};`,
    `--lh-body:${sc.lineBody};--lh-head:${sc.lineHead};--measure:${sc.measure};`,
    `--section-y:${sp.sectionY};--gutter:${sp.gutter};--maxw:${sp.maxWidth};--gap:${sp.gap};`,
    `--radius:${t.radius};`,
    "}",
  ].join("");
}

/**
 * Apply the brand the client CONFIRMED in the onboarding form over whatever was
 * derived from the reference. Their explicit choice beats any inference: Drip
 * Docx confirmed #9B897C and still shipped #b29c82 because nothing read it.
 *
 * brand = the confirmed colour that can carry a button (in the brand band),
 * primary first; ink = the confirmed primary when it is dark enough to be text.
 * Fonts are replaced only when the confirmed one is named.
 */
function applyConfirmedBrand(tokens, confirmed) {
  if (!confirmed || typeof confirmed !== "object") return tokens;
  const pick = [confirmed.primaryColor, confirmed.accentColor, confirmed.secondaryColor]
    .map((h) => ({ h, c: hexRgb(h) })).filter((x) => x.c);
  if (!pick.length && !confirmed.headingFont && !confirmed.bodyFont) return tokens;
  const band = pick.find((x) => chroma(x.c) >= 0.06 && lum(x.c) > 0.12 && lum(x.c) < 0.78) || pick[0];
  const dark = pick.find((x) => lum(x.c) <= 0.26);
  const colors = { ...tokens.colors };
  if (band) {
    const B = band.c;
    colors.brand = rgbHex(B);
    colors.bg = rgbHex(mix(hexRgb("#ffffff"), B, 0.015));
    colors.cream = rgbHex(mix(hexRgb("#ffffff"), B, 0.11));
    colors.onBrand = lum(B) > 0.52 ? rgbHex(mix(hexRgb(colors.ink), hexRgb("#000000"), 0.25)) : "#ffffff";
  }
  if (dark) {
    colors.ink = rgbHex(dark.c);
    colors.inkBand = rgbHex(mix(dark.c, hexRgb("#000000"), 0.28));
  }
  const fonts = { ...tokens.fonts };
  if (confirmed.headingFont) fonts.display = confirmed.headingFont;
  if (confirmed.bodyFont) fonts.body = confirmed.bodyFont;
  if (confirmed.headingFont || confirmed.bodyFont) {
    fonts.href = "https://fonts.googleapis.com/css2?" + [fonts.display, fonts.body]
      .filter((v, i, a) => a.indexOf(v) === i)
      .map((f) => "family=" + encodeURIComponent(f).replace(/%20/g, "+") + ":wght@300;400;500;600;700")
      .join("&") + "&display=swap";
  }
  return { ...tokens, colors, fonts, confirmedBrand: true };
}

module.exports = { deriveTokens, tokensCss, deriveColors, deriveColorsAI, deriveFonts, parseFamilies, applyConfirmedBrand };
