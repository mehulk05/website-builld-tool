// The last steps between a converted page and the team's way of building it in Elementor (Embodied build
// audit, 2026-10-19/20). Each works on the compiled resources map the push is about to commit:
//
//  - renamePages:      a page that takes over a live-site URL moves to that slug, keeping its git_id (#24)
//  - inlineStyles:     style="…" inside text becomes a kit class, colours as the kit's global colours (#13)
//  - liftPageCss:      page Custom CSS moves onto the elements it styles (Elementor Pro's per-element
//                      Custom CSS) or, when several elements share a rule, onto a kit class (#18)
//  - stickyBar:        the design's bottom bar, once, in the footer template (#7)
//  - mediaAliases:     an upload identical to a file already in the repo reuses that file (#29)
//  - orphanTemplates:  saved-section templates our earlier runs made that nothing uses any more
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const hash = (s, n = 6) => crypto.createHash("sha1").update(String(s)).digest("hex").slice(0, n);
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return null; } };
function walk(n, fn, parent = null) {
  if (Array.isArray(n)) return n.forEach((x) => walk(x, fn, parent));
  if (!n || typeof n !== "object") return;
  fn(n, parent);
  (n.elements || []).forEach((c) => walk(c, fn, n));
}

// ------------------------------------------------------------------ renames ---
/**
 * Move resources/pages/<slug>/ to resources/pages/<newSlug>/ in the compiled files, with the page's own
 * git_id (the same WordPress page, a new URL) and the live menu label as its title. The push deletes the old
 * folder itself (it clears every shipped slug before writing). Skipped when the repo already has another page
 * at the new slug (two pages cannot share a URL).
 * @param {Map<string,string>} files
 * @param {Object<string,{slug:string,label:string}>} renames
 * @param {string} repoDir
 * @returns {{done:string[], skipped:string[]}}
 */
function renamePages(files, renames, repoDir) {
  const done = [], skipped = [];
  for (const [from, r] of Object.entries(renames || {})) {
    if (!r || !r.slug || r.slug === from) continue;
    const res = files.get(`resources/pages/${from}/resource.json`);
    if (!res) continue;
    const doc = JSON.parse(res);
    const there = readJson(path.join(repoDir, "resources", "pages", r.slug, "resource.json"));
    if (there && there.git_id && there.git_id !== doc.git_id && !String(there.git_id).endsWith("-g99gen")) {
      skipped.push(`${from} → /${r.slug}/ (the site already has a page there)`); continue;
    }
    // A page that moved here on an earlier ship already has this folder: keep that folder's git_id.
    if (there && there.git_id) doc.git_id = there.git_id;
    doc.slug = r.slug;
    if (r.label) doc.title = r.label;
    for (const k of [...files.keys()]) {
      if (!k.startsWith(`resources/pages/${from}/`)) continue;
      const to = k.replace(`resources/pages/${from}/`, `resources/pages/${r.slug}/`);
      files.set(to, k.endsWith("/resource.json") ? JSON.stringify(doc, null, 4) : files.get(k));
      files.delete(k);
    }
    done.push(`${from} → /${r.slug}/`);
  }
  return { done, skipped };
}

// ------------------------------------------------------------ inline styles ---
const TEXT_FIELDS = ["editor", "title", "description_text", "text", "testimonial_content", "inner_text"];
/**
 * style="…" on tags inside text widgets → a class per distinct style, written once to the kit's CSS. A colour
 * the kit has becomes var(--e-global-color-<id>), so it follows the brand. The selector carries the inline
 * style's weight over the widget's own text colour (which the tag would otherwise inherit, not override).
 * @param {object[]} docs           documents, edited in place
 * @param {(hex:string)=>string|null} colourId  kit lookup
 * @param {(v:string)=>string|null} hexOf
 * @returns {{css:string, replaced:number}}
 */
