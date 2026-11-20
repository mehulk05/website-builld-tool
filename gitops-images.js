// The ::images view — every picture on a page, and commands to change them.
//
// A fifth of real revision requests are about pictures: "use the same photos as
// the West Des Moines page", "swap the lobby photo with the model on the right",
// "update the headshot with the attached", "some heads are cut off". None of it
// is words, so the text view could not do it.
//
// Rules ported from the support team's agent (g99-desk), each from a ticket:
//   - An image control is {url, id: "media:<ref>"}; the id is what resolves on
//     the site and the url is only a record, so both are written, never a bare
//     string (a bare "media:x" renders nothing).
//   - A new image is TWO files: resources/media/<ref>.<ext> and <ref>.json. A
//     media: reference without both fails validation for the whole deploy.
//   - A new image is made web-ready first: phone rotation applied, metadata
//     (GPS) stripped, WebP, a sane size. Raw phone photos broke their commits.
//   - The same picture never enters twice under a new name (byte-identical),
//     a ref is lowercase-hyphen, and alt text is required.
//   - A background image renders only with background_background "classic".
//   - Only photos the understanding step judged PUBLISHABLE are offered —
//     never a screenshot of the site with an arrow on it.
//
// The model returns commands, never a rewritten view; all are checked before
// any is applied, and one bad command refuses the lot.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DOC_DIRS = ["pages", "astra-portfolios", "templates", "posts", "products"];
const INCOMING = ".g99-incoming";           // outside resources/: never committed
const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
const strip = (s) => String(s == null ? "" : s).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const isImageObj = (v) => isObj(v) && (typeof v.url === "string" || typeof v.id === "string" || typeof v.id === "number") && (v.url || v.id);
// Image controls by key: `image`, `background_image` (+ responsive variants),
// `background_overlay_image`, `bg_image`, `before_image`… — not `image_size`.
const IMAGE_KEY = /(^|_)image(_(tablet|mobile|a|b))?$|^bg_image$|_image$/;

function parseSelector(sel) {
  const m = String(sel || "").match(/^images(?:@([a-z0-9,_-]+))?$/i);
  return m ? { refs: m[1] ? m[1].split(",").filter(Boolean) : [] } : null;
}
function docFileFor(root, slug) {
  for (const d of DOC_DIRS) {
    const f = path.join(root, "resources", d, slug, "elementor.json");
    if (fs.existsSync(f)) return f;
  }
  return null;
}
const mediaDir = (root) => path.join(root, "resources", "media");

