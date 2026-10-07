// TED 86140 (Mercer Family Dentistry): 1 of 5 changes done, the other 4 reported
// "not on the page" while they were. Two causes, both covered here.
//
//   1. The text was searched for exactly as it looks on screen, but the site
//      stores it with inline tags, "&amp;", "&nbsp;" and a link in between, and
//      CSS changes its capitals. lib/ted/loose-text.js finds it anyway and
//      changes it word by word, keeping the markup.
//   2. "FAQ" -> "Frequently Asked Questions" was a Page Title widget, which
//      prints the page's WordPress title (resource.json), not an Elementor field.
//
// No network, no model.

process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const L = require("./lib/ted/loose-text");
const G = require("./gitops-json");
const S = require("./server.js");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};
const one = (content, from, to) => {
  const ms = L.find(content, from);
  assert.strictEqual(ms.length, 1, `expected one match of "${from}", got ${ms.length}`);
  return L.rewrite(content, ms[0], from, to);
};

// The three Mercer fields, as the ::doc view holds them before the change.
const HEADING = '<!--G99 a1 title--><span style="text-transform: none"><span class="text-blue">Certified and</span> <span style="white-space: nowrap">Award winning</span></span><br>Dental Care<!--/G99 a1-->';
const FOOTER = '<!--G99 b1 editor-->© 2026 Mercer Family Dentistry. All Rights Reserved. | <a href="/privacy-policy/">Privacy Policy</a> | <a href="/terms-and-conditions/">Terms &amp; Condition</a><!--/G99 b1-->';
const VISIT = '<!--G99 c1 editor--><p>Keep your visit to&nbsp;<a href="https://mercerfamilydentistry.com/">Tri-Cities Family Dentist</a>&nbsp;as stress free as possible by having all your forms ready before your first visit. You can download the forms from the menu from the bottom. Just print out a blank form and fill them out by hand.</p><!--/G99 c1-->';
const VISIT_OLD = "Keep your visit to Tri-Cities Family Dentist as stress free as possible by having all your forms ready before your first visit. You can download the forms from the menu from the bottom. Just print out a blank form and fill them out by hand.";
const VISIT_NEW = "Keep your visit to Tri-Cities Family Dentist as stress-free as possible by having all your forms ready before your first visit. You can download the forms from the menu at the bottom. Just print out a blank form and fill it out by hand.";

console.log("\n1. words found through markup, changed word by word");

t("86140 #1: heading split over two <span>s and a <br>, CSS capitals in the request -> hyphenated, spans kept", () => {
  const out = one(HEADING, "Certified And Award Winning Dental Care", "Certified and Award-Winning Dental Care");
  assert.ok(out.includes('<span class="text-blue">Certified and</span> <span style="white-space: nowrap">Award-Winning</span></span><br>Dental Care'), out);
});
t("86140 #3: 'Terms &amp; Condition' in the footer -> 'Terms &amp; Conditions', the link untouched", () => {
  const out = one(FOOTER, "Terms & Condition", "Terms & Conditions");
  assert.ok(out.includes('<a href="/terms-and-conditions/">Terms &amp; Conditions</a>'), out);
});
t("86140 #4: a paragraph with a link and &nbsp; inside -> three wording changes, link and &nbsp; kept", () => {
  const out = one(VISIT, VISIT_OLD, VISIT_NEW);
  assert.ok(out.includes('to&nbsp;<a href="https://mercerfamilydentistry.com/">Tri-Cities Family Dentist</a>&nbsp;as stress-free as possible'), out);
  assert.ok(out.includes("from the menu at the bottom. Just print out a blank form and fill it out by hand.</p>"), out);
  assert.strictEqual(L.readable(out.replace(/<!--[^>]*-->/g, "")), VISIT_NEW);
});
t("the new words already there -> no match for the old ones ('Conditions' is not 'Condition')", () => {
  assert.strictEqual(L.find("<!--G99 d1 editor-->Terms &amp; Conditions<!--/G99 d1-->", "Terms & Condition").length, 0);
});
t("a word inside a tag attribute is not on the page (href=\"/faq/\")", () => {
  assert.deepStrictEqual(L.find('<a href="/faq/">FAQ</a>', "FAQ").map((m) => m.start), [16]);
});
t("never runs from one field into the next", () => {
  assert.strictEqual(L.find("<!--G99 e1 title-->Book Now<!--/G99 e1-->\n\n<!--G99 e2 title-->Today<!--/G99 e2-->", "Book Now Today").length, 0);
});
t("ALL CAPS new text is CSS on screen: the stored capitals stay", () => {
  const out = one("<!--G99 f1 title-->Meet the Team<!--/G99 f1-->", "MEET THE TEAM", "MEET OUR TEAM");
  assert.strictEqual(out, "<!--G99 f1 title-->Meet our Team<!--/G99 f1-->");
});
t("a word added and a word removed keep the spacing", () => {
  assert.ok(one("<!--G99 g1 text-->Call us today<!--/G99 g1-->", "Call us today", "Call us now today").includes("Call us now today"));
  assert.ok(one("<!--G99 g2 text-->Call us right now<!--/G99 g2-->", "Call us right now", "Call us now").includes(">Call us now<"));
});