// A class name that says what the style does ("g99-text-orange-italic"), so an editor can read it; the
// verification of 2026-10-21 (#13) found 124 spans with hashed names like g99s-81fed9.
const slugOf = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
function styleName(css, nameColour) {
  const parts = [];
  for (const d of css.split(";")) {
    const i = d.indexOf(":"); if (i < 0) continue;
    const prop = d.slice(0, i), val = d.slice(i + 1);
    if (prop === "color") { const g = val.match(/--e-global-color-([a-z0-9]+)/i); const hx = (val.match(/#[0-9a-f]{3,8}/i) || [])[0]; parts.push("text-" + slugOf(g ? g[1] : hx && nameColour ? nameColour(hx) : val).slice(0, 18)); }
    else if (prop === "font-style" && /italic/.test(val)) parts.push("italic");
    else if (prop === "font-weight") parts.push(Number(val) >= 600 || /bold/.test(val) ? "bold" : "w" + slugOf(val));
    else if (prop === "text-decoration") parts.push(slugOf(val).split("-")[0]);
    else if (prop === "font-size") parts.push("size-" + slugOf(val));
    else if (prop === "font-family") parts.push(slugOf(val.split(",")[0]).slice(0, 12));
    else if (prop === "text-transform") parts.push(slugOf(val));
    else if (prop === "background" || prop === "background-color") parts.push("bg");
    else parts.push(slugOf(prop).split("-").map((w) => w[0]).join(""));
  }
  return "g99-" + ([...new Set(parts)].join("-").slice(0, 40) || "style");
}

function inlineStyles(docs, colourId, hexOf, nameColour = null) {
  const rules = new Map();
  const nameFor = new Map(), taken = new Set();
  const named = (css) => {
    if (nameFor.has(css)) return nameFor.get(css);
    let n = styleName(css, nameColour), x = n, i = 2;
    while (taken.has(x)) x = `${n}-${i++}`;
    taken.add(x); nameFor.set(css, x); return x;
  };
  let replaced = 0;
  const toCss = (decl) => decl.split(";").map((d) => d.trim()).filter(Boolean).map((d) => {
    const i = d.indexOf(":"); if (i < 0) return null;
    const prop = d.slice(0, i).trim().toLowerCase();
    let val = d.slice(i + 1).trim();
    val = val.replace(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/gi, (c) => { const id = colourId(hexOf(c)); return id ? `var(--e-global-color-${id})` : c; });
    return `${prop}:${val}`;
  }).filter(Boolean).join(";");
  for (const doc of docs) walk(doc.elements || [], (el) => {
    const s = el.settings || {};
    for (const f of TEXT_FIELDS) {
      if (typeof s[f] !== "string" || !/\sstyle\s*=/i.test(s[f])) continue;
      s[f] = s[f].replace(/<([a-z][a-z0-9]*)\b([^>]*?)\sstyle\s*=\s*(["'])([\s\S]*?)\3([^>]*)>/gi, (m, tag, a, q, decl, b) => {
        const css = toCss(decl);
        if (!css) return `<${tag}${a}${b}>`;
        const cls = named(css);
        rules.set(cls, css);
        replaced++;
        const attrs = `${a}${b}`;
        return /\sclass\s*=\s*["']/i.test(attrs)
          ? `<${tag}${attrs.replace(/\sclass\s*=\s*(["'])([^"']*)\1/i, (x, qq, v) => ` class=${qq}${v} ${cls}${qq}`)}>`
          : `<${tag}${attrs} class="${cls}">`;
      });
    }
  });
  const css = [...rules].map(([cls, decl]) => `.elementor .elementor-widget .${cls}{${decl}}`).join("\n");
  return { css, replaced };
}

/** Hex and rgb() colours the kit has → var(--e-global-color-<id>) in a CSS string (kit CSS, element CSS). */
function globalColours(css, colourId, hexOf) {
  return String(css || "").replace(/#[0-9a-f]{8}\b|#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|rgba?\([^)]*\)/gi, (c) => { const id = colourId(hexOf(c)); return id ? `var(--e-global-color-${id})` : c; });
}

// ------------------------------------------------------------------ page CSS ---
/** Top-level CSS pieces: rules, @media/@supports blocks with their inner rules, @keyframes/@font-face kept whole. */
function cssPieces(css) {
  const out = [];
  let depth = 0, start = 0;
  const s = String(css || "").replace(/\/\*[\s\S]*?\*\//g, "");
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "{") depth++;
    else if (s[i] === "}") { depth--; if (depth === 0) { out.push(s.slice(start, i + 1).trim()); start = i + 1; } }
    else if (s[i] === ";" && depth === 0) { out.push(s.slice(start, i + 1).trim()); start = i + 1; }
  }
  return out.filter(Boolean);
}
function splitSelectors(sel) {
  const out = []; let depth = 0, cur = "";
  for (const c of sel) { if (c === "(") depth++; if (c === ")") depth--; if (c === "," && !depth) { out.push(cur.trim()); cur = ""; } else cur += c; }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
/** Every rule as {media, selector, body}, @media unwrapped one level. */
function cssRules(css) {
  const rules = [], whole = [];
  for (const p of cssPieces(css)) {
    if (/^@(media|supports)\b/i.test(p)) {
      const open = p.indexOf("{");
      const media = p.slice(0, open).trim();
      for (const q of cssPieces(p.slice(open + 1, -1))) {
        const o = q.indexOf("{"); if (o < 0) continue;
        rules.push({ media, selector: q.slice(0, o).trim(), body: q.slice(o + 1, -1).trim() });
      }
    } else if (/^@/.test(p)) whole.push(p);
    else { const o = p.indexOf("{"); if (o > 0) rules.push({ media: "", selector: p.slice(0, o).trim(), body: p.slice(o + 1, -1).trim() }); }
  }
  return { rules, whole };
}
const wrap = (media, rule) => (media ? `${media}{${rule}}` : rule);

/**
 * Empty every page's Custom CSS the way an Elementor developer would place the same rules:
 * - a rule for one element → that element's own Custom CSS ("selector …"), Elementor Pro's per-element CSS;
 * - the same rule on two or more elements (an eyebrow's leading line on every page) → one kit class, added
 *   to those elements;
 * - body{background} the kit already sets → dropped; @keyframes and other global rules → the kit.
 * Anything it cannot tie to an element stays on the page and is counted.
 * @param {Array<{name:string, doc:object}>} pages   edited in place; a rule for an element the document does not
 *        have is dropped (a page's removed header/footer, or a template given the home page's whole stylesheet)
 * @param {string|null} kitBackground
 * @returns {{kitCss:string, moved:number, classes:number, left:number}}
 */
function liftPageCss(pages, kitBackground) {
  const byId = new Map();
  for (const p of pages) walk(p.doc.elements || [], (el) => { if (el.id) byId.set(`${p.name}:${el.id}`, el); });
  const uses = new Map();     // media|rest|body -> [{page, id}]
  const parsed = [];
  for (const p of pages) {
    const css = String(((p.doc.document_settings || {}).custom_css) || "");
    if (!css.trim()) continue;
    const { rules, whole } = cssRules(css);
    const keep = [], items = [];
    for (const r of rules) {
      // :is(.elementor-element-a,.elementor-element-b) rest → one selector per element.
      const sels = splitSelectors(r.selector).flatMap((sel) => {
        const g = sel.match(/^:(?:is|where)\(([^()]*)\)(.*)$/i);
        return g ? splitSelectors(g[1]).map((x) => x + g[2]) : [sel];
      });
      for (const sel of sels) {
        const m = sel.match(/^\.elementor-element-([a-z0-9]+)(.*)$/i);
        // A rule for an element this document does not have styles nothing: the page's own header and footer
        // were taken out (the site's Theme Builder templates show instead), and their rules went with them.
        if (m && !byId.has(`${p.name}:${m[1]}`)) continue;
        if (m && byId.has(`${p.name}:${m[1]}`)) {
          const key = `${r.media}|${m[2]}|${r.body}`;
          if (!uses.has(key)) uses.set(key, []);
          uses.get(key).push({ page: p.name, id: m[1] });
          items.push({ key, id: m[1], rest: m[2], media: r.media, body: r.body });
        } else if (/^(html|body)$/i.test(sel) && kitBackground && new RegExp(`^background(-color)?\\s*:\\s*${kitBackground.replace("#", "#?")}\\s*;?$`, "i").test(r.body)) {
          /* the kit sets the page background */
        } else keep.push(wrap(r.media, `${sel}{${r.body}}`));
      }
    }
    parsed.push({ p, keep, items, whole });
  }
  const kit = new Set();
  let moved = 0, classes = 0, left = 0;
  const classOf = new Map(), takenCls = new Set();
  const sharedName = (key, el) => {
    const base = "g99-" + (slugOf((el.settings || {})._title || "") || slugOf(el.widgetType || el.elType || "block")).slice(0, 28);
    let x = base, i = 2; while (takenCls.has(x)) x = `${base}-${i++}`;
    takenCls.add(x); return x;
  };
  for (const { p, keep, items, whole } of parsed) {
    for (const it of items) {
      const el = byId.get(`${p.name}:${it.id}`);
      const s = el.settings || (el.settings = {});
      if (uses.get(it.key).length >= 2) {
        if (!classOf.has(it.key)) { classOf.set(it.key, sharedName(it.key, el)); kit.add(wrap(it.media, `.${classOf.get(it.key)}${it.rest}{${it.body}}`)); classes++; }
        const cls = classOf.get(it.key);
        const ck = el.elType === "container" ? "css_classes" : "_css_classes";
        const have = String(s[ck] || "").split(/\s+/).filter(Boolean);
        if (!have.includes(cls)) s[ck] = [...have, cls].join(" ");
      } else {
        s.custom_css = (s.custom_css ? s.custom_css + "\n" : "") + wrap(it.media, `selector${it.rest}{${it.body}}`);
      }
      moved++;
    }
    for (const w of whole) kit.add(w);
    left += keep.length;
    p.doc.document_settings = { ...(p.doc.document_settings || {}), custom_css: keep.join("\n") };
  }
  return { kitCss: [...kit].join("\n"), moved, classes, left };
}


// ------------------------------------------------------------------- ticker ---
/**
 * A scrolling ticker kept as an HTML widget (<div class="…ticker"><span>…</span>…) → a native Icon List shown
 * inline, its words editable in the panel and its font and colour in the widget's style controls. The scroll
 * and the dots between items stay in the widget's own Custom CSS (#8 of the 21 Oct verification).
 * @returns {number} tickers converted
 */
function nativeTicker(doc) {
  let n = 0;
  const decl = (css, sel) => {
    const m = String(css || "").match(new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, "\\// ---------------------------------------------------------------- sticky bar ---") + "\\s*\\{([^}]*)\\}"));
    const out = {};
    if (m) for (const d of m[1].split(";")) { const i = d.indexOf(":"); if (i > 0) out[d.slice(0, i).trim().toLowerCase()] = d.slice(i + 1).trim(); }
    return out;
  };
  walk(doc.elements || [], (el) => {
    if (el.widgetType !== "html") return;
    const html = String((el.settings || {}).html || "");
    if (!/class=["'][^"']*\b(ticker|marquee)\b/i.test(html)) return;
    const items = [...html.matchAll(/<span\b[^>]*>([\s\S]*?)<\/span>/gi)].map((m) => m[1].replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim()).filter(Boolean);
    if (items.length < 2 || /<(script|iframe|form|img)\b/i.test(html)) return;
    const css = String(el.settings.custom_css || "");
    const span = decl(css, "span"), dot = decl(css, "span::after");
    const track = decl(css, "track") || {};
    const secs = ((String(Object.values(track).join(" ")).match(/(\d+(?:\.\d+)?)s\b/) || [])[1]) || "46";
    const px = (v) => { const m = String(v || "").match(/^(\d+(?:\.\d+)?)px$/); return m ? { unit: "px", size: Number(m[1]), sizes: [] } : undefined; };
    const fam = String(span["font-family"] || "").split(",")[0].replace(/['"]/g, "").trim();
    const settings = {
      view: "inline", space_between: { unit: "px", size: 44, sizes: [] },
      icon_list: items.map((text, i) => ({ _id: hash(text + i, 7), text, selected_icon: { value: "", library: "" }, link: { url: "", is_external: "", nofollow: "" } })),
      ...(span.color ? { text_color: span.color } : {}),
      ...(fam ? { icon_typography_typography: "custom", icon_typography_font_family: fam } : {}),
      ...(px(span["font-size"]) ? { icon_typography_font_size: px(span["font-size"]) } : {}),
      ...(span["font-style"] ? { icon_typography_font_style: span["font-style"] } : {}),
      ...(span["font-weight"] ? { icon_typography_font_weight: span["font-weight"] } : {}),
      _title: "Ticker",
      custom_css: [
        "selector{overflow:hidden}",
        `selector .elementor-icon-list-items{flex-wrap:nowrap;width:max-content;animation:g99-marquee ${secs}s linear infinite}`,
        "selector .elementor-icon-list-item{white-space:nowrap}",
        dot.background ? `selector .elementor-icon-list-text::after{content:'';display:inline-block;vertical-align:middle;width:${dot.width || "6px"};height:${dot.height || "6px"};border-radius:50%;background:${dot.background};margin-left:22px}` : "",
        "@keyframes g99-marquee{from{transform:translateX(0)}to{transform:translateX(-50%)}}",
        "@media (prefers-reduced-motion:reduce){selector .elementor-icon-list-items{animation:none}}",
      ].filter(Boolean).join("\n"),
    };
    el.widgetType = "icon-list";
    el.settings = settings;
    n++;
  });
  return n;
}

// ---------------------------------------------------------------- sticky bar ---
/**
 * The design's bottom bar as one container in the footer template: fixed to the bottom of the screen, on
 * phones (and tablets) only when the design hides it on desktop. Button colours from the kit.
 * @param {{buttons:{label,href,primary}[], mobileOnly:boolean, desktop:boolean}} bar
 */
function stickyBarContainer(bar, { background = "#FFFFFF", line = "#00000014" } = {}) {
  const btn = (b, i) => ({
    id: "g99sb" + i + hash(b.label, 2), elType: "widget", widgetType: "button", elements: [],
    settings: {
      text: b.label, link: { url: /^(tel:|mailto:|https?:)/i.test(b.href) || b.href.startsWith("{{SITE_URL}}") ? b.href : `{{SITE_URL}}${b.href}`, is_external: "", nofollow: "" },
      align: "justify", _flex_size: "grow", size: "sm",
      typography_typography: "custom", typography_font_weight: "600",
      border_radius: { unit: "px", top: "999", right: "999", bottom: "999", left: "999", isLinked: true },
      ...(b.primary
        ? { background_color: "#000000", button_text_color: "#FFFFFF", __globals__: { background_color: "globals/colors?id=accent", typography_typography: "globals/typography?id=accent" } }
        : { background_color: "#00000000", button_text_color: "#000000", border_border: "solid", border_width: { unit: "px", top: "1", right: "1", bottom: "1", left: "1", isLinked: true },
            border_color: "#000000", __globals__: { button_text_color: "globals/colors?id=text", border_color: "globals/colors?id=text", typography_typography: "globals/typography?id=accent" } }),
    },
  });
  return {
    id: "g99sbar0", elType: "container", isInner: false, elements: bar.buttons.map(btn),
    settings: {
      _title: "Sticky CTA bar", content_width: "full", flex_direction: "row", flex_gap: { unit: "px", size: 10, column: "10", row: "10" },
      padding: { unit: "px", top: "10", right: "16", bottom: "10", left: "16", isLinked: false },
      background_background: "classic", background_color: background, border_border: "solid",
      border_width: { unit: "px", top: "1", right: "0", bottom: "0", left: "0", isLinked: false }, border_color: line,
      _position: "fixed", _offset_orientation_h: "start", _offset_x: { unit: "px", size: 0, sizes: [] },
      _offset_orientation_v: "end", _offset_y_end: { unit: "px", size: 0, sizes: [] }, z_index: 55,
      width: { unit: "%", size: 100, sizes: [] },
      ...(bar.desktop ? {} : { hide_desktop: "hidden-desktop" }), ...(bar.mobileOnly ? { hide_tablet: "hidden-tablet" } : {}),
    },
  };
}

// --------------------------------------------------------------------- media ---
/**
 * Uploads identical, byte for byte, to a file the repo already has (another name from an earlier run or
 * export): reuse that file's ref instead of committing a second copy (audit #29).
 * @param {{media:{ref,file}[]}} manifest
 * @param {string} siteDir   holds assets/_media/<file>
 * @param {string} repoDir   holds resources/media/
 * @returns {Map<string,string>} new ref → existing ref
 */
function mediaAliases(manifest, siteDir, repoDir) {
  const alias = new Map();
  const mdir = path.join(repoDir, "resources", "media");
  let files = []; try { files = fs.readdirSync(mdir).filter((f) => !f.endsWith(".json")); } catch (e) { return alias; }
  const sum = (f) => crypto.createHash("sha1").update(fs.readFileSync(f)).digest("hex");
  const existing = new Map();
  for (const f of files) { try { existing.set(sum(path.join(mdir, f)), f); } catch (e) { /* unreadable */ } }
  const refOfFile = new Map();
  for (const j of fs.readdirSync(mdir).filter((f) => f.endsWith(".json"))) { const s = readJson(path.join(mdir, j)); if (s && s.file) refOfFile.set(s.file, s.ref); }
  for (const m of (manifest && manifest.media) || []) {
    const f = path.join(siteDir, "assets", "_media", m.file);
    if (!fs.existsSync(f)) continue;
    const hit = existing.get(sum(f));
    const ref = hit && refOfFile.get(hit);
    if (ref && ref !== m.ref && !/\.(mp4|webm|mov|m4v)$/i.test(m.file)) alias.set(m.ref, ref);
  }
  return alias;
}

// ----------------------------------------------------------------- templates ---
/**
 * Saved-section templates an earlier run of ours made (git_id template-g99-section-*) that no page or
 * template uses any more — a leftover from a failed ship stays in the repo as an HTML block (#8).
 * @returns {string[]} template folders removed from the checkout
 */
function orphanTemplates(files, repoDir) {
  const tdir = path.join(repoDir, "resources", "templates");
  let dirs = []; try { dirs = fs.readdirSync(tdir); } catch (e) { return []; }
  const used = new Set();
  const scan = (s) => { for (const m of String(s).matchAll(/"template_id"\s*:\s*"?(\d+)/g)) used.add(m[1]); };
  for (const v of files.values()) scan(v);
  for (const g of ["pages", "templates", "posts"]) {
    let ds = []; try { ds = fs.readdirSync(path.join(repoDir, "resources", g)); } catch (e) { continue; }
    for (const d of ds) { if (files.has(`resources/${g}/${d}/elementor.json`)) continue; try { scan(fs.readFileSync(path.join(repoDir, "resources", g, d, "elementor.json"), "utf8")); } catch (e) { /* none */ } }
  }
  const removed = [];
  for (const d of dirs) {
    const r = readJson(path.join(tdir, d, "resource.json"));
    if (!r || !/^template-g99-section-/.test(String(r.git_id || "")) || files.has(`resources/templates/${d}/resource.json`)) continue;
    if (used.has(String(r.wp_post_id))) continue;
    // Kept as a draft, not deleted: a deploy never deletes a post that leaves Git, so removing the folder
    // left the template on the site with nothing managing it (Embodied template 240, 2026-10-21).
    if (r.status === "draft") continue;
    fs.writeFileSync(path.join(tdir, d, "resource.json"), JSON.stringify({ ...r, status: "draft", publication_approved: false }, null, 4) + "\n");
    removed.push(d);
  }
  return removed;
}

module.exports = { nativeTicker, globalColours, styleName, renamePages, inlineStyles, liftPageCss, cssRules, cssPieces, splitSelectors, stickyBarContainer, mediaAliases, orphanTemplates };
