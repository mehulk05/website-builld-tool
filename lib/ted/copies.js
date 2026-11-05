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

// The same for links. In a page's ::links view a button reads
//   [ec79899] button "Explore Treatments" → page "Treatments" (/treatments/)
// The hero's desktop, tablet and phone copies are three such lines. A
// "LINK <ref> TO <url>" for one of them is given to the others with the same
// words and the same old target (test bank, Beauty Co hero, 4 Nov: 1 of 3 relinked).
// syncLinks(view, content) -> { content, added: [ref] }
function syncLinks(view, content) {
  const rows = new Map();
  for (const m of String(view || "").matchAll(/^\s*\[([^\]]+)\]\s+(\w+)\s+"([^"]*)"\s+→\s+(.*)$/gm)) rows.set(m[1], { kind: m[2], label: m[3].trim().toLowerCase(), to: m[4].trim() });
  const added = [];
  const lines = String(content || "").split(/\r?\n/);
  const named = new Set(lines.map((l) => (l.trim().match(/^(?:[-*]\s+)?(?:LINK|UNLINK|TAB)\s+(\S+)/) || [])[1]).filter(Boolean));
  const out = [];
  for (const l of lines) {
    out.push(l);
    const m = l.trim().match(/^(?:[-*]\s+)?LINK\s+(?!WORDS\b)(\S+)\s+TO\s+(.+)$/);
    const me = m && rows.get(m[1]);
    if (!me || me.label.length < 3) continue;
    for (const [ref, r] of rows) {
      if (ref === m[1] || named.has(ref) || r.kind !== me.kind || r.label !== me.label || r.to !== me.to) continue;
      out.push(`LINK ${ref} TO ${m[2]}`);
      named.add(ref);
      added.push(ref);
    }
  }
  return { content: out.join("\n"), added };
}

module.exports = { sync, syncLinks, blocks, MIN_CHARS };
