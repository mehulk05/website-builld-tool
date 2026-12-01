// The ::layout view — a page's STRUCTURE, and commands to change it.
//
// ::doc lets a model change words; nothing let it change where things are. Yet
// a fifth of real revision requests are about structure: "move Benefits under
// How It Works", "remove the Meet Our Team section", "use the same design as the
// West Des Moines page", "add this button to the other location's page too".
//
// Structure is not edited by rewriting it. A model handed a tree to rewrite will
// drop a branch when it runs short of output, and a dropped branch is a deleted
// section. So the view is an outline to READ, and the change is a short list of
// commands the model writes under it:
//
//   MOVE <id> BEFORE|AFTER <id>          MOVE <id> INTO <container> [FIRST|LAST]
//   REMOVE <id>                          DUPLICATE <id> [BEFORE|AFTER <id> | INTO <container> FIRST|LAST]
//   COPY <slug>:<id> BEFORE|AFTER <id>   COPY <slug>:<id> INTO <container> [FIRST|LAST]
//   REPLACE <id> WITH [<slug>:]<id>      HIDE|SHOW <id> ON desktop,tablet,mobile
//
// Every command is checked before any is applied, and one bad command refuses
// the lot: half of a reorder is a page nobody asked for.
//
// A virtual path is "<page>/elementor.json::layout", or "::layout@a,b" to also
// list pages a and b as places a section may be copied FROM (their outline is
// shown for reference; they are never written).
"use strict";
const fs = require("fs");
const path = require("path");

const DOC_DIRS = ["pages", "astra-portfolios", "templates", "posts", "products"];
let SHARED_INDEX = null;   // set per render: template id -> { title, pages }
const DEVICES = ["desktop", "tablet", "mobile"];
const VERBS = ["MOVE", "REMOVE", "DUPLICATE", "COPY", "REPLACE", "HIDE", "SHOW", "ORDER"];

function parseSelector(sel) {
  const m = String(sel || "").match(/^layout(?:@([a-z0-9,_-]+))?$/i);
  if (!m) return null;
  return { refs: m[1] ? m[1].split(",").filter(Boolean) : [] };
}

// The elementor.json of another resource, by slug, whichever tier it is in.
function docFileFor(root, slug) {
  for (const d of DOC_DIRS) {
    const f = path.join(root, "resources", d, slug, "elementor.json");
    if (fs.existsSync(f)) return f;
  }
  return null;
}

// ---- the outline --------------------------------------------------------------
const strip = (s) => String(s == null ? "" : s).replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ")
  .replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

function widgetLabel(el) {
  const s = el.settings || {};
  const t = el.widgetType || "widget";
  const text = strip(s.title || s.title_text || s.editor || s.text || s.button_text || s.html || s.description_text || "");
  if (t === "image" && s.image && s.image.url) return `image ${path.basename(String(s.image.url))}`;
  if (t === "template") {
    const hit = SHARED_INDEX && SHARED_INDEX.byId.get(String(s.template_id));
    return hit ? `shared block "${hit.title}" (on ${SHARED_INDEX.usage.get(hit.id) || 0} pages — edit its own file, not here)` : `template ${s.template_id || ""}`.trim();
  }
  const rows = Object.values(s).find((v) => Array.isArray(v) && v.length && typeof v[0] === "object");
  const extra = rows && !text ? ` (${rows.length} items: ${clip(rows.map((r) => strip(r.text || r.title || r.item_title || r.tab_title || "")).filter(Boolean).join(" / "), 60)})` : "";
  return `${t}${text ? ` "${clip(text, 60)}"` : ""}${extra}`;
}
// A container is named by the first words inside it, which is what a sender
// calls a section: "the Benefits section".
function firstText(el) {
  for (const c of el.elements || []) {
    if (c.elType === "widget") {
      const s = c.settings || {};
      const t = strip(s.title || s.title_text || s.editor || s.text || s.html || "");
      if (t) return t;
    } else {
      const t = firstText(c);
      if (t) return t;
    }
  }
  return "";
}
function hiddenOn(el) {
  const s = el.settings || {};
  return DEVICES.filter((d) => s[`hide_${d}`] === `hidden-${d}`);
}
function outline(elements, maxDepth = 99) {
  const lines = [];
  const walk = (el, depth) => {
    if (!el || typeof el !== "object") return;
    const pad = "  ".repeat(depth);
    const hid = hiddenOn(el);
    const flag = hid.length ? `  [hidden on ${hid.join(", ")}]` : "";
    if (el.elType === "widget") {
      lines.push(`${pad}[${el.id}] ${widgetLabel(el)}${flag}`);
      // A carousel's slides (an accordion's, a tab set's items) are its own
      // children: unlisted, "remove Dr. Collins" saw "nested-carousel (12 items: )"
      // and could not name his slide (test bank, prodteam, 6 Nov).
      if (pairedKey(el)) (el.elements || []).forEach((c, i) => {
        const name = firstText(c);
        lines.push(`${pad}  [${c.id}] item ${i + 1}${name ? ` "${clip(name, 50)}"` : ""}`);
      });
      // A plain list's rows (an icon list, social icons): numbered, with where
      // each goes, so a reorder or a removal can name them (ORDER / REMOVE ITEM).
      const lk = listKey(el);
      const rows = lk ? el.settings[lk] : [];
      if (lk && rows.length <= 40 && rows.some((r) => rowLabel(r))) rows.forEach((r, i) => {
        const to = rowLink(r);
        lines.push(`${pad}  item ${i + 1} "${clip(rowLabel(r), 50)}"${to ? ` -> ${clip(to, 60)}` : ""}`);
      });
    } else {
      const kids = (el.elements || []).length;
      const name = firstText(el);
      lines.push(`${pad}[${el.id}] ${depth === 0 ? "SECTION" : el.elType || "container"}${name ? ` "${clip(name, 50)}"` : ""} (${kids} inside)${flag}`);
      if (depth < maxDepth) for (const c of el.elements || []) walk(c, depth + 1);
    }
  };
  for (const el of elements || []) walk(el, 0);
  return lines.join("\n");
}

