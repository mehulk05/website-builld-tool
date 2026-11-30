// One layout for every QA and pre-release report posted on TED (user,
// 2026-10-28, approved on sample task 92828; tables and short wording added
// 2026-11-27, approved on the same task as "sample layout 5"):
//   - the check's short name and verdict, one line on what was checked, and
//     the counts as a small table (Must fix | Should fix | Passed);
//   - each thing to fix NUMBERED - TED turns "1. 2. 3." into points with a Done
//     tick - with its list as a real table (Image | Problem | Page), its details
//     as label / value rows, one "Fix:" line, and its screenshot under it;
//   - things that need nothing (correct, "Action: None") listed without a number;
//   - passed checks as plain ticked lines, not points.
// TED draws tables with borders and a grey header row; inline styles are dropped.
// Pages are linked by their name, never by printing the whole address.
//
// The reports keep building their own "blocks" ({ name, lines, table?, fix?,
// head?, sub?, buf? }); this only draws them. A line is a "Label: value" string, a
// [label, value, isUrl] tuple, a place ("Home - https://..."), an indented
// continuation ("  ..."), "Screenshot: R3", or plain words. A table is
// { head: [..], rows: [[cell..]] }; a cell is words, a URL, { text, url }, or a
// list of those.
"use strict";

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const linkify = (s) => esc(s).replace(/https?:\/\/[^\s<;)"]+/g, (u) => `<a href="${u.replace(/[.,]+$/, "")}">${u}</a>`);
// The words the reports use, in the layout's words.
const RENAME = { Action: "Fix", "Seen at": "Seen on" };
const LABEL = /^([A-Z][A-Za-z0-9 ()/&'.+-]{0,30}?):(?:\s+(.*))?$/;
const PLACE = /^(.{1,90}?) - (https?:\/\/\S+)(?: - (.*))?$/;
const SHOT = /^Screenshot: ([A-Z]\d+)$/;
const LABEL_TD = 'width="110" nowrap';

// A block's lines -> rows [{ label, parts: [{ h: html, t: text }] }] and screenshot ids.
function rowsOf(lines) {
  const rows = [], shots = [];
  let places = null;
  const part = (h, t) => ({ h, t });
  const push = (label, p) => { rows.push({ label, parts: p ? [p] : [] }); return rows[rows.length - 1]; };
  const a = (u) => `<a href="${esc(u)}">${esc(u)}</a>`;
  let last = null;
  for (const raw of lines || []) {
    if (Array.isArray(raw)) {
      const [k, v, isUrl] = raw;
      const h = isUrl ? a(v) : Array.isArray(v) ? v.map((x) => (/^https?:\/\//.test(x) ? a(x) : esc(x))).join(" ") : esc(v);
      last = push(RENAME[k] || k || "", part(h, Array.isArray(v) ? v.join(" ") : String(v)));
      continue;
    }
    const line = String(raw);
    if (!line.trim()) continue;
    const shot = line.match(SHOT);
    if (shot) { shots.push(shot[1]); continue; }
    // "  more" belongs to the row above.
    if (/^\s{2,}/.test(line) && last) { last.parts.push(part(linkify(line.trim()), line.trim())); continue; }
    const lab = line.match(LABEL);
    if (lab && !/^https?$/i.test(lab[1])) {
      last = push(RENAME[lab[1]] || lab[1], lab[2] ? part(linkify(lab[2]), lab[2]) : null);
      if (!lab[2]) last.open = true;
      continue;
    }
    const pl = line.match(PLACE);
    if (pl) {
      const p = part(`<a href="${esc(pl[2])}">${esc(pl[1])}</a>${pl[3] ? ` - ${linkify(pl[3])}` : ""}`, line);
      // A list under its own label ("Dev Site:", "On 3 pages:") stays under it.
      if (last && last.label && last.open) { last.parts.push(p); continue; }
      if (!places) { places = push("Where", null); places.where = true; }
      places.parts.push(p);
      last = places;
      continue;
    }
    if (last && last.open) { last.parts.push(part(linkify(line), line)); continue; }
    last = push("", part(linkify(line), line));
  }
  // A label with nothing under it.
  for (const r of rows) if (!r.parts.length) r.parts = [part("-", "-")];
  return { rows, shots };
}
// A table cell: words, a URL (shown as itself), { text, url } (the words, linked),
// or a list of those (one per line). Empty is a dash, so a row never looks cut off.
function cellHtml(c) {
  if (Array.isArray(c)) return c.length ? c.map(cellHtml).join("<br>") : "-";
  if (c && typeof c === "object") return c.url ? `<a href="${esc(c.url)}">${esc(c.text || c.url)}</a>${c.after ? ` ${esc(c.after)}` : ""}` : esc(c.text || "-");
  const s = String(c == null ? "" : c);
  return s.trim() ? linkify(s) : "-";
}
function cellText(c) {
  if (Array.isArray(c)) return c.map(cellText).join(", ");
  if (c && typeof c === "object") return `${c.text || c.url || ""}${c.url && c.text ? ` (${c.url})` : ""}${c.after ? ` ${c.after}` : ""}`;
  return String(c == null || c === "" ? "-" : c);
}
function tableHtml(t) {
  const head = (t.head || []).length ? `<tr>${t.head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>` : "";
  return `<table>${head}${(t.rows || []).map((r) => `<tr>${r.map((c) => `<td>${cellHtml(c)}</td>`).join("")}</tr>`).join("")}</table>`;
}
function tableText(t) {
  return [...((t.head || []).length ? [t.head.join(" | ")] : []), ...(t.rows || []).map((r) => r.map(cellText).join(" | "))];
}
// "Image Optimization - Size, Format, Dimensions & Naming Check: Needs attention"
// -> "Image Optimization: Needs attention". The subtask's own title already
// carries the long name; the comment only needs to say which check and how it went.
function shortName(name) {
  const parts = String(name || "").split(" - ");
  if (parts.length < 2) return String(name || "");
  // "WooCommerce - Store, Tax..." and "WooCommerce - Order Emails Check" are two checks.
  return parts[0].trim() === "WooCommerce"
    ? `WooCommerce ${parts[1].split(",")[0].replace(/ Check$/, "").trim()}` : parts[0].trim();
}
function shortTitle(title) {
  const t = String(title || "");
  const i = t.lastIndexOf(": ");
  return i >= 0 ? shortName(t.slice(0, i)) + t.slice(i) : shortName(t);
}

// "Action: None" / "Correct" blocks need nothing; any other Action is a to-do.
function isTodo(b) {
  if (b.issue != null) return !!b.issue;
  if (b.fix != null) return !/^None\b/i.test(String(b.fix));
  return (b.lines || []).some((l) => {
    const k = Array.isArray(l) ? l[0] : (String(l).match(LABEL) || [])[1];
    const v = Array.isArray(l) ? l[1] : (String(l).match(LABEL) || [])[2];
    return k === "Action" && !/^None\b/i.test(String(Array.isArray(v) ? v.join(" ") : v || ""));
  });
}
const PASSED = /^Passed\b/i;

// A status icon in front of each verdict, count and section heading (user,
// 2026-11-27: "icons like ☑️❌"). Written as HTML entities: TED's comments must
// stay ASCII. The text copy keeps plain words.
const ICONS = [
  [/^(must fix|to fix|needs attention|fail|failed|broken|not found)\b/i, "&#10060;"],
  [/^should fix\b/i, "&#9888;&#65039;"],
  [/^(needs verification|to verify)\b/i, "&#128269;"],
  [/^minor polish\b/i, "&#9999;&#65039;"],
  [/^fixed, not live/i, "&#9203;"],
  [/^(fixed|fix ready)\b/i, "&#9989;"],
  [/^(pass|passed|correct|no action needed|results)\b/i, "&#9745;&#65039;"],
  [/^(could not be checked|not checked|could not run)\b/i, "&#10068;"],
  [/^(not applicable|skipped)\b/i, "&#10134;"],
];
const PASS_ICON = "&#9745;&#65039;";
function icon(label) {
  const hit = ICONS.find(([re]) => re.test(String(label || "").trim()));
  return hit ? hit[1] : "";
}
// "Needs attention" -> "&#10060; Needs attention": the words escaped, the icon raw.
const withIcon = (label) => { const i = icon(label); return `${i ? `${i} ` : ""}${esc(String(label))}`; };

/**
 * render({ title, intro, blocks, stamp, shots, summary }) -> { text, html }
 *   shots: [{ id, buf, name }] for "Screenshot: <id>" lines; a block's own `buf` is its picture.
 *   summary: [[label, n]]; without it, a "Must fix before launch: 1. Should fix: 2. ..." intro
 *   line is turned into it, or it is "To fix: N".
 */
function render({ title, intro = [], blocks = [], stamp = "", shots = [], summary = null }) {
  const shotById = new Map((shots || []).filter((s) => s && s.buf).map((s) => [s.id, s]));
  const todo = blocks.filter((b) => !b.head && !b.sub && !PASSED.test(b.name || "") && isTodo(b)).length;
  const passedBlocks = blocks.filter((b) => PASSED.test(b.name || ""));
  const passedN = passedBlocks.reduce((n, b) => n + (b.lines || []).length, 0);
  // The count line: the report's own levels when it has them.
  let lines = intro.slice();
  let counts = summary;
  if (!counts) {
    const i = lines.findIndex((l) => /^Must fix before launch: /.test(l));
    if (i >= 0) {
      const n = (re) => { const m = lines[i].match(re); return m ? (/nothing/i.test(m[1]) ? 0 : Number(m[1].replace(/\D+/g, "")) || 0) : 0; };
      counts = [["Must fix", n(/Must fix before launch: ([^.]+)\./)], ["Should fix", n(/Should fix: ([^.]+)\./)], ["Needs verification", n(/Needs verification: ([^.]+)\./)]];
      lines.splice(i, 1);
    } else counts = [["To fix", todo]];
    if (passedN) counts.push(["Passed", passedN]);
  }
  // "Needs verification: 0" says nothing a reader needs; nor does a lone "To fix: 0"
  // on a check that passed - its title already says so.
  counts = counts.filter(([k, v]) => !(k === "Needs verification" && !v));
  if (counts.length === 1 && counts[0][0] === "To fix" && !counts[0][1]) counts = [];
  const countLine = counts.map(([k, v]) => `${k}: ${v}`).join("  |  ");
  const head = shortTitle(title);

  const T = [head, "", ...lines, ...(countLine ? [countLine] : [])];
  const vi = head.lastIndexOf(": ");
  const titleHtml = vi >= 0 ? `${esc(head.slice(0, vi + 2))}${withIcon(head.slice(vi + 2))}` : esc(head);
  const H = [`<p><strong>${titleHtml}</strong>${lines.length ? "<br>" : ""}${lines.map(linkify).join("<br>")}</p>`];
  if (counts.length) H.push(`<table><tr>${counts.map(([k]) => `<th>${withIcon(k)}</th>`).join("")}</tr><tr>${counts.map(([, v]) => `<td>${esc(String(v))}</td>`).join("")}</tr></table>`);
  let n = 0;
  // No section heads of its own: the to-dos come first under one, then the rest.
  const hasHeads = blocks.some((b) => b.head);
  let order = blocks;
  if (!hasHeads) {
    const todos = blocks.filter((b) => !PASSED.test(b.name || "") && isTodo(b));
    const rest = blocks.filter((b) => !PASSED.test(b.name || "") && !isTodo(b));
    order = [...(todos.length ? [{ head: true, name: `TO FIX (${todos.length})` }] : []), ...todos,
      ...(rest.length ? [{ head: true, name: todos.length ? `NO ACTION NEEDED (${rest.length})` : `RESULTS (${rest.length})` }] : []), ...rest];
  }
  // TED folds everything after a numbered point into that point, up to the next
  // one - a heading, a rule, a list (tested on task 92828, 2026-11-27). So a
  // section heading that follows a point is carried to the top of the next point,
  // where it starts that point's row instead of ending the one before.
  let carried = null;
  const headHtml = (name) => { const i = icon(name); return `${i ? `${i} ` : ""}<strong><u>${esc(String(name))}</u></strong>`; };
  for (const b of order) {
    if (PASSED.test(b.name || "")) continue;
    if (b.head) {
      T.push("", String(b.name));
      if (n > 0) carried = b.name; else H.push(`<p><br>${headHtml(b.name)}</p>`);
      continue;
    }
    if (b.sub) { T.push("", b.name); H.push(`<p><strong>${esc(b.name)}</strong></p>`); continue; }
    const { rows, shots: ids } = rowsOf(b.lines);
    // block.where: the pages as cells, side by side in one "Where" row - a long
    // one-column table of page names ran ten rows tall (TED task 91787, 2026-11-27).
    if ((b.where || []).length) rows.unshift({ label: "Where", where: true, parts: b.where.map((c) => ({ h: cellHtml(c), t: cellText(c) })) });
    const numbered = isTodo(b);
    const name = String(b.name || "").replace(/^\d+\.\s+/, "");
    if (numbered) {
      n++;
      T.push("", `${n}. ${name}`);
      H.push(`<ol start="${n}"><li>${carried ? `${headHtml(carried)}<br>` : ""}<strong>${esc(name)}</strong></li></ol>`);
      carried = null;
    } else {
      // A section with nothing numbered in it (NO ACTION NEEDED) keeps its own heading.
      if (carried) { H.push(`<p><br>${headHtml(carried)}</p>`); carried = null; }
      T.push("", String(b.name || "")); H.push(`<p><strong>${esc(name)}</strong></p>`);
    }
    // The text copy (job page, logs) keeps the report's own lines, one per line.
    if ((b.where || []).length) T.push(`Where: ${b.where.map(cellText).join(", ")}`);
    for (const l of b.lines || []) T.push(Array.isArray(l) ? `${l[0] ? `${l[0]}: ` : ""}${Array.isArray(l[1]) ? l[1].join(" ") : l[1]}` : String(l));
    if (b.table) T.push(...tableText(b.table));
    if (b.fix) T.push(`Fix: ${b.fix}`);
    // A fixed, unbroken label column: with a long Fix line TED squeezed it to "Eleme / nt" (task 92828).
    if (rows.length) H.push(`<table>${rows.map((r) => `<tr><td ${LABEL_TD}>${r.label ? `<strong>${esc(r.label)}</strong>` : ""}</td><td>${r.parts.map((p) => p.h).join(r.where ? " &middot; " : "<br>")}</td></tr>`).join("")}</table>`);
    if (b.table && (b.table.rows || []).length) H.push(tableHtml(b.table));
    if (b.fix) H.push(`<p><strong>Fix:</strong> ${linkify(b.fix)}</p>`);
    for (const id of ids) {
      const s = shotById.get(id);
      if (s) H.push(`<p><img src="data:image/jpeg;base64,${s.buf.toString("base64")}" data-attachment-type="image" data-filename="${esc(s.name || id + ".jpg")}" /></p>`);
    }
    if (b.buf) H.push(`<p><img src="data:image/jpeg;base64,${b.buf.toString("base64")}" data-attachment-type="image" data-filename="${esc(b.bufName || "qa-picture.jpg")}" /></p>`);
  }
  if (passedN) {
    const all = passedBlocks.flatMap((b) => b.lines || []);
    T.push("", `Passed (${all.length})`, ...all);
    H.push(`<p><br>${headHtml(`PASSED (${all.length})`)}<br>${all.map((l) => `${PASS_ICON} ${linkify(l)}`).join("<br>")}</p>`);
  }
  // A blank line above, so the stamp does not read as part of the last item.
  if (stamp) { T.push("", stamp); H.push(`<p><br>${esc(stamp)}</p>`); }
  return { text: T.join("\n"), html: H.join("") };
}

module.exports = { icon, withIcon, PASS_ICON, render, rowsOf, isTodo, shortName, shortTitle, tableHtml, tableText, cellHtml, esc, linkify };