// ---- the name a published photo gets ---------------------------------------------
// A photo a request publishes is named for where it goes and whose site it is -
// "about-us-gig-harbor-aesthetics.webp" - not whatever word the editor picked
// (user, 6 Nov 2026). The page is its folder's slug without the city a service
// page carries ("botox-and-dysport-in-gig-harbor-wa" -> "botox-and-dysport"); the
// site is site.json's blogname. A name already in the library gets -2, -3, ...
const slugify = (s) => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/&[a-z#0-9]+;/g, " ").replace(/[™®©]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
function photoBaseName(root, file) {
  const parts = String(file || "").split(/[\\/]/);
  const at = parts.lastIndexOf("elementor.json");
  let page = slugify(at > 0 ? parts[at - 1] : "") || "page";
  page = page.replace(/-in-[a-z0-9-]+-[a-z]{2}$/, "") || page;
  let site = "";
  try { site = slugify(JSON.parse(fs.readFileSync(path.join(root, "resources", "site.json"), "utf8")).blogname); } catch (_) { /* no site name */ }
  const both = site && !page.includes(site) ? `${page}-${site}` : page;
  return both.slice(0, 70).replace(/-+$/, "");
}
function uniquePhotoName(root, base, taken) {
  const used = (n) => taken.has(n) || fs.existsSync(path.join(mediaDir(root), `${n}.json`));
  if (!used(base)) return base;
  for (let i = 2; i < 1000; i++) if (!used(`${base}-${i}`)) return `${base}-${i}`;
  return `${base}-${Date.now()}`;
}

function mediaRefOf(ctl) { const m = String((ctl && ctl.id) || "").match(/^media:(.+)$/); return m ? m[1] : null; }
const fileName = (ctl) => (ctl && ctl.url ? path.basename(String(ctl.url).split("?")[0]) : mediaRefOf(ctl) || "(none)");

// ---- reading ----------------------------------------------------------------------

/**
 * Every image control on a page.
 * ref: "<id>" for the element's own image (the first image key it has), "<id>:<key>"
 * when it has more than one, "<id>.<n>" for the nth item of a gallery/carousel/slides list.
 */
function collectImages(doc) {
  const out = [];
  const heading = (el) => {
    for (const c of el.elements || []) {
      const s = c.settings || {};
      if (c.elType === "widget" && (s.title || s.editor)) return strip(s.title || s.editor);
      const t = heading(c);
      if (t) return t;
    }
    return "";
  };
  const visit = (el, section, top) => {
    if (!isObj(el)) return;
    const n0 = out.length;
    const s = isObj(el.settings) ? el.settings : {};
    const sec = !section && el.elType !== "widget" ? heading(el) : section;
    const keys = Object.keys(s).filter((k) => IMAGE_KEY.test(k) && isImageObj(s[k]) && !/_size$/.test(k));
    keys.forEach((k, i) => {
      out.push({ ref: keys.length === 1 || i === 0 ? String(el.id) : `${el.id}:${k}`, el, key: k, kind: "control",
        what: k.startsWith("background") || k === "bg_image" ? `background of ${el.elType === "widget" ? el.widgetType : el.elType}` : (el.widgetType || el.elType),
        ctl: s[k], section: sec, near: strip(s.title_text || s.title || "") });
    });
    // Elementor can bind a background to the page's featured image without a
    // literal image control. Expose that binding so a removal can reach it.
    for (const [k, tag] of Object.entries(s.__dynamic__ || {})) {
      if (IMAGE_KEY.test(k) && /name="post-featured-image"/.test(String(tag)) && !keys.includes(k)) {
        out.push({ ref: String(el.id), el, key: k, kind: "dynamic", what: `background of ${el.elType}`, ctl: { url: "(post featured image)", id: "" }, section: sec, near: "" });
      }
    }
    for (const [k, rows] of Object.entries(s)) {
      if (!Array.isArray(rows)) continue;
      rows.forEach((r, n) => {
        if (isImageObj(r) && (k === "gallery" || k === "wp_gallery" || k === "carousel")) {
          out.push({ ref: `${el.id}.${n + 1}`, el, list: k, row: n, key: null, kind: "item", what: `${el.widgetType} item ${n + 1}`, ctl: r, section: sec, near: "" });
        } else if (isObj(r)) {
          const rk = Object.keys(r).find((x) => IMAGE_KEY.test(x) && isImageObj(r[x]));
          if (rk) out.push({ ref: `${el.id}.${n + 1}`, el, list: k, row: n, key: rk, kind: "row", what: `${el.widgetType} ${k} ${n + 1}`, ctl: r[rk], section: sec, near: strip(r.heading || r.title || r.text || "") });
        }
      });
    }
    for (const c of el.elements || []) visit(c, sec, top);
    for (let i = n0; i < out.length; i++) if (out[i].top == null) out[i].top = top;
  };
  (doc.elements || []).forEach((el, i) => visit(el, "", i));
  // The page's banner: a featured-image background in its first or second
  // top-level block (a breadcrumb/title strip is often first). Named so a planner
  // asked to "remove the banner photos" picks it, not a shared title strip whose
  // only picture is a logo (test bank, 6 Nov).
  const first = out[0];
  if (first && first.kind === "dynamic" && first.top <= 1) first.hero = true;
  return out;
}

const isSvg = (ctl) => /\.svg$/i.test(fileName(ctl));
function line(img, prefix = "") {
  const what = img.kind === "dynamic"
    ? `${img.hero ? "HERO/BANNER PHOTO at the top of this page: " : ""}${img.what}, showing this page's own featured image`
    : img.what;
  const svg = isSvg(img.ctl) ? " [SVG graphic or logo, not a photo]" : "";
  const alt = img.ctl && img.ctl.alt ? ` alt "${clip(String(img.ctl.alt), 40)}"` : "";
  return `  [${prefix}${img.ref}] ${what}${img.near ? ` "${clip(img.near, 40)}"` : ""} → ${fileName(img.ctl)}${mediaRefOf(img.ctl) ? ` (media:${mediaRefOf(img.ctl)})` : ""}${alt}${svg}`;
}

function incoming(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root, INCOMING, "manifest.json"), "utf8")); } catch (e) { return []; }
}

