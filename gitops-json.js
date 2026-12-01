// GitOps JSON site model — the "virtual file" layer.
//
// Two kinds of website repository exist side by side:
//
//   Model A (classic)  web/app/themes/g99-<slug>/*.php  — the AI edits PHP.
//   Model B (GitOps)   resources/**/*.json              — the site is Elementor
//                      content, deployed into WordPress by the g99-control MU
//                      plugin. There is no theme and no PHP to edit.
//
// The edit pipeline was written for Model A and is good at one thing: handing a
// model some TEXT, taking TEXT back, and writing it to a file. Rather than fork
// that pipeline, this module makes a Model B repository LOOK like text files.
//
// A virtual path is "<real path>::<selector>", e.g.
//   resources/pages/home/elementor.json::doc   every editable string on the page
//   resources/pages/home/elementor.json::css   document_settings.custom_css
//   resources/pages/home/elementor.json::style every element's Elementor Style settings
//   resources/pages/home/seo.json::seo         the Rank Math fields
//
// Reading expands JSON into text; writing folds text back into the JSON at the
// exact node it came from. The model never sees or writes raw JSON, so it cannot
// corrupt the structure — the worst it can do is write bad prose into a string
// that was always a string.
"use strict";
const fs = require("fs");
const path = require("path");
const LAYOUT = require("./gitops-layout");
const LINKS = require("./gitops-links");
const IMAGES = require("./gitops-images");
const STYLE = require("./gitops-style");

const SEP = "::";

// ---- marker format ---------------------------------------------------------
// Every editable value in a ::doc view is wrapped in a pair of HTML comments
// carrying the Elementor element id and the settings key it came from. Anything
// outside a marker pair is commentary and is discarded on write, which is what
// lets the view carry its own instructions to the model.
const OPEN = (id, key) => `<!--G99 ${id} ${key}-->`;
const CLOSE = (id) => `<!--/G99 ${id}-->`;
const MARK_RE = /<!--G99 ([A-Za-z0-9_-]+) ([A-Za-z0-9_.-]+)-->([\s\S]*?)<!--\/G99 \1-->/g;

// Settings that hold words a human would recognise on the page. Everything else
// in an Elementor settings bag is layout, colour and spacing — never text, and
// nothing an edit request means when it says "change the headline".
const TEXT_KEYS = [
  "html", "title", "editor", "text", "content", "caption",
  "description_text", "title_text", "title_text_a", "description_text_a",
  "title_text_b", "description_text_b", "tab_title", "item_title", "item_description",
  "testimonial_content", "alert_title", "alert_description", "inner_text",
  "before_text", "after_text", "placeholder", "button_text", "form_name",
];
// The same idea inside a repeater row (icon-list items, accordion items, tabs).
// SEO fields the tool never writes: robots (noindex), canonical, redirects.
const SEO_LOCKED = /robots|canonical|redirect/i;
const ITEM_TEXT_KEYS = [
  "text", "title", "item_title", "item_description", "description",
  "content", "tab_title", "tab_content", "testimonial_content",
];

// A value worth showing the model. Numbers, booleans, colours and CSS units are
// not text; neither is a bare URL, which belongs to the link editor.
function isEditableText(v) {
  if (typeof v !== "string") return false;
  const s = v.trim();
  if (!s || s.length < 2) return false;
  if (/^#[0-9a-f]{3,8}$/i.test(s)) return false;
  if (/^-?\d+(\.\d+)?(px|em|rem|%|vh|vw|s|ms)?$/i.test(s)) return false;
  if (/^https?:\/\/\S+$/i.test(s)) return false;
  return true;
}

// ---- reading an Elementor document ------------------------------------------
// Walks the element tree in document order and returns one entry per editable
// string, remembering which top-level container each came from so a new block
// can later be inserted in the right place rather than always at the end.
// Which screens an element shows on: Elementor's Responsive > Hide On, its own
// or a parent section's (a section hidden on mobile hides everything in it).
const SCREENS = ["desktop", "tablet", "mobile"];
const hiddenOnScreens = (settings) => SCREENS.filter((d) => settings && settings[`hide_${d}`] === `hidden-${d}`);

// Elementor can render a heading from a dynamic current-year tag while its
// ordinary title is empty. Offer the rendered words as one editable marker,
// but write changes back to the tag's before/after fields so the year stays live.
function currentYearTag(settings) {
  const tag = settings && settings.__dynamic__ && settings.__dynamic__.title;
  if (typeof tag !== "string" || !/name="current-date-time"/.test(tag)) return null;
  const match = tag.match(/settings="([^"]+)"/);
  if (!match) return null;
  try {
    const parts = JSON.parse(decodeURIComponent(match[1]));
    if (parts.date_format !== "custom" || parts.custom_format !== "Y" ||
        typeof parts.before !== "string" || typeof parts.after !== "string") return null;
    return { tag, encoded: match[1], parts, year: String(new Date().getFullYear()) };
  } catch (_) { return null; }
}

function collectBlocks(doc) {
  const out = [];
  const elements = Array.isArray(doc && doc.elements) ? doc.elements : [];
  elements.forEach((top, topIndex) => {
    const visit = (el, hiddenAbove = []) => {
      if (!el || typeof el !== "object") return;
      const id = String(el.id || "");
      const settings = el.settings && typeof el.settings === "object" ? el.settings : {};
      const hidden = [...new Set([...hiddenAbove, ...hiddenOnScreens(settings)])];
      const shows = SCREENS.filter((d) => !hidden.includes(d));
      if (id) {
        const entries = [];
        for (const key of TEXT_KEYS) {
          if (isEditableText(settings[key])) entries.push({ key, value: settings[key] });
        }
        const dynamicYear = currentYearTag(settings);
        if (dynamicYear) entries.push({ key: "dynamic.title", value: dynamicYear.parts.before + dynamicYear.year + dynamicYear.parts.after });
        for (const [key, val] of Object.entries(settings)) {
          if (!Array.isArray(val)) continue;
          val.forEach((row, i) => {
            if (!row || typeof row !== "object") return;
            for (const sub of ITEM_TEXT_KEYS) {
              if (isEditableText(row[sub])) entries.push({ key: `${key}.${i}.${sub}`, value: row[sub] });
            }
          });
        }
        out.push({ id, elType: String(el.elType || ""), widgetType: String(el.widgetType || ""), settings, entries, topIndex, shows });
      }
      (Array.isArray(el.elements) ? el.elements : []).forEach((c) => visit(c, hidden));
    };
    visit(top);
  });
  return out;
}
// The flat view the edit pipeline reads: one entry per editable string, in
// document order, each remembering which top-level container it came from so a
// new block can later be inserted in the right place rather than at the end.
function collectDoc(doc) {
  const out = [];
  for (const b of collectBlocks(doc)) {
    for (const e of b.entries) out.push({ id: b.id, key: e.key, value: e.value, topIndex: b.topIndex, shows: b.shows });
  }
  return out;
}

