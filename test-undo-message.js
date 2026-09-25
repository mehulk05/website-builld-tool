// When an undo cannot be applied, does the message say what changed and who changed it?
//
// Sage and Silence, PR #1: the undo was refused with "the same part of the
// site has been changed again since". True, and useless — the real story was
// that someone had rebuilt the menus in WordPress admin (and put the removed
// item back already). The message now names the part of the site and who
// changed it, from the repository's own history.

process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";

const assert = require("assert");
const S = require("./server.js");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};
const sync = { sha: "a28b94a", date: "2026-09-25T06:16:10Z", author: "G99 GitOps", subject: "Sync 3 WordPress admin changes [g99-admin-sync]" };
const edit = { sha: "1b2c3d4", date: "2026-09-25T08:00:00Z", author: "g99-gitops[bot]", subject: "Edit Beauty Co: Change the about heading" };

console.log("\nwhy an undo could not be applied");

t("the Sage and Silence case: the menu, changed in WordPress admin", () => {
  const m = S.undoConflictMessage({ files: ["resources/menus.json"], later: [sync], src: "edit" });
  assert.match(m, /^This can't be undone automatically: the site menu was changed after this edit - in WordPress admin \(saved 25 Sep\w*, 06:16 UTC\)\./);
  assert.match(m, /Check the site menu as it is now, and ask for any fix as a new change\.$/);
  assert.doesNotMatch(m, /same part of the site/);
});
t("a page changed by a later Studio edit names that edit", () => {
  const m = S.undoConflictMessage({ files: ["resources/pages/about-us/elementor.json"], later: [edit], src: "edit" });
  assert.match(m, /the \/about-us\/ page was changed after this edit - by a later change \("Edit Beauty Co: Change the about heading"\)/);
});
t("the home page, header and footer have plain names", () => {
  assert.match(S.undoConflictMessage({ files: ["resources/pages/home/elementor.json"] }), /the home page was changed/);
  assert.match(S.undoConflictMessage({ files: ["resources/templates/site-header/elementor.json"] }), /the site header was changed/);
  assert.match(S.undoConflictMessage({ files: ["resources/templates/main-footer/elementor.json"] }), /the site footer was changed/);
});
t("two things read as plural, and both causes are named", () => {
  const m = S.undoConflictMessage({ files: ["resources/pages/home/elementor.json", "resources/menus.json"], later: [sync, edit, edit], src: "edit" });
  assert.match(m, /the home page and the site menu were changed after this edit - in WordPress admin .*, and by a later change \(".*" and 1 more\)/);
  assert.match(m, /as they are now/);
});
t("a content-review undo points the writer back to the page", () => {
  assert.match(S.undoConflictMessage({ files: ["resources/pages/home/elementor.json"], later: [sync], src: "review" }), /Check the wording on the home page as it is now, and correct it there\.$/);
});
t("with nothing known it still reads as a sentence", () => {
  assert.strictEqual(S.undoConflictMessage({}),
    "This can't be undone automatically: this part of the site was changed after this edit. Undoing it now would overwrite that. Check the page as it is now, and ask for any fix as a new change.");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