function header(file, refs, hasNew) {
  return [
    `<!-- G99 IMAGES VIEW of ${file}`,
    "",
    "     Every picture on this page as [ref] what → file. You do not edit the list: return this view",
    "     with commands added at the very end, one per line:",
    "",
    "       IMAGE <ref> USE <ref2>                 show the picture that <ref2> on this page shows",
    refs.length ? "       IMAGE <ref> USE <page>:<ref2>          show a picture from another page listed below" : null,
    "       IMAGE <ref> USE media:<name>           show a picture already in the site's media library, by its media: name",
    hasNew ? "       IMAGE <ref> USE new:<n> AS <name> ALT \"<what the photo shows>\"   publish attached photo <n> and show it" : null,
    hasNew ? "                                              (<name>: any short lowercase-hyphen word - the tool names the file itself, from the page and the site)" : null,
    "       SWAP <ref> <ref2>                      exchange two pictures on this page",
    "       IMAGE <ref> POSITION top|center|bottom  which part of the picture stays in view (\"heads are cut off\" = top)",
    "       IMAGE <ref> ALT \"<words>\"               the picture's alt text (what a screen reader says), as the sender gave it",
    "       IMAGE <ref> REMOVE                    remove this picture, leaving its element and other content in place",
    "",
    "     A ref is an id from the list, <id>.<n> for the nth picture of a gallery or slider.",
    "     Only ever place a photo listed under ATTACHED PHOTOS — never a screenshot, never a link.",
    "-->",
    "",
  ].filter((l) => l !== null).join("\n");
}

function renderImages(root, rel, sel) {
  const s = parseSelector(sel);
  const file = rel.split("::")[0];
  const doc = JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
  const imgs = collectImages(doc);
  const lines = [];
  let sec = null;
  for (const i of imgs) {
    if (i.section !== sec) { sec = i.section; lines.push(sec ? `SECTION "${clip(sec, 60)}"` : "(page top)"); }
    lines.push(line(i));
  }
  const news = incoming(root);
  const out = [header(file, s.refs, news.length > 0), lines.join("\n") || "(no pictures on this page)"];
  if (news.length) {
    out.push("", "ATTACHED PHOTOS you may place (sent with the request; judged to be photos, not screenshots):");
    for (const n of news) out.push(`  new:${n.n} — ${n.what || "photo"}${n.width ? ` (${n.width}×${n.height})` : ""}`);
  }
  for (const slug of s.refs) {
    const f = docFileFor(root, slug);
    if (!f) continue;
    const other = collectImages(JSON.parse(fs.readFileSync(f, "utf8")));
    out.push("", `<!-- PICTURES ON "${slug}" — for IMAGE … USE ${slug}:<ref> only; that page is not changed.`,
      other.map((i) => line(i, `${slug}:`)).join("\n").replace(/--/g, "- -") || "  (none)", "-->");
  }
  out.push("", "COMMANDS:", "");
  return out.join("\n");
}

// ---- commands -----------------------------------------------------------------------