// The header is instructions, not content: the writer ignores everything outside
// a marker pair, so this costs nothing and stops a model inventing its own idea
// of the format. The example marker is escaped precisely so the parser does not
// read the instructions as an edit.
function docHeader(rel) {
  return [
    `<!-- G99 EDITABLE VIEW of ${rel}`,
    "",
    "     This page is stored as Elementor JSON. Only the text BETWEEN the G99",
    "     markers below is saved; everything else here is discarded.",
    "",
    "     - Never change, reorder or delete a marker's id or key.",
    "     - Leave any block you were not asked to change exactly as it is.",
    "     - A block whose key is 'html' is raw page HTML: edit it as HTML.",
    "       Any other key is a single Elementor field: plain text or inline HTML.",
    "     - A dynamic.title block previews a live current-year heading. Keep the",
    "       year unchanged; edits around it preserve the dynamic date tag.",
    "     - To ADD a new section, insert a new block after the one it should",
    "       follow, using the literal id 'new' and the key 'html':",
    "       &lt;!--G99 new html--&gt; ...your HTML... &lt;!--/G99 new--&gt;",
    "     - A line 'shows on: ...' above a block says which screens it is visible on.",
    "       Many pages keep separate copies for desktop and phone. A change for one",
    "       screen goes only in the copy that shows there; a change for every screen",
    "       goes in every copy. Blocks with no such line show on every screen.",
    "-->",
    "",
  ].join("\n");
}

// "shows on" sits outside the markers, so the writer never reads it back.
const showsLine = (e) => (Array.isArray(e.shows) && e.shows.length < SCREENS.length
  ? `<!-- shows on: ${e.shows.length ? e.shows.join(", ") + (e.shows.length === 1 ? " only" : "") : "no screen (hidden everywhere)"} -->\n` : "");
function renderDoc(rel, entries) {
  return docHeader(rel) + entries.map((e) => showsLine(e) + OPEN(e.id, e.key) + e.value + CLOSE(e.id)).join("\n\n") + "\n";
}

// ---- writing an Elementor document ------------------------------------------
function setSetting(el, key, value) {
  if (key === "dynamic.title") {
    const dynamicYear = currentYearTag(el.settings);
    if (!dynamicYear) return false;
    const at = value.indexOf(dynamicYear.year);
    if (at < 0 || value.indexOf(dynamicYear.year, at + dynamicYear.year.length) >= 0) return false;
    const parts = { ...dynamicYear.parts, before: value.slice(0, at), after: value.slice(at + dynamicYear.year.length) };
    el.settings.__dynamic__.title = dynamicYear.tag.replace(dynamicYear.encoded, encodeURIComponent(JSON.stringify(parts)));
    return true;
  }
  const parts = key.split(".");
  if (parts.length === 1) { el.settings[key] = value; return true; }
  const [head, idx, sub] = parts;
  const arr = el.settings[head];
  const i = Number(idx);
  if (!Array.isArray(arr) || !Number.isInteger(i) || i < 0) return false;
  // A NEW row: the next index of a list that already has rows (an FAQ accordion,
  // tabs, an icon list). It copies the last row, so it looks like its siblings,
  // and takes the new wording. Adding an FAQ used to have no way in at all: an
  // unknown index was refused and the extra question was dropped.
  if (i === arr.length && arr.length > 0 && arr[arr.length - 1] && typeof arr[arr.length - 1] === "object") {
    const row = JSON.parse(JSON.stringify(arr[arr.length - 1]));
    if ("_id" in row) row._id = newId();
    for (const k of ITEM_TEXT_KEYS) if (k !== sub && typeof row[k] === "string") row[k] = "";
    arr.push(row);
  }
  if (!arr[i] || typeof arr[i] !== "object") return false;
  arr[i][sub] = value;
  return true;
}
function findById(elements, id) {
  for (const el of elements || []) {
    if (el && String(el.id) === id) return el;
    const hit = findById(el && el.elements, id);
    if (hit) return hit;
  }
  return null;
}
function newId() {
  return Math.random().toString(16).slice(2, 9);
}
// A container holding one HTML widget — the shape every Design Engine section
// already uses, so an added section is indistinguishable from a generated one.
function newHtmlBlock(html) {
  return {
    // _g99_new_section: lib/ted/content-agent/new-section.js converts it to native widgets (or drops the flag).
    id: newId(), elType: "container", isInner: false, settings: { _g99_new_section: "1" },
    elements: [{ id: newId(), elType: "widget", widgetType: "html", settings: { html }, elements: [] }],
  };
}

// A list's row is its words AND its link and icon (an icon list, FAQ rows). In
// ::doc each row's words are their own block, so a model asked to reorder a list
// rewrites the words row by row - and every link stays where it was. Solara's
// footer (job edit-1796097886635, 1 Dec 2026) sent "Personalized Consultation" to
// /biohacking-aesthetics/. When two or more rows come back carrying another row's
// old words, that is a reorder: the rows move whole, each with its own link, and
// keep any rename made at their new place. When the rows cannot be told apart,
// nothing is written - a person or ::layout's ORDER does it.
const labelOf = (s) => String(s == null ? "" : s).replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ")
  .replace(/&amp;/g, "&").toLowerCase().replace(/\s+/g, " ").trim();
