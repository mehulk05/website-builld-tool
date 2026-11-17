"use strict";
// Remove, rename or relink a menu item by what a person calls it - without asking
// a model to rewrite the whole menu view.
//
// Gig Harbor TED 95343 (6 Nov 2026): "remove BBL Moxi from the injectables menu".
// The site has a menu NAMED "INJECTABLES" (a footer list, no BBL Moxi in it) and,
// in the header menu, an ITEM "Injectables" with "BBL and Moxi Laser" under it.
// The model was handed all eight menus, looked at the wrong one, and returned
// every line as it was: "nothing changed". Finding the item is not a judgement
// call, so it is done here, and the edited view goes through the same writer
// (gitops-json applyMenu) as a model's would.
//
// Works on the menus.json::doc view, whose item lines read
//   (under "Parent") <!--G99 <slug>-<id> title-->Label<!--/G99 ...-->  link: <!--G99 ... url-->...
// under a header line  MENU "Name" (slug: x).

const REMOVE = "[[REMOVE]]";
const ENT = { amp: "&", "#038": "&", "#38": "&", quot: '"', "#039": "'", "#39": "'", apos: "'", nbsp: " " };
const STOP = new Set(["and", "the", "a", "an", "of", "for", "to", "menu", "item", "page", "link"]);

