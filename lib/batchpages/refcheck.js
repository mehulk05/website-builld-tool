"use strict";
/**
 * A batch page against the page it copies (TED "Design to copy"): the same top-level sections, and no heading, text
 * or button left empty where the design has words. A page that fails is written once more, then reported as failed
 * (TED Import from content, 2026-12-03).
 */

const TEXT = { heading: "title", "text-editor": "editor", button: "text" };

function walk(els, fn) { (els || []).forEach((e) => { fn(e); walk(e.elements, fn); }); }

/** Ids of text widgets with words in them. */
function filled(doc) {
  const out = new Set();
  walk(doc && doc.elements, (e) => {
    const k = TEXT[e.widgetType];
    const v = k && e.settings ? String(e.settings[k] || "").replace(/<[^>]+>|&nbsp;/g, " ").trim() : "";
    if (k && v) out.add(e.id);
  });
  return out;
}

/** @returns {string[]} problems, empty when the page matches its design */
function refCheck(templateDoc, doc) {
  const problems = [];
  const want = ((templateDoc && templateDoc.elements) || []).length;
  const got = ((doc && doc.elements) || []).length;
  if (got < want) problems.push(`${want - got} of the design's ${want} sections are missing`);
  const tplFilled = filled(templateDoc);
  const mine = filled(doc);
  const ids = new Set();
  walk(doc && doc.elements, (e) => ids.add(e.id));
  // Element ids are kept from the design, so the same id is the same block.
  const empty = [...tplFilled].filter((id) => ids.has(id) && !mine.has(id));
  if (empty.length) problems.push(`${empty.length} text block(s) left empty`);
  return problems;
}

module.exports = { refCheck };
