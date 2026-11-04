"use strict";
// One text, several copies. Elementor pages often hold the same paragraph two or
// three times - a desktop, a tablet and a phone version of one section, each its
// own element. A request names the text once ("under OUR GALLERY please update the
// content to …"), so every copy must change. The page editor changed one copy of
// three on the Beauty Co homepage and the run said "done" (test bank, 4 Nov).
//
// sync(before, after) works on a page's ::doc view (<!--G99 <id> <key>-->text<!--/G99 <id>-->):
// for each field the edit changed, every OTHER field of the same key that still
// reads exactly the old text, and that the edit did not touch, gets the new text.
// Short texts ("Book Now") repeat on purpose and are left alone.
// Returns { view, synced: [{ id, key }] }.

const MIN_CHARS = 25;
const BLOCK = /<!--G99 (\S+) (\S+)-->([\s\S]*?)<!--\/G99 \1-->/g;
const plain = (s) => String(s || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;| /g, " ").replace(/\s+/g, " ").trim();

function blocks(view) {
  const out = [];
  BLOCK.lastIndex = 0;
  for (let m; (m = BLOCK.exec(view));) {
    const head = m[0].indexOf("-->") + 3;
    out.push({ id: m[1], key: m[2], text: m[3], start: m.index + head, end: m.index + head + m[3].length });
  }
  return out;
}

function sync(before, after) {
  const was = new Map(blocks(before).map((b) => [`${b.id} ${b.key}`, b.text]));
  const now = blocks(after);
  const changed = now.filter((b) => was.has(`${b.id} ${b.key}`) && was.get(`${b.id} ${b.key}`) !== b.text);
  const edits = new Map();
  for (const c of changed) {
    const old = was.get(`${c.id} ${c.key}`);
    if (plain(old).length < MIN_CHARS) continue;
    for (const b of now) {
      if (b === c || edits.has(b) || b.key !== c.key) continue;
      const k = `${b.id} ${b.key}`;
      if (!was.has(k) || was.get(k) !== b.text) continue;          // the edit touched it: its own business
      if (plain(b.text) === plain(old)) edits.set(b, c.text);
    }
  }
  if (!edits.size) return { view: after, synced: [] };
  let view = after;
  for (const b of [...edits.keys()].sort((x, y) => y.start - x.start)) view = view.slice(0, b.start) + edits.get(b) + view.slice(b.end);
  return { view, synced: [...edits.keys()].map((b) => ({ id: b.id, key: b.key })) };
}

module.exports = { sync, blocks, MIN_CHARS };