function similarLabel(a, b) {
  if (!a || !b) return false;
  if (Math.min(a.length, b.length) >= 4 && (a.includes(b) || b.includes(a))) return true;
  const words = (s) => new Set(s.split(/[^a-z0-9]+/).filter((w) => w.length >= 3));
  const A = words(a), B = words(b);
  const both = [...A].filter((w) => B.has(w)).length;
  return both > 0 && both / new Set([...A, ...B]).size >= 0.5;
}
function rowsFollowLabels(el, list, oldRows, report) {
  const cur = el.settings[list];
  const n = oldRows.length;
  if (!Array.isArray(cur) || cur.length < n) return;
  for (const sub of ITEM_TEXT_KEYS) {
    const O = oldRows.map((r) => labelOf(r && r[sub]));
    const N = cur.slice(0, n).map((r) => labelOf(r && r[sub]));
    const changed = (i) => N[i] !== O[i];
    const shifted = O.map((_, i) => i).filter((i) => changed(i) && N[i] && O.some((o, j) => j !== i && o === N[i]));
    if (shifted.length < 2) continue;
    // Which old row each place now shows: its own when its words did not change,
    // else the row whose words it took (exactly, then near enough), else - one
    // place and one row left - the row renamed there.
    const src = O.map((_, i) => (changed(i) ? -1 : i));
    const used = new Set(src.filter((j) => j >= 0));
    for (let i = 0; i < n; i++) {
      if (src[i] >= 0) continue;
      const j = O.findIndex((o, k) => !used.has(k) && o === N[i]);
      if (j >= 0) { src[i] = j; used.add(j); }
    }
    for (let progress = true; progress;) {
      progress = false;
      for (let i = 0; i < n; i++) {
        if (src[i] >= 0) continue;
        const cands = O.map((_, k) => k).filter((k) => !used.has(k) && similarLabel(N[i], O[k]));
        if (cands.length === 1) { src[i] = cands[0]; used.add(cands[0]); progress = true; }
      }
    }
    const open = src.map((j, i) => (j < 0 ? i : -1)).filter((i) => i >= 0);
    const free = O.map((_, k) => k).filter((k) => !used.has(k));
    if (open.length === 1 && free.length === 1) { src[open[0]] = free[0]; used.add(free[0]); }
    if (src.some((j) => j < 0)) {
      throw new Error(`the rows of the list in ${el.id} came back with each other's words, so their links would stay behind — reorder the rows in ::layout (ORDER ${el.id} ITEMS <n>, <n>, …), not by rewriting their words`);
    }
    const rows = src.map((j, i) => {
      const row = JSON.parse(JSON.stringify(oldRows[j]));
      // A rename made at this place (its words differ from what this place
      // said before) belongs to the row that now stands here.
      for (const k of ITEM_TEXT_KEYS) if (cur[i] && typeof cur[i][k] === "string" && cur[i][k] !== (oldRows[i] || {})[k]) row[k] = cur[i][k];
      return row;
    });
    el.settings[list] = rows.concat(cur.slice(n));
    const shown = rows.map((r) => String(r[sub] || ""));
    (report.menuOrder || (report.menuOrder = {}))[String(el.id)] = shown;
    report.moved = (report.moved || []).concat(shown.filter((_, i) => src[i] !== i));
    (report.reorderedLists || (report.reorderedLists = [])).push(`${el.id}.${list}`);
    return;
  }
}

// Applies a rewritten ::doc view back onto the parsed JSON. Reports unknown
// markers rather than throwing on them: a model that hallucinates one marker
// should not cost the caller the twelve edits it got right.
const sameText = (a, b) => {
  const n = (s) => String(s).replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").trim();
  return n(a) === n(b);
};
function applyDoc(doc, text) {
  const entries = collectDoc(doc);
  const known = new Map(entries.map((e) => [`${e.id}\u0000${e.key}`, e]));
  const seen = new Set();
  // changedIds: the Elementor elements whose words this edit changed, for the
  // after-deploy browser check (lib/browser/verify.js).
  const report = { updated: 0, added: 0, unchanged: 0, unknown: [], duplicated: [], changedIds: [] };
  const inserts = [];
  const origLen = new Map();   // "<id>\0<list>" -> row count before this edit
  const listsBefore = new Map(); // "<id>\0<list>" -> the list's rows before this edit
  let lastTopIndex = -1;

  MARK_RE.lastIndex = 0;
  let m;
  while ((m = MARK_RE.exec(text))) {
    const id = m[1], key = m[2], raw = m[3];
    if (id === "new") { inserts.push({ afterTopIndex: lastTopIndex, html: raw.trim() }); report.added++; continue; }
    const hit = known.get(`${id}\u0000${key}`);
    if (!hit) {
      // A new row of an existing list (see setSetting): written, not refused.
      // Only rows past the list's original end, and only text fields: an existing
      // row's unknown key is still refused, so no hidden setting can be written.
      const row = /^([A-Za-z0-9_]+)\.(\d+)\.([A-Za-z0-9_]+)$/.exec(key);
      const el = row && ITEM_TEXT_KEYS.includes(row[3]) && findById(doc.elements, id);
      const listKey = row && `${id}\u0000${row[1]}`;
      if (el && el.settings && Array.isArray(el.settings[row[1]]) && !origLen.has(listKey)) origLen.set(listKey, el.settings[row[1]].length);
      if (el && el.settings && Array.isArray(el.settings[row[1]]) && Number(row[2]) >= origLen.get(listKey)
          && !seen.has(`${id}\u0000${key}`) && setSetting(el, key, raw.trim())) {
        seen.add(`${id}\u0000${key}`);
        report.updated++;
        if (!report.changedIds.includes(id)) report.changedIds.push(id);
        continue;
      }
      report.unknown.push(`${id} ${key}`);
      continue;
    }
    if (seen.has(`${id}\u0000${key}`)) { report.duplicated.push(`${id} ${key}`); continue; }
    seen.add(`${id}\u0000${key}`);
    lastTopIndex = hit.topIndex;
    // Only trim when the stored value had no surrounding whitespace of its own:
    // a model habitually adds a newline after the marker, and that newline must
    // not become part of a heading.
    const value = hit.value.trim() === hit.value ? raw.trim() : raw;
    if (value === hit.value) { report.unchanged++; continue; }
    // A model hands text back with its own line endings and trailing spaces. A
    // block that differs only in those was not edited: keep it byte for byte,
    // or "do not touch anything else" turns into a rewritten HTML widget
    // (amaniaesthetics.com PR #2, TED 86124: \r\n -> \n in the logo marquee).
    if (sameText(value, hit.value)) { report.unchanged++; continue; }
    const el = findById(doc.elements, id);
    if (!el || !el.settings) { report.unknown.push(`${id} ${key}`); continue; }
    const rowKey = /^([A-Za-z0-9_]+)\.(\d+)\.([A-Za-z0-9_]+)$/.exec(key);
    if (rowKey && Array.isArray(el.settings[rowKey[1]]) && !listsBefore.has(`${id}\u0000${rowKey[1]}`)) {
      listsBefore.set(`${id}\u0000${rowKey[1]}`, { el, list: rowKey[1], rows: JSON.parse(JSON.stringify(el.settings[rowKey[1]])) });
    }
    if (setSetting(el, key, value)) { report.updated++; if (!report.changedIds.includes(id)) report.changedIds.push(id); }
    else report.unknown.push(`${id} ${key}`);
  }
  for (const { el, list, rows } of listsBefore.values()) rowsFollowLabels(el, list, rows, report);
  // Right to left, so an earlier insertion does not shift a later index.
  inserts.sort((a, b) => b.afterTopIndex - a.afterTopIndex);
  for (const ins of inserts) {
    if (!ins.html) { report.added--; continue; }
    const at = ins.afterTopIndex < 0 ? doc.elements.length : ins.afterTopIndex + 1;
    doc.elements.splice(at, 0, newHtmlBlock(ins.html));
  }
  return report;
}

