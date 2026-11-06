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
  if (!["remove", "rename", "relink"].includes(op)) return { error: `"${op}" is not a menu change made here` };
  if (!label) return { error: "no menu item was named" };
  if (op !== "remove" && !to) return { error: `the new ${op === "rename" ? "label" : "link"} was not given` };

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

module.exports = { parseMenuView, editMenuView, tokens, REMOVE };
