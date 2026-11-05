// The ::links view — where everything on a page points, and commands to change it.
//
// "Route all Book Now buttons to the booking link", "make the service cards
// clickable", "keep financing in the same tab", "remove the hyperlink", "the
// Growth99 footer link is broken" — about one real request in nine is about
// where something goes, and none of it is words, so ::doc could not do it.
//
// Links on these sites live in several shapes, all handled here:
//   - a widget's link control: button, heading, image, image-box, icon-box,
//     flip-box, call-to-action … settings.<…link> = { url, is_external, nofollow }
//   - a repeater row's link: icon-list and social-icons rows (settings.<list>[i].link)
//   - an <a href> inside text: a text-editor paragraph, an html block, a heading
//   - a container made clickable (html_tag "a" + link)
//   - a DYNAMIC link (settings.__dynamic__.link): "internal-url" to a post by id,
//     or "popup". Elementor uses the dynamic tag and ignores the plain url, so a
//     change must clear it or it silently does nothing.
//
// Two views: "<page>/elementor.json::links" for one page, and
// "resources/site.json::links" for the whole site — every distinct target with
// its count, changed everywhere by one command ("route every #book-now button
// to the booking site") rather than by one model call per page.
//
// As with ::layout, the model never rewrites the view: it returns commands, all
// of them are checked before any is applied, and one bad one refuses the lot.
"use strict";
const fs = require("fs");
const path = require("path");

const DOC_DIRS = ["pages", "astra-portfolios", "templates", "posts", "products"];
const TEXT_FIELDS = ["editor", "html", "title", "description_text", "title_text", "text", "content"];
// Widgets people ask to "make clickable". Headings are left out: a page has dozens,
// and listing each as "(no link)" buried the links that exist.
const LINKABLE_WIDGETS = new Set(["button", "image", "image-box", "icon-box", "flip-box", "call-to-action", "icon"]);

const strip = (s) => String(s == null ? "" : s).replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);

// ---- URLs -------------------------------------------------------------------------

