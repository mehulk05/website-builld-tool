// Converts a generated page into native Elementor widgets by prompting Claude
// Code, the same way lib/sitegen/agent.js builds pages: an agent with file tools
// and its own work folder. The conversion knowledge lives in RULES.md and the
// reference/ examples, not in code — improve the output by editing those.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { lintDoc } = require("./lint");
const { motionInSource, motionInDoc, motionGap } = require("./motion");
const { autofixDoc, pointImagesHome } = require("./autofix");
const { isolateBroken } = require("./isolate");
const { washesIn, lostWashes } = require("./wash");
const { pageBackground, docKeepsBackground } = require("../../qa/readability");

const KIT = __dirname;

const REPAIR_TURNS = 2;

// The real photo addresses the source page uses (img src, every srcset entry, CSS url()): the only ones a repair may use.
function allowedPhotos(html) {
  const h = String(html || "").replace(/<script\b[\s\S]*?<\/script>/gi, "");
  const out = new Set();
  for (const m of h.matchAll(/\ssrc\s*=\s*["'](https?:\/\/[^"']+)["']/gi)) out.add(m[1]);
  for (const m of h.matchAll(/\ssrcset\s*=\s*["']([^"']+)["']/gi)) for (const p of m[1].split(",")) { const u = p.trim().split(/\s+/)[0]; if (/^https?:/i.test(u)) out.add(u); }
  for (const m of h.matchAll(/url\(\s*["']?(https?:[^"')]+)/gi)) out.add(m[1]);
  return [...out].filter((u) => /\.(webp|jpe?g|png|avif|gif)(\?|$)/i.test(u));
}

function repairBrief(work, problems, photos, turn) {
  return `Working folder: ${work}\n\n`
    + (turn > 1 ? "Your last fix was checked again; these are still wrong.\n" : "")
    + `out/elementor.json breaks these rules of ${work}/RULES.md:\n` + problems.map((p) => `- ${p}`).join("\n")
    + `\n\nFix exactly these in out/elementor.json, in place. Change nothing else.\n`
    + `For an image, use one of these real photo addresses (the page uses them), the one that fits that spot best:\n`
    + (photos.length ? photos.slice(0, 40).map((u) => `- ${u}`).join("\n") : "- (none)")
    + `\nNever a relative path, a made-up file or a stock image. If none of them fits, remove that image widget.\n`
    + `Then re-run the self-audit in RULES.md on what you changed. Reply in one line.`;
}

function brief(work, chrome = false) {
  return `You are converting a generated HTML page into a native Elementor page document.

Working folder: ${work}

1. Read ${work}/RULES.md completely. It is the specification — follow it exactly.${chrome ? `
   Then read ${work}/CHROME.md: for the site header and footer it overrides RULES.md.` : ""}
2. Read every file in ${work}/reference/. Each *.source.html has a matching
   *.elementor.json produced from it; together they show the quality, structure
   and settings expected. page-custom-css.example.css shows what belongs in custom CSS.
3. Read ${work}/page/index.html — the page to convert, including its <style> blocks
   and any stylesheet it links under ${work}/page/.
4. Write the converted document to ${work}/out/elementor.json.
5. Run the self-audit in RULES.md against your file and fix every failure in place.
6. Reply in under 120 words: number of top-level sections, native vs html widget
   counts, and anything you could not convert cleanly.`;
}

/**
 * @param {object} o
 * @param {string} o.slug      page slug, for logs and the work folder name
 * @param {string} o.html      the page exactly as it will ship (compile.js pageSources)
 * @param {string} [o.siteDir] the generated site folder; its assets/ are copied in so linked CSS is readable
 * @param {Function} o.call    (parts, opts) => Promise<string> — CLAUDE.claudeCall, wrapped by the caller for usage accounting
 * @param {boolean} [o.chrome] mark the header/footer for Theme Builder (CHROME.md)
 * @param {Function} [o.log]
 * @returns {Promise<{doc: object|null, report: object, reason: string}>} doc is null when the output fails the gate
 */
async function convertPage(o) {
  const log = o.log || (() => {});
  const work = path.join(os.tmpdir(), "g99-elementor-agent", `${o.slug}-${Date.now()}`).replace(/\\/g, "/");
  fs.mkdirSync(path.join(work, "page"), { recursive: true });
  fs.mkdirSync(path.join(work, "out"), { recursive: true });
  fs.copyFileSync(path.join(KIT, "RULES.md"), path.join(work, "RULES.md"));
  // o.chrome: the site's header/footer become Theme Builder templates and its menu a WordPress menu
  // (a restyle ship, lib/gitops/siteStandard.js). Only then: elsewhere no menu 9001 exists.
  if (o.chrome) fs.copyFileSync(path.join(KIT, "CHROME.md"), path.join(work, "CHROME.md"));
  fs.cpSync(path.join(KIT, "reference"), path.join(work, "reference"), { recursive: true });
  fs.writeFileSync(path.join(work, "page", "index.html"), o.html);
  const assets = o.siteDir && path.join(o.siteDir, "assets");
  if (assets && fs.existsSync(assets)) {
    // Stylesheets only: the agent reads CSS, never needs the images themselves.
    fs.cpSync(assets, path.join(work, "page", "assets"), { recursive: true, filter: (f) => fs.statSync(f).isDirectory() || /\.css$/i.test(f) });
  }

  const t0 = Date.now();
  log(`${o.slug}: agent converting to Elementor…`);
  const reply = await o.call([{ text: brief(work, !!o.chrome) }], {
    tools: "Read,Write,Edit,Glob,Grep",   // no Bash, no web: it reads and writes files in its folder
    permissionMode: "acceptEdits",
    addDir: work,
    timeoutMs: 1800000,
  });
  const secs = Math.round((Date.now() - t0) / 1000);

  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(path.join(work, "out", "elementor.json"), "utf8"));
  } catch (e) {
    return { doc: null, report: { secs, reply: String(reply).slice(0, 600) }, reason: `no valid out/elementor.json (${e.message})` };
  }
  // Motion (RULES.md "Motion"): measured, never a gate. A big gap gets one repair turn that names it.
  const srcMotion = motionInSource(o.html);
  let motion = motionInDoc(doc);
  const gap = motionGap(srcMotion, motion);
  if (gap) {
    log(`${o.slug}: motion missing (${gap}) — one repair turn`);
    try {
      await o.call([{ text: `Working folder: ${work}\n\nThe converted page is out/elementor.json. Its motion is missing: ${gap}. `
        + `Read the "Motion" section of ${work}/RULES.md and the source page/index.html again, then add the entrance animations `
        + `(and the banner's g99-settle CSS if the source settles its banner photo) to out/elementor.json in place. Change nothing else. `
        + `Reply in one line with the number of animations you set.` }],
      { tools: "Read,Write,Edit,Glob,Grep", permissionMode: "acceptEdits", addDir: work, timeoutMs: 900000 });
      const fixed = JSON.parse(fs.readFileSync(path.join(work, "out", "elementor.json"), "utf8"));
      doc = fixed; motion = motionInDoc(doc);
    } catch (e) { log(`${o.slug}: motion repair turn failed (${String(e.message || e).slice(0, 120)}) — keeping the first conversion`); }
  }
  // Formatting slips have one safe answer each: repair them, never reject a page over them.
  const autofixed = [...autofixDoc(doc), ...pointImagesHome(doc, o.html, o.siteDir)];
  if (autofixed.length) log(`${o.slug}: ${autofixed.length} automatic fix(es): ${autofixed.slice(0, 4).join("; ")}${autofixed.length > 4 ? "; …" : ""}`);
  const report = { ...lintDoc(doc), secs, reply: String(reply).slice(0, 600), work, autofixed: autofixed.length,
    motion: { source: srcMotion, doc: motion } };
  // The source's page background must survive (RULES.md "Page background"): without it WordPress
  // draws white behind the page's light text. Missing → the html-widget page ships, which keeps it.
  const bg = pageBackground(o.html);
  // The source's page colour has one right place, the page's Style settings: set there, not a Claude round
  // (Twin Cities Periodontics, Dec 2026: all five pages spent a repair round on "page background #ffffff").
  const keepBackground = (d) => {
    if (!bg || docKeepsBackground(d, bg)) return false;
    d.document_settings = { ...(d.document_settings || {}), background_background: "classic", background_color: bg };
    return true;
  };
  if (keepBackground(doc)) report.autofixed++;
  if (!docKeepsBackground(doc, bg)) report.problems.push(`page background ${bg} from the source is not in document_settings`);
  // A background photo keeps the colour wash the source lays over it (wash.js), or the text on it cannot be read.
  const washes = washesIn(o.html);
  report.problems.push(...lostWashes(doc, washes));
  // Repair turns before any fallback (Magnolia, 13 Nov 2026: one image with no real photo, "image w000020: image
  // url not absolute", shipped Nutritional Supplementation as html widgets — no native design, no motion). Claude
  // gets the exact rule list, the real photo addresses it may use, and leave to remove a block nothing fits. Up to
  // REPAIR_TURNS turns, each with the gate's result of the last one.
  const recheck = (d) => {
    autofixDoc(d);
    pointImagesHome(d, o.html, o.siteDir);
    keepBackground(d);
    const r = lintDoc(d);
    if (!docKeepsBackground(d, bg)) r.problems.push(`page background ${bg} from the source is not in document_settings`);
    r.problems.push(...lostWashes(d, washes));
    return r;
  };
  const photos = allowedPhotos(o.html);
  const first = report.problems.slice();
  for (let turn = 1; turn <= REPAIR_TURNS && report.problems.length && !o.noRepair; turn++) {
    const now = report.problems.slice();
    log(`${o.slug}: ${now.length} rule violation(s) — repair turn ${turn}: ${now.slice(0, 3).join("; ")}`);
    try {
      await o.call([{ text: repairBrief(work, now, photos, turn) }],
        { tools: "Read,Write,Edit,Glob,Grep", permissionMode: "acceptEdits", addDir: work, timeoutMs: 900000 });
      const fixed = JSON.parse(fs.readFileSync(path.join(work, "out", "elementor.json"), "utf8"));
      Object.assign(report, recheck(fixed), { motion: { source: srcMotion, doc: motionInDoc(fixed) } });
      doc = fixed; motion = report.motion.doc;
    } catch (e) { log(`${o.slug}: repair turn ${turn} failed (${String(e.message || e).slice(0, 120)})`); break; }
  }
  if (first.length) { report.repaired = first.length - report.problems.length; report.firstProblems = first.slice(0, 12); }
  // Still broken: cut out only the broken widgets (isolate.js); the rest of the page ships native.
  if (report.problems.length) {
    const cut = isolateBroken(doc, report.problems);
    if (cut.ok) {
      Object.assign(report, recheck(doc), { dropped: cut.dropped, motion: { source: srcMotion, doc: motionInDoc(doc) } });
      motion = report.motion.doc;
      log(`${o.slug}: ${cut.dropped.length} block(s) left out, the rest stays native: ${cut.dropped.join("; ")}`);
    } else if (cut.reason) log(`${o.slug}: whole-page fallback — ${cut.reason}`);
  }
  if (report.problems.length) {
    return { doc: null, report, reason: `${report.problems.length} rule violation(s): ${report.problems.slice(0, 3).join("; ")}` };
  }
  log(`${o.slug}: ${report.total} widgets, ${Math.round(report.nativeShare * 100)}% native, ${secs}s · motion: ${motion.animations} animation(s) for ${srcMotion.elements} animated in the source${motion.settle ? ", banner settle" : ""}`);
  return { doc, report, reason: "" };
}

/**
 * Convert several pages with at most `limit` agents running at once. Each page
 * takes minutes; running them in parallel keeps a four-page site to one page's time.
 * @returns {Promise<Object<string, {doc, report, reason}>>} keyed by slug
 */
async function convertPages(pages, o, limit = o.limit || 3) {
  const results = {};
  const queue = pages.slice();
  const worker = async () => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      try {
        results[p.slug] = await convertPage({ ...o, slug: p.slug, html: p.html });
      } catch (e) {
        results[p.slug] = { doc: null, report: {}, reason: String(e.message || e) };
      }
      if (o.onPage) o.onPage(p.slug, results[p.slug]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, pages.length) }, worker));
  return results;
}

module.exports = { convertPage, convertPages, allowedPhotos, repairBrief };