function parseCommands(text) {
  const body = String(text || "").replace(/<!--[\s\S]*?-->/g, "");
  const cmds = [], bad = [];
  const ref = "([A-Za-z0-9]+(?:[.:][A-Za-z0-9_]+)?)";
  for (const raw of body.split(/\r?\n/)) {
    const lineS = raw.trim().replace(/^[-*]\s+/, "").replace(/`/g, "");
    const verb = (lineS.match(/^([A-Z]+)\b/) || [])[1];
    if (!verb || !["IMAGE", "SWAP"].includes(verb)) continue;
    let m;
    if ((m = lineS.match(new RegExp(`^IMAGE\\s+${ref}\\s+USE\\s+new:(\\d+)\\s+AS\\s+([a-z0-9][a-z0-9-]{1,78})\\s+ALT\\s+"([^"]+)"\\s*$`)))) cmds.push({ op: "NEW", ref: m[1], n: Number(m[2]), name: m[3], alt: m[4], line: lineS });
    else if ((m = lineS.match(new RegExp(`^IMAGE\\s+${ref}\\s+USE\\s+media:([A-Za-z0-9._-]+)\\s*$`)))) cmds.push({ op: "MEDIA", ref: m[1], media: m[2], line: lineS });
    else if ((m = lineS.match(new RegExp(`^IMAGE\\s+${ref}\\s+USE\\s+(?:([a-z0-9_-]+):)?([A-Za-z0-9]+(?:[.:][A-Za-z0-9_]+)?)\\s*$`)))) cmds.push({ op: "USE", ref: m[1], from: m[2] || "", src: m[3], line: lineS });
    else if ((m = lineS.match(new RegExp(`^SWAP\\s+${ref}\\s+${ref}\\s*$`)))) cmds.push({ op: "SWAP", ref: m[1], ref2: m[2], line: lineS });
    else if ((m = lineS.match(new RegExp(`^IMAGE\\s+${ref}\\s+ALT\\s+"([^"]{1,250})"\\s*$`)))) cmds.push({ op: "ALT", ref: m[1], alt: m[2], line: lineS });
    else if ((m = lineS.match(new RegExp(`^IMAGE\\s+${ref}\\s+REMOVE\\s*$`)))) cmds.push({ op: "REMOVE", ref: m[1], line: lineS });
    else if ((m = lineS.match(new RegExp(`^IMAGE\\s+${ref}\\s+POSITION\\s+(top|center|bottom)(?:\\s+(left|center|right))?\\s*$`, "i")))) cmds.push({ op: "POSITION", ref: m[1], v: m[2].toLowerCase(), h: (m[3] || "center").toLowerCase(), line: lineS });
    else bad.push(`"${lineS}": not a command this view understands`);
  }
  return { cmds, bad };
}

const find = (imgs, ref) => imgs.find((i) => i.ref === ref);
function setImage(img, ctl) {
  const copy = { url: String(ctl.url || ""), id: ctl.id, ...Object.fromEntries(Object.entries(ctl).filter(([k]) => !["url", "id"].includes(k))) };
  if (img.kind === "control") {
    img.el.settings[img.key] = copy;
    // A background renders only with its switch on (support ticket 159773).
    if (img.key.startsWith("background") && !img.key.includes("overlay") && !img.el.settings.background_background) img.el.settings.background_background = "classic";
    if (img.key === "background_overlay_image" && !img.el.settings.background_overlay_background) img.el.settings.background_overlay_background = "classic";
  } else if (img.kind === "row") img.el.settings[img.list][img.row][img.key] = copy;
  else img.el.settings[img.list][img.row] = { ...img.el.settings[img.list][img.row], ...copy };
}
// The url to record for an existing library image: taken from any control on
// the site that already shows it, else the uploads path the site will refresh.
function libraryControl(root, ref, docs) {
  for (const d of docs) for (const i of collectImages(d)) if (mediaRefOf(i.ctl) === ref) return { url: i.ctl.url, id: `media:${ref}` };
  const desc = JSON.parse(fs.readFileSync(path.join(mediaDir(root), `${ref}.json`), "utf8"));
  return { url: `{{SITE_URL}}/wp-content/uploads/${desc.file}`, id: `media:${ref}` };
}