// ---- the audit view (pre-release) -------------------------------------------
// The pre-release run does not rewrite a page the way a revision does — it reads
// one, looking for links that 404, images with no name, a phone number that is
// not clickable, a page with no CTA. Those checks were written against PHP
// templates and they all read HTML.
//
// The ::doc view is deliberately austere: markers and nothing else, because a
// model must not be tempted to edit anything it cannot save. That is wrong for
// an audit — a button widget's destination and an image widget's src are exactly
// what the checks are looking for, and neither is a marker.
//
// So ::audit renders the same markers INSIDE inert structural HTML. Writing goes
// through the same applyDoc, which discards everything outside a marker pair, so
// the extra tags are visible to a check and invisible to a save. A page built
// entirely from `html` widgets — which is every page the Design Engine emits —
// renders identically in both views.
const attr = (v) => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Where a widget keeps the thing it points at. Elementor stores a link either as
// a bare string or as {url, is_external, nofollow}, under a handful of names.
const LINK_KEYS = ["link", "button_link", "website_link", "url", "link_to", "cta_link"];
function blockLink(settings) {
  for (const k of LINK_KEYS) {
    const v = settings[k];
    if (typeof v === "string" && /^(https?:|\/|tel:|mailto:|#)/i.test(v.trim())) return v.trim();
    if (v && typeof v === "object" && typeof v.url === "string" && v.url.trim()) return v.url.trim();
  }
  return "";
}
const IMAGE_KEYS = ["image", "background_image", "photo", "logo", "site_logo", "before_image", "after_image"];
function blockImage(settings) {
  for (const k of IMAGE_KEYS) {
    const v = settings[k];
    if (v && typeof v === "object" && typeof v.url === "string" && v.url.trim()) {
      return { src: v.url.trim(), alt: typeof v.alt === "string" ? v.alt : "" };
    }
  }
  return null;
}
function renderAudit(blocks) {
  const out = [];
  for (const b of blocks) {
    const inner = b.entries.map((e) => OPEN(b.id, e.key) + e.value + CLOSE(b.id)).join("\n");
    const img = blockImage(b.settings);
    if (img) out.push(`<img src="${attr(img.src)}" alt="${attr(img.alt)}">`);
    if (!inner) continue;
    // An html widget already IS page markup — wrapping it would only give every
    // check a div that is not on the real page.
    if (b.widgetType === "html") { out.push(inner); continue; }
    const href = blockLink(b.settings);
    if (href) { out.push(`<a href="${attr(href)}">${inner}</a>`); continue; }
    const tag = /heading|title/.test(b.widgetType) ? "h2" : "div";
    out.push(`<${tag}>${inner}</${tag}>`);
  }
  return out.join("\n\n") + "\n";
}

// ---- virtual path plumbing ---------------------------------------------------
function isVirtual(rel) { return String(rel).includes(SEP); }
function splitVirtual(rel) {
  const at = String(rel).indexOf(SEP);
  return at < 0 ? { file: String(rel), sel: "" } : { file: String(rel).slice(0, at), sel: String(rel).slice(at + SEP.length) };
}
function readJson(abs) { return JSON.parse(fs.readFileSync(abs, "utf8")); }
// The fleet's own files are 4-space indented, and its exporter writes them with
// NO trailing newline. Writing them back any other way turns a one-word copy fix
// into a diff that also touches the last line of the file — so the file's own
// convention is read off disk rather than assumed.
//
// The same goes for non-ASCII. The exporter is PHP's json_encode, which writes
// ® as ®, ™ as ™, a non-breaking space as   and an emoji as a
// surrogate pair. JSON.stringify writes all of them as raw characters, so
// changing one heading re-encoded every ® and ™ on the page: the same text,
// but a diff full of paragraphs nobody asked to change, and a larger revert
// that is more likely to collide with the next edit. So the file's escaping
// is matched too. A file that already holds raw non-ASCII keeps it raw.
function toPhpAscii(json) {
  // Only string contents can hold non-ASCII in JSON.stringify output, so a
  // blanket replace is safe. It works on UTF-16 code units, which turns an
  // emoji into the same 💛 pair PHP writes.
  return json.replace(/[\u0080-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}
// The indent the file already uses. The exporter writes 4 spaces, but a file
// a script rewrote can be 2 (NUVO's home page was), and writing it back at 4
// turned a one-heading change into a 1,459-line diff (PR #226). A file on one
// line stays on one line.
function indentOf(text) {
  if (!/\n/.test(String(text).trim())) return 0;
  const m = String(text).match(/\n([ \t]+)["{[\]}]/);
  if (!m) return 4;
  return m[1].includes("\t") ? "\t" : m[1].length;
}
function stringifyLike(abs, obj) {
  let before = null;
  try { before = fs.readFileSync(abs, "utf8"); } catch (_) { /* new file */ }
  const tail = before === null || /\n$/.test(before) ? "\n" : "";
  const raw = before !== null && /[^\x00-\x7f]/.test(before);
  const out = JSON.stringify(obj, null, before === null ? 4 : indentOf(before));
  const text = (raw ? out : toPhpAscii(out)) + tail;
  // Line endings too: a file checked out on Windows is CRLF, and writing it
  // back as LF would mark every line of it changed.
  return before !== null && before.includes("\r\n") ? text.split("\n").join("\r\n") : text;
}
function writeJson(abs, obj) {
  fs.writeFileSync(abs, stringifyLike(abs, obj));
}

// Which selectors a given real file offers.
function selectorsFor(rel) {
  const base = path.basename(rel);
  if (base === "elementor.json") return ["doc", "css"];
  if (base === "resource.json") return ["title", "content"];
  if (base === "seo.json") return ["seo"];
  if (base === "site.json") return ["blogname", "blogdescription"];
  if (base === "menus.json") return ["doc"];
  return [];
}

function readVirtual(root, rel) {
  const s = splitVirtual(rel);
  const abs = path.join(root, s.file);
  if (!fs.existsSync(abs)) return null;
  if (!s.sel) return fs.readFileSync(abs, "utf8");
  const base = path.basename(s.file);
  const j = readJson(abs);
  if (base === "elementor.json") {
    if (s.sel === "css") return String((j.document_settings || {}).custom_css || "");
    if (s.sel === "style") return STYLE.renderStyle(j, s.file, menuLabels(root), kitSettings(root));
    if (LAYOUT.parseSelector(s.sel)) return LAYOUT.renderLayout(root, rel, s.sel);
    if (s.sel === "links") return LINKS.renderLinks(root, s.file);
    if (IMAGES.parseSelector(s.sel)) return IMAGES.renderImages(root, rel, s.sel);
    if (s.sel === "audit") {
      const blocks = collectBlocks(j).filter((b) => b.entries.length || blockImage(b.settings) || blockLink(b.settings));
      return blocks.length ? renderAudit(blocks) : "";
    }
    const entries = collectDoc(j);
    if (!entries.length) return "";
    // A Page Title widget has no words of its own: it prints the page's
    // WordPress title. Said here, outside any marker, so the planner changes
    // resource.json::title instead of looking for the heading in this file.
    const titled = /"widgetType"\s*:\s*"theme-(?:page|post)-title"/.test(JSON.stringify(j.elements || []));
    const note = titled ? `<!-- This page's big title is a Page Title widget: it shows the page's WordPress title, which is not in this file. To change that heading, change ${path.dirname(s.file).replace(/\\/g, "/")}/resource.json::title. -->\n\n` : "";
    return note ? renderDoc(s.file, entries).replace(/-->\n/, `-->\n${note}`) : renderDoc(s.file, entries);
  }
  if (base === "resource.json") return String(j[s.sel === "title" ? "title" : "content"] || "");
  if (base === "seo.json") {
    const f = j.fields || {};
    // The SEO title and meta description are always offered, empty or not:
    // "add a meta description" has nowhere to go otherwise. Robots, canonical
    // and redirects are not shown and not written (the guardrails' rule).
    const rows = Object.entries(f).filter((kv) => typeof kv[1] === "string" && kv[1].trim() && !SEO_LOCKED.test(kv[0]));
    for (const k of ["rank_math_title", "rank_math_description"]) if (!rows.some((kv) => kv[0] === k)) rows.push([k, ""]);
    return `<!-- G99 EDITABLE VIEW of ${s.file} — SEO fields (rank_math_title = the page's SEO title, rank_math_description = its meta description). Keep every marker; edit only the text inside. -->\n\n`
      + rows.map((kv) => OPEN("seo", kv[0]) + kv[1] + CLOSE("seo")).join("\n\n") + "\n";
  }
  // The whole site's links hang off site.json, the one file every GitOps tree has.
  if (base === "site.json" && s.sel === "links") return LINKS.renderSiteLinks(root);
  if (base === "site.json") return String(j[s.sel] || "");
  if (base === "menus.json") return menuView(j, s.file);
  return null;
}

function writeVirtual(root, rel, content) {
  const s = splitVirtual(rel);
  const abs = path.join(root, s.file);
  if (!s.sel) {
    // A real file. JSON must still parse afterwards or the deployment rejects
    // the whole tree — refusing here costs one edit, not a site.
    if (/\.json$/i.test(s.file)) {
      try { JSON.parse(content); } catch (e) { throw new Error(`${s.file}: AI produced invalid JSON (${e.message})`); }
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
    return { updated: 1 };
  }
  if (!fs.existsSync(abs)) throw new Error(`${s.file} does not exist in this repository`);
  const base = path.basename(s.file);
  const j = readJson(abs);
  let report = { updated: 0 };
  if (base === "elementor.json") {
    if (s.sel === "css") {
      j.document_settings = j.document_settings || {};
      const was = String(j.document_settings.custom_css || "");
      j.document_settings.custom_css = content;
      // The elements the new rules aim at (".elementor-element-<id>"), for the
      // after-deploy browser check: a phone-only style change is usually a rule here.
      const oldLines = new Set(was.split(/\r?\n/).map((l) => l.trim()));
      const added = String(content).split(/\r?\n/).filter((l) => !oldLines.has(l.trim())).join("\n");
      const changedIds = [...new Set([...added.matchAll(/\.elementor-element-([a-z0-9]{5,10})\b/gi)].map((m) => m[1]))];
      report = { updated: 1, changedIds };
    } else if (s.sel === "style") {
      report = STYLE.applyStyle(j, content, s.file, kitSettings(root));
    } else if (s.sel === "links") {
      report = LINKS.applyLinks(j, content, s.file);
    } else if (IMAGES.parseSelector(s.sel)) {
      report = IMAGES.applyImages(j, content, root, s.file);
    } else if (LAYOUT.parseSelector(s.sel)) {
      report = LAYOUT.applyLayout(j, content, root, s.file);
    } else {                                        // ::doc and ::audit both fold back through applyDoc
      report = applyDoc(j, content);
      if (!report.updated && !report.added) {
        throw new Error(`${s.file}: nothing changed — every G99 marker came back identical`);
      }
    }
  } else if (base === "resource.json") {
    j[s.sel === "title" ? "title" : "content"] = s.sel === "title" ? content.trim() : content;
    report = { updated: 1 };
  } else if (base === "seo.json") {
    j.fields = j.fields || {};
    MARK_RE.lastIndex = 0;
    let m, n = 0;
    while ((m = MARK_RE.exec(content))) {
      if (m[1] !== "seo") continue;
      if (SEO_LOCKED.test(m[2])) throw new Error(`${s.file}: "${m[2]}" is not changed by the tool - robots, canonical and redirects are a person's`);
      const was = typeof j.fields[m[2]] === "string" ? j.fields[m[2]] : "";
      if (was === m[3].trim()) continue;
      j.fields[m[2]] = m[3].trim(); n++;
    }
    if (!n) throw new Error(`${s.file}: nothing changed — every SEO field came back as it was`);
    report = { updated: n };
  } else if (base === "site.json" && s.sel === "links") {
    // Writes every page it changes itself; site.json is untouched.
    return LINKS.applySiteLinks(root, content, writeJson);
  } else if (base === "site.json") {
    j[s.sel] = content.trim();
    report = { updated: 1 };
  } else if (base === "menus.json") {
    report = applyMenu(j, content, s.file);
  } else {
    throw new Error(`${s.file}: not an editable resource`);
  }
  writeJson(abs, j);
  return report;
}

// ---- menus -------------------------------------------------------------------
// The site's menus used to be offered as labels only, so "remove Blog from the
// menu" or "point the store link somewhere else" had nothing to act on. The
// g99-control plugin rebuilds every menu from resources/menus.json on deploy —
// it deletes the menu's items and re-creates them in menu_order, parents first
// (MenuConfig::apply) — so an item removed here is removed on the site, and an
// item added here is created there.
const REMOVE = "[[REMOVE]]";
function menuView(j, file) {
  const blocks = [];
  for (const menu of j.menus || []) {
    const items = (menu.items || []).slice().sort((a, b) => (Number(a.menu_order) || 0) - (Number(b.menu_order) || 0));
    const byId = new Map(items.map((i) => [i.source_id, i]));
    const lines = [`MENU "${menu.name || menu.slug}" (slug: ${menu.slug})`];
    for (const it of items) {
      if (typeof it.title !== "string") continue;
      const id = `${menu.slug}-${it.source_id}`;
      const parent = byId.get(it.parent_source_id);
      lines.push((parent ? `  (under "${parent.title}") ` : "") + OPEN(id, "title") + it.title + CLOSE(id) + "  link: " + OPEN(id, "url") + (it.url || "") + CLOSE(id)
        + "  opens in: " + OPEN(id, "tab") + (it.target === "_blank" ? "new tab" : "same tab") + CLOSE(id));
    }
    if (lines.length > 1) blocks.push(lines.join("\n"));
  }
  if (!blocks.length) return "";
  return [
    `<!-- G99 EDITABLE VIEW of ${file} — every menu on the site, top to bottom.`,
    `     Only what is inside a G99 marker is saved; everything else here is a note.`,
    `     - Rename an item: change the text inside its title marker.`,
    `     - Relink an item: change the text inside its url marker. Use {{SITE_URL}}/path/ for a page on this site, or a full https:// URL for another site.`,
    `     - Open an item in a new tab (or the same tab): change the text inside its tab marker to "new tab" (or "same tab").`,
    `     - Remove an item: replace its title with ${REMOVE}. Items that were under it move up one level.`,
    `     - Move an item: move its whole line to where it should be. The order of the lines IS the menu's order, so the first`,
    `       line of a menu is its first item. An item stays under the item it was under; only its place among its neighbours changes.`,
    `     - Add an item: insert this block, with the menu's slug in both markers:`,
    `       &lt;!--G99 new-SLUG item--&gt;{"title":"Blog","url":"{{SITE_URL}}/blog/","parent":"label of the item it goes under, or empty","after":"label of the item it comes after, or empty","before":"label of the item it comes before, or empty"}&lt;!--/G99 new-SLUG--&gt;`,
    `     - Never change a marker's id or key.`,
    `-->`,
    "",
    blocks.join("\n\n"),
    "",
  ].join("\n");
}

// Each menu's top-level labels, so a menu widget in the ::style view says what it shows.
// The active kit's document_settings — the site's global colours and text
// styles — so ::style can show what a global is and copy a text style onto an
// element. {} when the site has no active kit.
function kitSettings(root) {
  try {
    const tdir = path.join(root, "resources", "templates");
    for (const d of fs.readdirSync(tdir)) {
      let r;
      try { r = readJson(path.join(tdir, d, "resource.json")); } catch (_) { continue; }
      if (!r || r.elementor_template_type !== "kit" || !r.is_active_kit) continue;
      return (readJson(path.join(tdir, d, "elementor.json")).document_settings) || {};
    }
  } catch (_) { /* no templates */ }
  return {};
}

function menuLabels(root) {
  try {
    const j = readJson(path.join(root, "resources", "menus.json"));
    const out = {};
    for (const menu of j.menus || []) {
      const items = (menu.items || []).slice().sort((a, b) => (Number(a.menu_order) || 0) - (Number(b.menu_order) || 0));
      out[menu.slug] = items.filter((x) => !x.parent_source_id).map((x) => x.title);
    }
    return out;
  } catch (_) { return {}; }
}

function applyMenu(j, content, file) {
  const menus = j.menus || [];
  const byKey = new Map();
  for (const menu of menus) for (const it of menu.items || []) byKey.set(`${menu.slug}-${it.source_id}`, { menu, it });
  let seen = 0, changed = 0;
  const removed = [], adds = [];
  // The order the lines came back in, per menu: a line moved in the view is an
  // item moved in the menu (the plugin rebuilds the menu in menu_order).
  const cameBack = new Map();
  MARK_RE.lastIndex = 0;
  let m;
  while ((m = MARK_RE.exec(content))) {
    const [, id, key, raw] = m;
    if (key === "item" && id.startsWith("new-")) { adds.push({ slug: id.slice(4), raw }); continue; }
    const hit = byKey.get(id);
    if (!hit) continue;
    seen++;
    if (key === "title") {
      const list = cameBack.get(hit.menu) || cameBack.set(hit.menu, []).get(hit.menu);
      if (!list.includes(hit.it)) list.push(hit.it);
    }
    const v = raw.trim();
    if (key === "title") {
      if (v === REMOVE) { removed.push(hit); changed++; }
      else if (v && v !== hit.it.title) {
        // A label is words. Its look is set once on the menu widget, so markup
        // added to one label ("<span style=font-size:20px>", TED 86154) is a
        // style change faked in the words - refused, never written.
        const tags = (x) => (String(x).match(/<[^>]*>/g) || []).map((t) => t.toLowerCase().replace(/s+/g, " ")).sort().join("");
        if (tags(v) !== tags(hit.it.title)) throw new Error(`${file}: "${v.replace(/<[^>]*>/g, "").trim() || hit.it.title}" — a menu label is words only; how a menu item looks is set on the menu widget, not in its label`);
        hit.it.title = v; changed++;
      }
    } else if (key === "url") {
      const url = v.startsWith("/") ? "{{SITE_URL}}" + v : v;
      if (url && url !== (hit.it.url || "")) {
        // A page-type item takes its link from the page it points at, whatever
        // its url says, so a new destination makes it a custom link.
        Object.assign(hit.it, { url, type: "custom", object: "custom", object_git_id: "", object_slug: "" });
        changed++;
      }
    } else if (key === "tab") {
      // "Make the Shop link open in a new tab" (test bank, 4 Nov): the view had
      // no way to say it, so the editor went to the site links and found nothing.
      const target = /\bnew\b/i.test(v) ? "_blank" : /\bsame\b/i.test(v) ? "" : null;
      if (target !== null && target !== String(hit.it.target || "")) { hit.it.target = target; changed++; }
    }
  }
  for (const { menu, it } of removed) {
    menu.items = (menu.items || []).filter((x) => x !== it);
    for (const child of menu.items) if (child.parent_source_id === it.source_id) child.parent_source_id = it.parent_source_id || 0;
  }
  // Moves. Lines that did not come back keep their slots; the ones that did
  // fill the remaining slots in the order they came back.
  const moved = [];
  const movedMenus = new Set();
  for (const [menu, back] of cameBack) {
    const items = (menu.items || []).slice().sort((x, y) => (Number(x.menu_order) || 0) - (Number(y.menu_order) || 0));
    const backSet = new Set(back.filter((x) => items.includes(x)));
    const queue = back.filter((x) => backSet.has(x));
    const next = items.map((x) => (backSet.has(x) ? queue.shift() : x));
    if (next.every((x, i) => x === items[i])) continue;
    movedMenus.add(menu.slug);
    // Which items moved: the ones outside the longest run still in their old
    // order. Moving one item shifts its neighbours, and they did not move.
    const old = next.map((x) => items.indexOf(x));
    const keep = longestIncreasing(old);
    next.forEach((x, i) => { if (!keep.has(i)) moved.push(x.title); });
    next.forEach((x, i) => { x.menu_order = i + 1; });
    menu.items = next;
    changed++;
  }
  for (const a of adds) {
    const menu = menus.find((x) => x.slug === a.slug) || (menus.length === 1 ? menus[0] : null);
    if (!menu) throw new Error(`${file}: there is no menu "${a.slug}" to add an item to`);
    let spec;
    try { spec = JSON.parse(a.raw.trim()); } catch (e) { throw new Error(`${file}: a new menu item is not valid JSON`); }
    const title = String(spec.title || "").trim();
    let url = String(spec.url || "").trim();
    if (url.startsWith("/")) url = "{{SITE_URL}}" + url;
    if (!title || !url) throw new Error(`${file}: a new menu item needs a title and a url`);
    const items = (menu.items || (menu.items = [])).slice().sort((x, y) => (Number(x.menu_order) || 0) - (Number(y.menu_order) || 0));
    const find = (label) => (String(label || "").trim() ? items.find((x) => String(x.title).trim().toLowerCase() === String(label).trim().toLowerCase()) : null);
    const parent = find(spec.parent);
    if (String(spec.parent || "").trim() && !parent) throw new Error(`${file}: there is no menu item "${spec.parent}" to put "${title}" under`);
    // The end of an item's family: the item, then everything nested under it.
    const familyEnd = (it) => {
      const fam = new Set([it.source_id]);
      let i = items.indexOf(it) + 1;
      while (i < items.length && fam.has(items[i].parent_source_id)) { fam.add(items[i].source_id); i++; }
      return i;
    };
    const after = find(spec.after);
    const before = !after ? find(spec.before) : null;
    if (String(spec.before || "").trim() && !after && !before) throw new Error(`${file}: there is no menu item "${spec.before}" to put "${title}" before`);
    const at = after ? familyEnd(after) : before ? items.indexOf(before) : parent ? familyEnd(parent) : items.length;
    const sourceId = Math.max(0, ...menus.flatMap((mm) => (mm.items || []).map((x) => Number(x.source_id) || 0))) + 1;
    items.splice(at, 0, {
      source_id: sourceId, parent_source_id: parent ? parent.source_id : 0, menu_order: 0,
      title, url, type: "custom", object: "custom", object_git_id: "", object_slug: "",
      target: "", attr_title: "", description: "", classes: [], xfn: "", elementskit_settings: null,
    });
    items.forEach((x, i) => { x.menu_order = i + 1; });
    menu.items = items;
    changed++;
  }
  if (!seen && !adds.length) throw new Error(`${file}: no menu items came back`);
  if (!changed) throw new Error(`${file}: nothing changed — every menu item came back as it was`);
  // The top level of each menu as it now reads, for the after-deploy check of a move.
  const order = {};
  for (const menu of menus) {
    if (!movedMenus.has(menu.slug)) continue;
    order[menu.slug] = (menu.items || []).slice().sort((x, y) => (Number(x.menu_order) || 0) - (Number(y.menu_order) || 0))
      .filter((x) => !x.parent_source_id).map((x) => x.title);
  }
  return { updated: changed, removed: removed.length, added: adds.length, moved, menuOrder: moved.length ? order : null };
}

// Indexes (into `seq`) of one longest strictly increasing run.
function longestIncreasing(seq) {
  const tails = [], prev = new Array(seq.length).fill(-1);
  seq.forEach((v, i) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (seq[tails[mid]] < v) lo = mid + 1; else hi = mid; }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  });
  const keep = new Set();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) keep.add(i);
  return keep;
}

function existsVirtual(root, rel) {
  return fs.existsSync(path.join(root, splitVirtual(rel).file));
}

// The pre-release fixers are handed an absolute path they built themselves with
// path.join(themeAbs, page.file) and know nothing about roots. Splitting the
// selector off the end and treating the file's own directory as the root lets
// those fixers read and write a virtual path with no idea that they are.
function isVirtualAbs(abs) { return String(abs).includes(SEP); }
function readVirtualAbs(abs) {
  const s = splitVirtual(abs);
  return readVirtual(path.dirname(s.file), path.basename(s.file) + (s.sel ? SEP + s.sel : ""));
}
function writeVirtualAbs(abs, content) {
  const s = splitVirtual(abs);
  return writeVirtual(path.dirname(s.file), path.basename(s.file) + (s.sel ? SEP + s.sel : ""), content);
}
// What a virtual path is really a change to, for the diff, the changed-file list
// and the report — "…/elementor.json", not "…/elementor.json::audit".
function realPath(rel) { return splitVirtual(rel).file; }

// ---- discovery ---------------------------------------------------------------
function isGitopsRoot(root) {
  return fs.existsSync(path.join(root, "resources", "site.json"));
}

// Distinctive words from the request, used to pull the right resources into the
// bounded source budget. A site can hold hundreds of posts and products; the
// planner must not be handed all of them, and the ones it needs are almost
// always the ones the sender named.
function promptTerms(prompt) {
  const stop = ["page", "text", "with", "that", "this", "from", "please", "change", "update",
    "make", "into", "their", "there", "should", "website", "site", "section", "button", "instead"];
  return String(prompt || "").toLowerCase().split(/[^a-z0-9]+/)
    .filter((w) => w.length > 3 && !stop.includes(w));
}

// Order matters: pages and templates are what a revision almost always means, so
// they get the byte budget first. Everything else is pulled in only when the
// request names it.
const TIERS = [
  { dir: "pages", always: true }, { dir: "templates", always: true },
  { dir: "astra-portfolios", always: false }, { dir: "posts", always: false }, { dir: "products", always: false },
];

function expandResources(root, opts) {
  const O = opts || {};
  const maxBytes = O.maxBytes || 500000;
  const res = path.join(root, "resources");
  const manifest = [], source = [];
  let used = 0;
  const terms = promptTerms(O.prompt);
  const add = (rel) => {
    let content;
    try { content = readVirtual(root, rel); }
    catch (e) { return; }                                   // malformed resource: it simply offers nothing
    if (content === null || !String(content).trim()) return;
    manifest.push({ path: rel, bytes: Buffer.byteLength(content) });
    if (used + content.length > maxBytes) return;           // listed, not read
    used += content.length;
    source.push({ rel, content });
  };

  // A page the request names by its path ("/laser-hair-removal/") is read before
  // anything else. Alphabetical order used to spend the budget on ~40 clone pages
  // (b1-*, d3-*, dsk-*) first, so on NUVO the one page asked about was "listed, not
  // read": the planner could not edit it and a text swap went to /botox-and-dysport.
  const pathSlugs = new Set((String(O.prompt || "").toLowerCase().match(/\/[a-z0-9-]+(?=\/|\b)/g) || []).map((s) => s.slice(1)));
  const seen = new Set();
  const addDir = (tdir, slug) => {
    const abs = path.join(res, tdir, slug);
    if (seen.has(abs) || !fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return;
    seen.add(abs);
    for (const f of fs.readdirSync(abs)) {
      for (const sel of selectorsFor(f)) add(`resources/${tdir}/${slug}/${f}${SEP}${sel}`);
    }
  };
  for (const t of TIERS) for (const slug of pathSlugs) addDir(t.dir, slug);
  for (const t of TIERS) {
    const dir = path.join(res, t.dir);
    if (!fs.existsSync(dir)) continue;
    for (const slug of fs.readdirSync(dir)) {
      // A resource the request names by slug is always read, whatever its tier.
      const named = terms.some((w) => slug.includes(w));
      if (!t.always && !named) continue;
      addDir(t.dir, slug);
    }
  }
  for (const pair of [["site.json", ["blogname", "blogdescription"]], ["menus.json", ["doc"]]]) {
    if (fs.existsSync(path.join(res, pair[0]))) for (const sel of pair[1]) add(`resources/${pair[0]}${SEP}${sel}`);
  }
  if (fs.existsSync(path.join(res, "custom-css.css"))) add("resources/custom-css.css");
  return { manifest, source };
}

module.exports = {
  SEP, isGitopsRoot, expandResources, isVirtual, splitVirtual,
  readVirtual, writeVirtual, existsVirtual, selectorsFor,
  isVirtualAbs, readVirtualAbs, writeVirtualAbs, realPath,
  writeJson, stringifyLike, toPhpAscii, indentOf,
  // The feedback resolver needs to find one element by its Elementor id and
  // read/replace that node's own settings, which is a narrower thing than the
  // ::doc text view — it must not rewrite the whole page to change one section.
  findById, setSetting, readJson, writeJson,
  // exported for tests
  collectDoc, collectBlocks, applyDoc, renderDoc, renderAudit,
};
