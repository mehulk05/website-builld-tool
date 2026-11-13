// Per-block fallback: what the repair turns could not fix costs only the broken block, never the whole page.
// Magnolia, 13 Nov 2026: one image widget with no real photo ("image w000020: image url not absolute") shipped
// Nutritional Supplementation as html widgets — every section lost its native design and its 35 animations.
//
// A lint problem names its element ("image w000020: …"). A broken WIDGET is removed from the document; the rest
// of the page stays native. Problems that are not about one widget (no elements, the page background, a
// duplicate id, custom CSS, a container's own layout) cannot be cut out — the caller falls back as before.
// MAX_DROPPED caps the loss: past it the page is too broken to ship half of it.

const MAX_DROPPED = 3;

/**
 * @param {object} doc       the Elementor document, changed in place only when the result is ok
 * @param {string[]} problems lintDoc(doc).problems
 * @returns {{ok: boolean, dropped: string[], reason: string}}
 */
function isolateBroken(doc, problems) {
  const byId = new Map();
  const index = (el, parent) => {
    if (!el || typeof el !== "object") return;
    if (el.id) byId.set(String(el.id), { el, parent });
    for (const c of el.elements || []) index(c, el);
  };
  for (const e of (doc && doc.elements) || []) index(e, doc);

  const targets = new Map();   // id -> problem text
  for (const p of problems || []) {
    const m = /^([\w-]+) ([\w-]+): (.+)$/.exec(String(p));
    const hit = m && byId.get(m[2]);
    if (!hit || hit.el.elType !== "widget") return { ok: false, dropped: [], reason: `not one widget: ${p}` };
    targets.set(m[2], `${m[1]} ${m[2]} (${m[3]})`);
  }
  if (!targets.size) return { ok: false, dropped: [], reason: "nothing to isolate" };
  if (targets.size > MAX_DROPPED) return { ok: false, dropped: [], reason: `${targets.size} broken widgets (max ${MAX_DROPPED})` };

  const dropped = [];
  for (const [id, label] of targets) {
    const { parent } = byId.get(id);
    parent.elements = (parent.elements || []).filter((c) => String(c.id) !== id);
    dropped.push(label);
  }
  return { ok: true, dropped, reason: "" };
}

module.exports = { isolateBroken, MAX_DROPPED };