// The media record (its ref) whose file has exactly these bytes, or null.
function libraryRefOfBytes(root, bytes) {
  const dir = mediaDir(root);
  if (!fs.existsSync(dir)) return null;
  const hash = crypto.createHash("sha1").update(bytes).digest("hex");
  const names = fs.readdirSync(dir);
  for (const f of names) {
    if (f.endsWith(".json")) continue;
    const b = fs.readFileSync(path.join(dir, f));
    if (b.length !== bytes.length || crypto.createHash("sha1").update(b).digest("hex") !== hash) continue;
    for (const j of names.filter((x) => x.endsWith(".json"))) {
      try { if (JSON.parse(fs.readFileSync(path.join(dir, j), "utf8")).file === f) return j.slice(0, -5); } catch (e) { /* not a media record */ }
    }
    const base = f.replace(/\.[^.]+$/, "");
    if (fs.existsSync(path.join(dir, `${base}.json`))) return base;
  }
  return null;
}

// A photo made fit for the web: rotation applied, metadata stripped, WebP, at
// most 2000px wide and ~1.5 MB. Without sharp (a local checkout) the original
// bytes are kept if they are already small enough, and refused otherwise.
async function webReady(buf, ext, sharp) {
  if (sharp) {
    let width = 2000, quality = 82, out = null;
    for (let i = 0; i < 6; i++) {
      out = await sharp(buf).rotate().resize({ width, withoutEnlargement: true }).webp({ quality }).toBuffer();
      if (out.length <= 1.5e6) break;
      if (width > 1200) width -= 400; else quality -= 10;
    }
    return { bytes: out, ext: "webp" };
  }
  if (buf.length > 3e6) throw new Error("the photo is too large to publish without re-encoding, and the image encoder is not installed here");
  return { bytes: buf, ext: ext === "jpeg" ? "jpg" : ext };
}

/**
 * Applies ::images commands. Photos offered as new:<n> were made web-ready
 * when they were staged (stageIncoming), so this is a copy, not an encode.
 * @param doc   the page (changed in place)
 * @param root  repository root (media library, other pages, incoming photos)
 */
