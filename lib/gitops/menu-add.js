"use strict";
// A new page's link in the site menu (resources/menus.json), added once: under the top item that groups the
// services when there is one ("Services", "Treatments", "Medical Aesthetics"…), else at the top level. Existing
// items are never changed; a page already linked is left alone.

const SITE = "{{SITE_URL}}";

function mainMenu(doc) {
  const menus = (doc && doc.menus) || [];
  return menus.find((m) => /main|primary|header/i.test(`${m.slug} ${m.name}`)) || menus[0] || null;
}

/**
 * @param {object} doc   menus.json
 * @param {{title: string, slug: string}[]} add
 * @returns {{doc: object, changed: boolean, notes: string[]}}
 */
function addMenuItems(doc, add) {
  const out = JSON.parse(JSON.stringify(doc || {}));
  const menu = mainMenu(out);
  // A site whose header lives inside each page has no shared menu: the page ships alone, without a menu link.
  if (!menu) return { doc: out, changed: false, notes: ["not added to the menu: this site has no shared menu (its header is inside each page)"] };
  menu.items = menu.items || [];
  const notes = [];
  let changed = false;
  const parent = menu.items.find((it) => !it.parent_source_id && /service|treatment|aesthetic/i.test(String(it.title || "")));
  for (const a of add || []) {
    const slug = String(a.slug || "").replace(/^\/+|\/+$/g, "");
    if (!slug) continue;
    const linked = menu.items.some((it) => new RegExp(`/${slug}/?$`).test(String(it.url || "")) || it.object_slug === slug);
    if (linked) { notes.push(`/${slug}/ already in "${menu.name}"`); continue; }
    const id = Math.max(0, ...menu.items.map((it) => Number(it.source_id) || 0)) + 1;
    const pid = parent ? parent.source_id : 0;
    const order = Math.max(0, ...menu.items.filter((it) => (it.parent_source_id || 0) === pid).map((it) => Number(it.menu_order) || 0)) + 1;
    menu.items.push({ source_id: id, parent_source_id: pid, menu_order: order, title: String(a.title || slug), url: `${SITE}/${slug}/`,
      type: "custom", object: "custom", object_git_id: null, object_slug: null, target: "", attr_title: "", description: "",
      classes: [], xfn: "", elementskit_settings: null });
    notes.push(`/${slug}/ added to "${menu.name}"${parent ? ` under "${parent.title}"` : ""}`);
    changed = true;
  }
  return { doc: out, changed, notes };
}

module.exports = { addMenuItems, mainMenu };
