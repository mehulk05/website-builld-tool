// Three-way merge of JSON trees — for undoing a change after other edits
// landed on the same file.
//
// Ported from g99-desk's JsonThreeWayMerge. The reason it exists here: every
// save in WordPress admin is synced back to the repository as a commit, so the
// file a revision changed has usually changed again by the time someone clicks
// Undo. `git revert` compares LINES, and a page is one enormous JSON value, so
// two unrelated edits — a heading in section three, a colour in section nine —
// collide, and the undo is refused though nothing actually disagrees. Merging
// TEXT is worse: the support team saw a human-merged pull request produce
// invalid JSON that blocked every deploy on the site. This merges the TREES, so
// the result is valid JSON by construction, and it stops — rather than picks a
// side — where both edits changed the same value.
//
// At every node, three versions: base, ours, theirs.
//   ours == base   → only theirs changed it: take theirs
//   theirs == base → only ours changed it: take ours
//   ours == theirs → the same change: take it
//   both differ    → recurse into objects and identified arrays; a leaf is a CONFLICT
//
// Arrays are matched by identity, never by position: Elementor elements by `id`,
// repeater rows by `_id`, menu items by `source_id`. An array without a unique
// key on every item changed on both sides is a conflict — an edit cannot be told
// from a replacement in an anonymous list.
//
// For an undo: base = the file right after the change, ours = the file right
// before it (what the change undoes to), theirs = the file now.
"use strict";

const IDENTITY_KEYS = ["id", "_id", "source_id"];

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
function equal(a, b) {
  if (a === undefined || a === null) return b === undefined || b === null;
  if (b === undefined || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b) || typeof a !== typeof b) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => equal(x, b[i]));
  if (isObj(a)) {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && equal(a[k], b[k]));
  }
  return a === b;
}

// The array as key → item, or null when its items cannot all be identified by
// one key without repeats. An absent array is null too: created on one side and
// changed on the other, it has no base to align against.
function byIdentity(arr) {
  if (!Array.isArray(arr)) return null;
  if (!arr.length) return new Map();
  for (const key of IDENTITY_KEYS) {
    const out = new Map();
    let ok = true;
    for (const item of arr) {
      const k = isObj(item) && item[key] != null ? String(item[key]) : "";
      if (!k || out.has(k)) { ok = false; break; }
      out.set(k, item);
    }
    if (ok) return out;
  }
  return null;
}

const preview = (v) => { const s = v === undefined ? "nothing" : JSON.stringify(v); return s.length > 60 ? s.slice(0, 57) + "…" : s; };

function mergeNode(where, base, ours, theirs, conflicts) {
  if (equal(ours, base)) return theirs;
  if (equal(theirs, base)) return ours;
  if (equal(ours, theirs)) return ours;
  if (isObj(ours) && isObj(theirs) && (base === undefined || base === null || isObj(base))) {
    const out = {};
    const keys = new Set([...Object.keys(isObj(base) ? base : {}), ...Object.keys(ours), ...Object.keys(theirs)]);
    for (const k of keys) {
      const v = mergeNode(where ? `${where}.${k}` : k, isObj(base) ? base[k] : undefined, ours[k], theirs[k], conflicts);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (Array.isArray(ours) && Array.isArray(theirs) && (base === undefined || base === null || Array.isArray(base))) {
    const b = byIdentity(base), o = byIdentity(ours), t = byIdentity(theirs);
    if (!b || !o || !t) {
      conflicts.push(`${where || "the file"} (a list without ids, changed on both sides)`);
      return undefined;
    }
    const merged = new Map();
    for (const k of new Set([...b.keys(), ...o.keys(), ...t.keys()])) {
      const v = mergeNode(`${where}[${k}]`, b.get(k), o.get(k), t.get(k), conflicts);
      if (v !== undefined) merged.set(k, v);
    }
    // Their order is the spine; ours-only items go after the item they followed on our side.
    const placed = [...t.keys()].filter((k) => merged.has(k));
    const ourOrder = [...o.keys()];
    for (const k of ourOrder) {
      if (placed.includes(k) || !merged.has(k)) continue;
      let at = 0;
      for (let i = ourOrder.indexOf(k) - 1; i >= 0; i--) { const p = placed.indexOf(ourOrder[i]); if (p >= 0) { at = p + 1; break; } }
      placed.splice(at, 0, k);
    }
    return placed.map((k) => merged.get(k));
  }
  conflicts.push(`${where || "the file"} (the undo wants ${preview(ours)}, the page now has ${preview(theirs)})`);
  return undefined;
}

/**
 * @returns {{ merged: any, conflicts: string[] }} merged is undefined when there were conflicts
 */
function merge(base, ours, theirs) {
  const conflicts = [];
  const merged = mergeNode("", base, ours, theirs, conflicts);
  return conflicts.length ? { merged: undefined, conflicts } : { merged, conflicts };
}

module.exports = { merge, byIdentity, equal };
