// The commit gate (gitops-validate.js): each rule fires on the change it exists
// for, and stays quiet on a defect the file already had. Offline.
"use strict";
const assert = require("assert");
const G = require("./gitops-validate");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  ok  " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); }
}

const F = "resources/pages/team/elementor.json";
const w = (id, widgetType, settings = {}) => ({ id, elType: "widget", widgetType, settings, elements: [] });
const c = (id, elements, settings = {}) => ({ id, elType: "container", settings, elements });
const doc = (elements) => JSON.stringify({ schema_version: 1, elementor_version: "3", document_settings: {}, elements }, null, 4);
const card = (id, name) => c(id, [w(`${id}i`, "image", { image: { url: "x", id: "media:a" } }), w(`${id}n`, "heading", { title: name })]);
const check = (before, after, opts) => G.validateFile(F, before, after, opts);

t("an untouched page passes", () => {
  const d = doc([card("a1", "Ayushi"), card("a2", "Dr Chen")]);
  assert.deepStrictEqual(check(d, d), []);
});

t("a page reprinted with new ids is refused; a removal or an addition is not", () => {
  const before = doc([card("a1", "Ayushi"), card("a2", "Dr Chen")]);
  assert.match(check(before, doc([card("zz", "Ayushi"), card("a2", "Dr Chen")]))[0], /disappeared .* while .* appeared/);
  assert.deepStrictEqual(check(before, doc([card("a2", "Dr Chen")])), []);
  assert.deepStrictEqual(check(before, doc([card("a1", "Ayushi"), card("a2", "Dr Chen"), card("a3", "Maria")])), []);
});

t("a REPLACE the layout commands declared is not a reprint", () => {
  const before = doc([card("a1", "Ayushi"), card("a2", "Dr Chen")]);
  const after = doc([card("zz", "Ayushi"), card("a2", "Dr Chen")]);
  const declared = { removed: new Set(["a1", "a1i", "a1n"]), added: new Set(["zz", "zzi", "zzn"]) };
  assert.deepStrictEqual(check(before, after, { declared }), []);
});

t("a section left empty is refused", () => {
  const before = doc([c("s1", [w("h1", "heading", { title: "Summer Special" })]), c("s2", [w("h2", "heading", { title: "Team" })])]);
  assert.match(check(before, doc([c("s1", []), c("s2", [w("h2", "heading", { title: "Team" })])]))[0], /left empty/);
});

t("a row left short is refused, a row that was already short is not", () => {
  const col = (id, size) => ({ id, elType: "column", settings: { _column_size: size }, elements: [w(`${id}h`, "heading", { title: id })] });
  const row = (cols) => ({ id: "r1", elType: "section", settings: {}, elements: cols });
  assert.match(check(doc([row([col("a", 25), col("b", 25), col("c", 25), col("d", 25)])]), doc([row([col("a", 25), col("b", 25), col("c", 25)])]))[0], /adding up to 75%/);
  const designed = doc([row([col("a", 70), col("b", 20)])]);
  assert.deepStrictEqual(check(designed, designed), []);
});

t("a link written into the words is refused (support ticket 160758)", () => {
  const before = doc([w("a1", "text-editor", { editor: "<p>123 Main St, Raleigh</p>" })]);
  const after = doc([w("a1", "text-editor", { editor: "<p>https://maps.google.com/?cid=1</p>" })]);
  assert.match(check(before, after)[0], /bare URL/);
});

t("a new card unlike its siblings is refused; a copy of a sibling is not", () => {
  const before = doc([c("grid", [card("a1", "A"), card("a2", "B"), card("a3", "C")])]);
  assert.deepStrictEqual(check(before, doc([c("grid", [card("a1", "A"), card("a2", "B"), card("a3", "C"), card("a4", "D")])])), []);
  const odd = c("a4", [w("a4n", "heading", { title: "D" })]);
  assert.match(check(before, doc([c("grid", [card("a1", "A"), card("a2", "B"), card("a3", "C"), odd])]))[0], /built differently/);
});

t("a background image without its switch, or with no height, is refused — only when new", () => {
  const bg = (sw) => doc([c("h1", [], { background_image: { url: "u", id: "media:a" }, min_height: { size: 300 }, ...(sw ? { background_background: "classic" } : {}) })]);
  assert.match(check(doc([]), bg(false)).join(" "), /background_background/);
  assert.deepStrictEqual(check(bg(false), bg(false)), []);        // already broken: not this change's
  const flat = doc([c("h1", [], { background_image: { url: "u", id: "media:a" }, background_background: "classic" })]);
  assert.match(check(doc([]), flat).join(" "), /collapse/);
});

t("an image that is not in the media library is refused", () => {
  const exists = (rel) => rel === "resources/media/a.json";
  const d = (ref) => doc([w("i1", "image", { image: { url: "u", id: `media:${ref}` } })]);
  assert.deepStrictEqual(check(d("a"), d("a"), { exists }), []);
  assert.match(check(d("a"), d("new-photo"), { exists })[0], /not in the site's media library/);
});

t("resource.json: git_id and address are permanent; bad values refused; old defects ignored", () => {
  const R = "resources/pages/team/resource.json";
  const r = (o) => JSON.stringify({ schema_version: 1, git_id: "page-team-4222", type: "page", slug: "team", title: "Team", status: "publish", ...o });
  assert.match(G.validateFile(R, r(), r({ git_id: "page-team" }))[0], /git_id would change/);
  assert.match(G.validateFile(R, r(), r({ slug: "our-team" })).join(" "), /address would change/);
  assert.match(G.validateFile(R, r(), r({ status: "live" }))[0], /not draft, publish or private/);
  assert.match(G.validateFile(R, r(), r({ type: "pages" }))[0], /does not match the pages\/ folder/);
  assert.deepStrictEqual(G.validateFile(R, r({ title: "Team" }), r({ title: "Our Team" })), []);
  const odd = r({ slug: "ha%e2%81%b5-hydra" });
  assert.deepStrictEqual(G.validateFile(R, odd, odd.replace('"title":"Team"', '"title":"Hydra"')), []);
});

t("seo.json: only fields the site accepts", () => {
  const S = "resources/pages/team/seo.json";
  const s = (fields) => JSON.stringify({ schema_version: 1, provider: "rank_math", fields });
  assert.deepStrictEqual(G.validateFile(S, s({ rank_math_title: "a" }), s({ rank_math_title: "b" })), []);
  assert.match(G.validateFile(S, s({ rank_math_title: "a" }), s({ rank_math_title: "a", meta_keywords: "x" }))[0], /not one the site accepts/);
});

t("invalid JSON and deleting a page are refused; files outside resources/ are not judged", () => {
  assert.match(G.validateFile(F, doc([]), "{ nope")[0], /not valid JSON/);
  assert.match(G.validateFile("resources/pages/team/resource.json", "{}", null)[0], /would be deleted/);
  assert.deepStrictEqual(G.validateFile("web/app/themes/x/style.json", "{", "}"), []);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