function header(rel, refs) {
  return [
    `<!-- G99 LAYOUT VIEW of ${rel}`,
    "",
    "     The page's structure, top to bottom. Each line is one element: [id] what it is.",
    "     Indentation is nesting. A top-level SECTION is what a person calls a section.",
    "",
    "     You do not edit the outline. To change the structure, return this view with",
    "     commands added at the very end, one per line, using ids from the outline:",
    "",
    "       MOVE <id> BEFORE <id>        MOVE <id> AFTER <id>        MOVE <id> INTO <id> FIRST|LAST",
    "       REMOVE <id> CONTAINING \"<words inside it>\" NOT \"<neighbouring heading>; <another>\"",
    "       REMOVE <accordion/tabs/carousel id> ITEM <n> CONTAINING \"<its words>\"   (one FAQ/tab/slide: its title AND content)",
    "       REMOVE <list id> ITEM <n> CONTAINING \"<its words>\"   (one row of an icon list / social icons, with its link)",
    "       ORDER <list id> ITEMS <n>, <n>, ...   (a list's rows in a new order, numbered as the outline shows them;",
    "                                    every row not removed is named once. Each row moves WITH its link and icon —",
    "                                    never reorder a list by rewriting its words in ::doc, the links would stay behind)",
    "                                    (both checked: CONTAINING proves it is the right element, NOT that it",
    "                                    is not one level too high — e.g. a whole team instead of one card)",
    "       DUPLICATE <id>               (the copy goes right after it; or add BEFORE|AFTER <id> / INTO <id> FIRST|LAST)",
    "       DUPLICATE <button id> [BEFORE|AFTER <id>] TEXT \"<words>\" LINK <url>   (a NEW BUTTON, styled like that one)",
    refs.length ? "       COPY <page>:<id> BEFORE|AFTER <id>      COPY <page>:<id> INTO <id> FIRST|LAST" : null,
    refs.length ? "       COPY <page>:<id> AT END                 (the end of the page - the only place on a page with no sections yet)" : null,
    refs.length ? "       REPLACE <id> WITH <page>:<id>           (swap a section for the other page's version — ITS WORDS TOO)" : null,
    refs.length ? "       REPLACE <id> WITH <page>:<id> KEEP TEXT (the other page's design, THIS page's words. Use it for" : null,
    refs.length ? "                                               \"same design as\" requests; refused if the pieces differ)" : null,
    "       HIDE <id> ON mobile          SHOW <id> ON mobile         (devices: desktop, tablet, mobile, comma-separated)",
    "",
    "     Write only the commands the request needs, keywords in capitals. Everything except",
    "     the command lines is ignored, so the outline cannot be damaged. Text is NOT changed here.",
    "-->",
    "",
  ].filter((l) => l !== null).join("\n");
}

function renderLayout(root, rel, sel) {
  const s = parseSelector(sel);
  const file = rel.split("::")[0];
  const j = JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
  try { SHARED_INDEX = require("./gitops-templates").index(root); } catch (e) { SHARED_INDEX = null; }
  const out = [header(file, s.refs), outline(j.elements)];
  for (const slug of s.refs) {
    const f = docFileFor(root, slug);
    if (!f) continue;
    const other = JSON.parse(fs.readFileSync(f, "utf8"));
    out.push("", `<!-- REFERENCE — page "${slug}", for COPY and REPLACE only (write it as ${slug}:<id>). This page is not changed.`,
      outline(other.elements, 2).replace(/--/g, "- -"), "-->");
  }
  out.push("", "COMMANDS:", "");
  return out.join("\n");
}

