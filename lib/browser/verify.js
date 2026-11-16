"use strict";
/**
 * Was each requested change made on the live page, and did anything else change?
 *
 * Works on two Site Inspector snapshots of the same page (lib/browser/inspector.js):
 * one taken before the edit, one after the deploy. Each answer comes from DOM
 * facts - the words the page shows, the Elementor elements the edit touched, their
 * links, images, styles and visibility at desktop, tablet and mobile - rather than
 * from a model reading a photograph. An item it cannot settle that way is "unsure"
 * and goes to the photo check as before; "unsure" never overturns a change the
 * repository diff already confirmed.
 *
 * verifyItem(item, before, after) -> { status: "done"|"not_done"|"unsure", how: "browser", note }
 *   item: a checklist item (lib/ted/understand.js) plus what the edit recorded on it:
 *         ids { changed, removed, added } (Elementor element ids), removed (texts),
 *         imaged / linked ({ to }).
 * collateral(before, after, touchedIds) -> [{ viewports, what, text }]
 */

const PLACEHOLDER = require("../ted/placeholder");
const OWN = /^(wp-page|wp-post|single|single-page|single-post)$/i;
// Widgets whose words change by themselves: feeds, reviews, counters, post lists.
const LIVE_WIDGET = /testimonial|review|instagram|feed|counter|countdown|posts|loop|archive|google_reviews|trustindex|social|calendar/i;
const VP_WORD = { desktop: "desktop", tablet: "tablet", mobile: "mobile" };

