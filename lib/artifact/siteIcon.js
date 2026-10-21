// The site icon (favicon) from the design's logo (Embodied build audit #31: no site icon). A wide logo is a
// symbol beside a wordmark; the icon is the symbol: the first run of non-transparent columns from the left,
// separated from the rest by a clear gap. Without such a gap the whole logo is used. Trimmed, centred on a
// transparent square, 512 × 512 PNG (WordPress's minimum for a site icon).
"use strict";

/**
 * @param {Buffer} buf  the logo file (png/webp with transparency; svg is rasterised by sharp)
 * @returns {Promise<{buf:Buffer, from:"symbol"|"whole"}|null>} null when sharp is missing or the logo is opaque
 */
async function siteIconFromLogo(buf) {
  let sharp; try { sharp = require("sharp"); } catch (e) { return null; }
  const img = sharp(buf).ensureAlpha();
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H, channels: C } = info;
  const colFilled = new Array(W).fill(0);
  let anyClear = false;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const a = data[(y * W + x) * C + 3];
    if (a > 24) colFilled[x]++; else anyClear = true;
  }
  if (!anyClear) return null;                                   // no transparency: no symbol to find
  const filled = (x) => colFilled[x] > 0;
  let x0 = 0; while (x0 < W && !filled(x0)) x0++;
  let x1 = x0; while (x1 < W && filled(x1)) x1++;              // first run of columns with ink
  let gap = x1; while (gap < W && !filled(gap)) gap++;
  const minGap = Math.max(3, Math.round(W * 0.012));
  const symbol = x1 - x0 >= W * 0.08 && x1 - x0 <= W * 0.5 && gap - x1 >= minGap && gap < W;
  const left = symbol ? x0 : x0, right = symbol ? x1 : (() => { let r = W - 1; while (r > 0 && !filled(r)) r--; return r + 1; })();
  // Rows with ink inside the chosen columns.
  let y0 = H, y1 = 0;
  for (let y = 0; y < H; y++) for (let x = left; x < right; x++) if (data[(y * W + x) * C + 3] > 24) { if (y < y0) y0 = y; if (y > y1) y1 = y; break; }
  if (y0 >= y1) return null;
  const w = right - left, h = y1 - y0 + 1, side = Math.max(w, h);
  const pad = Math.round(side * 0.08);
  const crop = await sharp(buf).ensureAlpha().extract({ left, top: y0, width: w, height: h }).png().toBuffer();
  const out = await sharp({ create: { width: side + 2 * pad, height: side + 2 * pad, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: crop, left: pad + Math.round((side - w) / 2), top: pad + Math.round((side - h) / 2) }])
    .png().toBuffer();
  return { buf: await sharp(out).resize(512, 512).png().toBuffer(), from: symbol ? "symbol" : "whole" };
}

module.exports = { siteIconFromLogo };