// ---- the commands -------------------------------------------------------------
function parseCommands(text) {
  const body = String(text || "").replace(/<!--[\s\S]*?-->/g, "");
  const cmds = [], bad = [];
  for (const raw of body.split(/\r?\n/)) {
    // Ids may come back as the outline prints them, "[32b4376]" (Kimi, new-page
    // trial 2026-10-12: a right DUPLICATE/REMOVE refused for its brackets).
    const line = raw.trim().replace(/^[-*]\s+/, "").replace(/`/g, "").replace(/\[([A-Za-z0-9]+)\]/g, "$1");
    const verb = (line.match(/^([A-Z]+)\b/) || [])[1];
    if (!verb || !VERBS.includes(verb)) continue;
    // AT END: the end of the page - the only place a section can go on a page
    // that has none yet (a new page is built by copying sections into it).
    const id = "([A-Za-z0-9]+)", ref = "(?:([a-z0-9_-]+):)?([A-Za-z0-9]+)", where = "(?:\\s+(BEFORE|AFTER)\\s+([A-Za-z0-9]+)|\\s+INTO\\s+([A-Za-z0-9]+)(?:\\s+(FIRST|LAST))?|\\s+AT\\s+(END))";
    let m;
    const pos = (m, i) => (m[i] ? { rel: m[i], target: m[i + 1] } : m[i + 2] ? { rel: m[i + 3] === "FIRST" ? "FIRST" : "LAST", target: m[i + 2], into: true } : m[i + 4] ? { end: true } : null);
    if ((m = line.match(new RegExp(`^MOVE\\s+${id}${where}\\s*$`)))) cmds.push({ op: "MOVE", id: m[1], at: pos(m, 2), line });
    // "ORDER <list> ITEMS 7, 2, 4": a list's rows in a new order, each row whole.
    else if ((m = line.match(new RegExp(`^ORDER\\s+${id}\\s+ITEMS?\\s+(\\d+(?:\\s*,\\s*\\d+)*)\\s*$`)))) {
      cmds.push({ op: "ORDER", id: m[1], order: m[2].split(",").map((n) => Number(n.trim())), line });
    }
    // "REMOVE <accordion> ITEM 3 CONTAINING "<its question>"" - one FAQ row by its
    // place, as the ::doc keys number it (items.3), proven by its words (test bank, 4 Nov).
    else if ((m = line.match(new RegExp(`^REMOVE\\s+${id}\\s+ITEM\\s+(\\d+)\\s+CONTAINING\\s+"([^"]+)"\\s*$`)))) {
      cmds.push({ op: "REMOVE", itemOf: m[1], index: Number(m[2]), itemWords: m[3], id: m[1], contains: "", absent: [], line });
    }
    else if ((m = line.match(new RegExp(`^REMOVE\\s+${id}(?:\\s+CONTAINING\\s+"([^"]+)")?(?:\\s+NOT\\s+"([^"]+)")?\\s*$`)))) {
      cmds.push({ op: "REMOVE", id: m[1], contains: m[2] || "", absent: (m[3] || "").split(";").map((s) => s.trim()).filter(Boolean), line });
    }
    // TEXT/LINK: a new button made from an existing one, so it keeps the section's
    // look ("add a button KNOW MORE ABOUT US → /about-us/", test bank 4 Nov).
    else if ((m = line.match(new RegExp(`^DUPLICATE\\s+${id}(?:${where})?(?:\\s+TEXT\\s+"([^"]+)")?(?:\\s+LINK\\s+(\\S+))?\\s*$`)))) cmds.push({ op: "DUPLICATE", id: m[1], at: pos(m, 2), text: m[7], link: m[8], line });
    else if ((m = line.match(new RegExp(`^COPY\\s+${ref}${where}\\s*$`)))) cmds.push({ op: "COPY", from: m[1] || "", id: m[2], at: pos(m, 3), line });
    else if ((m = line.match(new RegExp(`^REPLACE\\s+${id}\\s+WITH\\s+${ref}(\\s+KEEP\\s+TEXT)?\\s*$`)))) cmds.push({ op: "REPLACE", id: m[1], from: m[2] || "", src: m[3], keepText: !!m[4], line });
    else if ((m = line.match(/^(HIDE|SHOW)\s+([A-Za-z0-9]+)\s+ON\s+([a-z, ]+)$/i))) {
      const devs = m[3].toLowerCase().split(/[\s,]+/).filter(Boolean);
      if (devs.every((d) => DEVICES.includes(d))) cmds.push({ op: m[1].toUpperCase(), id: m[2], devices: devs, line });
      else bad.push(`"${line}": devices are desktop, tablet, mobile`);
    } else bad.push(`"${line}": not a command this view understands`);
  }
  return { cmds, bad };
}

// Where each element sits: its parent's child list, its index there, and the
// parent itself (null at the top level).
function locate(elements, id) {
  const stack = [{ list: elements, parent: null }];
  while (stack.length) {
    const { list, parent } = stack.pop();
    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      if (!el || typeof el !== "object") continue;
      if (String(el.id) === id) return { list, i, el, parent };
      if (Array.isArray(el.elements)) stack.push({ list: el.elements, parent: el });
    }
  }
  return null;
}

// Accordions, tabs and carousels keep each item in TWO lists that pair by
// position: the titles in a settings repeater, the content in the widget's own
// children. Moving or removing a child without its title leaves every answer
// below it under the wrong question — the page renders, the JSON is valid, and
// nobody finds it. So the two move together, and a widget whose lists are
// already out of step is left alone (34 of Optimize's 523 accordions are).
const PAIRED = { "nested-accordion": "items", "nested-tabs": "tabs", "nested-carousel": "carousel_items" };
const pairedKey = (parent) => (parent && parent.elType === "widget" ? PAIRED[parent.widgetType] || null : null);
function inStep(parent) {
  const rows = parent.settings && parent.settings[pairedKey(parent)];
  return Array.isArray(rows) && rows.length === (parent.elements || []).length;
}
const PAIRED_NAME = { "nested-accordion": "accordion", "nested-tabs": "tab set", "nested-carousel": "carousel" };