// What a visitor reads, compared fairly: case (CSS uppercases titles), curly and
// straight quotes, every kind of dash, non-breaking spaces.
const norm = (s) => String(s == null ? "" : s).toLowerCase()
  .replace(/[‘’‚‛′`]/g, "'").replace(/[“”„″]/g, '"')
  .replace(/[‒-―−]/g, "-").replace(/ /g, " ").replace(/\s+/g, " ").trim();
const short = (s, n = 70) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
// The part of the old words that the new ones do not share. Old text that opens
// like the new text was reported as '"At Beauty Co, we combine…" is gone' while
// those words were on the page on purpose (TED 95015); name what really went.
function dropped(old, lit) {
  const o = String(old || "").replace(/\s+/g, " ").trim(), l = String(lit || "").replace(/\s+/g, " ").trim();
  let k = 0;
  while (k < o.length && k < l.length && o[k].toLowerCase() === l[k].toLowerCase()) k++;
  return k >= 15 && k < o.length ? "…" + o.slice(k).trim() : o;
}
const isOwn = (e) => !!(e && e.doc && OWN.test(e.doc.type));
const views = (snap) => Object.entries((snap && snap.views) || {}).filter(([, v]) => v && !v.error && Array.isArray(v.elements) && v.elements.length);
const vpList = (vps) => vps.map((v) => VP_WORD[v] || v).join(", ");

// Another Elementor document printed on the page, in words a person recognises.
const docWord = (d) => !d ? "a shared template"
  : /header/i.test(d.type) ? "the site header" : /footer/i.test(d.type) ? "the site footer"
  : /popup/i.test(d.type) ? "a pop-up" : `a shared Elementor template (#${d.id})`;
const result = (status, note) => ({ status, how: "browser", note });
const done = (note) => result("done", note);
const notDone = (note) => result("not_done", note);
const unsure = (note) => result("unsure", note);

/** Elements whose words contain `needle`, smallest first (the heading, not the section around it). */
function find(view, needle, { own = true } = {}) {
  const n = norm(needle);
  if (!n) return [];
  return view.elements.filter((e) => e.text && (!own || isOwn(e)) && norm(e.text).includes(n))
    .sort((a, b) => a.text.length - b.text.length);
}
const byId = (view, id) => view.elements.filter((e) => e.id === id);
const inIds = (e, ids) => (e.ids || [e.id]).some((x) => ids.has(x));

function idsOf(item) {
  const ids = item.ids || {};
  return { changed: [...(ids.changed || [])], removed: [...(ids.removed || [])], added: [...(ids.added || [])] };
}

// ---- per kind -------------------------------------------------------------------------

function checkText(item, before, after) {
  const lit = String(item.literal || "").trim();
  // A removal names its words in `replaces`, or the edit recorded what it took out.
  const gone = [String(item.replaces || "").trim(), ...(item.literal ? [] : (item.removed || []))].filter(Boolean);
  if (!lit && !gone.length) return null;
  const vs = views(after);
  if (!vs.length) return unsure("the page could not be opened in the browser");
  // When the edit says which elements it changed, the old words only have to be
  // gone from those: "Book Now" elsewhere on the page is not the one that was asked.
  const scope = new Set(idsOf(item).changed);
  const prev = new Map(views(before));
  const shown = [], left = [], elsewhere = [], sharedAt = [];
  for (const [vp, v] of vs) {
    if (lit && find(v, lit).some((e) => e.visible || e.fold)) shown.push(vp);
    // The new words in the site header or footer (TED 86395: "Terms and Conditions"
    // in the footer template). Counted only where the edit touched that element or
    // the words were not there before, so a copy that was always in the footer
    // cannot pass for the change.
    else if (lit) {
      const b = prev.get(vp);
      const was = b ? find(b, lit, { own: false }).filter((e) => !isOwn(e)) : [];
      const hit = find(v, lit, { own: false }).find((e) => !isOwn(e) && (e.visible || e.fold) && (inIds(e, scope) || !was.length));
      if (hit) { shown.push(vp); sharedAt.push(docWord(hit.doc)); }
    }
    for (const g of gone) {
      // The new wording can contain the old ("Tier 01" -> "Tier 01+"): only the old
      // wording standing on its own counts as still there.
      // A block that reads exactly the old words is another copy of the same thing
      // (a separate phone copy, say) and counts even when the edit did not touch it:
      // an edit made in the wrong copy must not pass.
      const hits = find(v, g).filter((e) => !(lit && norm(e.text).includes(norm(lit))) && (!scope.size || inIds(e, scope) || norm(e.text) === norm(g)));
      // A removed heading still "shows" only where a whole block reads that way.
      const still = item.literal ? hits : hits.filter((e) => norm(e.text) === norm(g) || (norm(e.text).startsWith(norm(g)) && e.text.length - g.length <= 15));
      if (still.some((e) => e.visible || e.fold)) left.push(vp);
      const shared = find(v, g, { own: false }).filter((e) => !isOwn(e) && !(lit && norm(e.text).includes(norm(lit))) && (norm(e.text) === norm(g) || norm(e.text).startsWith(norm(g))));
      if (shared.length) elsewhere.push(docWord(shared[0].doc));
    }
  }
  const all = vs.map(([vp]) => vp);
  // Which screens must show the change: the ones the request names; otherwise
  // every screen the old words (or the edited element) showed on before, plus the
  // one the sender's screenshot was taken on. Without either, any screen will do.
  const want = screensWanted(item, before, all, gone, scope);
  const missing = lit ? (want ? want.filter((vp) => !shown.includes(vp)) : (shown.length ? [] : all)) : [];
  if (lit && missing.length === (want || all).length) return notDone(`"${short(lit)}" is not on the page (checked in the browser on ${vpList(all)})`);
  if (missing.length) return notDone(`"${short(lit)}" shows on ${vpList(shown)} but not on ${vpList(missing)}`);
  const leftWanted = [...new Set(left)].filter((vp) => !want || want.includes(vp));
  if (leftWanted.length) return notDone(`"${short(gone[0])}" still shows on the page on ${vpList(leftWanted)}`);
  // The block that shows the new words must not still carry the old ones around
  // them. TED 95015: the footer read "…your individual goals.bore et dolore magna
  // aliqua…" and passed twice, because the old words checked were gone and the
  // leftovers sat in the same block as the new ones.
  if (lit) {
    for (const [vp, v] of vs) {
      const host = find(v, lit, { own: false }).find((e) => e.visible || e.fold);
      if (!host) continue;
      const filler = PLACEHOLDER.leftover(host.text, lit);
      if (filler) return notDone(`"${short(lit)}" shows, but placeholder text is still next to it on ${VP_WORD[vp] || vp}: "${short(filler)}"`);
      const rest = norm(host.text).split(norm(lit)).join(" ").replace(/[^a-z0-9]+/g, " ").trim();
      if (item.whole && rest.length > 3) return notDone(`"${short(lit)}" shows, but the old text around it is still there on ${VP_WORD[vp] || vp}: "${short(rest)}"`);
    }
  }
  const parts = [];
  if (lit) parts.push(`shows "${short(lit)}"${sharedAt.length ? ` in ${sharedAt[0]}` : ""}${shown.length < all.length ? ` on ${vpList(shown)}` : ""}`);
  if (gone.length) parts.push(`"${short(dropped(gone[0], lit))}" is gone from the page${want && want.length < all.length ? ` on ${vpList(want)}` : ""}${elsewhere.length ? ` (the same words still show in ${[...new Set(elsewhere)][0]}, which is not part of this page)` : ""}`);
  const r = done(`checked in the browser on ${vpList(all)}: ${parts.join("; ")}`);
  const warn = otherScreensChanged(item, before, after, gone, lit, scope);
  if (warn) r.warn = warn;
  return r;
}

const deviceList = (item) => (Array.isArray(item.devices) ? item.devices : []).filter((d) => VP_WORD[d]);
const ownVisible = (v, text, scope) => find(v, text).some((e) => (e.visible || e.fold) && (!scope || !scope.size || inIds(e, scope)));
function screensWanted(item, before, all, gone, scope) {
  const devices = deviceList(item).filter((d) => all.includes(d));
  if (devices.length) return devices;
  const prev = new Map(views(before));
  const want = new Set();
  for (const vp of all) {
    const b = prev.get(vp);
    if (!b) continue;
    if (gone.some((g) => ownVisible(b, g, scope))) want.add(vp);
    if (scope && scope.size && b.elements.some((e) => e.visible && scope.has(e.id))) want.add(vp);
  }
  for (const d of item.seenOn || []) if (all.includes(d)) want.add(d);
  return want.size ? all.filter((vp) => want.has(vp)) : null;
}
// A change for some screens only: the others must look as they did. Returns a
// sentence for "Please check", or "".
function otherScreensChanged(item, before, after, gone, lit, scope) {
  const devices = deviceList(item);
  if (!devices.length) return "";
  const prev = new Map(views(before)), next = new Map(views(after));
  const changed = [];
  for (const [vp, b] of prev) {
    if (devices.includes(vp) || !next.has(vp)) continue;
    const a = next.get(vp);
    const oldGone = gone.some((g) => ownVisible(b, g) && !ownVisible(a, g));
    const newCame = lit && !ownVisible(b, lit) && ownVisible(a, lit);
    if (oldGone || newCame) changed.push(vp);
  }
  return changed.length ? `also changed on ${vpList(changed)}, though the request was for ${vpList(devices)} only` : "";
}

// The address an item asks a link to go to: a full URL, or a path on the site.
function wantedHref(item) {
  const src = `${item.literal || ""} ${item.instruction || ""}`;
  const m = src.match(/https?:\/\/[^\s"'<>)]+/i) || src.match(/(?:^|\s)(\/[a-z0-9][\w\-/]*\/?)(?=[\s,.;)]|$)/i);
  return m ? (m[1] || m[0]).trim().replace(/[.,;]+$/, "") : "";
}
const hrefKey = (h) => { try { const u = new URL(h, "https://x.invalid"); u.searchParams.delete("g99check"); return (u.host === "x.invalid" ? "" : u.host.replace(/^www\./, "")) + u.pathname.replace(/\/+$/, "") + u.search + u.hash; } catch (_) { return String(h || "").replace(/\/+$/, ""); } };
const sameHref = (a, b) => { const x = hrefKey(a), y = hrefKey(b); return x === y || (!/^[a-z0-9.-]+\./i.test(y) && x.endsWith(y)) || (!/^[a-z0-9.-]+\./i.test(x) && y.endsWith(x)); };

function checkLink(item, before, after) {
  const want = wantedHref(item);
  const ids = new Set([...idsOf(item).changed, ...idsOf(item).added]);
  const label = String(item.quote || "").trim();
  const vs = views(after);
  if (!vs.length) return unsure("the page could not be opened in the browser");
  const newTab = /new (tab|window)/i.test(`${item.instruction || ""} ${item.title || ""}`);
  let checked = 0;
  const bad = [];
  for (const [vp, v] of vs) {
    const links = v.elements.filter((e) => e.tag === "a" && ((ids.size && inIds(e, ids)) || (!ids.size && label && norm(e.text) === norm(label))));
    for (const a of links) {
      checked++;
      if (want && !sameHref(a.href, want)) bad.push(`${vp}: "${short(a.text, 40)}" goes to ${a.href}`);
      if (newTab && a.target !== "_blank") bad.push(`${vp}: "${short(a.text, 40)}" does not open in a new tab`);
    }
  }
  if (!checked) return null;
  if (bad.length) return notDone(bad[0]);
  if (!want && !newTab) {
    // No address to compare with: the link must at least differ from before.
    if (!views(before).length) return null;
    return unsure("the link was changed, but the request names no address to check it against");
  }
  return done(`checked in the browser on ${vpList(vs.map(([vp]) => vp))}: ${checked} link${checked === 1 ? "" : "s"}${want ? ` go to ${want}` : ""}${newTab ? ", opening in a new tab" : ""}`);
}

function checkImage(item, before, after) {
  // Alt text is for screen readers: not on the page to see. The change in the
  // page's settings is the evidence.
  if ((item.imaged || []).length && item.imaged.every((x) => x.alt)) return unsure("alt text is set on the picture; a screen reader reads it, the page does not show it");
  const ids = new Set([...idsOf(item).changed, ...idsOf(item).added]);
  const files = (item.imaged || []).filter((x) => !x.alt).map((x) => String(x.to || "").split("/").pop().replace(/\.[a-z0-9]+$/i, "").toLowerCase()).filter(Boolean);
  const vs = views(after);
  if (!vs.length) return unsure("the page could not be opened in the browser");
  const imgs = [];
  for (const [vp, v] of vs) {
    for (const e of v.elements) {
      const src = e.img ? e.img.current || e.img.src : e.bg;
      if (!src) continue;
      const file = src.split("/").pop().split("?")[0].replace(/-\d{2,5}x\d{2,5}(?=\.)/, "").replace(/\.[a-z0-9]+$/i, "").toLowerCase();
      if ((ids.size && inIds(e, ids)) || (files.length && files.some((f) => file.startsWith(f) || f.startsWith(file)))) imgs.push({ vp, e, src, file });
    }
  }
  if (!imgs.length) return files.length ? notDone(`the new picture (${files[0]}) is not on the page`) : null;
  // A picture that fails to load collapses to 0x0, so "visible" is no test of it:
  // it is broken unless the page hides it on purpose. On purpose includes a
  // section hidden on that screen: the browser never loads a lazy picture there,
  // and "does not load on mobile" for a section set to hide on mobile stopped a
  // finished run (TED 92866, Beauty Co, 28 Oct). Hidden means set to
  // display:none on that screen — the picture's own widget or a section around
  // it — not merely 0x0, which a broken picture's widget collapses to as well.
  const hiddenOn = (x) => {
    const v = (views(after).find(([vp]) => vp === x.vp) || [])[1];
    const around = new Set(x.e.ids || [x.e.id]);
    return !!v && v.elements.some((e) => e.kind && around.has(e.id) && e.style && e.style.display === "none");
  };
  const broken = imgs.filter((x) => x.e.img && !x.e.img.loaded && x.e.style.display !== "none" && !hiddenOn(x));
  if (broken.length) return notDone(`the picture does not load on ${broken[0].vp} (${short(broken[0].src, 90)})`);
  if (files.length && !imgs.some((x) => files.some((f) => x.file.startsWith(f) || f.startsWith(x.file)))) return notDone(`the page still shows ${imgs[0].file}, not ${files[0]}`);
  return done(`checked in the browser on ${vpList([...new Set(imgs.map((x) => x.vp))])}: the picture loads${files.length ? ` (${files[0]})` : ""}`);
}

const DEVICE = /\b(mobile|phone|tablet|desktop|computer)s?\b/i;
function checkLayout(item, before, after) {
  const { changed, removed, added } = idsOf(item);
  if (!changed.length && !removed.length && !added.length) return null;
  const vs = views(after);
  if (!vs.length) return unsure("the page could not be opened in the browser");
  for (const id of removed) {
    const where = vs.filter(([, v]) => byId(v, id).some((e) => e.id === id && e.visible)).map(([vp]) => vp);
    if (where.length) return notDone(`the removed element (${id}) still shows on ${vpList(where)}`);
  }
  for (const id of added) {
    if (!vs.some(([, v]) => byId(v, id).some((e) => e.visible || e.fold))) return notDone(`the added element (${id}) does not show on the page`);
  }
  // "Hide on mobile": visible where it should be, hidden where it should not.
  const text = `${item.instruction || ""} ${item.title || ""}`;
  const hide = /\b(hide|hidden|remove|don'?t show|not show)\b/i.test(text) && (deviceList(item).length || DEVICE.test(text));
  if (hide && changed.length) {
    // The screens to hide on: the item's own (from the request), else the words.
    const devs = deviceList(item).length ? deviceList(item)
      : [(text.match(DEVICE)[1] || "").toLowerCase().replace(/phone/, "mobile").replace(/computer/, "desktop")];
    const prev = new Map(views(before));
    const stillShows = [], lost = [];
    for (const id of changed) {
      for (const [vp, v] of vs) {
        const shows = byId(v, id).some((e) => e.visible);
        if (devs.includes(vp) && shows) stillShows.push(vp);
        const b = prev.get(vp);
        if (!devs.includes(vp) && b && byId(b, id).some((e) => e.visible) && !shows) lost.push(vp);
      }
    }
    if (stillShows.length) return notDone(`it still shows on ${vpList([...new Set(stillShows)])}`);
    const r = done(`checked in the browser: hidden on ${vpList(devs)}${vs.length > devs.length ? ", still showing on the other screens" : ""}`);
    if (lost.length) { r.note = `checked in the browser: hidden on ${vpList(devs)}`; r.warn = `also hidden on ${vpList([...new Set(lost)])}, though the request was for ${vpList(devs)} only`; }
    return r;
  }
  // Moved or changed: the touched elements must differ from before - in place, or
  // in the words they show. A list edited inside its own widget (an item taken out,
  // another moved first) keeps the widget where it was; only its words change
  // (Gentle Giant Care service cards, edit-1794806648873, 16 Nov).
  const prev = views(before);
  const words = (v, id) => byId(v, id).map((e) => norm(e.text)).join("¦");
  if (prev.length && changed.length) {
    const moved = changed.some((id) => vs.some(([vp, v]) => {
      const b = (prev.find(([p]) => p === vp) || [])[1];
      const x = byId(v, id)[0], y = b && byId(b, id)[0];
      return x && y && (x.box.y !== y.box.y || x.box.x !== y.box.x || x.i !== y.i || words(v, id) !== words(b, id));
    }));
    if (!moved && !removed.length && !added.length) return notDone("the edited section looks the same on the page as before the change");
  }
  const parts = [];
  if (removed.length) parts.push(`${removed.length} element${removed.length === 1 ? "" : "s"} gone`);
  if (added.length) parts.push(`${added.length} added`);
  if (changed.length) parts.push("the edited section changed");
  return done(`checked in the browser on ${vpList(vs.map(([vp]) => vp))}: ${parts.join(", ")}`);
}

const STYLE_KEYS = ["color", "background", "fontSize", "fontWeight", "fontFamily", "textAlign"];
const hex = (c) => { const m = String(c || "").match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/); return m ? "#" + [m[1], m[2], m[3]].map((x) => (+x).toString(16).padStart(2, "0")).join("") : String(c || "").toLowerCase(); };
function checkStyle(item, before, after) {
  const ids = idsOf(item).changed;
  if (!ids.length) return null;
  const vs = views(after), prev = views(before);
  if (!vs.length) return unsure("the page could not be opened in the browser");
  const wantHex = (`${item.literal || ""} ${item.instruction || ""}`.match(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/i) || [])[0];
  // A number of pixels is a text size only when the request is about text size.
  // "Add 40px more space above the heading" was checked against the heading's
  // font size ("16px on tablet, not 40px") and stopped a finished run (TED 93956).
  const askText = `${item.title || ""} ${item.literal || ""} ${item.instruction || ""}`;
  const spacing = /\b(space|spacing|gap|margin|padding|above|below|between|top|bottom|height|width|wide|tall|radius|border)\b/i.test(askText);
  const sizeKeys = (item.styled || []).some((x) => /font_size/.test(String(x.key || "")));
  const wantPx = (!spacing || sizeKeys) && (!(item.styled || []).length || sizeKeys)
    ? (`${item.literal || ""} ${item.instruction || ""}`.match(/\b(\d{1,3})\s?px\b/i) || [])[1] : undefined;
  const all = vs.map(([vp]) => vp);
  const devices = deviceList(item).filter((d) => all.includes(d));
  const target = devices.length ? devices : all;
  const els = vs.flatMap(([vp, v]) => ids.flatMap((id) => byId(v, id).map((e) => ({ vp, e }))));
  if (!els.length) return notDone("the edited element is not on the page");
  const prevOf = (vp, e) => { const b = (prev.find(([p]) => p === vp) || [])[1]; return b && byId(b, e.id).find((z) => z.tag === e.tag); };
  const styleChanged = (vp, e) => { const y = prevOf(vp, e); return !!y && STYLE_KEYS.some((k) => e.style[k] !== y.style[k]); };
  // Screens it was not asked for must look as they did.
  const others = devices.length ? [...new Set(els.filter((x) => !devices.includes(x.vp) && styleChanged(x.vp, x.e)).map((x) => x.vp))] : [];
  const warnOf = (r) => { if (others.length) r.warn = `also changed on ${vpList(others)}, though the request was for ${vpList(devices)} only`; return r; };
  // Every requested screen the element shows on has to have it.
  const onScreens = target.filter((vp) => els.some((x) => x.vp === vp && x.e.visible));
  const where = devices.length ? ` on ${vpList(devices)}` : "";
  if (wantHex) {
    const full = wantHex.length === 4 ? "#" + wantHex.slice(1).split("").map((c) => c + c).join("") : wantHex.toLowerCase();
    const ok = (vp) => els.some((x) => x.vp === vp && (hex(x.e.style.color) === full || hex(x.e.style.background) === full));
    const miss = onScreens.filter((vp) => !ok(vp));
    if (!onScreens.length || miss.length) return notDone(`the edited element is not ${full}${miss.length ? ` on ${vpList(miss)}` : where}`);
    return warnOf(done(`checked in the browser: the colour is now ${full}${where}`));
  }
  if (wantPx) {
    const ok = (vp) => els.some((x) => x.vp === vp && parseFloat(x.e.style.fontSize) === +wantPx);
    const miss = onScreens.filter((vp) => !ok(vp));
    if (!onScreens.length || miss.length) {
      const seen = els.find((x) => miss.includes(x.vp)) || els[0];
      return notDone(`the edited element is ${seen.e.style.fontSize} on ${seen.vp}, not ${wantPx}px`);
    }
    return warnOf(done(`checked in the browser: the size is now ${wantPx}px${where}`));
  }
  if (!prev.length) return null;
  // How a carousel or video moves (autoplay, speed, loop) does not show in a still
  // page: the change in the page's settings is the evidence, not this check.
  const keys = (item.styled || []).map((x) => String(x.key || ""));
  if (keys.length && keys.every((k) => BEHAVIOUR.test(k))) return unsure("a behaviour setting (how it moves or plays) - set on the page, not visible in a still page");
  // Side by side, per row, wrapped: the edited element and what is inside it sit
  // differently, though no colour or font changed.
  // Heights, widths, and where each sits inside the edited element's own parent
  // (not on the page: content above shifts everything) - so 40px more space
  // above a heading shows, though nothing else about it changed.
  const boxes = (snapView, id) => {
    const own = snapView.elements.find((e) => e.id === id && e.kind) || snapView.elements.find((e) => e.id === id);
    const parentId = own && (own.ids || [])[1];
    const parent = parentId && snapView.elements.find((e) => e.id === parentId && e.kind);
    const top = parent ? parent.box.y : 0;
    return snapView.elements.filter((e) => (e.ids || [e.id]).includes(id)).map((e) => `${e.box.x},${e.box.w},${e.box.h},${parent ? e.box.y - top : ""}`).join("|");
  };
  const laidOut = (vp, e) => { const b = (prev.find(([p]) => p === vp) || [])[1]; const a = (vs.find(([p]) => p === vp) || [])[1]; return !!(b && a) && boxes(b, e.id) !== boxes(a, e.id); };
  // "Make the photo taller" must leave it taller - not merely different. A change
  // in the wrong direction (or a squashed photo) was reported as done.
  const way = /\b(taller|longer|higher)\b/i.test(askText) ? 1 : /\b(shorter|less tall)\b/i.test(askText) ? -1 : 0;
  if (way && /\b(photo|image|picture|banner|section|box|card|height|tall|taller|shorter)\b/i.test(askText)) {
    const hOf = (vp, id, list) => { const v = (list.find(([p]) => p === vp) || [])[1]; const own = v && (v.elements.find((e) => e.id === id && e.kind) || v.elements.find((e) => e.id === id)); return own ? own.box.h : null; };
    const pairs = els.filter((x) => target.includes(x.vp) && x.e.visible)
      .map(({ vp, e }) => ({ vp, b: hOf(vp, e.id, prev), a: hOf(vp, e.id, vs) })).filter((x) => x.b != null && x.a != null);
    if (pairs.length) {
      const right = pairs.filter((x) => (way > 0 ? x.a > x.b : x.a < x.b));
      if (!right.length) {
        const x = pairs[0];
        return notDone(`the edited element is not ${way > 0 ? "taller" : "shorter"}: ${Math.round(x.b)}px before, ${Math.round(x.a)}px now on ${x.vp}`);
      }
      return warnOf(done(`checked in the browser: ${way > 0 ? "taller" : "shorter"} - ${right.map((x) => `${Math.round(x.b)}px to ${Math.round(x.a)}px on ${x.vp}`).join(", ")}`));
    }
  }
  const differs = els.some(({ vp, e }) => target.includes(vp) && (styleChanged(vp, e) || laidOut(vp, e)));
  return differs ? warnOf(done(`checked in the browser: the edited element's style changed${where}`)) : notDone(`the edited element looks the same as before the change${where}`);
}
const BEHAVIOUR = /(^|_)(autoplay|autoplay_speed|speed|loop|infinite|pause_on_hover|pause_on_interaction|mute|transition|effect|lazyload)(_tablet|_mobile)?$/;

function checkFooterMenu(item, after) {
  if (!(item.pages || []).includes("footer")) return null;
  const instruction = String(item.instruction || "");
  const sequence = (instruction.match(/(?:top to bottom|screenshot)\s*[:(]\s*([^)\.;—]+)/i) || [])[1];
  const expected = sequence ? sequence.split(/\s*,\s*/).map((s) => s.trim()).filter(Boolean) : [];
  const removed = (String(item.title || "").match(/^remove (.+?) from footer/i) || [])[1];
  const absent = removed ? removed.split(/\s*,\s*|\s+and\s+/i).map((s) => s.trim()).filter(Boolean) : [];
  if (!expected.length && !absent.length) return null;
  const vs = views(after);
  if (!vs.length) return unsure("the footer could not be opened in the browser");
  const scope = new Set([...idsOf(item).changed, ...idsOf(item).added]);
  const comparedLinks = new Set();
  for (const [vp, v] of vs) {
    const footer = v.elements.filter((e) => e.tag === "a" && e.visible && e.doc && /footer/i.test(e.doc.type));
    let links = footer.filter((e) => scope.size && inIds(e, scope));
    if (!links.length) {
      const groups = new Map();
      for (const e of footer.filter((x) => x.widget === "icon-list")) {
        if (!groups.has(e.id)) groups.set(e.id, []);
        groups.get(e.id).push(e);
      }
      links = [...groups.values()].find((group) => group.some((e) => norm(e.text) === "about us")
        && group.some((e) => norm(e.text) === "treatments")) || [];
    }
    if (!links.length) return unsure(`the footer Explore menu could not be identified on ${vp}`);
    const labels = links.map((e) => norm(e.text));
    if (absent.length) {
      const left = absent.find((name) => labels.includes(norm(name)));
      if (left) return notDone(`the footer Explore menu still contains "${left}" on ${vp}`);
      continue;
    }
    const duplicate = labels.find((label, i) => labels.indexOf(label) !== i);
    if (duplicate) return notDone(`the footer Explore menu has a duplicate "${duplicate}" item on ${vp}`);
    if (labels.length !== expected.length || labels.some((label, i) => label !== norm(expected[i]))) {
      return notDone(`the footer Explore menu on ${vp} reads ${links.map((e) => short(e.text)).join(", ")}; expected ${expected.join(", ")}`);
    }
    const header = v.elements.filter((e) => e.tag === "a" && e.visible && e.doc && /header/i.test(e.doc.type));
    for (const link of links) {
      const match = header.find((e) => norm(e.text) === norm(link.text));
      if (match) {
        comparedLinks.add(norm(link.text));
        if (!sameHref(link.href, match.href)) return notDone(`the footer "${short(link.text)}" link goes to ${link.href}, not the header's ${match.href}`);
      }
    }
  }
  if (expected.length && expected.some((label) => !comparedLinks.has(norm(label)))) return unsure("not every matching header link could be read in the browser");
  return done(`checked the footer Explore labels, order and links on ${vpList(vs.map(([vp]) => vp))}`);
}

function checkMenu(item, before, after) {
  const vs = views(after);
  if (!vs.length) return unsure("the page could not be opened in the browser");
  const footerVerdict = checkFooterMenu(item, after);
  if (footerVerdict) return footerVerdict;
  const documentType = (item.pages || []).includes("footer") ? /footer/i : /header|popup/i;
  const nav = (v) => v.elements.filter((e) => e.tag === "a" && e.doc && documentType.test(e.doc.type));
  // A move: the visible menu must read in the new order.
  if (item.menuOrder && (item.moved || []).length) {
    // Moving a parent also moves its submenu rows in menus.json. Those rows
    // cannot appear in a top-level order, so match a visible menu using its
    // top-level labels and at least one moved top-level item instead.
    const orders = Object.values(item.menuOrder).filter((o) => Array.isArray(o)
      && (item.moved || []).some((m) => o.some((x) => norm(x) === norm(m))));
    for (const [vp, v] of vs) {
      const candidates = orders.map((order) => {
        const shown = [];
        for (const a of nav(v)) {
          if (!a.visible) continue;
          const t = order.find((x) => norm(x) === norm(a.text));
          if (t && !shown.includes(t)) shown.push(t);
        }
        return { order, shown };
      }).filter(({ shown }) => shown.length >= 2);
      candidates.sort((a, b) => b.shown.length - a.shown.length);
      if (!candidates.length) continue;
      const { order, shown } = candidates[0];
      const want = order.filter((x) => shown.includes(x));
      if (want.join("|") === shown.join("|")) return done(`checked in the browser: the menu now reads ${shown.map((x) => short(x)).join(", ")}`);
      return notDone(`the menu on ${vp} still reads ${shown.map((x) => short(x)).join(", ")}`);
    }
    // A dropdown item moved: the recorded orders are top-level, so read its dropdown.
    const mv = item.menu || {};
    if (!(/^move$/i.test(mv.op || "") && mv.label)) return unsure("the menu could not be read in the browser");
  }
  // A removal: the label must be gone, not shown. The client's sentence ("Also
  // remove the peptides here") was being read as a label the menu had to show,
  // which failed every removal (Gentle Giant Care, edit-1794806648873, 16 Nov).
  const m = item.menu || {};
  if (/^(remove|delete)$/i.test(m.op || "") && m.label) return checkMenuRemoval(m, before, vs, nav);
  if (/^move$/i.test(m.op || "") && m.label) return checkMenuMove(m, before, vs, nav);
  // The label to look for is one the plan recorded: the exact words, the new
  // label of a rename, the item added or relinked. Never the client's sentence:
  // a short one ("arrange the menu order the same as the header", "Also remove
  // the peptides here") was looked for as a menu label and failed every such run
  // (Beauty Co 13-14 Oct, Gentle Giant Care 16 Nov). Nothing recorded: unsure.
  const op = String(m.op || "").toLowerCase();
  const lit = String(item.literal || (op === "rename" ? m.to : /^(add|relink)$/.test(op) ? m.label : "") || "").trim();
  if (!lit) return null;
  const want = op === "relink" && /^(https?:\/\/|\/)/.test(String(m.to || "")) ? String(m.to) : wantedHref(item);
  for (const [, v] of vs) {
    const hit = nav(v).find((a) => norm(a.text) === norm(lit));
    if (hit && (!want || sameHref(hit.href, want))) return done(`checked in the browser: the menu has "${short(lit)}"${want ? ` going to ${want}` : ""}`);
  }
  return notDone(`the menu does not show "${short(lit)}"${want ? ` going to ${want}` : ""}`);
}

// The links of each dropdown under `under`: in page order a dropdown's links follow
// their parent and end at the next link a visitor sees without opening anything
// (the next top-level item). A parent nobody sees on this screen (the phone copy of
// the menu on desktop) says nothing about its dropdown, so it is skipped.
function dropdownsUnder(links, under) {
  const out = [];
  links.forEach((a, k) => {
    if (!a.visible || norm(a.text) !== norm(under)) return;
    const kids = [];
    for (let j = k + 1; j < links.length && !links[j].visible; j++) kids.push(links[j]);
    out.push(kids);
  });
  return out;
}

// A move with no recorded menu order: the label must sit at another place among
// its neighbours than before - in its parent's dropdown, or among the top-level
// items a visitor sees.
function checkMenuMove(m, before, vs, nav) {
  const label = norm(m.label);
  const under = String(m.under || "").trim();
  const listsOf = (v) => {
    const links = nav(v);
    return under ? dropdownsUnder(links, under) : [links.filter((a) => a.visible)];
  };
  const place = (v) => {
    for (const list of listsOf(v)) {
      const names = list.map((a) => norm(a.text));
      const k = names.indexOf(label);
      if (k >= 0) return { k, names };
    }
    return null;
  };
  const prev = new Map(views(before));
  for (const [vp, v] of vs) {
    const b = prev.get(vp);
    const now = place(v), was = b && place(b);
    if (!now || !was) continue;
    if (now.k !== was.k || now.names.join("|") !== was.names.join("|")) return done(`checked in the browser: "${short(m.label)}" is now item ${now.k + 1}${under ? ` under ${short(under)}` : " in the menu"} (was ${was.k + 1})`);
    return notDone(`the menu on ${vp} still has "${short(m.label)}" at item ${now.k + 1}${under ? ` under ${short(under)}` : ""}, as before`);
  }
  return unsure("the menu could not be read in the browser");
}

function checkMenuRemoval(m, before, vs, nav) {
  const label = norm(m.label);
  const under = String(m.under || "").trim();
  if (under) {
    let read = false;
    for (const [vp, v] of vs) {
      const lists = dropdownsUnder(nav(v), under);
      if (!lists.length) continue;
      read = true;
      if (lists.some((kids) => kids.some((a) => norm(a.text) === label))) return notDone(`the menu on ${vp} still has "${short(m.label)}" under ${short(under)}`);
    }
    if (read) return done(`checked in the browser: "${short(m.label)}" is no longer under ${short(under)}`);
  }
  // No parent named, or it could not be read: the label must show fewer times than before.
  const prev = new Map(views(before));
  const count = (v) => nav(v).filter((a) => norm(a.text) === label).length;
  for (const [vp, v] of vs) {
    const b = prev.get(vp);
    if (!b) continue;
    const was = count(b), now = count(v);
    if (now < was) return done(`checked in the browser: the menu shows "${short(m.label)}" ${now ? `${now} time${now === 1 ? "" : "s"} instead of ${was}` : "no more"}`);
    if (was && now >= was) return notDone(`the menu on ${vp} still shows "${short(m.label)}"${under ? ` (looked for it under ${short(under)})` : ""}`);
  }
  if (!under && vs.length && vs.every(([, v]) => !count(v))) return done(`checked in the browser: the menu no longer shows "${short(m.label)}"`);
  return unsure("the menu could not be read in the browser");
}

// Anything else the edit touched: the element must look different from before.
function checkTouched(item, before, after) {
  const ids = [...idsOf(item).changed, ...idsOf(item).added];
  const prev = views(before), vs = views(after);
  if (!ids.length || !prev.length || !vs.length) return null;
  const sig = (v, id) => byId(v, id).map((e) => [e.text || "", e.href || "", e.img ? e.img.current : "", e.visible, STYLE_KEYS.map((k) => e.style[k]).join("|")].join("¦")).join("§");
  const differs = ids.some((id) => vs.some(([vp, v]) => { const b = (prev.find(([p]) => p === vp) || [])[1]; return b && sig(v, id) !== sig(b, id); }));
  return differs ? null : notDone("the edited element looks the same on the page as before the change");
}

function verifyItem(item, before, after) {
  if (!after || !views(after).length) return unsure(after && after.error ? `the page could not be opened in the browser (${after.error})` : "the page could not be opened in the browser");
  const kind = item.kind || "other";
  const order = kind === "link" ? [checkLink, checkText]
    : kind === "image-swap" ? [checkImage]
    // The SEO title, meta description and alt text sit in the page's head and
    // tags, not in what a visitor sees: the page-source check reads them.
    : kind === "seo" ? [() => unsure("an SEO title, meta description or alt text is not shown on the page; the page source is checked instead")]
    : kind === "section" || kind === "layout" ? [checkLayout, checkText]
    : kind === "style" ? [checkStyle]
    : kind === "menu" ? [checkMenu, checkText]
    : [checkText, checkLink, checkImage, checkLayout];
  for (const fn of order) {
    const r = fn(item, before, after);
    if (r) return r;
  }
  return checkTouched(item, before, after) || unsure("the browser cannot judge this kind of change by itself");
}

/**
 * What changed on the page that the edit did not touch: words that were showing and
 * are gone, pictures that loaded and no longer do. Only the page's own content,
 * only text that was on every compared viewport, and nothing from widgets whose
 * words change by themselves.
 */
// opts.expect: words the request itself changes or removes (never collateral).
// opts.idsKnown: false when some change on the page came from an exact text swap,
// which does not say which element it edited - then only elements that vanished
// entirely are reported, not words that changed inside an element still there.
function collateral(before, after, touchedIds, opts = {}) {
  const touched = new Set(touchedIds || []);
  const expect = (opts.expect || []).map(norm).filter((x) => x.length >= 4);
  const idsKnown = opts.idsKnown !== false;
  const prev = new Map(views(before)), next = new Map(views(after));
  const vps = [...prev.keys()].filter((vp) => next.has(vp));
  if (!vps.length) return [];
  const out = [];
  const keep = (e) => isOwn(e) && !e.fold && !LIVE_WIDGET.test(e.widget || "") && !inIds(e, touched);
  const goneIn = {};
  for (const vp of vps) {
    const a = prev.get(vp), b = next.get(vp);
    const after = b.elements.filter((e) => e.text).map((e) => norm(e.text));
    const afterAll = after.join(" ¦ ");
    const afterIds = new Set(b.elements.map((e) => e.id).filter(Boolean));
    for (const e of a.elements) {
      if (!e.visible || !e.text || e.text.length < 12 || !keep(e)) continue;
      const t = norm(e.text);
      if (afterAll.includes(t)) continue;
      if (expect.some((x) => t.includes(x) || x.includes(t))) continue;
      if (!idsKnown && e.id && afterIds.has(e.id)) continue;
      (goneIn[t] = goneIn[t] || { text: e.text, vps: new Set() }).vps.add(vp);
    }
    for (const e of a.elements) {
      if (!e.img || !e.img.loaded || !keep(e)) continue;
      const now = b.elements.find((x) => x.img && x.id === e.id && x.img.current === e.img.current);
      if (now && !now.img.loaded) out.push({ viewports: [vp], what: "picture no longer loads", text: e.img.current });
    }
  }
  // Parents repeat their children's words: report the smallest block only.
  const gone = Object.values(goneIn).filter((g) => g.vps.size === vps.length).sort((x, y) => x.text.length - y.text.length);
  const reported = [];
  for (const g of gone) {
    if (reported.some((r) => norm(g.text).includes(norm(r)))) continue;
    reported.push(g.text);
    out.push({ viewports: [...g.vps], what: "text no longer shows", text: short(g.text, 120) });
  }
  return out.slice(0, 10);
}

module.exports = { verifyItem, collateral, norm, find, wantedHref, sameHref };
