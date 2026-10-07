// Onboarding QA - Images & Videos: every picture and video a visitor sees,
// measured in a real browser and, where only eyes can tell, judged by a vision
// model - on a computer (1440 px) and a phone (380 px).
//
// Pre-release #8 already covers file size, format, pixel dimensions, names and
// broken images; this covers what a visitor sees (user, 2026-10-06):
//   measured  - a picture stretched or squashed out of shape; a small file shown
//               big (soft); a video that does not load, has no fallback picture
//               while it loads, is stretched, or takes long to show; a YouTube /
//               Vimeo video that is private or removed;
//   AI        - the service page's own main picture is not of that service
//               (lib/qa/services-reference.md - the team's medspa-image-verifier
//               rules: specific to the service, not just "looks medical");
//               a watermark; another business's name or logo; visibly blurry;
//               a face or the subject cut off by how the picture is framed.
// The AI must say what it sees ("shows"), and every yes needs that evidence;
// "unclear" is a question for a person, never a defect.
"use strict";

const fs = require("fs");
const path = require("path");
const INSPECTOR = require("../browser/inspector");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- the services reference ------------------------------------------------------
// Each "**Applies to:** Botox, Dysport, ..." block with its must-show and
// wrong-if lines; section 23's general flags apply to every service.
let _ref = null;
function reference() {
  if (_ref) return _ref;
  const md = fs.readFileSync(path.join(__dirname, "services-reference.md"), "utf8");
  const general = (md.match(/## 23\. GENERAL WRONG IMAGE FLAGS[\s\S]*$/) || [""])[0].trim();
  // Two shapes in the file: a section with "**Applies to:** Botox, Dysport, ..."
  // and subsections named by their heading ("### Chemical Peel / VI Peel / ...").
  const blocks = [];
  const chunks = md.split(/\n(?=#{2,3} )/);
  for (const c of chunks) {
    const head = (c.match(/^#{2,3} (.+)/) || [])[1];
    if (!head || /TABLE OF CONTENTS|GENERAL WRONG IMAGE/i.test(head)) continue;
    const applies = (c.match(/\*\*Applies to:\*\*([^\n]+)/) || [])[1];
    const names = (applies ? applies.split(",") : head.replace(/^\d+\.\s*/, "").split("/"))
      .map((s) => s.replace(/\([^)]*\)/g, "").trim()).filter((s) => s.length > 1);
    blocks.push({ names, text: c.trim().slice(0, 2500) });
  }
  _ref = { blocks, general };
  return _ref;
}
// The block for a service page, by its title ("BOTOX® in Raleigh, NC" -> Neuromodulators).
// match(a, b) is server.js serviceMatches (word sets, no ®, no "in <city>").
function referenceFor(title, match) {
  // Every word of the reference's name must be in the page title ("Facials" fits
  // "Facial Treatment"; "Facial Spider Vein Treatment" does not). The most
  // specific name wins, and a brand word counts for more than a generic one:
  // "HALO Laser" over "Laser Resurfacing" for "HALO TRIBRID Laser Skin Resurfacing".
  const GENERIC = /^(laser|lasers|skin|resurfacing|treatment|injection|facial|peel|therapy|rejuvenation|tightening|removal|light|body|face|filler|wellness|shot|program)$/;
  const words = (s) => String(s || "").replace(/[®™]/g, "").replace(/\s+(in|near)\s+.+$/i, "").toLowerCase().replace(/&/g, " ")
    .split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !/^(and|the|of|for|with|a|an|general)$/.test(w)).map((w) => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w));
  const have = new Set(words(title));
  const fits = (n) => { const w = words(n); return w.length > 0 && w.every((x) => have.has(x)); };
  const weight = (n) => words(n).reduce((s, w) => s + (GENERIC.test(w) ? 1 : 10), 0);
  let best = null;
  for (const b of reference().blocks) for (const n of b.names) {
    if (!fits(n)) continue;
    const w = weight(n);
    if (!best || w > best.w || (w === best.w && n.length > best.name.length)) best = { name: n, text: b.text, w };
  }
  return best;
}

// ---- in the page: every picture and video ---------------------------------------
function mediaInPage() {
  const vw = innerWidth, vh = innerHeight;
  const visible = (el) => {
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  let mark = 1;
  const tag = (el) => { if (!el.dataset.g99media) el.dataset.g99media = String(mark++); return el.dataset.g99media; };
  const docOf = (el) => { const d = el.closest("[data-elementor-type]"); return d ? { type: d.getAttribute("data-elementor-type") || "", id: d.getAttribute("data-elementor-id") || "" } : null; };
  const widgetOf = (el) => ((el.closest("[data-widget_type]") || { getAttribute: () => "" }).getAttribute("data-widget_type") || "").replace(/\.default$/, "");
  const idOf = (el) => { const x = el.closest("[data-id]"); return x ? x.getAttribute("data-id") : ""; };
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) }; };
  const near = (el) => {   // the nearest heading above, so a person can find the picture
    const sec = el.closest("section, .e-con, .elementor-section, .elementor-widget-wrap") || document.body;
    const h = sec.querySelector("h1,h2,h3,h4,.elementor-heading-title");
    return h ? (h.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80) : "";
  };
  const images = [];
  for (const img of document.querySelectorAll("img")) {
    if (!visible(img)) continue;
    const src = img.currentSrc || img.src || "";
    if (!src || /^data:/.test(src) || /\.svg(\?|$)/i.test(src)) continue;
    const b = box(img);
    if (b.w < 60 || b.h < 60) continue;                     // icons and logos
    const s = getComputedStyle(img);
    images.push({ mark: tag(img), kind: "img", src, natural: { w: img.naturalWidth, h: img.naturalHeight }, box: b, fit: s.objectFit, pos: s.objectPosition,
      alt: img.getAttribute("alt") || "", doc: docOf(img), widget: widgetOf(img), id: idOf(img), near: near(img), slider: !!img.closest(".swiper-slide, .slick-slide"), loaded: img.complete && img.naturalWidth > 0 });
  }
  // Section and widget backgrounds (Elementor puts most hero pictures here).
  for (const el of document.querySelectorAll("[data-element_type], [data-id]")) {
    const s = getComputedStyle(el);
    const m = (s.backgroundImage || "").match(/url\(["']?([^"')]+)["']?\)/);
    if (!m || /\.svg(\?|$)/i.test(m[1]) || /^data:/.test(m[1]) || !visible(el)) continue;
    const b = box(el);
    if (b.w < 120 || b.h < 80) continue;
    images.push({ mark: tag(el), kind: "background", src: new URL(m[1], location.href).href, natural: null, box: b, fit: s.backgroundSize, pos: s.backgroundPosition,
      alt: "", doc: docOf(el), widget: widgetOf(el) || el.getAttribute("data-element_type") || "", id: el.getAttribute("data-id") || "", near: near(el), slider: !!el.closest(".swiper-slide, .slick-slide"), loaded: true });
  }
  const videos = [...document.querySelectorAll("video")].filter(visible).map((v) => {
    const s = getComputedStyle(v);
    return { mark: tag(v), src: v.currentSrc || v.src || (v.querySelector("source") || {}).src || "", poster: v.poster || "", autoplay: v.autoplay, muted: v.muted, box: box(v), fit: s.objectFit,
      ready: v.readyState, network: v.networkState, error: v.error ? v.error.code : 0, natural: { w: v.videoWidth, h: v.videoHeight }, doc: docOf(v), widget: widgetOf(v), id: idOf(v), near: near(v), top: v.getBoundingClientRect().top < vh };
  });
  const embeds = [...document.querySelectorAll("iframe")].filter(visible).map((f) => ({ src: f.src || f.getAttribute("data-src") || "", box: box(f), doc: docOf(f), id: idOf(f), near: near(f) }))
    .filter((f) => /youtube\.com|youtu\.be|youtube-nocookie|vimeo\.com/i.test(f.src));
  // Elementor's lazy video embeds keep the address in data-settings.
  for (const el of document.querySelectorAll("[data-widget_type^='video'] [data-settings], [data-widget_type^='video']")) {
    const st = el.getAttribute("data-settings") || "";
    const u = (st.match(/"(youtube_url|vimeo_url)":"([^"]+)"/) || [])[2];
    if (u && !embeds.some((e) => e.src.includes(u.replace(/\\\//g, "/").split("v=")[1] || "~"))) embeds.push({ src: u.replace(/\\\//g, "/"), box: box(el), doc: docOf(el), id: idOf(el), near: near(el) });
  }
  return { images, videos, embeds, vw, vh, title: document.title };
}

// ---- measured --------------------------------------------------------------------
// Natural sizes of CSS backgrounds, read by loading each picture in the page.
async function naturalSizes(page, srcs) {
  return page.evaluate(async (list) => {
    const out = {};
    await Promise.all(list.map((u) => new Promise((done) => {
      const im = new Image();
      const t = setTimeout(() => done(), 8000);
      im.onload = () => { out[u] = { w: im.naturalWidth, h: im.naturalHeight }; clearTimeout(t); done(); };
      im.onerror = () => { clearTimeout(t); done(); };
      im.src = u;
    })));
    return out;
  }, srcs).catch(() => ({}));
}
// What a visitor sees, as numbers: out of shape, or a small file shown big.
function measureImage(im) {
  const out = [];
  const n = im.natural;
  if (!n || !n.w || !n.h || !im.box.w || !im.box.h) return out;
  if (im.kind === "img" && (!im.fit || im.fit === "fill")) {
    const shown = im.box.w / im.box.h, real = n.w / n.h;
    if (Math.abs(shown - real) / real > 0.06) out.push({ type: "stretched", detail: `shown ${im.box.w} x ${im.box.h} px, the picture is ${n.w} x ${n.h} px` });
  }
  // How much the picture is enlarged on screen (cover/contain/fill alike).
  let scale = 0;
  if (im.kind === "img") scale = im.fit === "cover" ? Math.max(im.box.w / n.w, im.box.h / n.h) : im.fit === "contain" ? Math.min(im.box.w / n.w, im.box.h / n.h) : Math.max(im.box.w / n.w, im.box.h / n.h);
  else if (/cover/.test(im.fit || "")) scale = Math.max(im.box.w / n.w, im.box.h / n.h);
  else if (/contain/.test(im.fit || "")) scale = Math.min(im.box.w / n.w, im.box.h / n.h);
  if (scale > 1.25 && Math.max(im.box.w, im.box.h) >= 250) out.push({ type: "enlarged", detail: `the file is ${n.w} x ${n.h} px, shown about ${Math.round(scale * 100)}% of its size` });
  return out;
}
function measureVideo(v, opts = {}) {
  const out = [];
  // A page opened without video downloads (noMedia) shows every video as "no source":
  // broken is then decided by the video's own load (videoStart / videoFileOk), not here.
  if (!opts.mediaBlocked && (v.error || (v.network === 3 && !v.ready))) out.push({ type: "video-broken", level: 1, detail: v.error ? `the browser reports error ${v.error}` : "no playable source" });
  if (v.autoplay && v.top && !v.poster) out.push({ type: "video-no-poster", detail: "no fallback picture (poster) is set - the space is empty until the video loads" });
  if (v.natural && v.natural.w && v.natural.h && (!v.fit || v.fit === "fill")) {
    const shown = v.box.w / v.box.h, real = v.natural.w / v.natural.h;
    if (Math.abs(shown - real) / real > 0.06) out.push({ type: "video-stretched", detail: `shown ${v.box.w} x ${v.box.h}, the video is ${v.natural.w} x ${v.natural.h}` });
  }
  return out;
}
// YouTube / Vimeo say through oEmbed whether a video can be watched: 200 = yes,
// 401/403/404 = private, removed or a wrong link. No answer is not a finding.
function oembedUrl(src) {
  const s = String(src || "");
  if (/vimeo/i.test(s)) {
    const id = (s.match(/vimeo\.com\/(?:video\/)?(\d+)/) || [])[1];
    return id ? `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(`https://vimeo.com/${id}`)}` : "";
  }
  const id = (s.match(/(?:embed\/|watch\?v=|youtu\.be\/|shorts\/)([\w-]{6,})/) || [])[1];
  return id ? `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}` : "";
}
async function embedAvailable(src) {
  const u = oembedUrl(src);
  if (!u) return { ok: true, unknown: true };
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
    return { ok: r.ok, status: r.status };
  } catch (_) { return { ok: true, status: 0, unknown: true }; }
}

// A small copy of the picture file for the vision model (the file, not the
// screen, so a slide that is not showing is still judged).
async function fileForVision(src) {
  try {
    const r = await fetch(src, { signal: AbortSignal.timeout(20000), headers: { "User-Agent": "G99PerformPR/1.0" } });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    const sharp = require("sharp");
    return await sharp(buf, { animated: false }).rotate().resize({ width: 768, height: 768, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 72 }).toBuffer();
  } catch (_) { return null; }
}

// The picture as it is framed on screen, for the crop question (and the report).
async function crop(page, mark) {
  try {
    const b = await page.evaluate(async (m) => {
      const el = document.querySelector(`[data-g99media="${m}"]`);
      if (!el) return null;
      el.scrollIntoView({ block: "center" });
      await new Promise((r) => setTimeout(r, 200));
      const r = el.getBoundingClientRect();
      const x = Math.max(0, r.left), y = Math.max(0, r.top);
      return { x, y, w: Math.min(innerWidth - x, r.width), h: Math.min(innerHeight - y, r.height) };
    }, mark);
    if (!b || b.w < 20 || b.h < 20) return null;
    const buf = await page.screenshot({ type: "jpeg", quality: 60, clip: { x: b.x, y: b.y, width: b.w, height: b.h } });
    const sharp = require("sharp");
    return await sharp(buf).resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 65 }).toBuffer();
  } catch (_) { return null; }
}

// The body area a service's name promises, decided in code from the AI's
// reported area - the model saw a HydraFacial wand "on the patient's face" and
// still said it fitted "HydraFacial Body Treatment". null = the name says no area.
function areaMismatch(service, area) {
  const s = String(service || "").toLowerCase(), a = String(area || "").toLowerCase();
  if (!a || a === "none") return null;
  const FACE = /^(face|lips|eyes|neck|scalp)$/;
  if (/\bbody\b|\bunderarm|\baxilla|\bcellulite|\bbelly\b|\babdomen|\bthigh|\bbuttock/.test(s) && FACE.test(a)) return `the picture shows the ${a}, but this is a body treatment`;
  if (/\blips?\b/.test(s) && !/^(lips|face)$/.test(a)) return `the picture shows the ${a}, not the lips`;
  if (/\b(hair restoration|hair loss|scalp|prp hair)\b/.test(s) && a !== "scalp") return `the picture shows the ${a}, not the scalp`;
  return null;
}

// ---- judged by the vision model ----------------------------------------------------
function visionPrompt(client, batch) {
  return [
    `You are a QA reviewer for a medical spa website (business: ${client || "the client"}). Look at each numbered picture and answer ONLY what you can see.`,
    `Be strict about evidence and lenient about taste: say true only when it is clearly visible. If you are not sure, say false (or "unclear") and explain in "note".`,
    ``,
    `For every picture answer:`,
    `- "shows": one plain sentence - what is in the picture (people, body area, tool or device, product, setting).`,
    `- "watermark": true only if a stock-photo watermark or another site's name/logo is stamped over the picture. An award seal, badge or certification that is part of a product photo or ad (e.g. "Award Winner 2024 NewBeauty", "Best of Beauty") is NOT a watermark.`,
    `- "closeUp": true if the picture itself is a tight close-up on purpose (only part of a face, skin, lips, eyes or a body area fills it), else false.`,
    `- "otherBusiness": the name of another CLINIC, MEDSPA, SALON, PHOTOGRAPHER or STOCK-PHOTO site shown IN the picture (printed text or a logo you can see), else "". Never take it from the alt text, the page name or a file name - only from what is visible in the picture. Brands of products, devices, treatments, financing or loyalty programs the clinic offers (e.g. BOTOX, JUVEDERM, SkinPen, HydraFacial, Alle, CareCredit, a skincare line) are NOT another business - a strip of such logos is normal.`,
    `- "blurry": true only if the picture itself is out of focus or pixelated so that a visitor would notice (not soft background blur behind a sharp subject).`,
    `- "crop": only for pictures marked ON SCREEN - "cut" only if part of a face (eyes or mouth) or the top of a head is outside the frame, or the treatment itself is cut away, so a visitor would notice. A subject close to the edge with the face in frame is "ok". A close-up photo (only part of a face or body, framed that way by the photographer) is "ok". For others, "".`,
    `- "matches": only for pictures marked SERVICE PAGE MAIN PICTURE. "yes" if at least one MUST SHOW sign of the service is clearly visible and no WRONG IMAGE sign is. Extra things next to a correct sign (a numbing tool, a second hand, products in the background) do NOT make it wrong. "no" ONLY if a WRONG IMAGE rule is clearly broken, or no MUST SHOW sign is visible at all (it would fit any service page). Also "no" if the body area in the service's name (e.g. "Body", "Face", "Lip", "Hair", "Underarm") is not the area treated in the picture - a facial on a body-treatment page is wrong. "unclear" if you cannot tell. For others, "".`,
    `  Strictness (the team's medspa-image-verifier skill): "looks professional and medical" is NOT enough - it must match the SPECIFIC service. The test: could this picture sit on a completely different service page and still make sense? If yes, "no". Examples: a dermaplaning picture on a VI Peel page = "no" (both facials, still wrong); a laser device on a chemical peel page = "no"; a syringe with no clear injection area on a laser page = "no". If you cannot identify the tool, device or technique clearly = "unclear".`,
    `- "reason": for "matches", one sentence naming the MUST SHOW sign you see, or the WRONG IMAGE rule broken.`,
    `- "area": the body area being treated in the picture, one of: face, lips, eyes, neck, scalp, body, arms, legs, abdomen, back, hands, feet, none.`,
    ``,
    ...batch.map((b) => [
      `PICTURE ${b.n}: on the page "${b.page}"${b.near ? `, in the section "${b.near}"` : ""}${b.alt ? `, alt text "${b.alt}"` : ""}.`,
      ...(b.service ? [`SERVICE PAGE MAIN PICTURE for the service "${b.service}". Reference rules:\n${b.rules || "(service not in the reference - use your medical aesthetics knowledge, same strictness)"}`] : []),
      ...(b.onScreen ? [`ON SCREEN: picture ${b.n} is shown as it is framed on a ${b.device} screen.`] : []),
    ].join("\n")),
    ``,
    `Return ONLY JSON: {"results":[{"n":1,"shows":"","watermark":false,"closeUp":false,"otherBusiness":"","blurry":false,"crop":"","matches":"","reason":"","area":"","note":""}]}`,
  ].join("\n");
}
// Batches of six, three in flight at once (QA_VISION_PARALLEL); onProgress(done, total).
async function judgeImages(items, ai, parseJson, client, generalRules, onProgress) {
  const out = new Map();
  const starts = [];
  for (let i = 0; i < items.length; i += 6) starts.push(i);
  let done = 0;
  const one = async (i) => {
    const batch = items.slice(i, i + 6).map((x, k) => ({ ...x, n: k + 1 }));
    const parts = [{ text: visionPrompt(client, batch) + (batch.some((b) => b.service) ? `\n\nGENERAL WRONG-IMAGE RULES (any service):\n${generalRules}` : "") }];
    for (const b of batch) parts.push({ inlineData: { mimeType: "image/jpeg", data: b.buf.toString("base64") } });
    let res = [];
    try { const d = parseJson(await ai(parts, { json: true, temperature: 0.1, maxOutputTokens: 4000, timeoutMs: 180000 })); res = (d && Array.isArray(d.results)) ? d.results : []; }
    catch (e) { res = []; }
    for (const b of batch) {
      const v = res.find((x) => Number(x && x.n) === b.n);
      out.set(b.key, v ? { shows: String(v.shows || "").slice(0, 220), watermark: v.watermark === true, closeUp: v.closeUp === true, otherBusiness: String(v.otherBusiness || "").slice(0, 80), blurry: v.blurry === true,
        crop: String(v.crop || ""), matches: String(v.matches || ""), reason: String(v.reason || "").slice(0, 240), area: String(v.area || "").toLowerCase(), note: String(v.note || "").slice(0, 200) } : { failed: true });
    }
    done += batch.length;
    if (onProgress) onProgress(done, items.length);
  };
  const PAR = Math.max(1, Number(process.env.QA_VISION_PARALLEL || 3));
  await Promise.all(Array.from({ length: PAR }, async () => { while (starts.length) await one(starts.shift()); }));
  return out;
}

// ---- the run ----------------------------------------------------------------------
/**
 * runMedia({ pages:[{url,label,kind}], ai, parseJson, client, matchService, concurrency, onProgress })
 *  -> { findings, judged, counts, unread, pagesChecked, ms }
 */
async function runMedia(opts) {
  const t0 = Date.now();
  const pages = opts.pages || [];
  const LIMIT = Math.max(1, Number(opts.concurrency || process.env.BROWSER_CONCURRENCY || 3));
  const devices = opts.devices || [{ name: "desktop", w: 1440, h: 900 }, { name: "phone", w: 380, h: 844 }];
  const SHARED = /^(header|footer|popup|single-post|single|single-page|product|archive|loop-item)$/;
  const TEMPLATE_NAME = { header: "Header", footer: "Footer", popup: "Popup", "single-post": "Blog post template", single: "Post template", "single-page": "Page template", product: "Product template", archive: "Archive template", "loop-item": "Card template" };
  const findings = [], unread = [];
  const judgeQueue = new Map();   // picture file -> one look (watermark, blur, another business, crops)
  const heroQueue = new Map();    // picture + service page -> "is it this service?"
  const SCOPE = String(opts.visionScope || process.env.QA_VISION_SCOPE || "lean").toLowerCase();
  const fileCache = new Map();
  const counts = { images: 0, backgrounds: 0, videos: 0, embeds: 0, pages: 0 };
  const seenMeasure = new Set(), embedSeen = new Map(), videoSeen = new Map();
  let checked = 0;

  async function onePage(pg) {
    try {
      let hero = null;
      for (const d of devices) {
        let o = null;
        try {
          o = await INSPECTOR.openPage(pg.url, d.name === "phone" ? "mobile" : "desktop", { block: true, noMedia: true, width: d.w, height: d.h });
          if (o.status >= 400 && !INSPECTOR.isOwn404(pg, o.status)) { if (d === devices[0]) unread.push({ ...pg, why: `HTTP ${o.status}` }); return; }
          const m = await o.page.evaluate(mediaInPage);
          const bgs = [...new Set(m.images.filter((x) => x.kind === "background").map((x) => x.src))];
          const sizes = bgs.length ? await naturalSizes(o.page, bgs) : {};
          for (const im of m.images) if (im.kind === "background") im.natural = sizes[im.src] || null;
          if (d === devices[0]) { counts.images += m.images.filter((x) => x.kind === "img").length; counts.backgrounds += m.images.filter((x) => x.kind === "background").length; counts.videos += m.videos.length; counts.embeds += m.embeds.length; }
          // The service page's main picture: the first big picture in the page's
          // own content (not the shared title banner, header or footer).
          if (d.name === "desktop" && pg.kind === "service") {
            // As the skill looks at it: what a visitor sees at the top (the first 1,200 px at 1440 wide).
            hero = m.images.filter((x) => !(x.doc && SHARED.test(x.doc.type)) && x.box.w * x.box.h >= 120000 && !/logo/i.test(x.src) && x.box.y < 1200)
              .sort((a, b) => a.box.y - b.box.y)[0] || null;
          }
          for (const im of m.images) {
            const shared = !!(im.doc && SHARED.test(im.doc.type));
            // A template's picture names one page it is on, so there is a link to open (user, 2026-10-07).
            const where = shared ? { label: `${TEMPLATE_NAME[im.doc.type] || "Template"} ${im.doc.id}`, siteWide: true, example: { label: pg.label, url: pg.url } } : { label: pg.label, url: pg.url };
            for (const f of measureImage(im)) {
              const k = `${f.type}|${d.name}|${shared ? im.doc.id : pg.url}|${im.id}|${im.src}`;
              if (seenMeasure.has(k)) continue;
              seenMeasure.add(k);
              findings.push({ ...f, level: 2, device: d.name, width: d.w, src: im.src, near: im.near, widget: im.widget, id: im.id, at: [where], page: pg, mark: im.mark });
            }
            // One vision look per picture FILE (watermark, blur, another business do not
            // depend on the page), listing every page it is on. A 266-page site asked the
            // AI per picture and page took hours (btyco, 2026-10-06); per file it is ~400.
            const isHero = hero && hero.mark === im.mark && d.name === "desktop";
            const big = im.box.w * im.box.h >= 150000;
            // How much the AI looks at (user, 2026-10-06 - "lean" by default):
            //   lean    - pictures in website and service pages' own content, and in the
            //             header, footer and pop-ups; crops on phones only. Product and
            //             blog pictures - and product / blog / card templates shown on
            //             any page - are measured only (btyco's product template sent
            //             packshots with award seals and 100 px thumbnails to the AI);
            //   service - only the service pages' "is this the right picture?" check;
            //   full    - every picture file, crops on both devices.
            const mainPage = pg.kind === "page" || pg.kind === "service";
            const chrome = shared && /^(header|footer|popup)$/.test(im.doc.type);
            const wantFile = SCOPE === "full" || (SCOPE === "lean" && (chrome || (mainPage && !shared)));
            const wantCrop = SCOPE === "full" || (SCOPE === "lean" && mainPage && d.name === "phone");
            if (wantFile && !judgeQueue.has(im.src)) judgeQueue.set(im.src, { key: im.src, src: im.src, page: pg.label, url: pg.url, near: im.near, alt: im.alt, where, places: [], shared, natural: im.natural });
            const q = judgeQueue.get(im.src) || {};
            if (q.places && !q.places.some((x) => x.label === where.label)) q.places.push(where);
            // "Is this the right picture for this service?" is asked per service page.
            if (isHero) {
              const service = pg.label.replace(/\s+(in|near)\s+.+$/i, "").trim();
              heroQueue.set(`${im.src}|hero|${pg.url}`, { key: `${im.src}|hero|${pg.url}`, src: im.src, page: pg.label, url: pg.url, near: im.near, alt: im.alt, where: { label: pg.label, url: pg.url }, service, hero: true });
            }
            // The framing question needs the picture as framed - big ones only, once per picture and device.
            if (wantCrop && q.key && big && !im.slider && !q[`crop_${d.name}`]) {
              const c = await crop(o.page, im.mark);
              if (c) q[`crop_${d.name}`] = c;
            }
          }
          for (const v of m.videos) for (const f of measureVideo(v, { mediaBlocked: true })) {
            findings.push({ ...f, level: f.level || 2, device: d.name, width: d.w, src: v.src, near: v.near, id: v.id, at: [{ label: pg.label, url: pg.url }], page: pg });
          }
          // Is each video file there? (once per file; this page load did not download videos)
          if (d.name === "desktop") for (const v of m.videos) {
            if (!videoSeen.has(v.src)) videoSeen.set(v.src, videoFileOk(v.src));
            const a = await videoSeen.get(v.src);
            if (!a.ok && !a.unknown) findings.push({ type: "video-broken", level: 1, device: d.name, width: d.w, detail: `the video file answers ${a.status}`, src: v.src, near: v.near, id: v.id, at: [{ label: pg.label, url: pg.url }], page: pg });
          }
          // A hero video, with the video allowed to load: how long until its first picture shows, or whether it fails.
          if (d.name === "desktop" && m.videos.some((v) => v.top && v.autoplay)) {
            const r = await videoStart(pg.url, d);
            const hv = m.videos.find((v) => v.top && v.autoplay) || m.videos[0];
            if (r && r.error) findings.push({ type: "video-broken", level: 1, device: d.name, width: d.w, detail: `the video did not play (browser error ${r.error})`, at: [{ label: pg.label, url: pg.url }], page: pg, near: hv.near, id: hv.id, src: hv.src });
            else if (r && r.ms > 3000) findings.push({ type: "video-slow", level: 2, device: d.name, width: d.w, detail: r.ms >= 15000 ? "the video had not shown its first picture after 15 s" : `the first picture of the video shows after ${(r.ms / 1000).toFixed(1)} s`, at: [{ label: pg.label, url: pg.url }], page: pg, near: hv.near, id: hv.id, src: hv.src });
          }
          for (const e of m.embeds) {
            if (!embedSeen.has(e.src)) embedSeen.set(e.src, embedAvailable(e.src));
            const a = await embedSeen.get(e.src);
            if (!a.ok && !a.unknown) findings.push({ type: "embed-unavailable", level: 1, device: d.name, detail: `YouTube/Vimeo answers ${a.status} - the video is private, removed or the link is wrong`, src: e.src, near: e.near, id: e.id, at: [{ label: pg.label, url: pg.url }], page: pg });
          }
        } finally { if (o) await o.ctx.close().catch(() => {}); }
      }
      checked++;
    } catch (e) {
      unread.push({ ...pg, why: INSPECTOR.shortError(e) });
    } finally { if (opts.onProgress) opts.onProgress(checked + unread.length, pages.length); }
  }
  const queue = pages.slice();
  await Promise.all(Array.from({ length: LIMIT }, async () => { while (queue.length) await onePage(queue.shift()); }));
  await INSPECTOR.retryUnread(unread, onePage);

  // Vision: the file (always) plus the on-screen framing (when we have it).
  const toJudge = [];
  const getFile = async (src) => { if (!fileCache.has(src)) fileCache.set(src, await fileForVision(src)); return fileCache.get(src); };
  for (const q of judgeQueue.values()) {
    const buf = await getFile(q.src);
    if (!buf) continue;
    // No alt text or file name here: "another business" must be read off the picture itself
    // (btyco: the alt text "by Midtown Skin DBA Beauty Co" - the client's own legal name).
    toJudge.push({ key: q.key, buf, page: q.page, near: q.near, alt: "" });
    for (const dev of ["desktop", "phone"]) if (q[`crop_${dev}`]) toJudge.push({ key: `${q.key}|crop|${dev}`, buf: q[`crop_${dev}`], page: q.page, near: q.near, alt: "", onScreen: true, device: dev === "phone" ? "phone" : "computer" });
  }
  for (const h of heroQueue.values()) {
    const buf = await getFile(h.src);
    if (!buf) continue;
    const rules = referenceFor(h.service) || {};
    toJudge.push({ key: h.key, buf, page: h.page, near: h.near, alt: h.alt, service: h.service, rules: rules.text || "", refName: rules.name || "" });
  }
  const verdicts = opts.ai ? await judgeImages(toJudge, opts.ai, opts.parseJson || JSON.parse, opts.client, reference().general, opts.onVisionProgress) : new Map();
  // A "not this service" answer gets a second, independent look before it can be
  // a Must fix: the same Botox picture (syringe in the forehead) was called wrong on
  // one run for a numbing tool next to the syringe and right on the next.
  const doubts = toJudge.filter((t) => t.service && (verdicts.get(t.key) || {}).matches === "no");
  if (opts.ai && doubts.length) {
    const again = await judgeImages(doubts.map((d) => ({ ...d, key: d.key + "|again" })), opts.ai, opts.parseJson || JSON.parse, opts.client, reference().general);
    for (const d of doubts) {
      const v = verdicts.get(d.key), a = again.get(d.key + "|again");
      v.second = a && !a.failed ? a.matches : "failed";
      v.secondReason = a && !a.failed ? a.reason : "";
      if (a && !a.failed && a.area) v.secondArea = a.area;
    }
  }
  const judged = [];
  // A small copy for the report (the comment carries the picture inline).
  const thumbOf = async (src) => { const f = fileCache.get(src); return f ? require("sharp")(f).resize({ width: 360, height: 360, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 60 }).toBuffer().catch(() => null) : null; };
  for (const q of judgeQueue.values()) {
    const v = verdicts.get(q.key);
    if (!v) continue;
    judged.push({ ...q, verdict: v, crops: ["desktop", "phone"].map((dev) => ({ dev, v: verdicts.get(`${q.key}|crop|${dev}`), buf: q[`crop_${dev}`] })).filter((x) => x.v), thumb: await thumbOf(q.src) });
  }
  // The service-page questions, as their own entries (only "matches" is read from them).
  for (const h of heroQueue.values()) {
    const v = verdicts.get(h.key);
    if (v) judged.push({ ...h, verdict: v, crops: [], thumb: await thumbOf(h.src) });
  }
  return { findings, judged, counts, unread, pagesChecked: checked, judgedCount: toJudge.length, visionScope: SCOPE, ms: Date.now() - t0 };
}

// Time from opening the page to the hero video's first picture, with the video
// allowed to load. The moment is recorded inside the page as it happens (a
// listener installed before the page loads), not read afterwards.
async function videoStart(url, d) {
  let o = null;
  try {
    o = await INSPECTOR.openPage(url, "desktop", { block: true, width: d.w, height: d.h, setup: (ctx) => ctx.addInitScript(() => {
      document.addEventListener("loadeddata", (e) => {
        if (e.target && e.target.tagName === "VIDEO" && window.__g99VideoAt == null && e.target.getBoundingClientRect().top < innerHeight) window.__g99VideoAt = performance.now();
      }, true);
    }) });
    for (let waited = 0; waited < 15000; waited += 500) {
      const t = await o.page.evaluate(() => window.__g99VideoAt);
      if (t != null) return { ms: Math.round(t) };
      await sleep(500);
    }
    // Never showed a picture in 15 s: did it fail, or is it only slow?
    const err = await o.page.evaluate(() => { const v = [...document.querySelectorAll("video")].find((x) => x.getBoundingClientRect().top < innerHeight); return v ? (v.error ? v.error.code : 0) : -1; }).catch(() => 0);
    return { ms: 15000, error: err > 0 ? err : 0 };
  } catch (_) { return null; } finally { if (o) await o.ctx.close().catch(() => {}); }
}
// Whether a video file is there at all, without downloading it.
async function videoFileOk(src) {
  if (!src || /^blob:/.test(src)) return { ok: true, unknown: true };
  try {
    const r = await fetch(src, { method: "HEAD", signal: AbortSignal.timeout(15000) });
    if (r.status === 405 || r.status === 403) return { ok: true, unknown: true };   // HEAD refused: not evidence
    return { ok: r.ok, status: r.status };
  } catch (_) { return { ok: true, unknown: true }; }
}

module.exports = { runMedia, reference, referenceFor, mediaInPage, measureImage, measureVideo, visionPrompt, judgeImages, embedAvailable, oembedUrl, areaMismatch };