// A plain list keeps each row whole in ONE settings array: an icon list's row is
// its words, its link and its icon. Reordering it by rewriting the words in ::doc
// left every link where it was - Solara's footer Treatments list sent
// "Personalized Consultation" to /biohacking-aesthetics/ (job edit-1796097886635,
// 1 Dec 2026). So rows are moved and removed here, as rows.
function listKey(el) {
  if (!el || el.elType !== "widget" || pairedKey(el)) return null;
  for (const [k, v] of Object.entries(el.settings || {})) {
    if (Array.isArray(v) && v.length && v.every((r) => r && typeof r === "object" && !Array.isArray(r))) return k;
  }
  return null;
}
const rowLabel = (r) => strip((r && (r.text || r.title || r.item_title || r.tab_title || (r.social_icon && r.social_icon.value))) || "");
function rowLink(r) {
  const dyn = r && r.__dynamic__ && r.__dynamic__.link;
  if (typeof dyn === "string" && dyn) {
    const id = (decodeURIComponent(dyn).match(/"post_id"\s*:\s*"?(\d+)/) || [])[1];
    return id ? `page #${id}` : "a linked page";
  }
  const u = r && r.link && r.link.url;
  return typeof u === "string" ? u.trim() : "";
}

// The words an element shows, for checking a removal takes what it says it does.
function visibleText(el, out = []) {
  const s = el.settings || {};
  for (const k of TEXT_FIELDS) if (typeof s[k] === "string" && s[k].trim()) out.push(strip(s[k]));
  for (const v of Object.values(s)) {
    if (Array.isArray(v)) for (const r of v) if (r && typeof r === "object") for (const k of ROW_FIELDS) if (typeof r[k] === "string" && r[k].trim()) out.push(strip(r[k]));
  }
  for (const c of el.elements || []) visibleText(c, out);
  return out.filter(Boolean);
}

// A legacy row's columns carry explicit widths. Take one out and the rest no
// longer fill the row: a gap the width of the person who left. The remaining
// widths are rescaled to 100, whole numbers, leftovers to the widest first.
function reflowRow(row) {
  if (!row || row.elType !== "section") return [];
  const cols = row.elements || [];
  if (!cols.length || !cols.every((c) => c.elType === "column" && typeof (c.settings || {})._column_size === "number")) return [];
  const total = cols.reduce((a, c) => a + c.settings._column_size, 0);
  if (total <= 0 || total >= 99.5) return [];
  const shares = cols.map((c) => Math.floor((c.settings._column_size * 100) / total));
  const order = shares.map((_, i) => i).sort((a, b) => shares[b] - shares[a]);
  for (let given = shares.reduce((a, b) => a + b, 0), k = 0; given < 100; k = (k + 1) % order.length, given++) shares[order[k]]++;
  const touched = [];
  cols.forEach((c, i) => { if (c.settings._column_size !== shares[i]) { c.settings._column_size = shares[i]; touched.push(c.id); } });
  return touched;
}

// Taking out a container's last child leaves the container: a blank band the
// height of its padding. So the emptied parent goes too, and its parent if that
// empties — never the page itself.
function cascadeEmpty(elements, parent, removedIds) {
  let p = parent;
  while (p && isContainer(p) && !(p.elements || []).length) {
    const at = locate(elements, String(p.id));
    if (!at) break;
    if (!at.parent && at.list.length === 1) throw new Error("that would leave the page with nothing on it");
    at.list.splice(at.i, 1);
    removedIds.push(String(p.id));
    p = at.parent;
  }
  return p;
}
const contains = (el, id) => (el.elements || []).some((c) => String(c.id) === id || contains(c, id));
const isContainer = (el) => el && el.elType !== "widget";

function allIds(elements, out = new Set()) {
  for (const el of elements || []) { if (el && el.id) out.add(String(el.id)); allIds(el && el.elements, out); }
  return out;
}
function freshId(taken) {
  let id;
  do { id = Math.random().toString(16).slice(2, 9); } while (taken.has(id) || !/[a-f]/.test(id));
  taken.add(id);
  return id;
}
// A deep copy with every id renewed, and the old→new map, so page CSS written
// against the originals can follow the copy.
function cloneFresh(el, taken, map) {
  const c = JSON.parse(JSON.stringify(el));
  const walk = (n) => { const nid = freshId(taken); map.set(String(n.id), nid); n.id = nid; (n.elements || []).forEach(walk); };
  walk(c);
  return c;
}

// Page CSS aimed at the copied elements, re-aimed at the copies. Elementor's
// per-element custom CSS lives in the element's own settings and travels with
// it; this is the page-level stylesheet, where rules name elements by id.
function cssBlocks(css) {
  const out = [];
  let i = 0, start = 0, depth = 0;
  for (; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}") { depth--; if (depth === 0) { out.push(css.slice(start, i + 1)); start = i + 1; } }
  }
  return out.map((b) => b.trim()).filter(Boolean);
}
function cssFor(css, map) {
  if (!css || !map.size) return "";
  const ids = [...map.keys()];
  const hit = (s) => ids.some((id) => s.includes(`elementor-element-${id}`) || s.includes(`#${id}`) || s.includes(`[data-id="${id}"]`));
  const swap = (s) => ids.reduce((acc, id) => acc.split(`elementor-element-${id}`).join(`elementor-element-${map.get(id)}`)
    .split(`[data-id="${id}"]`).join(`[data-id="${map.get(id)}"]`), s);
  const kept = [];
  for (const b of cssBlocks(String(css))) {
    if (!hit(b)) continue;
    const at = b.match(/^(@[^{]+)\{([\s\S]*)\}$/);
    if (at) {
      const inner = cssBlocks(at[2]).filter(hit);
      if (inner.length) kept.push(`${at[1].trim()} {\n${inner.map(swap).join("\n")}\n}`);
    } else kept.push(swap(b));
  }
  return kept.join("\n");
}

// A section copied from the other location's page says the other location:
// "Why West Des Moines Residents Choose Us" on the Grimes page, a button to the
// West Des Moines booking page. Location pages are "<service>-in-<place>-<st>",
// so the place is read off both slugs and swapped in every string the copy
// carries — wording in the case it was written in, and URL slugs.
function placeOf(slug) {
  const m = String(slug || "").match(/^.*-in-([a-z0-9-]+?)(?:-[a-z]{2})?$/);
  return m ? m[1] : null;
}
function localize(node, fromSlug, toSlug) {
  const a = placeOf(fromSlug), b = placeOf(toSlug);
  if (!a || !b || a === b) return 0;
  const words = (p) => p.split("-");
  const title = (p) => words(p).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
  const re = new RegExp(`\\b${words(a).join("[ -]")}\\b`, "gi");
  let n = 0;
  const swap = (s) => s.replace(re, (hit) => {
    n++;
    if (hit.includes("-")) return b;                                // a URL slug
    if (hit === hit.toUpperCase()) return title(b).toUpperCase();
    if (hit === hit.toLowerCase()) return words(b).join(" ");
    return title(b);
  });
  const walk = (v) => {
    if (typeof v === "string") return swap(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") { for (const k of Object.keys(v)) if (k !== "id") v[k] = walk(v[k]); return v; }
    return v;
  };
  walk(node);
  return n;
}
const slugOfFile = (file) => path.basename(path.dirname(String(file || "")));

// "Use the same design as the other location's page" is a request about
// design: the two locations' pages are written separately, on purpose, and
// taking the other page's section wholesale would put its words — and the
// duplicate-content problem the separate copy exists to avoid — on this page.
// KEEP TEXT takes the other section's structure and styling and pours this
// section's own words into it, widget by widget in order. It only works when
// the two hold the same pieces (two headings, three list items…); otherwise
// words would be lost or invented, so it refuses and says what differs.
const TEXT_FIELDS = ["title", "editor", "text", "button_text", "title_text", "description_text", "html", "caption",
  "testimonial_content", "testimonial_name", "testimonial_job", "alert_title", "alert_description", "inner_text"];
const ROW_FIELDS = ["text", "title", "item_title", "item_description", "description", "content", "tab_title", "tab_content"];
// Not design either: where a button goes, and the ids a booking popup or a
// form is wired to ("button_css_id": "blvd_booking" is what opens the booking
// widget on these sites). This page's own are kept.
const FUNCTION_FIELDS = ["link", "button_link", "website_link", "url", "link_to", "cta_link",
  "button_css_id", "_element_id", "template_id", "form_id", "shortcode"];
function widgetsOf(el, out = []) {
  for (const c of el.elements || []) { if (c.elType === "widget") out.push(c); else widgetsOf(c, out); }
  return out;
}
function carriesText(w) {
  const s = w.settings || {};
  return TEXT_FIELDS.some((k) => typeof s[k] === "string" && s[k].trim())
    || Object.values(s).some((v) => Array.isArray(v) && v.some((r) => r && typeof r === "object" && ROW_FIELDS.some((k) => typeof r[k] === "string" && r[k].trim())));
}
function keepText(own, copy) {
  const mine = widgetsOf(own).filter(carriesText), theirs = widgetsOf(copy).filter(carriesText);
  const sig = (ws) => ws.map((w) => w.widgetType).join(", ");
  if (sig(mine) !== sig(theirs)) {
    return `the two sections hold different pieces (this page: ${sig(mine) || "none"}; the other: ${sig(theirs) || "none"}), so this page's words cannot be kept as they are`;
  }
  mine.forEach((m, i) => {
    const a = m.settings || {}, b = theirs[i].settings = theirs[i].settings || {};
    for (const k of TEXT_FIELDS.concat(FUNCTION_FIELDS)) if (k in a || k in b) { if (k in a) b[k] = JSON.parse(JSON.stringify(a[k])); else delete b[k]; }
    for (const [k, rows] of Object.entries(a)) {
      if (!Array.isArray(rows) || !Array.isArray(b[k])) continue;
      rows.forEach((r, j) => {
        if (!r || typeof r !== "object") return;
        if (!b[k][j]) b[k][j] = JSON.parse(JSON.stringify(r));
        else for (const f of ROW_FIELDS) if (f in r) b[k][j][f] = r[f];
      });
      b[k].length = rows.length;
    }
  });
  // Widgets with no words that still point somewhere: an embedded template
  // (a location's own hero or booking block), a form, a shortcode.
  for (const t of ["template", "form", "shortcode"]) {
    const a = widgetsOf(own).filter((w) => w.widgetType === t), b = widgetsOf(copy).filter((w) => w.widgetType === t);
    a.forEach((w, i) => {
      if (!b[i]) return;
      b[i].settings = b[i].settings || {};
      for (const k of FUNCTION_FIELDS) if (w.settings && k in w.settings) b[i].settings[k] = JSON.parse(JSON.stringify(w.settings[k]));
    });
  }
  return "";
}

function sameBarIds(a, b) {
  const bare = (el) => JSON.stringify(el, (k, v) => (k === "id" ? undefined : v));
  return bare(a) === bare(b);
}

function place(elements, node, at, fallback) {
  if (!at) { fallback.list.splice(fallback.i + 1, 0, node); return; }
  if (at.end) { elements.push(node); return; }
  const t = locate(elements, at.target);
  // Only reachable when an earlier command moved the target inside the element
  // now being placed — refused rather than lost.
  if (!t) throw new Error(`${at.target} is no longer on the page where this command expects it`);
  if (at.into) { t.el.elements = t.el.elements || []; if (at.rel === "FIRST") t.el.elements.unshift(node); else t.el.elements.push(node); }
  else t.list.splice(at.rel === "BEFORE" ? t.i : t.i + 1, 0, node);
}

/**
 * Applies the commands in a returned ::layout view to the parsed page.
 * @param doc   the page's elementor.json, parsed (changed in place)
 * @param text  the view as the model returned it
 * @param root  the repository, for COPY/REPLACE from another page
 */
function applyLayout(doc, text, root, file) {
  const { cmds, bad } = parseCommands(text);
  if (bad.length) throw new Error(`${file}: layout command(s) not understood — ${bad.slice(0, 3).join("; ")}`);
  if (!cmds.length) throw new Error(`${file}: no layout commands came back`);
  const elements = doc.elements = Array.isArray(doc.elements) ? doc.elements : [];
  const idsBefore = allIds(elements);
  const others = new Map();
  const sourceDoc = (slug) => {
    if (!slug) return doc;
    if (!others.has(slug)) {
      const f = root && docFileFor(root, slug);
      others.set(slug, f ? JSON.parse(fs.readFileSync(f, "utf8")) : null);
    }
    return others.get(slug);
  };

  // Check everything first, against the page as each command will find it:
  // commands run in order, so a later one may name an element an earlier one
  // moved, but never one an earlier one removed.
  const removed = new Set();
  const problems = [];
  const exists = (id) => !removed.has(id) && !!locate(elements, id);
  const checkAt = (c, at) => {
    if (!at || at.end) return;
    if (!exists(at.target)) problems.push(`${c.line}: there is no element ${at.target} on this page`);
    else if (at.into && !isContainer(locate(elements, at.target).el)) problems.push(`${c.line}: ${at.target} is a widget — only a section or container can hold other elements`);
  };
  // REMOVE <widget> ITEM <n>: the row whose question or answer holds the words
  // (the numbered one when it does, else the one other row that does), as the
  // REMOVE of that row's own element - which takes its title row with it.
  for (const c of cmds) {
    if (!c.itemOf) continue;
    const w = locate(elements, c.itemOf);
    const key = w && pairedKey(w.el);
    const lk = w && !key && listKey(w.el);
    if (lk) {
      // One row of a plain list: the row goes, the list stays.
      const rows = w.el.settings[lk];
      const want = c.itemWords.toLowerCase().replace(/\s+/g, " ").trim();
      const holds = (i) => !!rows[i] && rowLabel(rows[i]).toLowerCase().replace(/\s+/g, " ").includes(want);
      const any = rows.map((_, i) => i).filter(holds);
      const i = holds(c.index - 1) ? c.index - 1 : any.length === 1 ? any[0] : -1;
      if (i < 0) { problems.push(`${c.line}: no single item of ${c.itemOf} holds "${c.itemWords}"`); continue; }
      c.listRow = { key: lk, row: rows[i], label: rowLabel(rows[i]) };
      continue;
    }
    if (!key) { problems.push(`${c.line}: ${c.itemOf} is not an accordion, tab set, carousel or list`); continue; }
    const kids = w.el.elements || [], rows = w.el.settings[key] || [];
    const want = c.itemWords.toLowerCase().replace(/\s+/g, " ").trim();
    const holds = (i) => [JSON.stringify(rows[i] || {}), visibleText(kids[i] || {}).join(" ")].join(" ").toLowerCase().replace(/\s+/g, " ").includes(want);
    const any = kids.map((_, i) => i).filter(holds);
    const i = holds(c.index) ? c.index : any.length === 1 ? any[0] : -1;
    if (i < 0 || !kids[i]) { problems.push(`${c.line}: no single item of ${c.itemOf} holds "${c.itemWords}"`); continue; }
    c.id = String(kids[i].id);
    c.contains = visibleText(kids[i]).join(" ").slice(0, 40) || c.itemWords;
  }
  // Rows of one list taken out by REMOVE ITEM: an ORDER of that list names the rest.
  const goneRows = new Set(cmds.filter((c) => c.listRow).map((c) => c.listRow.row));
  for (const c of cmds) {
    if (c.listRow) {
      if (cmds.some((o) => o !== c && o.listRow && o.listRow.row === c.listRow.row)) problems.push(`${c.line}: that row is removed twice`);
      const w = locate(elements, c.itemOf);
      if (w && w.el.settings[c.listRow.key].every((r) => goneRows.has(r))) problems.push(`${c.line}: that would leave the list ${c.itemOf} with no rows — remove the list itself`);
      continue;
    }
    if (c.op === "ORDER") {
      const w = !removed.has(c.id) && locate(elements, c.id);
      const lk = w && listKey(w.el);
      if (!w) { problems.push(`${c.line}: there is no element ${c.id} on this page`); continue; }
      if (!lk) { problems.push(`${c.line}: ${c.id} is not a list${pairedKey(w.el) ? " — move an accordion, tab or slide item with MOVE <item id> BEFORE|AFTER <item id>" : ""}`); continue; }
      const rows = w.el.settings[lk];
      const keep = rows.map((r, i) => i + 1).filter((n) => !goneRows.has(rows[n - 1]));
      const bad = c.order.filter((n) => !keep.includes(n));
      const twice = c.order.filter((n, i) => c.order.indexOf(n) !== i);
      const missing = keep.filter((n) => !c.order.includes(n));
      if (bad.length) problems.push(`${c.line}: ${c.id} has no item ${bad.join(", ")}${bad.some((n) => n <= rows.length) ? " left (it is removed)" : ""}`);
      else if (twice.length) problems.push(`${c.line}: item ${[...new Set(twice)].join(", ")} named twice`);
      else if (missing.length) problems.push(`${c.line}: name every row once — item ${missing.join(", ")} is missing (REMOVE ${c.id} ITEM <n> CONTAINING "<words>" to take a row out)`);
      else if (c.order.join(",") === keep.join(",")) problems.push(`${c.line}: the list is already in that order`);
      else c.list = { key: lk, rows: c.order.map((n) => rows[n - 1]) };
      continue;
    }
    if (["MOVE", "REMOVE", "DUPLICATE", "REPLACE", "HIDE", "SHOW"].includes(c.op) && !exists(c.id)) { problems.push(`${c.line}: there is no element ${c.id} on this page`); continue; }
    const here = c.op === "COPY" ? null : locate(elements, c.id);
    const targetParent = (at) => (at && exists(at.target) ? (at.into ? locate(elements, at.target).el : locate(elements, at.target).parent) : null);
    const pairedMove = (from, to) => {
      const key = pairedKey(from) || pairedKey(to);
      if (!key) return;
      const w = pairedKey(from) ? from : to;
      if (!from || !to || String(from.id) !== String(to.id)) problems.push(`${c.line}: an item of a ${PAIRED_NAME[w.widgetType]} (${w.id}) can only be reordered or duplicated inside it — its title and its content are stored apart and move together`);
      else if (!inStep(w)) problems.push(`${c.line}: the ${PAIRED_NAME[w.widgetType]} ${w.id} already has its titles and contents out of step, so it is left for a person`);
    };
    if (c.op === "MOVE") {
      checkAt(c, c.at);
      if (c.at && (c.at.target === c.id || contains(here.el, c.at.target))) problems.push(`${c.line}: cannot move an element into or next to itself`);
      else if (c.at) pairedMove(here.parent, targetParent(c.at));
    }
    if (c.op === "DUPLICATE") {
      checkAt(c, c.at);
      if (pairedKey(here.parent) || pairedKey(targetParent(c.at))) pairedMove(here.parent, c.at ? targetParent(c.at) : here.parent);
      if ((c.text || c.link) && here.el.widgetType !== "button") problems.push(`${c.line}: TEXT and LINK are for copying a button — ${c.id} is a ${here.el.widgetType || here.el.elType}`);
    }
    if (c.op === "REMOVE") {
      const said = visibleText(here.el).join(" ").toLowerCase().replace(/s+/g, " ");
      const norm = (t) => t.toLowerCase().replace(/s+/g, " ").trim();
      if (said && !c.contains) problems.push(`${c.line}: say what it holds, so the right element goes — REMOVE ${c.id} CONTAINING "<words inside it>" NOT "<a neighbouring heading>"`);
      else if (c.contains && !said.includes(norm(c.contains))) problems.push(`${c.line}: ${c.id} does not contain "${c.contains}" — it holds "${said.slice(0, 80)}"`);
      for (const a of c.absent) if (said.includes(norm(a))) problems.push(`${c.line}: ${c.id} also holds "${a}", so it is one level too high — remove the element inside it instead`);
      if (!here.parent && here.list.filter((e) => !removed.has(String(e.id))).length === 1) problems.push(`${c.line}: that would leave the page with nothing on it`);
      if (pairedKey(here.parent)) {
        if (!inStep(here.parent)) problems.push(`${c.line}: the ${PAIRED_NAME[here.parent.widgetType]} ${here.parent.id} already has its titles and contents out of step, so it is left for a person`);
        else if ((here.parent.elements || []).length === 1) problems.push(`${c.line}: that is the ${PAIRED_NAME[here.parent.widgetType]}'s only item — remove the ${PAIRED_NAME[here.parent.widgetType]} (${here.parent.id}) itself`);
      }
    }
    if (c.op === "REPLACE" && pairedKey(here.parent)) problems.push(`${c.line}: an item of a ${PAIRED_NAME[here.parent.widgetType]} cannot be replaced from another page`);
    if (c.op === "COPY" && c.at && pairedKey(targetParent(c.at))) problems.push(`${c.line}: a copy cannot go inside an accordion, tab set or carousel — DUPLICATE one of its items instead`);
    if (c.op === "COPY" || c.op === "REPLACE") {
      const from = c.from;
      const src = sourceDoc(from);
      const srcId = c.op === "COPY" ? c.id : c.src;
      if (!src) problems.push(`${c.line}: there is no page "${from}"`);
      else if (!locate(src.elements || [], srcId)) problems.push(`${c.line}: there is no element ${srcId} on ${from || "this page"}`);
      if (c.op === "COPY") {
        if (!c.at) problems.push(`${c.line}: say where the copy goes (BEFORE, AFTER or INTO)`);
        else checkAt(c, c.at);
      }
      if (c.keepText && src && locate(src.elements || [], srcId)) {
        const why = keepText(locate(elements, c.id).el, JSON.parse(JSON.stringify(locate(src.elements, srcId).el)));
        if (why) problems.push(`${c.line}: ${why}`);
      }
    }
    if (c.op === "REMOVE" || c.op === "REPLACE") {
      const el = locate(elements, c.id).el;
      removed.add(c.id);
      for (const id of allIds(el.elements)) removed.add(id);
    }
  }
  if (problems.length) throw new Error(`${file}: layout not changed — ${problems.slice(0, 3).join("; ")}`);

  const taken = allIds(elements);
  const css = [];
  const pageCss = () => String((doc.document_settings || {}).custom_css || "");
  // changedIds: elements kept but moved, hidden or shown - what the after-deploy
  // browser check looks at (removed/added ids are worked out below).
  const report = { updated: 0, moved: 0, removed: 0, added: 0, hidden: 0, cascaded: [], reflowed: [], removedText: [], changedIds: [] };
  for (const c of cmds) {
    if (c.listRow) {
      const rows = locate(elements, c.itemOf).el.settings[c.listRow.key];
      const i = rows.indexOf(c.listRow.row);
      if (i >= 0) rows.splice(i, 1);
      report.removedText.push(clip(c.listRow.label, 80));
      report.removed++;
      if (!report.changedIds.includes(String(c.itemOf))) report.changedIds.push(String(c.itemOf));
      report.updated++;
      continue;
    }
    if (c.op === "ORDER") {
      const el = locate(elements, c.id).el;
      const before = el.settings[c.list.key].filter((r) => !goneRows.has(r));
      el.settings[c.list.key] = c.list.rows;
      // The list's new order, for the after-deploy check (as a menu move reports it).
      const labels = c.list.rows.map(rowLabel);
      (report.menuOrder || (report.menuOrder = {}))[c.id] = labels;
      report.moved = report.moved || 0;
      report.movedLabels = (report.movedLabels || []).concat(c.list.rows.filter((r, i) => before[i] !== r).map(rowLabel));
      report.moved++;
      if (!report.changedIds.includes(String(c.id))) report.changedIds.push(String(c.id));
      report.updated++;
      continue;
    }
    if (c.op === "MOVE") {
      const cur = locate(elements, c.id);
      const key = pairedKey(cur.parent);
      cur.list.splice(cur.i, 1);
      const row = key ? cur.parent.settings[key].splice(cur.i, 1)[0] : null;
      place(elements, cur.el, c.at, null);
      if (key) cur.parent.settings[key].splice(cur.parent.elements.indexOf(cur.el), 0, row);
      else if (cur.parent) report.reflowed.push(...reflowRow(cascadeEmpty(elements, cur.parent, report.cascaded)));
      report.moved++;
      report.changedIds.push(String(c.id));
    } else if (c.op === "REMOVE") {
      const cur = locate(elements, c.id);
      const key = pairedKey(cur.parent);
      report.removedText.push(...visibleText(cur.el).slice(0, 6).map((t) => clip(t, 80)));
      cur.list.splice(cur.i, 1);
      if (key) cur.parent.settings[key].splice(cur.i, 1);
      else if (cur.parent) report.reflowed.push(...reflowRow(cascadeEmpty(elements, cur.parent, report.cascaded)));
      report.removed++;
    } else if (c.op === "DUPLICATE") {
      const cur = locate(elements, c.id);
      const key = pairedKey(cur.parent);
      const map = new Map();
      const copy = cloneFresh(cur.el, taken, map);
      if (c.text) copy.settings.text = c.text;
      if (c.link) {
        copy.settings.link = { ...(copy.settings.link || {}), url: c.link, is_external: "", nofollow: "" };
        if (copy.settings.__dynamic__ && copy.settings.__dynamic__.link) delete copy.settings.__dynamic__.link;
      }
      place(elements, copy, c.at, cur);
      if (key) {
        const row = JSON.parse(JSON.stringify(cur.parent.settings[key][cur.i]));
        if (row && typeof row === "object" && "_id" in row) row._id = freshId(taken);
        cur.parent.settings[key].splice(cur.parent.elements.indexOf(copy), 0, row);
      }
      css.push(cssFor(pageCss(), map));
      report.added++;
    } else if (c.op === "COPY" || c.op === "REPLACE") {
      const src = sourceDoc(c.from);
      const orig = locate(src.elements || [], c.op === "COPY" ? c.id : c.src).el;
      const map = new Map();
      const copy = cloneFresh(orig, taken, map);
      if (c.keepText) keepText(locate(elements, c.id).el, copy);
      if (c.from) report.localized = (report.localized || 0) + localize(copy, c.from, slugOfFile(file));
      // Already the same design: replacing it would only renew its ids — and
      // break any page CSS aimed at the old ones — for no visible change.
      if (c.op === "REPLACE" && sameBarIds(locate(elements, c.id).el, copy)) { report.unchanged = (report.unchanged || 0) + 1; continue; }
      css.push(cssFor(String((src.document_settings || {}).custom_css || ""), map));
      if (c.op === "COPY") place(elements, copy, c.at, null);
      else { const cur = locate(elements, c.id); cur.list.splice(cur.i, 1, copy); report.removed++; }
      report.added++;
    } else if (c.op === "HIDE" || c.op === "SHOW") {
      const el = locate(elements, c.id).el;
      el.settings = el.settings && typeof el.settings === "object" && !Array.isArray(el.settings) ? el.settings : {};
      for (const d of c.devices) {
        if (c.op === "HIDE") el.settings[`hide_${d}`] = `hidden-${d}`;
        else delete el.settings[`hide_${d}`];
      }
      report.hidden++;
      report.changedIds.push(String(c.id));
    }
    report.updated++;
  }
  if (!report.updated) throw new Error(`${file}: layout not changed — every section named already matches the other page`);
  // What the commands meant to take out and put in, so the commit gate can tell
  // a deliberate REPLACE from a page reprinted with new ids.
  const idsAfter = allIds(elements);
  report.idsRemoved = [...idsBefore].filter((x) => !idsAfter.has(x));
  report.idsAdded = [...idsAfter].filter((x) => !idsBefore.has(x));
  const addCss = css.filter(Boolean).join("\n");
  if (addCss) {
    doc.document_settings = doc.document_settings || {};
    const cur = pageCss();
    doc.document_settings.custom_css = cur + (cur && !cur.endsWith("\n") ? "\n" : "") + addCss + "\n";
  }
  return report;
}

module.exports = { parseSelector, renderLayout, applyLayout, parseCommands, outline, cssFor, docFileFor, localize, placeOf };
