// The ::links views: every shape a link takes on these sites, changed only by
// checked commands. Offline — builds a small site in a temp folder.
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const GJ = require("./gitops-json");
const L = require("./gitops-links");
const GATE = require("./gitops-validate");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  ok  " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); }
}

const w = (id, widgetType, settings) => ({ id, elType: "widget", widgetType, settings, elements: [] });
const c = (id, elements, settings = {}) => ({ id, elType: "container", settings, elements });
const link = (url, ext = "") => ({ url, is_external: ext, nofollow: "", custom_attributes: "" });
const popupTag = '[elementor-tag id="x1" name="popup" settings="%7B%22popup%22%3A%2216044%22%7D"]';
const pageTag = '[elementor-tag id="x2" name="internal-url" settings="%7B%22type%22%3A%22post%22%2C%22post_id%22%3A%22653%22%7D"]';

function site() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "g99-links-"));
  const put = (rel, obj) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), JSON.stringify(obj, null, 4)); };
  put("resources/site.json", { source_url: "{{SITE_URL}}" });
  put("resources/pages/about/resource.json", { git_id: "page-about-653", slug: "about", title: "About" });
  put("resources/templates/bio/resource.json", { git_id: "template-bio-16044", slug: "bio", title: "Brian bio" });
  put("resources/pages/home/elementor.json", { schema_version: 1, elements: [
    c("s1", [
      w("b1", "button", { text: "Book Now", link: link("#book-now") }),
      w("b2", "button", { text: "Read bio", link: link(""), __dynamic__: { link: popupTag } }),
      w("i1", "image", { image: { url: "{{SITE_URL}}/wp-content/uploads/botox.webp", id: "media:botox" }, link_to: "none" }),
      w("h1", "heading", { title: "About us", link: link(""), __dynamic__: { link: pageTag } }),
    ]),
    c("s2", [
      w("t1", "text-editor", { editor: '<p>Read about <a href="/financing/" target="_blank">financing</a> and Botox treatments.</p>' }),
      w("l1", "icon-list", { icon_list: [{ text: "Botox", link: link("") }, { text: "Fillers", link: link("https://old.example.com/fillers") }] }),
      w("b3", "button", { text: "book now", link: link("#Book-now") }),
    ]),
  ] });
  put("resources/pages/contact/elementor.json", { schema_version: 1, elements: [c("s3", [w("b4", "button", { text: "Book Your Consultation", link: link("#book-now") })])] });
  return root;
}
const H = "resources/pages/home/elementor.json";
const read = (root, f = H) => JSON.parse(fs.readFileSync(path.join(root, f), "utf8"));
const byId = (els, id) => { for (const e of els) { if (e.id === id) return e; const h = byId(e.elements || [], id); if (h) return h; } };
const run = (root, cmds, rel = `${H}::links`) => GJ.writeVirtual(root, rel, GJ.readVirtual(root, rel) + "\n" + cmds + "\n");

