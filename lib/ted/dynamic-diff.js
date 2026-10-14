"use strict";

// Elementor stores a dynamic year as a URL-encoded settings object. A visitor
// sees "© 2026 Beauty Co", but the Git diff changes only its encoded `before`
// field. The ordinary full-text diff check cannot find the visible sentence.
function tagOn(line) {
  const s = String(line || "");
  const id = (s.match(/\bid=\\?"([^"\\]+)\\?"/) || [])[1];
  const name = (s.match(/\bname=\\?"([^"\\]+)\\?"/) || [])[1];
  const encoded = (s.match(/\bsettings=\\?"([^"\\]+)\\?"/) || [])[1];
  if (!id || !name || !encoded) return null;
  try {
    const settings = JSON.parse(decodeURIComponent(encoded));
    return settings && typeof settings === "object" ? { id, name, settings } : null;
  } catch (_) { return null; }
}

function changedPart(before, after) {
  before = String(before || ""); after = String(after || "");
  if (!before || !after || before === after) return null;
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < before.length - start && end < after.length - start
    && before[before.length - end - 1] === after[after.length - end - 1]) end++;
  const from = before.slice(start, before.length - end);
  const to = after.slice(start, after.length - end);
  return from && to ? { from, to, context: before.slice(0, start) + before.slice(before.length - end) } : null;
}

function inRequestedFile(file, where) {
  const w = String(where || "").toLowerCase();
  const f = String(file || "").toLowerCase();
  if (/\bfooter\b/.test(w)) return /^resources\/templates\/[^/]*footer[^/]*\/elementor\.json$/.test(f);
  if (/\bheader\b/.test(w)) return /^resources\/templates\/[^/]*header[^/]*\/elementor\.json$/.test(f);
  const path = (w.match(/^\/([a-z0-9-]+)\/$/) || [])[1];
  return !!path && f === `resources/pages/${path}/elementor.json`;
}

function confirmsDynamicSwap(changes, item) {
  if (!item || !item.replaces || !item.literal) return false;
  const delta = changedPart(item.replaces, item.literal);
  if (!delta) return false;
  const oldLines = (changes || []).filter((c) => c.sign === "-" && inRequestedFile(c.file, item.where));
  const newLines = (changes || []).filter((c) => c.sign === "+" && inRequestedFile(c.file, item.where));
  for (const oldLine of oldLines) {
    const oldTag = tagOn(oldLine.full || oldLine.text);
    if (!oldTag) continue;
    for (const newLine of newLines.filter((c) => c.file === oldLine.file)) {
      const newTag = tagOn(newLine.full || newLine.text);
      if (!newTag || newTag.id !== oldTag.id || newTag.name !== oldTag.name) continue;
      const changedKeys = [...new Set([...Object.keys(oldTag.settings), ...Object.keys(newTag.settings)])]
        .filter((key) => oldTag.settings[key] !== newTag.settings[key]);
      if (changedKeys.length !== 1) continue;
      const key = changedKeys[0];
      const from = oldTag.settings[key], to = newTag.settings[key];
      if (typeof from !== "string" || typeof to !== "string" || !from.includes(delta.from)
        || from.split(delta.from).length !== 2 || from.replace(delta.from, delta.to) !== to) continue;
      // For a long visible sentence, require a stable word from it in this
      // same tag. The year itself is dynamic, so it is absent from the diff.
      const anchors = (delta.context.match(/[a-z]{5,}/gi) || []).map((w) => w.toLowerCase());
      const settingText = JSON.stringify(oldTag.settings).toLowerCase();
      if (anchors.length && !anchors.some((w) => settingText.includes(w))) continue;
      return true;
    }
  }
  return false;
}

module.exports = { confirmsDynamicSwap };