function applyImages(doc, text, root, file) {
  const { cmds, bad } = parseCommands(text);
  if (bad.length) throw new Error(`${file}: image command(s) not understood — ${bad.slice(0, 3).join("; ")}`);
  if (!cmds.length) throw new Error(`${file}: no image commands came back`);
  const imgs = collectImages(doc);
  const others = new Map();
  const otherImgs = (slug) => {
    if (!others.has(slug)) { const f = docFileFor(root, slug); others.set(slug, f ? collectImages(JSON.parse(fs.readFileSync(f, "utf8"))) : null); }
    return others.get(slug);
  };
  const news = incoming(root);
  const problems = [];
  const names = new Set();
  for (const c of cmds) {
    if (!find(imgs, c.ref)) { problems.push(`${c.line}: there is no picture ${c.ref} on this page`); continue; }
    if (c.op === "SWAP" && !find(imgs, c.ref2)) problems.push(`${c.line}: there is no picture ${c.ref2} on this page`);
    if (c.op === "USE") {
      const pool = c.from ? otherImgs(c.from) : imgs;
      if (!pool) problems.push(`${c.line}: there is no page "${c.from}"`);
      else if (!find(pool, c.src)) problems.push(`${c.line}: there is no picture ${c.src} on ${c.from || "this page"}`);
    }
    if (c.op === "MEDIA" && !fs.existsSync(path.join(mediaDir(root), `${c.media}.json`))) problems.push(`${c.line}: there is no media:${c.media} in the site's media library`);
    if (c.op === "NEW") {
      const n = news.find((x) => x.n === c.n);
      if (!n) problems.push(`${c.line}: attachment ${c.n} is not a photo that may be placed — only the ATTACHED PHOTOS listed are`);
      // Named here, not by the editor: page + site, unique in the library.
      c.name = uniquePhotoName(root, photoBaseName(root, file), names);
      names.add(c.name);
    }
  }
  if (problems.length) throw new Error(`${file}: pictures not changed — ${problems.slice(0, 3).join("; ")}`);

  const report = { updated: 0, changed: [], published: [] };
  const docs = [doc];
  for (const c of cmds) {
    const img = find(collectImages(doc), c.ref);
    const was = fileName(img.ctl);
    // Already showing that picture: nothing to change, and nothing to report as changed.
    const same = (ctl) => mediaRefOf(ctl) && mediaRefOf(ctl) === mediaRefOf(img.ctl);
    if (c.op === "REMOVE") {
      if (img.kind === "dynamic") {
        delete img.el.settings.__dynamic__[img.key];
        if (!Object.keys(img.el.settings.__dynamic__).length) delete img.el.settings.__dynamic__;
      } else if (img.kind === "control") img.el.settings[img.key] = { url: "", id: "" };
      else if (img.kind === "row") img.el.settings[img.list][img.row][img.key] = { url: "", id: "" };
      else img.el.settings[img.list][img.row] = { url: "", id: "" };
      if (img.key && img.key.startsWith("background")) img.el.settings.background_background = "classic";
    } else if (c.op === "USE") {
      const src = find(c.from ? otherImgs(c.from) : collectImages(doc), c.src);
      if (same(src.ctl)) { report.unchanged = (report.unchanged || 0) + 1; continue; }
      setImage(img, JSON.parse(JSON.stringify(src.ctl)));
    } else if (c.op === "MEDIA") {
      if (same({ id: `media:${c.media}` })) { report.unchanged = (report.unchanged || 0) + 1; continue; }
      setImage(img, libraryControl(root, c.media, docs));
    } else if (c.op === "SWAP") {
      const other = find(collectImages(doc), c.ref2);
      const a = JSON.parse(JSON.stringify(img.ctl)), b = JSON.parse(JSON.stringify(other.ctl));
      setImage(img, b); setImage(other, a);
      report.changed.push({ ref: c.ref2, from: fileName(b), to: fileName(a) });
    } else if (c.op === "ALT") {
      // On the picture's control, and in its media record when it is one of the
      // site's own (media:<name>), which is where the library's alt text lives.
      if (String(img.ctl.alt || "") === c.alt) { report.unchanged = (report.unchanged || 0) + 1; continue; }
      setImage(img, { ...JSON.parse(JSON.stringify(img.ctl)), alt: c.alt });
      const mref = mediaRefOf(img.ctl);
      const mjson = mref && path.join(mediaDir(root), `${mref}.json`);
      if (mjson && fs.existsSync(mjson)) {
        const rec = JSON.parse(fs.readFileSync(mjson, "utf8"));
        rec.alt = c.alt;
        fs.writeFileSync(mjson, JSON.stringify(rec, null, 4));
      }
      report.changed.push({ ref: c.ref, from: was, to: `alt "${c.alt}"`, alt: c.alt });
      report.updated++;
      continue;
    } else if (c.op === "POSITION") {
      const pos = `${c.v} ${c.h}`;
      if (img.kind === "control" && img.key.startsWith("background")) img.el.settings.background_position = pos;
      else {
        // An <img>'s crop is CSS on this page, aimed at the element.
        doc.document_settings = isObj(doc.document_settings) ? doc.document_settings : {};
        const css = String(doc.document_settings.custom_css || "");
        const rule = `.elementor-element-${img.el.id} img{object-position:${pos};}`;
        if (!css.includes(rule)) doc.document_settings.custom_css = css + (css && !css.endsWith("\n") ? "\n" : "") + rule + "\n";
      }
      report.changed.push({ ref: c.ref, from: was, to: `position ${pos}` });
      report.updated++;
      continue;
    } else if (c.op === "NEW") {
      const n = news.find((x) => x.n === c.n);
      const web = { bytes: fs.readFileSync(path.join(root, INCOMING, n.file)), ext: String(path.extname(n.file)).slice(1).toLowerCase() };
      // The same picture is never published twice under a new name: identical
      // bytes are the same image whatever it is called (their ticket 159662).
      // The one already in the library goes on the page instead. This used to
      // throw, and the throw took every other picture change in the file with it
      // (Longevity Lab, 2026-11-20: five BBL photos not changed over one repeat).
      const existing = libraryRefOfBytes(root, web.bytes);
      if (existing) {
        if (same({ id: `media:${existing}` })) { report.unchanged = (report.unchanged || 0) + 1; continue; }
        setImage(img, { ...libraryControl(root, existing, docs), ...(c.alt ? { alt: c.alt } : {}) });
        report.reused = (report.reused || []).concat(`attachment ${c.n} = media:${existing}`);
        report.changed.push({ ref: c.ref, from: was, to: fileName(find(collectImages(doc), c.ref).ctl) });
        report.updated++;
        continue;
      }
      const fileOut = `${c.name}.${web.ext}`;
      fs.mkdirSync(mediaDir(root), { recursive: true });
      fs.writeFileSync(path.join(mediaDir(root), fileOut), web.bytes);
      fs.writeFileSync(path.join(mediaDir(root), `${c.name}.json`), JSON.stringify({ ref: c.name, file: fileOut, alt: c.alt, caption: "" }, null, 4));
      setImage(img, { url: `{{SITE_URL}}/wp-content/uploads/${fileOut}`, id: `media:${c.name}`, alt: c.alt });
      report.published.push(`resources/media/${fileOut}`, `resources/media/${c.name}.json`);
    }
    report.changed.push({ ref: c.ref, from: was, to: c.op === "REMOVE" ? "(removed)" : fileName(find(collectImages(doc), c.ref).ctl) });
    report.updated++;
  }
  if (!report.updated) throw new Error(`${file}: pictures not changed — every picture named already shows that picture`);
  return report;
}