// What a command may point at. Internal pages are written as {{SITE_URL}}/…
// — the site swaps in its own address on deploy, so a beta link keeps working
// on the live site. A beta (*.gogroth.com) address is rewritten to that form.
function normalizeUrl(raw) {
  let u = String(raw || "").trim().replace(/^["'<]|["'>]$/g, "");
  const beta = u.match(/^https?:\/\/[a-z0-9-]+\.gogroth\.com(\/.*)?$/i);
  if (beta) u = "{{SITE_URL}}" + (beta[1] || "/");
  if (/^\{\{SITE_URL\}\}(\/\S*)?$/.test(u) || /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(u) || /^\/\S*$/.test(u)
    || /^#[A-Za-z][\w-]*$/.test(u) || /^tel:\+?[\d\-(). ]{7,}$/.test(u) || /^mailto:\S+@\S+$/.test(u)) return u;
  return null;
}
// For matching "links that point at X": trailing slash, case of an anchor and
// the beta host do not make two targets different.
const sameTarget = (a, b) => {
  const n = (u) => { const x = normalizeUrl(u) || String(u || "").trim(); return (/^#/.test(x) ? x.toLowerCase() : x).replace(/\/+$/, ""); };
  return !!a && !!b && n(a) === n(b);
};

// "[elementor-tag … name=\"internal-url\" settings=\"%7B…post_id…%7D\"]"
function dynamicTarget(tag) {
  const name = (String(tag).match(/name="([a-z-]+)"/) || [])[1] || "dynamic";
  let settings = {};
  try { settings = JSON.parse(decodeURIComponent((String(tag).match(/settings="([^"]*)"/) || [])[1] || "")); } catch (e) { /* unreadable */ }
  return { name, postId: settings.post_id || settings.popup || null };
}

// ---- reading ----------------------------------------------------------------------

// Resource folders by the numeric suffix of their git_id, so a dynamic link to
// "post 11538" can be shown as the page it opens.
function postIndex(root) {
  const out = new Map();
  if (!root) return out;
  for (const d of DOC_DIRS) {
    const dir = path.join(root, "resources", d);
    for (const slug of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      try {
        const r = JSON.parse(fs.readFileSync(path.join(dir, slug, "resource.json"), "utf8"));
        const m = String(r.git_id || "").match(/-(\d+)$/);
        if (m) out.set(m[1], { slug: r.slug || slug, title: String(r.title || slug), coll: d });
      } catch (e) { /* no resource.json */ }
    }
  }
  return out;
}

function widgetLabel(el) {
  const s = el.settings || {};
  if (el.widgetType === "image" && isObj(s.image) && s.image.url) return `image ${path.basename(String(s.image.url))}`;
  const t = strip(s.text || s.title || s.title_text || s.title_text_a || s.button_text || s.description_text || "");
  return `${el.widgetType || el.elType}${t ? ` "${clip(t, 50)}"` : ""}`;
}

/**
 * Every link on a page, and every widget that could carry one but does not.
 * ref: "<id>" (the widget's own link), "<id>.<n>" (repeater row n, 1-based),
 * "<id>#<n>" (the nth <a> inside its text, 1-based).
 */
function collectLinks(doc) {
  const out = [];
  const visit = (el, section) => {
    if (!isObj(el)) return;
    const s = isObj(el.settings) ? el.settings : {};
    const dyn = isObj(s.__dynamic__) ? s.__dynamic__ : {};
    const sec = el.elType !== "widget" && !section ? strip(firstHeading(el)) : section;
    if (el.id) {
      // The element's own link controls.
      let own = false;
      // A link can live in __dynamic__ alone, with no plain "link" setting at all
      // (Beauty Co's hero "Explore Treatments" buttons): read those keys too, or the
      // button shows as "(no link)" and RELINK LABEL finds nothing (test bank, 4 Nov).
      const keys = [...new Set([...Object.keys(s), ...Object.keys(dyn)])];
      for (const [k, v] of keys.map((k) => [k, s[k]])) {
        if (!/link$/i.test(k) || k === "link_to") continue;
        if (isObj(v) && "url" in v || dyn[k]) {
          own = true;
          out.push({ ref: String(el.id), el, key: k, kind: "control", label: widgetLabel(el), url: isObj(v) ? String(v.url || "") : "",
            newTab: isObj(v) && v.is_external === "on", dynamic: dyn[k] ? dynamicTarget(dyn[k]) : null, section: sec });
        }
      }
      if (el.elType !== "widget" && s.html_tag === "a" && !own) {
        out.push({ ref: String(el.id), el, key: "link", kind: "control", label: `clickable ${el.elType}`, url: "", newTab: false, dynamic: null, section: sec });
        own = true;
      }
      // A widget that could link and has no control yet ("make the images clickable").
      if (!own && el.elType === "widget" && LINKABLE_WIDGETS.has(el.widgetType)) {
        out.push({ ref: String(el.id), el, key: "link", kind: "control", label: widgetLabel(el), url: "", newTab: false, dynamic: null, section: sec });
      }
      // Repeater rows.
      for (const [k, rows] of Object.entries(s)) {
        if (!Array.isArray(rows)) continue;
        rows.forEach((r, i) => {
          if (!isObj(r)) return;
          for (const [rk, rv] of Object.entries(r)) {
            if (!/link$/i.test(rk) || !isObj(rv) || !("url" in rv)) continue;
            const rdyn = isObj(r.__dynamic__) && r.__dynamic__[rk];
            out.push({ ref: `${el.id}.${i + 1}`, el, list: k, row: i, key: rk, kind: "row",
              label: `${el.widgetType} row ${i + 1} "${clip(strip(r.text || r.title || r.item_title || r.social_icon && r.social_icon.value || ""), 40)}"`,
              url: String(rv.url || ""), newTab: rv.is_external === "on", dynamic: rdyn ? dynamicTarget(rdyn) : null, section: sec });
          }
        });
      }
      // <a href> inside text.
      let n = 0;
      for (const f of TEXT_FIELDS) {
        if (typeof s[f] !== "string") continue;
        for (const m of s[f].matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
          n++;
          const href = (m[0].match(/href\s*=\s*"([^"]*)"|href\s*=\s*'([^']*)'/i) || []).slice(1).find((x) => x != null) || "";
          out.push({ ref: `${el.id}#${n}`, el, field: f, nth: n, kind: "inline", label: `${el.widgetType} text "${clip(strip(m[1]), 40)}"`,
            url: href, newTab: /target\s*=\s*["']_blank/i.test(m[0]), dynamic: null, section: sec });
        }
      }
    }
    for (const c of el.elements || []) visit(c, sec);
  };
  const firstHeading = (el) => {
    for (const c of el.elements || []) {
      if (c.elType === "widget" && (c.widgetType === "heading" || c.widgetType === "text-editor")) return (c.settings || {}).title || (c.settings || {}).editor || "";
      const t = firstHeading(c);
      if (t) return t;
    }
    return "";
  };
  for (const el of doc.elements || []) visit(el, "");
  return out;
}

function describeTarget(l, posts) {
  if (l.dynamic) {
    const p = l.dynamic.postId && posts.get(String(l.dynamic.postId));
    if (l.dynamic.name === "popup") return `opens popup${p ? ` "${p.title}"` : ` ${l.dynamic.postId || ""}`}`;
    if (l.dynamic.name === "internal-url") return p ? `page "${p.title}" (/${p.slug}/)` : `post ${l.dynamic.postId}`;
    return `(${l.dynamic.name})`;
  }
  if (!l.url) return "(no link)";
  return l.url + (l.newTab ? "  (new tab)" : "");
}

function header(file, site) {
  return [
    `<!-- G99 LINKS VIEW of ${file}`,
    "",
    site
      ? "     Every place links point on the WHOLE SITE, grouped by target, with how many links and which labels."
      : "     Every link on this page — and every button, image or card that could have one — as [ref] what → where.",
    "     You do not edit the list. Return this view with commands added at the very end, one per line:",
    "",
    site ? null : "       LINK <ref> TO <url> [NEW TAB|SAME TAB]      set where one item goes (also makes an image or card clickable)",
    site ? null : "       UNLINK <ref>                                 remove a link, keep the words",
    site ? null : "       TAB <ref> NEW|SAME                           open in a new tab or the same tab",
    site ? null : "       LINK WORDS \"<exact words>\" IN <id> TO <url> [UNDERLINE]  turn words inside a paragraph into a link (UNDERLINE when the sender asks for it)",
    "       RELINK FROM <old url> TO <new url> [NEW TAB|SAME TAB]   every link to that target" + (site ? " on every page" : " on this page"),
    "       RELINK LABEL \"<button text>\" TO <url> [NEW TAB|SAME TAB]   every button/link with that text" + (site ? " on every page" : ""),
    "",
    site ? null : "     A ref is an id from the list: <id>, <id>.<row> for a list row, <id>#<n> for the nth link inside text.",
    "     Write this site's own pages as {{SITE_URL}}/<path>/ — never the beta or live domain. Other sites, tel: and",
    "     mailto: exactly as given. #book-now and similar anchors open the booking widget: change them only when asked.",
    "-->",
    "",
  ].filter((l) => l !== null).join("\n");
}

function renderLinks(root, file) {
  const posts = postIndex(root);
  const doc = JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
  const links = collectLinks(doc);
  const lines = [];
  let section = null;
  for (const l of links) {
    if (l.section !== section) { section = l.section; lines.push(section ? `SECTION "${clip(section, 60)}"` : "(page top)"); }
    lines.push(`  [${l.ref}] ${l.label} → ${describeTarget(l, posts)}`);
  }
  return [header(file, false), lines.join("\n") || "(this page has no links)", "", "COMMANDS:", ""].join("\n");
}

function allDocs(root) {
  const out = [];
  for (const d of DOC_DIRS) {
    const dir = path.join(root, "resources", d);
    for (const slug of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      const f = `resources/${d}/${slug}/elementor.json`;
      if (fs.existsSync(path.join(root, f))) out.push(f);
    }
  }
  return out;
}

function renderSiteLinks(root) {
  const posts = postIndex(root);
  const byTarget = new Map();
  for (const f of allDocs(root)) {
    let doc;
    try { doc = JSON.parse(fs.readFileSync(path.join(root, f), "utf8")); } catch (e) { continue; }
    for (const l of collectLinks(doc)) {
      if (!l.url && !l.dynamic) continue;
      // Grouped the way RELINK matches: "#Book-now" and "#book-now" are one target.
      const u = normalizeUrl(l.url) || l.url;
      const key = l.dynamic ? describeTarget(l, posts) : (/^#/.test(u) ? u.toLowerCase() : u);
      const t = byTarget.get(key) || byTarget.set(key, { links: 0, files: new Set(), labels: new Map() }).get(key);
      t.links++;
      t.files.add(f);
      const lab = l.label.replace(/^[a-z-]+ (row \d+ )?/, "");
      t.labels.set(lab, (t.labels.get(lab) || 0) + 1);
    }
  }
  const rows = [...byTarget].sort((a, b) => b[1].links - a[1].links).slice(0, 120).map(([k, t]) =>
    `  ${k} — ${t.links} link${t.links === 1 ? "" : "s"} on ${t.files.size} page${t.files.size === 1 ? "" : "s"}: ${[...t.labels].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([l, n]) => `${l} ×${n}`).join(", ")}`);
  return [header("the whole site", true), rows.join("\n") || "(no links)", "", "COMMANDS:", ""].join("\n");
}

// ---- commands -----------------------------------------------------------------------

const TAB_RE = "(?:\\s+(?:IN\\s+)?(NEW|SAME)\\s+TAB)?";
function parseCommands(text, site) {
  const body = String(text || "").replace(/<!--[\s\S]*?-->/g, "");
  const cmds = [], bad = [];
  const ref = "([A-Za-z0-9]+(?:[.#]\\d+)?)", url = "(\\S+)";
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim().replace(/^[-*]\s+/, "").replace(/`/g, "");
    const verb = (line.match(/^([A-Z]+)\b/) || [])[1];
    if (!verb || !["LINK", "UNLINK", "TAB", "RELINK"].includes(verb)) continue;
    let m;
    const tab = (x) => (x ? x === "NEW" : undefined);
    if (!site && (m = line.match(new RegExp(`^LINK\\s+WORDS\\s+"([^"]+)"\\s+IN\\s+([A-Za-z0-9]+)\\s+TO\\s+${url}${TAB_RE}(\\s+UNDERLINE)?\\s*$`)))) cmds.push({ op: "WORDS", words: m[1], id: m[2], url: m[3], newTab: tab(m[4]), underline: !!m[5], line });
    else if (!site && (m = line.match(new RegExp(`^LINK\\s+${ref}\\s+TO\\s+${url}${TAB_RE}\\s*$`)))) cmds.push({ op: "LINK", ref: m[1], url: m[2], newTab: tab(m[3]), line });
    else if (!site && (m = line.match(new RegExp(`^UNLINK\\s+${ref}\\s*$`)))) cmds.push({ op: "UNLINK", ref: m[1], line });
    else if (!site && (m = line.match(new RegExp(`^TAB\\s+${ref}\\s+(NEW|SAME)\\s*$`)))) cmds.push({ op: "TAB", ref: m[1], newTab: m[2] === "NEW", line });
    else if ((m = line.match(new RegExp(`^RELINK\\s+FROM\\s+${url}\\s+TO\\s+${url}${TAB_RE}\\s*$`)))) cmds.push({ op: "RELINK", from: m[1], url: m[2], newTab: tab(m[3]), line });
    else if ((m = line.match(new RegExp(`^RELINK\\s+LABEL\\s+"([^"]+)"\\s+TO\\s+${url}${TAB_RE}\\s*$`)))) cmds.push({ op: "RELABEL", label: m[1], url: m[2], newTab: tab(m[3]), line });
    else bad.push(`"${line}": not a command ${site ? "the site-wide links view" : "this view"} understands`);
  }
  return { cmds, bad };
}

// ---- applying -----------------------------------------------------------------------

function clearDynamic(holder, key) {
  if (isObj(holder.__dynamic__) && key in holder.__dynamic__) {
    delete holder.__dynamic__[key];
    if (!Object.keys(holder.__dynamic__).length) delete holder.__dynamic__;
    return true;
  }
  return false;
}
function setControl(holder, key, url, newTab) {
  const cur = isObj(holder[key]) ? holder[key] : {};
  holder[key] = { url, is_external: newTab === undefined ? (cur.is_external || "") : (newTab ? "on" : ""), nofollow: cur.nofollow || "", custom_attributes: cur.custom_attributes || "", ...Object.fromEntries(Object.entries(cur).filter(([k]) => !["url", "is_external", "nofollow", "custom_attributes"].includes(k))) };
  clearDynamic(holder, key);
}
function setTarget(tag, newTab) {
  let t = tag.replace(/\s+target\s*=\s*(["'])[^"']*\1/i, "").replace(/\s+rel\s*=\s*(["'])[^"']*\1/i, "");
  if (newTab) t = t.replace(/>$/, ' target="_blank" rel="noopener">');
  return t;
}

// Changes one collected link. Returns what it pointed at before.
function change(l, op, url, newTab) {
  const s = l.el.settings = isObj(l.el.settings) ? l.el.settings : {};
  const was = l.dynamic ? `(${l.dynamic.name})` : l.url || "(none)";
  if (l.kind === "control") {
    if (op === "UNLINK") { if (isObj(s[l.key])) s[l.key].url = ""; clearDynamic(s, l.key); if (l.el.widgetType === "image") s.link_to = "none"; }
    else if (op === "TAB") { if (isObj(s[l.key])) s[l.key].is_external = newTab ? "on" : ""; }
    else {
      setControl(s, l.key, url, newTab);
      if (l.el.widgetType === "image") s.link_to = "custom";
      if (l.el.elType !== "widget") s.html_tag = "a";
    }
  } else if (l.kind === "row") {
    const r = s[l.list][l.row];
    if (op === "UNLINK") { if (isObj(r[l.key])) r[l.key].url = ""; clearDynamic(r, l.key); }
    else if (op === "TAB") { if (isObj(r[l.key])) r[l.key].is_external = newTab ? "on" : ""; }
    else setControl(r, l.key, url, newTab);
  } else {
    let n = 0;
    s[l.field] = s[l.field].replace(/(<a\b[^>]*>)([\s\S]*?)(<\/a>)/gi, (all, open, inner, close) => {
      if (++n !== l.nth) return all;
      if (op === "UNLINK") return inner;
      let tag = open;
      if (op !== "TAB") tag = /href\s*=/i.test(tag) ? tag.replace(/href\s*=\s*("[^"]*"|'[^']*')/i, `href="${url}"`) : tag.replace(/^<a\b/i, `<a href="${url}"`);
      if (newTab !== undefined) tag = setTarget(tag, newTab);
      return tag + inner + close;
    });
  }
  return was;
}

const findRef = (links, ref) => links.find((l) => l.ref === ref);
function findById(elements, id) {
  for (const el of elements || []) {
    if (el && String(el.id) === id) return el;
    const hit = findById(el && el.elements, id);
    if (hit) return hit;
  }
  return null;
}

/**
 * Applies ::links commands to one page (changed in place).
 * @returns {{updated, changed:[{ref,label,from,to}]}}
 */
function applyLinks(doc, text, file) {
  const { cmds, bad } = parseCommands(text, false);
  if (bad.length) throw new Error(`${file}: link command(s) not understood — ${bad.slice(0, 3).join("; ")}`);
  if (!cmds.length) throw new Error(`${file}: no link commands came back`);
  const report = applyToDoc(doc, cmds, file, false);
  if (!report.updated) throw new Error(`${file}: links not changed — ${report.misses.slice(0, 3).join("; ") || "nothing matched"}`);
  return report;
}

function applyToDoc(doc, cmds, file, lenient) {
  const problems = [], misses = [];
  // Check first: every URL valid, every ref present, every phrase there.
  for (const c of cmds) {
    if (c.url !== undefined && !normalizeUrl(c.url)) problems.push(`${c.line}: "${c.url}" is not a link (a page as {{SITE_URL}}/path/, https://…, #anchor, tel: or mailto:)`);
    if (c.op === "RELINK" && !normalizeUrl(c.from) && !/^\S+$/.test(c.from)) problems.push(`${c.line}: "${c.from}" is not a link`);
  }
  // A model can name the element next door (the paragraph's button, test bank
  // 4 Nov). When the words are in exactly one element's text, it is that one.
  for (const c of cmds) {
    if (c.op !== "WORDS" || wordsIn(findById(doc.elements, c.id), c.words)) continue;
    const all = [];
    (function walk(els) { for (const e of els || []) { if (e.id && wordsIn(e, c.words)) all.push(String(e.id)); walk(e.elements); } })(doc.elements);
    if (all.length === 1) c.id = all[0];
  }
  let links = collectLinks(doc);
  if (!lenient) {
    for (const c of cmds) {
      if (["LINK", "UNLINK", "TAB"].includes(c.op) && !findRef(links, c.ref)) problems.push(`${c.line}: there is no link or linkable item ${c.ref} on this page`);
      if (c.op === "TAB" && findRef(links, c.ref) && !findRef(links, c.ref).url) problems.push(`${c.line}: ${c.ref} has no link to open in a tab`);
      if (c.op === "WORDS") {
        const el = findById(doc.elements, c.id);
        const f = el && TEXT_FIELDS.find((k) => typeof (el.settings || {})[k] === "string" && unlinkedIndex(el.settings[k], c.words) >= 0);
        if (!el) problems.push(`${c.line}: there is no element ${c.id} on this page`);
        else if (!f) problems.push(`${c.line}: "${c.words}" is not in ${c.id}'s text outside an existing link`);
      }
    }
  }
  if (problems.length) throw new Error(`${file}: links not changed — ${problems.slice(0, 3).join("; ")}`);

  const report = { updated: 0, changed: [], misses };
  for (const c of cmds) {
    const url = c.url !== undefined ? normalizeUrl(c.url) : undefined;
    links = collectLinks(doc);           // positions move as inline links are added or removed
    let hits = [];
    if (c.op === "LINK" || c.op === "UNLINK" || c.op === "TAB") hits = [findRef(links, c.ref)].filter(Boolean);
    else if (c.op === "RELINK") hits = links.filter((l) => !l.dynamic && sameTarget(l.url, c.from));
    else if (c.op === "RELABEL") {
      const want = c.label.toLowerCase().replace(/\s+/g, " ").trim();
      hits = links.filter((l) => (l.url || l.dynamic) && (l.label.match(/"(.*)"$/) || [])[1] && l.label.match(/"(.*)"$/)[1].toLowerCase().replace(/…$/, "") === want);
    } else if (c.op === "WORDS") {
      const el = findById(doc.elements, c.id);
      const f = TEXT_FIELDS.find((k) => typeof (el.settings || {})[k] === "string" && unlinkedIndex(el.settings[k], c.words) >= 0);
      const at = unlinkedIndex(el.settings[f], c.words);
      const src = el.settings[f];
      const target = c.newTab ? ' target="_blank" rel="noopener"' : "";
      el.settings[f] = src.slice(0, at) + `<a href="${url}"${target}>` + (c.underline ? `<u>${src.slice(at, at + c.words.length)}</u>` : src.slice(at, at + c.words.length)) + "</a>" + src.slice(at + c.words.length);
      report.changed.push({ ref: c.id, label: `"${c.words}"`, from: "(no link)", to: url });
      report.updated++;
      continue;
    }
    if (!hits.length) { misses.push(`${c.line}: nothing on ${file} matched`); continue; }
    // RELINK changes every match; the same target twice in one command is one
    // decision, so a single model line cannot fan out beyond what it names.
    for (const l of hits) {
      const from = change(l, c.op, url, c.newTab);
      report.changed.push({ ref: l.ref, label: l.label, from, to: c.op === "UNLINK" ? "(no link)" : c.op === "TAB" ? (c.newTab ? "new tab" : "same tab") : url });
      report.updated++;
    }
  }
  return report;
}

// The first place the words appear in HTML text, not inside a tag and not
// already inside a link. Matched exactly, case included: a link on the wrong
// "Botox" is a wrong link.
function wordsIn(el, words) {
  return !!el && TEXT_FIELDS.some((k) => typeof (el.settings || {})[k] === "string" && unlinkedIndex(el.settings[k], words) >= 0);
}
function unlinkedIndex(html, words) {
  const s = String(html);
  let from = 0;
  for (;;) {
    const i = s.indexOf(words, from);
    if (i < 0) return -1;
    const before = s.slice(0, i);
    const inTag = before.lastIndexOf("<") > before.lastIndexOf(">");
    const inLink = (before.match(/<a\b/gi) || []).length > (before.match(/<\/a>/gi) || []).length;
    if (!inTag && !inLink) return i;
    from = i + 1;
  }
}

/**
 * The site-wide view: RELINK commands applied to every page, template and post.
 * Writes each changed file itself (in its own format) and returns them.
 */
function applySiteLinks(root, text, writeJson) {
  const { cmds, bad } = parseCommands(text, true);
  if (bad.length) throw new Error(`site links: command(s) not understood — ${bad.slice(0, 3).join("; ")}`);
  if (!cmds.length) throw new Error("site links: no link commands came back");
  for (const c of cmds) if (!normalizeUrl(c.url)) throw new Error(`site links not changed — ${c.line}: "${c.url}" is not a link`);
  const files = [], changed = [];
  for (const f of allDocs(root)) {
    const abs = path.join(root, f);
    let doc;
    try { doc = JSON.parse(fs.readFileSync(abs, "utf8")); } catch (e) { continue; }
    const r = applyToDoc(doc, cmds, f, true);
    if (!r.updated) continue;
    writeJson(abs, doc);
    files.push(f);
    for (const x of r.changed) changed.push({ file: f, ...x });
  }
  if (!files.length) throw new Error("site links not changed — nothing on the site matched");
  return { updated: changed.length, files, changed };
}

module.exports = { renderLinks, renderSiteLinks, applyLinks, applySiteLinks, collectLinks, parseCommands, normalizeUrl, sameTarget, unlinkedIndex };
