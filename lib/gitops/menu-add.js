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
    // Unique across EVERY menu in the file, not just this one: the importer maps items by source_id, and Magnolia's
    // two services (13 Nov 2026) got 128/129 — the footer menu's ids — and went live at the header's top level.
    const id = Math.max(0, ...(out.menus || []).flatMap((m) => (m.items || []).map((it) => Number(it.source_id) || 0))) + 1;
    const pid = parent ? parent.source_id : 0;
    // menu_order is one sequence for the whole menu: the site's importer (MenuConfig.php) creates items in that order,
    // so a child numbered before its parent is created first, finds no parent and lands at the top level (Magnolia:
    // two services numbered 1 and 2 under Services at 3, 13 Nov 2026).
    const order = Math.max(0, ...menu.items.map((it) => Number(it.menu_order) || 0)) + 1;
    menu.items.push({ source_id: id, parent_source_id: pid, menu_order: order, title: String(a.title || slug), url: `${SITE}/${slug}/`,
      type: "custom", object: "custom", object_git_id: null, object_slug: null, target: "", attr_title: "", description: "",
      classes: [], xfn: "", elementskit_settings: null });
    notes.push(`/${slug}/ added to "${menu.name}"${parent ? ` under "${parent.title}"` : ""}`);
    changed = true;
  }
  return { doc: out, changed, notes };
}

module.exports = { addMenuItems, mainMenu };