/**
 * Stages the photos an understanding step judged publishable, web-ready, where
 * the ::images view offers them as new:<n>. Outside resources/, so never committed.
 * @param photos [{ n, path, mime, what }]
 */
// `encode` (the pre-release image SOP: .webp, 150 KB, 2560 px, server.js
// encodeImageForSop) takes over from webReady when given: a photo attached to a
// TED request went up at up to ~1.5 MB, ten times the limit the pre-release
// image check then reported on the same site (user, 2026-10-13).
async function stageIncoming(root, photos, sharp, encode) {
  const dir = path.join(root, INCOMING);
  fs.rmSync(dir, { recursive: true, force: true });
  if (!photos || !photos.length) return [];
  fs.mkdirSync(dir, { recursive: true });
  const manifest = [];
  for (const p of photos) {
    try {
      const raw = fs.readFileSync(p.path);
      const ext = (String(p.mime || "").split("/")[1] || path.extname(p.path).slice(1) || "png").replace("jpeg", "jpg").replace("svg+xml", "svg");
      // An SVG or an animation keeps the old path: re-encoding either to a still
      // .webp would change what it is.
      const sop = encode && ext !== "svg" ? await encode(raw).catch(() => null) : null;
      const web = sop && sop.buf ? { bytes: sop.buf, ext: "webp" } : await webReady(raw, ext, sharp);
      const file = `new-${p.n}.${web.ext}`;
      fs.writeFileSync(path.join(dir, file), web.bytes);
      let width = null, height = null;
      if (sharp) { const meta = await sharp(web.bytes).metadata().catch(() => ({})); width = meta.width || null; height = meta.height || null; }
      manifest.push({ n: p.n, file, what: String(p.what || "photo").slice(0, 120), width, height, kb: Math.round(web.bytes.length / 1024),
        ...(sop && sop.buf ? { optimised: true, over: !!sop.over, fromKb: Math.round(raw.length / 1024) } : {}) });
    } catch (e) { manifest.push({ n: p.n, file: null, what: `could not be prepared: ${e.message}` }); }
  }
  const usable = manifest.filter((m) => m.file);
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(usable, null, 1));
  return manifest;
}

module.exports = { parseSelector, renderImages, applyImages, collectImages, parseCommands, webReady, stageIncoming, photoBaseName, INCOMING };