const decode = (s) => String(s || "").replace(/&([a-z#0-9]+);/gi, (m, k) => (k.toLowerCase() in ENT ? ENT[k.toLowerCase()] : m));
const tokens = (s) => decode(s).toLowerCase()
  .replace(/<[^>]*>/g, " ").replace(/[™®©]/g, "").replace(/&/g, " ")
  .replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter((t) => t && !STOP.has(t));
const same = (a, b) => tokens(a).join(" ") === tokens(b).join(" ");
// "BBL Moxi" names "BBL and Moxi Laser": every word the person used is in the label.
const names = (said, label) => { const s = tokens(said), l = new Set(tokens(label)); return s.length > 0 && s.every((t) => l.has(t)); };

/** Every item line of a menus.json::doc view. */
function parseMenuView(view) {
  const out = [];
  let menu = null;
  for (const line of String(view || "").split("\n")) {
    const h = line.match(/^MENU "(.*)" \(slug: ([^)]*)\)\s*$/);
    if (h) { menu = { name: h[1], slug: h[2] }; continue; }
    const t = line.match(/<!--G99 ([A-Za-z0-9_-]+) title-->([\s\S]*?)<!--\/G99 \1-->/);
    if (!t || !menu) continue;
    const under = (line.match(/^\s*\(under "(.*?)"\)\s/) || [])[1] || "";
    out.push({ menu: menu.name, slug: menu.slug, id: t[1], title: t[2], under });
  }
  return out;
}

/**
 * @param {string} view  the menus.json::doc view
 * @param {{op: string, label: string, under?: string, menu?: string, to?: string}} want
 * @returns {{content?: string, changed?: object[], error?: string}}
 */
function editMenuView(view, want) {
  const op = String((want && want.op) || "").toLowerCase();
  const label = String((want && want.label) || "").trim();
  const under = String((want && want.under) || "").trim();
  const inMenu = String((want && want.menu) || "").trim();
  const to = String((want && want.to) || "").trim();
  if (!["remove", "rename", "relink", "move"].includes(op)) return { error: `"${op}" is not a menu change made here` };
  if (!label) return { error: "no menu item was named" };
  if (op === "move") {
    if (!want.place || !want.place.at) return { error: "where to move it was not said" };
  } else if (op !== "remove" && !to) return { error: `the new ${op === "rename" ? "label" : "link"} was not given` };

  const items = parseMenuView(view);
  const byLabel = items.filter((i) => i.title !== REMOVE && (same(label, i.title) || names(label, i.title)));
  // An exact label wins over a partial one ("Botox" must not also take "Underarm Botox").
  const exact = byLabel.filter((i) => same(label, i.title));
  let hits = exact.length ? exact : byLabel;
  if (inMenu) {
    const m = hits.filter((i) => same(inMenu, i.menu) || same(inMenu, i.slug));
    // "the injectables menu" can be a menu or an item: only a menu that has the item counts as one.
    if (m.length) hits = m;
  }
  if (under) hits = hits.filter((i) => same(under, i.under) || names(under, i.under));
  else if (inMenu && !hits.some((i) => same(inMenu, i.menu) || same(inMenu, i.slug))) {
    // Named as "the X menu" but X is not a menu holding it: X is the item it sits under.
    const asParent = hits.filter((i) => same(inMenu, i.under) || names(inMenu, i.under));
    if (asParent.length) hits = asParent;
  }

  const where = (i) => `"${decode(i.title)}" ${i.under ? `under "${decode(i.under)}" ` : ""}in "${decode(i.menu)}"`;
  if (!hits.length) {
    const near = byLabel.length ? ` The menus have: ${byLabel.slice(0, 6).map(where).join("; ")}.` : "";
    return { error: `no menu item "${label}"${under || inMenu ? ` under "${under || inMenu}"` : ""}.${near}` };
  }
  // The same item in two places with different parents, and nothing said which: ask, do not guess.
  const parents = new Set(hits.map((i) => tokens(i.under).join(" ")));
  if (parents.size > 1 && !under && !inMenu) {
    return { error: `"${label}" is in the menu more than once: ${hits.slice(0, 6).map(where).join("; ")}. Which one?` };
  }

  if (op === "move") return moveInView(String(view), hits, want.place, where);

  let content = String(view);
  for (const i of hits) {
    if (op === "relink") {
      const re = new RegExp(`(<!--G99 ${i.id} url-->)[\\s\\S]*?(<!--\\/G99 ${i.id}-->)`);
      content = content.replace(re, (_, a, b) => a + to + b);
    } else {
      const re = new RegExp(`(<!--G99 ${i.id} title-->)[\\s\\S]*?(<!--\\/G99 ${i.id}-->)`);
      content = content.replace(re, (_, a, b) => a + (op === "remove" ? REMOVE : to) + b);
    }
  }
  return { content, changed: hits.map((i) => ({ menu: decode(i.menu), title: decode(i.title), under: decode(i.under) })) };
}

// ---- moves ---------------------------------------------------------------------------
// "Move Weight Loss to the top of the Wellness list, in every menu": a model handed
// the whole view reordered the Master Menu only and left Atlanta and Beverly Hills as
// they were (Gentle Giant, edit-1794905382178, 17 Nov; PR #35 the day before). In the
// view the order of a menu's lines IS its order, so the move is made here, in every
// menu that has the item under that parent - the same reach as a removal.

/**
 * Where the sender wants it, from their words (the quote first, then the instruction).
 * @returns {{at: 'first'|'last'|'after'|'before', ref?: string}|null}
 */
function movePlace(...texts) {
  for (const raw of texts) {
    const s = String(raw || "");
    if (!s.trim()) continue;
    if (/\b(?:to the (?:very )?(?:top|start|beginning|front)|(?:at|on) the (?:very )?top|top of|first(?: one| item| place| position| on| in)?|1st|number one|#\s?1)\b/i.test(s)) return { at: "first" };
    if (/\b(?:to the (?:very )?(?:bottom|end)|(?:at|on) the (?:very )?bottom|bottom of|end of|last(?: one| item| place| position| on| in)?)\b/i.test(s)) return { at: "last" };
    const q = `["“”'‘’]?([^"“”'‘’.,;\\n]{2,60}?)["“”'‘’]?(?=[.,;\\n]|\\s+(?:in|on|under|within|and|so)\\b|$)`;
    const after = s.match(new RegExp(`\\b(?:right |just |directly )?(?:after|below|beneath|following)\\s+${q}`, "i"));
    if (after) return { at: "after", ref: after[1].trim() };
    const before = s.match(new RegExp(`\\b(?:right |just |directly )?(?:before|above|ahead of|in front of)\\s+${q}`, "i"));
    if (before) return { at: "before", ref: before[1].trim() };
  }
  return null;
}

function moveInView(view, hits, place, where) {
  const lines = view.split("\n");
  // Each menu's lines: [start, end) of its block, with the parsed item on each line.
  const parsed = lines.map((line) => {
    const t = line.match(/<!--G99 ([A-Za-z0-9_-]+) title-->([\s\S]*?)<!--\/G99 \1-->/);
    return t ? { id: t[1], title: t[2], under: (line.match(/^\s*\(under "(.*?)"\)\s/) || [])[1] || "" } : null;
  });
  const changed = [], already = [];
  for (const hit of hits) {
    const at = parsed.findIndex((p) => p && p.id === hit.id);
    if (at < 0) continue;
    // The menu's block: from its MENU header to the next one.
    let start = at; while (start > 0 && !/^MENU "/.test(lines[start])) start--;
    let end = at + 1; while (end < lines.length && !/^MENU "/.test(lines[end])) end++;
    // The item, and every line under it (its whole branch), moves together.
    const branchOf = (i) => {
      const ids = new Set([i]), titles = [parsed[i].title];
      for (let k = start; k < end; k++) {
        if (ids.has(k) || !parsed[k]) continue;
        if (titles.some((t) => same(parsed[k].under, t))) { ids.add(k); titles.push(parsed[k].title); k = start - 1; }
      }
      return [...ids].sort((a, b) => a - b);
    };
    const siblings = [];
    for (let k = start; k < end; k++) if (parsed[k] && same(parsed[k].under, hit.under) && parsed[k].title !== REMOVE) siblings.push(k);
    const others = siblings.filter((k) => k !== at);
    let anchor = null, after = false;
    if (place.at === "first") anchor = others[0];
    else if (place.at === "last") { anchor = others[others.length - 1]; after = true; }
    else {
      const ref = others.find((k) => same(place.ref, parsed[k].title)) ?? others.find((k) => names(place.ref, parsed[k].title));
      if (ref === undefined) return { error: `there is no "${place.ref}" next to ${where(hit)} to move it ${place.at}` };
      anchor = ref; after = place.at === "after";
    }
    if (anchor === undefined || anchor === null) { already.push(hit); continue; }
    const order = siblings.slice().sort((a, b) => a - b);
    const want = order.filter((k) => k !== at);
    want.splice(want.indexOf(anchor) + (after ? 1 : 0), 0, at);
    if (want.every((k, i) => k === order[i])) { already.push(hit); continue; }
    // Rebuild the block: the siblings' branches in their new order, in the slots the old order held.
    const branches = new Map(order.map((k) => [k, branchOf(k)]));
    const inBranch = new Set([...branches.values()].flat());
    const firstSlot = Math.min(...inBranch), lastSlot = Math.max(...inBranch);
    const middle = [];
    for (let k = firstSlot; k <= lastSlot; k++) if (!inBranch.has(k)) middle.push(k);   // lines between that belong to no sibling (kept after)
    const rebuilt = [...want.flatMap((k) => branches.get(k)), ...middle];
    const block = rebuilt.map((k) => lines[k]), blockParsed = rebuilt.map((k) => parsed[k]);
    lines.splice(firstSlot, block.length, ...block);
    parsed.splice(firstSlot, blockParsed.length, ...blockParsed);
    changed.push(hit);
  }
  if (!changed.length && !already.length) return { error: `no ${where(hits[0])} could be moved` };
  const tell = (i) => ({ menu: decode(i.menu), title: decode(i.title), under: decode(i.under) });
  return { content: lines.join("\n"), changed: changed.map(tell), already: already.map(tell) };
}

module.exports = { parseMenuView, editMenuView, movePlace, tokens, REMOVE };
