// A real graphic for a new section (an offer card): one of the page's own photos with the offer's words on it,
// in the page's heading font and colours, rendered by Chromium and saved as a WebP media item the way every
// site photo is (resources/media/<ref>.webp + <ref>.json, an image widget pointing at media:<ref>).
//
// It replaces the grey "Sample" box (tedtest /ipl-photofacial, request 58, 2026-10-22: "this is just
// template work"). The WebP is encoded by Chromium itself (canvas.toDataURL), so it needs no sharp.
"use strict";
const fs = require("fs");
const path = require("path");
const AM = require("../../artifact/media");

const esc = (s) => String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/** Photos on the page (image widgets and backgrounds), nearest the given section first. */
function pagePhotos(doc, nearIndex) {
  const out = [];
  (doc.elements || []).forEach((top, i) => {
    (function walk(o) {
      if (!o || typeof o !== "object") return;
      const s = o.settings || {};
      for (const k of ["image", "background_image", "background_overlay_image"]) {
        const u = s[k] && s[k].url;
        if (u && /\.(jpe?g|png|webp)(\?|$)/i.test(u) && !/logo|icon|favicon/i.test(u)) out.push({ url: u, alt: (s[k] && s[k].alt) || "", dist: Math.abs(i - nearIndex) });
      }
      // Photos referenced inside html widgets and custom CSS (url(...)) are photos of the page too.
      (function strings(v) {
        if (typeof v === "string") {
          for (const m of v.matchAll(/(?:https?:\/\/|\{\{SITE_URL\}\})[^"'\s()<>\\]+?\.(?:jpe?g|png|webp)(?=["'\s()<>\\?]|$)/gi)) {
            if (!/logo|icon|favicon/i.test(m[0])) out.push({ url: m[0], alt: "", dist: Math.abs(i - nearIndex) });
          }
        } else if (v && typeof v === "object") Object.values(v).forEach(strings);
      })(s);
      (o.elements || []).forEach(walk);
    })(top);
  });
  return out.sort((a, b) => a.dist - b.dist);
}

/** The heading font/colour and the main button colour the page already uses. */
function pageLook(doc) {
  const ws = [];
  (function walk(o) { for (const e of o || []) { if (e && e.elType === "widget") ws.push(e); walk(e && e.elements); } })(doc.elements);
  const h = ws.find((w) => w.widgetType === "heading" && w.settings && w.settings.title_color) || {};
  const b = ws.find((w) => w.widgetType === "button" && w.settings && w.settings.background_color && !/transparent/i.test(w.settings.background_color)) || {};
  const hs = h.settings || {}, bs = b.settings || {};
  return {
    font: hs.typography_font_family || "Georgia",
    ink: hs.title_color || "#2b2b2b",
    accent: bs.background_color || hs.title_color || "#8f7653",
    accentInk: bs.button_text_color || "#ffffff",
  };
}

async function fetchDataUri(url) {
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 G99Bot" }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`photo ${url} answered ${r.status}`);
  const type = r.headers.get("content-type") || "image/jpeg";
  return `data:${type};base64,${Buffer.from(await r.arrayBuffer()).toString("base64")}`;
}

function cardHtml(photo, lines, look) {
  const [title, ...rest] = lines;
  return `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${encodeURIComponent(look.font)}:wght@400;600&display=swap">
<style>
html,body{margin:0}
.card{width:1200px;height:800px;position:relative;overflow:hidden;font-family:'${look.font}',Georgia,serif;background:#111}
.card img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.shade{position:absolute;inset:0;background:linear-gradient(90deg,rgba(0,0,0,.62) 0%,rgba(0,0,0,.35) 55%,rgba(0,0,0,.05) 100%)}
.txt{position:absolute;left:80px;top:50%;transform:translateY(-50%);max-width:640px;color:#fff;display:flex;flex-direction:column;gap:22px}
.t{font-size:72px;line-height:1.05;margin:0}
.l{font-size:34px;line-height:1.3;margin:0}
.pill{align-self:flex-start;background:${look.accent};color:${look.accentInk};font-size:30px;padding:16px 34px;border-radius:999px}
</style></head><body><div class="card"><img src="${photo}" alt=""><div class="shade"></div><div class="txt">
<h1 class="t">${esc(title)}</h1>${rest.slice(0, -1).map((l) => `<p class="l">${esc(l)}</p>`).join("")}
${rest.length ? `<span class="pill">${esc(rest[rest.length - 1])}</span>` : ""}</div></div></body></html>`;
}

/**
 * Renders the graphic and writes it as a media item of the repository.
 * @param {object} o  { root, doc, nearIndex, lines: string[], siteUrl, alt, log }
 * @returns {Promise<{ref, url, alt}|null>} null when the page has no usable photo (the caller asks instead)
 */
async function makeSectionGraphic(o) {
  const log = o.log || (() => {});
  const lines = (o.lines || []).map((l) => String(l).trim()).filter(Boolean);
  if (!lines.length) return null;
  const base = String(o.siteUrl || "").replace(/\/+$/, "");
  let photo = null;
  for (const p of pagePhotos(o.doc, o.nearIndex)) {
    const url = p.url.replace("{{SITE_URL}}", base);
    try { photo = await fetchDataUri(url); log(`graphic: photo ${url.split("/").pop()}`); break; } catch (e) { log(`graphic: ${e.message}`); }
  }
  if (!photo) return null;
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  let webp;
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    await page.setContent(cardHtml(photo, lines, pageLook(o.doc)), { waitUntil: "networkidle" });
    const png = await page.locator(".card").screenshot({ type: "png" });
    // Chromium encodes WebP itself: draw the PNG on a canvas and export it.
    const dataUrl = await page.evaluate(async (b64) => {
      const img = new Image();
      img.src = "data:image/png;base64," + b64;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext("2d").drawImage(img, 0, 0);
      return c.toDataURL("image/webp", 0.86);
    }, png.toString("base64"));
    if (!/^data:image\/webp;base64,/.test(dataUrl)) throw new Error("the browser did not encode WebP");
    webp = Buffer.from(dataUrl.split(",")[1], "base64");
  } finally {
    await browser.close();
  }
  const dir = path.join(o.root, "resources", "media");
  fs.mkdirSync(dir, { recursive: true });
  const taken = new Set(fs.readdirSync(dir).map((f) => f.replace(/\.(webp|json)$/, "")));
  const ref = AM.refName(o.alt || lines[0], "offer-graphic", o.businessName || "", o.location || "", taken);
  fs.writeFileSync(path.join(dir, ref + ".webp"), webp);
  fs.writeFileSync(path.join(dir, ref + ".json"), AM.sidecar({ ref, file: ref + ".webp", alt: o.alt || lines.join(" · ") }));
  log(`graphic: resources/media/${ref}.webp (${Math.round(webp.length / 1024)} KB)`);
  return { ref, url: AM.uploadsUrl(ref, AM.currentMonthPath()), alt: o.alt || lines.join(" · ") };
}

/** After conversion: the image widget showing the graphic gets its media ref, so WordPress imports the file. */
function linkMediaRef(elements, g) {
  let n = 0;
  (function walk(o) {
    for (const e of o || []) {
      const im = e && e.settings && e.settings.image;
      if (im && im.url && String(im.url).includes(g.ref + ".webp")) {
        e.settings.image = { url: g.url, id: "media:" + g.ref, size: "", alt: g.alt, source: "library" };
        (linkMediaRef.ids = linkMediaRef.ids || []).push(String(e.id));
        n++;
      }
      walk(e && e.elements);
    }
  })(elements);
  return n;
}

module.exports = { makeSectionGraphic, linkMediaRef, pagePhotos, pageLook };