t("the page view shows every link and where it goes, dynamic ones by name", () => {
  const v = GJ.readVirtual(site(), `${H}::links`);
  assert.match(v, /\[b1\] button "Book Now" → #book-now/);
  assert.match(v, /\[b2\] button "Read bio" → opens popup "Brian bio"/);
  assert.match(v, /\[h1\] heading "About us" → page "About" \(\/about\/\)/);
  assert.match(v, /\[i1\] image botox\.webp → \(no link\)/);
  assert.match(v, /\[t1#1\] text-editor text "financing" → \/financing\/  \(new tab\)/);
  assert.match(v, /\[l1\.2\] icon-list row 2 "Fillers" → https:\/\/old\.example\.com\/fillers/);
  assert.deepStrictEqual(L.parseCommands(v, false).cmds, []);
});

t("LINK a button, clearing the popup it used to open, in a new tab", () => {
  const root = site();
  run(root, "LINK b2 TO https://www.joinblvd.com/b/maeve NEW TAB");
  const s = byId(read(root).elements, "b2").settings;
  assert.strictEqual(s.link.url, "https://www.joinblvd.com/b/maeve");
  assert.strictEqual(s.link.is_external, "on");
  assert.strictEqual(s.__dynamic__, undefined);
});

t("LINK makes an image clickable, a beta address becomes {{SITE_URL}}", () => {
  const root = site();
  run(root, "LINK i1 TO https://maeveaesthetics.gogroth.com/botox/");
  const s = byId(read(root).elements, "i1").settings;
  assert.strictEqual(s.link_to, "custom");
  assert.strictEqual(s.link.url, "{{SITE_URL}}/botox/");
});

t("list rows and links inside text", () => {
  const root = site();
  run(root, "LINK l1.1 TO {{SITE_URL}}/botox/\nUNLINK l1.2\nTAB t1#1 SAME");
  const j = read(root);
  const rows = byId(j.elements, "l1").settings.icon_list;
  assert.strictEqual(rows[0].link.url, "{{SITE_URL}}/botox/");
  assert.strictEqual(rows[1].link.url, "");
  assert.strictEqual(byId(j.elements, "t1").settings.editor, '<p>Read about <a href="/financing/">financing</a> and Botox treatments.</p>');
});

t("LINK WORDS naming the button next door lands on the paragraph with the words; UNDERLINE wraps them (test bank, 4 Nov)", () => {
  const root = site();
  run(root, 'LINK WORDS "Botox treatments" IN b3 TO {{SITE_URL}}/botox/ UNDERLINE');
  assert.strictEqual(byId(read(root).elements, "t1").settings.editor,
    '<p>Read about <a href="/financing/" target="_blank">financing</a> and <a href="{{SITE_URL}}/botox/"><u>Botox treatments</u></a>.</p>');
});

t("a button linked only through __dynamic__ shows its target and RELINK LABEL changes it (test bank, 4 Nov)", () => {
  const root = site();
  const j = read(root);
  j.elements[0].elements.push(w("bx", "button", { text: "Explore Treatments", __dynamic__: { link: pageTag } }));
  fs.writeFileSync(path.join(root, H), JSON.stringify(j, null, 4));
  assert.match(GJ.readVirtual(root, `${H}::links`), /\[bx\] button "Explore Treatments" → page "About"/);
  run(root, 'RELINK LABEL "Explore Treatments" TO {{SITE_URL}}/treatments/');
  const bx = byId(read(root).elements, "bx");
  assert.strictEqual(bx.settings.link.url, "{{SITE_URL}}/treatments/");
  assert.ok(!(bx.settings.__dynamic__ || {}).link);
});

t("LINK WORDS turns words in a paragraph into a link; UNLINK keeps the words", () => {
  const root = site();
  run(root, 'LINK WORDS "Botox treatments" IN t1 TO {{SITE_URL}}/botox/');
  assert.strictEqual(byId(read(root).elements, "t1").settings.editor,
    '<p>Read about <a href="/financing/" target="_blank">financing</a> and <a href="{{SITE_URL}}/botox/">Botox treatments</a>.</p>');
  run(root, "UNLINK t1#1");
  assert.match(byId(read(root).elements, "t1").settings.editor, /^<p>Read about financing and <a href="\{\{SITE_URL\}\}\/botox\/">/);
});

t("RELINK FROM changes every link to a target on the page, #anchor case aside", () => {
  const root = site();
  const r = run(root, "RELINK FROM #book-now TO https://www.joinblvd.com/b/maeve");
  assert.strictEqual(r.updated, 2);
  const j = read(root);
  assert.strictEqual(byId(j.elements, "b1").settings.link.url, "https://www.joinblvd.com/b/maeve");
  assert.strictEqual(byId(j.elements, "b3").settings.link.url, "https://www.joinblvd.com/b/maeve");
});

t("RELINK LABEL matches the button's words", () => {
  const root = site();
  const r = run(root, 'RELINK LABEL "Book Now" TO tel:+15159852676');
  assert.strictEqual(r.updated, 2);      // "Book Now" and "book now"
});

t("site-wide: one command over every page, each file written in its own format", () => {
  const root = site();
  const before = fs.readFileSync(path.join(root, "resources/pages/contact/elementor.json"), "utf8");
  const v = GJ.readVirtual(root, "resources/site.json::links");
  assert.match(v, /#book-now — 3 links on 2 pages/);
  const r = GJ.writeVirtual(root, "resources/site.json::links", v + "\nRELINK FROM #book-now TO https://www.joinblvd.com/b/maeve\n");
  assert.deepStrictEqual(r.files.sort(), ["resources/pages/contact/elementor.json", "resources/pages/home/elementor.json"]);
  const after = fs.readFileSync(path.join(root, "resources/pages/contact/elementor.json"), "utf8");
  assert.strictEqual(after.split("\n").length, before.split("\n").length);
  assert.ok(after.includes("joinblvd"));
});

t("bad commands change nothing: a non-link, a missing ref, words not there", () => {
  const root = site();
  const before = fs.readFileSync(path.join(root, H), "utf8");
  for (const bad of ["LINK b1 TO the booking page", "LINK zz9 TO #contact", 'LINK WORDS "laser" IN t1 TO /laser/', "TAB i1 NEW", "RELINK FROM #nowhere TO #contact", "MOVE b1 AFTER b2"]) {
    assert.throws(() => run(root, bad), /link|command/, bad);
    assert.strictEqual(fs.readFileSync(path.join(root, H), "utf8"), before, bad);
  }
});

t("a link change passes the commit gate", () => {
  const root = site();
  const before = fs.readFileSync(path.join(root, H), "utf8");
  run(root, "LINK b2 TO #book-now\nLINK i1 TO {{SITE_URL}}/botox/\nRELINK FROM #book-now TO https://x.example.com/book");
  assert.deepStrictEqual(GATE.validateFile(H, before, fs.readFileSync(path.join(root, H), "utf8")), []);
});

t("URLs: what counts as a link", () => {
  for (const ok of ["{{SITE_URL}}/about/", "https://a.b/c", "/financing/", "#book-now", "tel:+1 (515) 985-2676", "mailto:a@b.co"]) assert.ok(L.normalizeUrl(ok), ok);
  for (const no of ["about page", "www", "javascript:alert(1)", "tel:12"]) assert.strictEqual(L.normalizeUrl(no), null, no);
  assert.strictEqual(L.normalizeUrl("https://optimize.gogroth.com"), "{{SITE_URL}}/");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