console.log("\n2. the run uses it: presence, already in place, the swap");

const files = () => [
  { rel: "resources/pages/home/elementor.json::doc", content: HEADING },
  { rel: "resources/templates/footer/elementor.json::doc", content: FOOTER },
];
t("applyTextSwaps (edit path, loose on) makes both changes and says they were loose", () => {
  const f = files(), sink = new Map();
  const done = S.applyTextSwaps({ changes: [
    { what: "heading", replaces: "Certified And Award Winning Dental Care", literal: "Certified and Award-Winning Dental Care" },
    { what: "footer", replaces: "Terms & Condition", literal: "Terms & Conditions" },
  ] }, f, "", { maxHits: S.EDIT_SWAP_MAX_HITS, advisory: true, refused: [], loose: true, write: (rel, c) => sink.set(rel, c) });
  assert.deepStrictEqual(done.map((d) => [d.n, d.loose]), [[1, true], [2, true]]);
  assert.ok(sink.get("resources/templates/footer/elementor.json::doc").includes("Terms &amp; Conditions"));
});
t("...and without loose (the content-review path) nothing changes, as before", () => {
  const done = S.applyTextSwaps({ changes: [{ what: "footer", replaces: "Terms & Condition", literal: "Terms & Conditions" }] }, files(), "", { maxHits: 5, refused: [], write: () => {} });
  assert.strictEqual(done.length, 0);
});
t("a loose match the ceiling forbids is declined and left to the planner", () => {
  const refused = [];
  const many = [{ rel: "x::doc", content: '<!--G99 h1 text-->Book <b>Now</b><!--/G99 h1--><!--G99 h2 text-->Book <i>Now</i><!--/G99 h2-->' }];
  const done = S.applyTextSwaps({ changes: [{ what: "btn", replaces: "Book Now", literal: "Book Today" }] }, many, "", { maxHits: 1, advisory: true, refused, loose: true, write: () => {} });
  assert.strictEqual(done.length, 0); assert.strictEqual(refused.length, 1);
});
t("already reads as the new words (the screenshot was older) -> 'already in place', not 'not done'", () => {
  const now = [{ rel: "p::doc", content: HEADING.replace("Award winning", "Award-Winning") }];
  assert.strictEqual(S.looseAlready({ replaces: "Certified And Award Winning Dental Care", literal: "Certified and Award-Winning Dental Care" }, now), true);
  assert.strictEqual(S.looseAlready({ replaces: "Certified And Award Winning Dental Care", literal: "Certified and Award-Winning Dental Care" }, [{ rel: "p::doc", content: HEADING }]), false);
});
t("the presence check reads through markup (was: 'is not on / in this site's files')", () => {
  assert.ok(S.literalPresent("Terms & Condition", S.readableJson(FOOTER)));
  assert.ok(L.find(VISIT, VISIT_OLD).length === 1);
});
t("a copyright-symbol replacement cannot match only the already-correct duplicate", () => {
  const old = "@ 2026 Beautycoraleigh. All Rights Reserved.";
  const next = "© 2026 Beautycoraleigh. All Rights Reserved.";
  assert.strictEqual(S.requestedOriginalPresent(old, next, `<!--G99 duplicate html-->${next}<!--/G99 duplicate-->`), false);
  assert.strictEqual(S.requestedOriginalPresent(old, next, `<!--G99 original title-->${old}<!--/G99 original-->`), true);
});
t("the original dynamic copyright is found through its policy links", () => {
  const old = "@ 2026 Beautycoraleigh. All Rights Reserved. Privacy Policy | Terms & Conditions";
  const next = old.replace("@", "©");
  const source = '<!--G99 089135c dynamic.title-->@ 2026 Beautycoraleigh.  All Rights Reserved.  <a href="/privacy-policy/">Privacy Policy</a> | <a href="/terms-condition/">Terms &amp; Conditions</a><!--/G99 089135c-->';
  assert.strictEqual(S.requestedOriginalPresent(old, next, source), true);
});

