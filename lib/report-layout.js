// One layout for every QA and pre-release report posted on TED (user,
// 2026-10-28, approved on sample task 92828):
//   - the title, what was checked, and one bold count line;
//   - each thing to fix NUMBERED - TED turns "1. 2. 3." into points with a Done
//     tick - with its details as label / value rows and its screenshot under it;
//   - things that need nothing (correct, "Action: None") listed without a number;
//   - passed checks as plain ticked lines, not points.
// TED drops table borders and colours but keeps the rows aligned.
//
// The reports keep building their own "blocks" ({ name, lines, head?, sub?,
// buf? }); this only draws them. A line is a "Label: value" string, a
// [label, value, isUrl] tuple, a place ("Home - https://..."), an indented
// continuation ("  ..."), "Screenshot: R3", or plain words.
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
// "Action: None" / "Correct" blocks need nothing; any other Action is a to-do.
function isTodo(b) {
  if (b.issue != null) return !!b.issue;
  return (b.lines || []).some((l) => {
    const k = Array.isArray(l) ? l[0] : (String(l).match(LABEL) || [])[1];
    const v = Array.isArray(l) ? l[1] : (String(l).match(LABEL) || [])[2];
    return k === "Action" && !/^None\b/i.test(String(Array.isArray(v) ? v.join(" ") : v || ""));
  });
}
const PASSED = /^Passed\b/i;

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
  const countLine = counts.map(([k, v]) => `${k}: ${v}`).join("  |  ");

  const T = [title, "", ...lines, countLine];
  const H = [`<p><strong>${esc(title)}</strong><br>${lines.map(linkify).join("<br>")}${lines.length ? "<br>" : ""}<strong>${esc(countLine).replace(/ {2}\| {2}/g, " &nbsp;|&nbsp; ")}</strong></p>`];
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
  for (const b of order) {
    if (PASSED.test(b.name || "")) continue;
    if (b.head) { T.push("", String(b.name)); H.push(`<p><br><strong><u>${esc(String(b.name))}</u></strong></p>`); continue; }
    if (b.sub) { T.push("", b.name); H.push(`<p><strong>${esc(b.name)}</strong></p>`); continue; }
    const { rows, shots: ids } = rowsOf(b.lines);
    const numbered = isTodo(b);
    const name = String(b.name || "").replace(/^\d+\.\s+/, "");
    if (numbered) { n++; T.push("", `${n}. ${name}`); H.push(`<ol start="${n}"><li><strong>${esc(name)}</strong></li></ol>`); }
    else { T.push("", String(b.name || "")); H.push(`<p><strong>${esc(name)}</strong></p>`); }
    // The text copy (job page, logs) keeps the report's own lines, one per line.
    for (const l of b.lines || []) T.push(Array.isArray(l) ? `${l[0] ? `${l[0]}: ` : ""}${Array.isArray(l[1]) ? l[1].join(" ") : l[1]}` : String(l));
    // A fixed, unbroken label column: with a long Fix line TED squeezed it to "Eleme / nt" (task 92828).
    if (rows.length) H.push(`<table>${rows.map((r) => `<tr><td ${LABEL_TD}>${r.label ? `<strong>${esc(r.label)}</strong>` : ""}</td><td>${r.parts.map((p) => p.h).join(r.where ? " &middot; " : "<br>")}</td></tr>`).join("")}</table>`);
    for (const id of ids) {
      const s = shotById.get(id);
      if (s) H.push(`<p><img src="data:image/jpeg;base64,${s.buf.toString("base64")}" data-attachment-type="image" data-filename="${esc(s.name || id + ".jpg")}" /></p>`);
    }
    if (b.buf) H.push(`<p><img src="data:image/jpeg;base64,${b.buf.toString("base64")}" data-attachment-type="image" data-filename="${esc(b.bufName || "qa-picture.jpg")}" /></p>`);
  }
  if (passedN) {
    const all = passedBlocks.flatMap((b) => b.lines || []);
    T.push("", `Passed (${all.length})`, ...all);
    H.push(`<p><br><strong><u>PASSED (${all.length})</u></strong><br>${all.map((l) => `&#10003; ${linkify(l)}`).join("<br>")}</p>`);
  }
  if (stamp) { T.push("", stamp); H.push(`<p>${esc(stamp)}</p>`); }
  return { text: T.join("\n"), html: H.join("") };
}

module.exports = { render, rowsOf, isTodo };
