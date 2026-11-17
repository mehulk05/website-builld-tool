"use strict";
// Novamira inside an edit run (server.js runEdit), for sites connected through
// /api/novamira/connect. Everything here only reads g99-read/* abilities.
//
//   Step "Plan the edit": readSite() - the site's menus and the pages the request
//     points at, as WordPress holds them. factsText() puts that in the planner's
//     prompt; the menus are kept as the "before" for the check after deploy.
//   Step "Sync registry": verify() - after the deploy, WordPress itself decides
//     the items it can (menu changes, exact words); the rest go to the browser
//     check as before.
//
// A site that is not connected, or a read that fails, changes nothing: the run
// goes on exactly as it did without Novamira.

const norm = (s) => String(s == null ? "" : s).toLowerCase()
  .replace(/&#0?38;|&amp;/g, "&").replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
  .replace(/[‒-―−]/g, "-").replace(/ /g, " ").replace(/\s+/g, " ").trim();
const short = (s, n = 70) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
// "all pages and locations", "every header", "site-wide"
const WANTS_EVERY = /\b(all|every|everywhere|throughout|each|wherever|anywhere|site-?wide|both)\b/i;

/** Paths on the site that the request text links to. */
function pathsInRequest(siteUrl, text, links = []) {
  let host = "";
  try { host = new URL(siteUrl).host.replace(/^www\./, ""); } catch (_) { return []; }
  const out = new Set();
  for (const raw of [...(links || []), ...String(text || "").match(/https?:\/\/[^\s"'<>)]+/gi) || []]) {
    try {
      const u = new URL(String(raw).replace(/[.,;]+$/, ""));
      if (u.host.replace(/^www\./, "") === host) out.add(u.pathname.replace(/\/?$/, "/"));
    } catch (_) { /* not a URL */ }
  }
  return [...out].slice(0, 6);
}

/**
 * What WordPress holds, for the planner and the later check.
 * @returns {Promise<{connected: boolean, menus?: object[], pages?: object[], error?: string}>}
 */
async function readSite(novamira, siteUrl, { text = "", links = [] } = {}) {
  if (!novamira || !siteUrl) return { connected: false };
  const conn = await novamira.get(siteUrl).catch(() => null);
  if (!conn || conn.status === "auth_failed") return { connected: false, ...(conn ? { error: "the stored Application Password was refused" } : {}) };
  const paths = pathsInRequest(siteUrl, text, links);
  try {
    const calls = [{ ability: "g99-read/menus", params: {} }, ...paths.map((path) => ({ ability: "g99-read/post", params: { path } }))];
    const res = await novamira.readMany(siteUrl, calls);
    const menus = res[0].ok ? res[0].data.menus || [] : null;
    const posts = paths.map((path, i) => ({ path, r: res[i + 1] })).filter((x) => x.r.ok).map((x) => ({ path: x.path, ...x.r.data }));
    // The shared templates each page embeds (a banner, a CTA), by name.
    let pages = posts;
    if (posts.length) {
      const tpl = await novamira.readMany(siteUrl, posts.map((p) => ({ ability: "g99-read/elementor-elements", params: { post_id: p.id, widget_type: "template", include_settings: false, limit: 1 } })));
      const ids = [...new Set(tpl.flatMap((t) => (t.ok ? t.data.templates : []).map((x) => x.template_id)))].slice(0, 20);
      const names = ids.length ? await novamira.readMany(siteUrl, ids.map((id) => ({ ability: "g99-read/post", params: { id } }))) : [];
      const title = new Map(ids.map((id, i) => [id, names[i] && names[i].ok ? names[i].data.title : `#${id}`]));
      pages = posts.map((p, i) => ({ ...p, templates: (tpl[i] && tpl[i].ok ? tpl[i].data.templates : []).map((t) => ({ id: t.template_id, title: title.get(t.template_id) })) }));
    }
    return { connected: true, menus, pages, ...(menus ? {} : { error: res[0].error }) };
  } catch (e) {
    return { connected: true, error: e.message };
  }
}

/** The planner's view of it: every menu's tree, and each linked page's facts. */
function factsText(wp) {
  if (!wp || !wp.connected || (!wp.menus && !(wp.pages || []).length)) return "";
  const out = [``, `WHAT WORDPRESS HOLDS (read from the site's database just now; this is the truth where it differs from a screenshot):`];
  const line = (it, depth) => `${"  ".repeat(depth)}- ${it.title}`;
  let room = 9000;
  for (const m of wp.menus || []) {
    const rows = [`MENU "${m.name}"${(m.locations || []).length ? ` (location: ${m.locations.join(", ")})` : ""}:`];
    const walk = (items, depth) => { for (const it of items || []) { rows.push(line(it, depth + 1)); if (depth < 1) walk(it.children, depth + 1); } };
    walk(m.items, 0);
    const block = rows.join("\n");
    if (block.length > room) { out.push(block.slice(0, Math.max(0, room)) + " …"); room = 0; break; }
    room -= block.length;
    out.push(block);
  }
  if ((wp.menus || []).length > 1) out.push(`There are ${(wp.menus || []).length} menus (one per location or header). A request for "all pages", "all locations" or "every menu" means the change in EVERY menu above that has the item - say so in the item's instruction and name each menu.`);
  for (const p of wp.pages || []) {
    const parts = [`PAGE ${p.path}: ${p.type}, ${p.status}`];
    if (p.featured_image) parts.push(`featured image ${p.featured_image.file}`);
    if ((p.templates || []).length) parts.push(`shows shared templates ${p.templates.map((t) => `"${t.title}"`).join(", ")} (a change there changes every page that uses them)`);
    out.push(parts.join("; "));
  }
  return out.join("\n");
}

// ---- after the deploy ------------------------------------------------------------------

/** For each menu, the children of every top-level (or nested) item called `under`, or the top level. */
function listsIn(menu, under) {
  const out = [];
  const walk = (items) => {
    for (const it of items || []) {
      if (under && norm(it.title) === norm(under)) out.push((it.children || []).map((c) => norm(c.title)));
      walk(it.children);
    }
  };
  if (under) walk(menu.items);
  else out.push((menu.items || []).map((c) => norm(c.title)));
  return out;
}

/**
 * A menu item's verdict from WordPress: menus before and after. Null when it cannot say.
 */
function menuVerdict(item, before, after) {
  const m = item && item.menu;
  if (!m || !m.label || !Array.isArray(before) || !Array.isArray(after)) return null;
  const op = String(m.op || "").toLowerCase();
  const label = norm(m.label), under = String(m.under || "").trim();
  const every = WANTS_EVERY.test(`${item.quote || ""} ${item.instruction || ""}`);
  const byName = new Map(after.map((x) => [x.name, x]));
  const rows = [];   // per menu that had the parent: { name, changed }
  for (const b of before) {
    const a = byName.get(b.name);
    if (!a) continue;
    const was = listsIn(b, under), now = listsIn(a, under);
    if (!was.length) continue;
    const had = was.some((l) => l.includes(label));
    const has = now.some((l) => l.includes(label));
    if (op === "remove" || op === "delete") { if (had) rows.push({ name: b.name, changed: !has }); }
    else if (op === "add") rows.push({ name: b.name, changed: has && !had, already: had });
    else if (op === "move") { if (had) rows.push({ name: b.name, changed: JSON.stringify(was) !== JSON.stringify(now) && has }); }
    else if (op === "rename" && m.to) { const to = norm(m.to); if (had) rows.push({ name: b.name, changed: !has && now.some((l) => l.includes(to)) }); }
    else return null;
  }
  if (!rows.length) return null;
  const changed = rows.filter((r) => r.changed), same = rows.filter((r) => !r.changed && !r.already);
  const where = under ? ` under ${short(under)}` : "";
  const names = (rs) => rs.map((r) => `"${r.name}"`).join(", ");
  const verb = { remove: "removed", delete: "removed", add: "added", move: "moved", rename: "renamed" }[op];
  if (!changed.length) return { status: "not_done", note: `WordPress: "${short(m.label)}" is not ${verb}${where} in ${names(same)}` };
  if (same.length && every) return { status: "not_done", note: `WordPress: "${short(m.label)}" ${verb}${where} in ${names(changed)}, but not in ${names(same)} (the request asked for all of them)` };
  return { status: "done", note: `WordPress: "${short(m.label)}" ${verb}${where} in ${names(changed)}${same.length ? `; ${names(same)} unchanged` : ""}`, ...(same.length ? { warn: `${names(same)} still ${op === "add" ? "lack" : "have"} it unchanged` } : {}) };
}

/** An exact-words item's verdict from a g99-read/render-check result. Null when it cannot say. */
function textVerdict(item, check) {
  const rows = (check && check.results) || [];
  const lit = String(item.literal || "").trim();
  const mine = rows.find((r) => norm(r.text) === norm(lit));
  if (!lit || !mine) return null;
  if (mine.on_live_page_uncached === null || mine.in_render === null) return null;
  const old = String(item.replaces || "").trim();
  const oldRow = old ? rows.find((r) => norm(r.text) === norm(old)) : null;
  // The old words still saved: the new ones may contain them, or another copy remains - the browser judges that.
  if (oldRow && oldRow.in_saved_data && !norm(lit).includes(norm(old))) return null;
  if (mine.on_live_page_uncached) {
    return { status: "done", note: `WordPress: "${short(lit)}" is saved and on the live page${mine.on_live_page === false ? " (the cached copy visitors get may show the old page for a while)" : ""}` };
  }
  return { status: "not_done", note: `WordPress: "${short(lit)}" - ${mine.reading}` };
}

/**
 * After the deploy: decide what WordPress can. Sets item.result (how "wordpress")
 * and returns the items left for the browser check.
 * @param {{menusBefore?: object[]}} before what readSite() returned at the plan step
 */
async function verify(novamira, siteUrl, items, before, { pageUrl = (p) => p } = {}) {
  const out = { decided: 0, rest: items, error: null };
  if (!novamira || !siteUrl || !items.length) return out;
  const conn = await novamira.get(siteUrl).catch(() => null);
  if (!conn || conn.status === "auth_failed") return out;
  const rest = [];
  try {
    const menuItems = items.filter((it) => it.kind === "menu" && it.menu && it.menu.label);
    let menusAfter = null;
    if (menuItems.length && before && Array.isArray(before.menus)) menusAfter = (await novamira.read(siteUrl, "g99-read/menus", {})).menus || null;
    const textItems = items.filter((it) => it.kind === "text" && String(it.literal || "").trim());
    const checks = new Map();
    for (const it of textItems) {
      const page = (it.pages || []).find((p) => p !== "header" && p !== "footer") || "/";
      const key = `${page}\n${it.literal}\n${it.replaces || ""}`;
      if (!checks.has(key)) {
        const texts = [it.literal, ...(it.replaces ? [it.replaces] : [])].map((t) => String(t).slice(0, 500));
        checks.set(key, await novamira.read(siteUrl, "g99-read/render-check", { path: pageUrl(page), texts }).catch((e) => ({ error: e.message })));
      }
      it._wpCheck = checks.get(key);
    }
    for (const it of items) {
      let v = null;
      if (menuItems.includes(it) && menusAfter) v = menuVerdict(it, before.menus, menusAfter);
      else if (textItems.includes(it) && it._wpCheck && !it._wpCheck.error) v = textVerdict(it, it._wpCheck);
      delete it._wpCheck;
      if (!v) { rest.push(it); continue; }
      it.result = { status: v.status, how: "wordpress", note: v.note, ...(v.warn ? { warn: v.warn } : {}) };
      out.decided++;
    }
    out.rest = rest;
  } catch (e) {
    out.error = e.message;
    out.rest = items.filter((it) => !(it.result && it.result.how === "wordpress"));
  }
  return out;
}

module.exports = { readSite, factsText, verify, menuVerdict, textVerdict, pathsInRequest, listsIn };