console.log("\n3. a Page Title widget's heading is the page's title");

const repo = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "loose-title-"));
  const faq = path.join(root, "resources", "pages", "faq");
  fs.mkdirSync(faq, { recursive: true });
  fs.writeFileSync(path.join(faq, "elementor.json"), JSON.stringify({ schema_version: 1, elements: [
    { id: "q1", elType: "widget", widgetType: "heading", settings: { title: "Common questions about your visit" }, elements: [] },
  ] }, null, 4));
  fs.writeFileSync(path.join(faq, "resource.json"), JSON.stringify({ schema_version: 1, type: "page", slug: "faq", title: "FAQ" }, null, 4));
  const tpl = path.join(root, "resources", "templates", "single-page");
  fs.mkdirSync(tpl, { recursive: true });
  fs.writeFileSync(path.join(tpl, "elementor.json"), JSON.stringify({ schema_version: 1, elements: [
    { id: "pt", elType: "widget", widgetType: "theme-page-title", settings: {}, elements: [] },
  ] }, null, 4));
  return root;
};
t("86140 #5: the page's title file is offered, and is the one place the swap looks", () => {
  const root = repo();
  assert.strictEqual(S.hasPageTitleWidget(root, "resources/pages/faq"), true);
  const it = { kind: "text", pages: ["/faq/"], replaces: "FAQ", literal: "Frequently Asked Questions" };
  const out = S.tedItemFiles(root, it, [{ path: "/faq/", slug: "faq" }]);
  assert.ok(out.includes("resources/pages/faq/resource.json::title"), out.join(", "));
  assert.strictEqual(it.titleFile, "resources/pages/faq/resource.json::title");
});
t("...and the swap writes the new title into resource.json", () => {
  const root = repo();
  const rel = "resources/pages/faq/resource.json::title";
  const f = [{ rel, content: G.readVirtual(root, rel) }];
  const done = S.applyTextSwaps({ changes: [{ what: "FAQ heading", replaces: "FAQ", literal: "Frequently Asked Questions" }] }, f, root,
    { maxHits: S.EDIT_SWAP_MAX_HITS, advisory: true, refused: [], loose: true, scope: () => [rel], write: (r, c) => G.writeVirtual(root, r, c) });
  assert.strictEqual(done.length, 1);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(root, "resources/pages/faq/resource.json"), "utf8")).title, "Frequently Asked Questions");
});
t("no Page Title widget anywhere -> the title file is not offered", () => {
  const root = repo();
  fs.rmSync(path.join(root, "resources", "templates"), { recursive: true });
  const it = { kind: "text", pages: ["/faq/"], replaces: "FAQ", literal: "Frequently Asked Questions" };
  assert.ok(!S.tedItemFiles(root, it, [{ path: "/faq/", slug: "faq" }]).some((r) => r.endsWith("::title")));
});
t("the page's ::doc view tells the planner where a Page Title widget's words live", () => {
  const root = repo();
  const p = path.join(root, "resources/pages/faq/elementor.json");
  const j = JSON.parse(fs.readFileSync(p, "utf8"));
  j.elements.push({ id: "pt2", elType: "widget", widgetType: "theme-page-title", settings: {}, elements: [] });
  fs.writeFileSync(p, JSON.stringify(j, null, 4));
  const view = G.readVirtual(root, "resources/pages/faq/elementor.json::doc");
  assert.match(view, /Page Title widget[\s\S]*resources\/pages\/faq\/resource\.json::title/);
  // The note is commentary: writing the view back unchanged changes nothing.
  assert.throws(() => G.writeVirtual(root, "resources/pages/faq/elementor.json::doc", view), /nothing changed/);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
