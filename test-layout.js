// The ::layout view: a page's structure as an outline, changed only through
// checked commands. Offline — builds a two-location site in a temp folder.
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const GJ = require("./gitops-json");
const LAYOUT = require("./gitops-layout");
const INV = require("./lib/ted/inventory");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  ok  " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); }
}

const w = (id, widgetType, settings) => ({ id, elType: "widget", widgetType, settings, elements: [] });
const c = (id, elements, settings = {}) => ({ id, elType: "container", isInner: false, settings, elements });
function page(place) {
  const P = place === "grimes" ? "Grimes" : "West Des Moines";
  return {
    schema_version: 1,
    document_settings: { custom_css: place === "grimes" ? ".elementor-element-aa1{color:red}\n" : ".elementor-element-bb3{padding:4px}\n@media(max-width:767px){.elementor-element-bb3{padding:0}.other{margin:0}}\n" },
    elements: place === "grimes" ? [
      c("aa1", [w("aa2", "heading", { title: "Sculptra in Grimes" }), w("aa3", "button", { text: "Book Now", link: { url: "/contact/" } })]),
      c("ab1", [w("ab2", "heading", { title: "Benefits" }), c("ab3", [w("ab4", "text-editor", { editor: "<p>Long-term collagen</p>" })])]),
      c("ac1", [w("ac2", "heading", { title: "How It Works" })]),
      c("ad1", [w("ad2", "heading", { title: "FAQ" })]),
    ] : [
      c("bb1", [w("bb2", "heading", { title: `Why ${P} Residents Choose Us` })]),
      c("bb3", [w("bb4", "heading", { title: "OUR APPROACH IN WEST DES MOINES" }),
        w("bb5", "button", { text: "Learn more", background_color: "#0a5c5c", link: { url: "https://x.gogroth.com/services/sculptra-in-west-des-moines-ia/" } })], { padding: "40px" }),
    ],
  };
}
function site() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "g99-layout-"));
  for (const [slug, place] of [["sculptra-in-grimes-ia", "grimes"], ["sculptra-in-west-des-moines-ia", "wdm"]]) {
    const dir = path.join(root, "resources", "astra-portfolios", slug);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "elementor.json"), JSON.stringify(page(place), null, 4));
  }
  fs.writeFileSync(path.join(root, "resources", "site.json"), "{}");
  return root;
}
const G = "resources/astra-portfolios/sculptra-in-grimes-ia/elementor.json";
const read = (root, f = G) => JSON.parse(fs.readFileSync(path.join(root, f), "utf8"));
const tops = (root, f) => read(root, f).elements.map((e) => e.id);
const run = (root, cmds, sel = "layout") => GJ.writeVirtual(root, `${G}::${sel}`, GJ.readVirtual(root, `${G}::${sel}`) + "\n" + cmds + "\n");

t("a carousel's slides are listed by name, and one goes with its title row", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "g99-layout-"));
  try {
    const rel = "resources/pages/about-us/elementor.json";
    fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
    const slide = (id, name) => c(id, [w(id + "h", "heading", { title: name })]);
    const car = { id: "car", elType: "widget", widgetType: "nested-carousel",
      settings: { carousel_items: [{ slide_title: "Slide #1" }, { slide_title: "Slide #2" }, { slide_title: "Slide #3" }] },
      elements: [slide("s1", "Kelly - Founder"), slide("s2", "Dr. Roger Collins, MD"), slide("s3", "Sydney Sharpe")] };
    fs.writeFileSync(path.join(root, rel), JSON.stringify({ elements: [c("sec", [car])] }));
    const view = GJ.readVirtual(root, `${rel}::layout`);
    assert.match(view, /\[s2\] item 2 "Dr\. Roger Collins, MD"/);
    GJ.writeVirtual(root, `${rel}::layout`, `${view}\nREMOVE car ITEM 2 CONTAINING "Dr. Roger Collins"\n`);
    const out = JSON.parse(fs.readFileSync(path.join(root, rel), "utf8")).elements[0].elements[0];
    assert.deepStrictEqual(out.elements.map((e) => e.id), ["s1", "s3"]);
    assert.strictEqual(out.settings.carousel_items.length, 2);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

t("the outline names sections by their first words, with ids", () => {
  const v = GJ.readVirtual(site(), `${G}::layout`);
  assert.ok(v.includes('[ab1] SECTION "Benefits" (2 inside)'), v);
  assert.ok(v.includes('    [ab4] text-editor "Long-term collagen"'));
  assert.ok(!v.includes("REFERENCE"));
});

t("reference pages are listed for COPY, and nothing in the view is a command", () => {
  const root = site();
  const v = GJ.readVirtual(root, `${G}::layout@sculptra-in-west-des-moines-ia`);
  assert.ok(v.includes('REFERENCE — page "sculptra-in-west-des-moines-ia"'));
  assert.ok(v.includes("[bb3] SECTION"));
  assert.deepStrictEqual(LAYOUT.parseCommands(v).cmds, []);
  assert.throws(() => GJ.writeVirtual(root, `${G}::layout`, v), /no layout commands/);
});

t("MOVE a section after another, and an element into a container", () => {
  const root = site();
  const r = run(root, "MOVE ac1 BEFORE ab1\nMOVE aa3 INTO ab3 FIRST");
  assert.strictEqual(r.moved, 2);
  assert.deepStrictEqual(tops(root), ["aa1", "ac1", "ab1", "ad1"]);
  assert.deepStrictEqual(read(root).elements[2].elements[1].elements.map((e) => e.id), ["aa3", "ab4"]);
});

t("REMOVE a section; DUPLICATE gets fresh ids and its page CSS", () => {
  const root = site();
  run(root, 'REMOVE ad1 CONTAINING "faq"\nDUPLICATE aa1');
  const j = read(root);
  assert.deepStrictEqual(j.elements.map((e) => e.id).filter((id) => id !== j.elements[1].id), ["aa1", "ab1", "ac1"]);
  const copy = j.elements[1];
  assert.notStrictEqual(copy.id, "aa1");
  assert.strictEqual(copy.elements[0].settings.title, "Sculptra in Grimes");
  assert.ok(j.document_settings.custom_css.includes(`.elementor-element-${copy.id}{color:red}`));
  const ids = []; const all = (els) => els.forEach((e) => { ids.push(e.id); all(e.elements || []); }); all(j.elements);
  assert.strictEqual(new Set(ids).size, ids.length, "ids must stay unique");
});

t("COPY from the other location swaps the place name in words and links", () => {
  const root = site();
  const r = run(root, "COPY sculptra-in-west-des-moines-ia:bb3 AFTER ab1", "layout@sculptra-in-west-des-moines-ia");
  const j = read(root);
  const copy = j.elements[2];
  assert.strictEqual(copy.elements[0].settings.title, "OUR APPROACH IN GRIMES");
  assert.strictEqual(copy.elements[1].settings.link.url, "https://x.gogroth.com/services/sculptra-in-grimes-ia/");
  assert.ok(r.localized >= 2);
  // Only the rules aimed at the copy come with it, re-aimed, media query kept.
  const css = j.document_settings.custom_css;
  assert.ok(css.includes(`.elementor-element-${copy.id}{padding:4px}`));
  assert.ok(css.includes(`@media(max-width:767px) {\n.elementor-element-${copy.id}{padding:0}\n}`), css);
  assert.ok(!css.includes(".other"));
  // The source page is untouched.
  assert.deepStrictEqual(tops(root, "resources/astra-portfolios/sculptra-in-west-des-moines-ia/elementor.json"), ["bb1", "bb3"]);
});

t("REPLACE a section with the other page's version", () => {
  const root = site();
  run(root, "REPLACE ab1 WITH sculptra-in-west-des-moines-ia:bb1");
  const j = read(root);
  assert.strictEqual(j.elements.length, 4);
  assert.strictEqual(j.elements[1].elements[0].settings.title, "Why Grimes Residents Choose Us");
});

t("REPLACE … KEEP TEXT takes the other design and keeps this page's words", () => {
  const root = site();
  // Grimes "Benefits" (heading + text) vs WDM bb1 (heading only): refused.
  assert.throws(() => run(root, "REPLACE ab1 WITH sculptra-in-west-des-moines-ia:bb1 KEEP TEXT"), /hold different pieces/);
  // Grimes aa1 (heading + button) vs WDM bb3 (heading + button): allowed.
  run(root, "REPLACE aa1 WITH sculptra-in-west-des-moines-ia:bb3 KEEP TEXT");
  const s = read(root).elements[0];
  assert.notStrictEqual(s.id, "aa1");
  assert.strictEqual(s.elements[0].settings.title, "Sculptra in Grimes");
  assert.strictEqual(s.elements[1].settings.text, "Book Now");
  // Where the button goes is this page's, not part of the design.
  assert.strictEqual(s.elements[1].settings.link.url, "/contact/");
  // …and the design is the other page's.
  assert.strictEqual(s.settings.padding, "40px");
  assert.strictEqual(s.elements[1].settings.background_color, "#0a5c5c");
  // Doing it again changes nothing, and says so rather than renewing ids.
  const before = fs.readFileSync(path.join(root, G), "utf8");
  assert.throws(() => run(root, `REPLACE ${s.id} WITH sculptra-in-west-des-moines-ia:bb3 KEEP TEXT`), /already matches/);
  assert.strictEqual(fs.readFileSync(path.join(root, G), "utf8"), before);
});

t("every command's result passes the commit gate, given what the commands declared", () => {
  const GATE = require("./gitops-validate");
  for (const cmds of ["REPLACE ab1 WITH sculptra-in-west-des-moines-ia:bb1", "COPY sculptra-in-west-des-moines-ia:bb3 AFTER ab1",
    'REMOVE ad1 CONTAINING "FAQ"', "MOVE ac1 BEFORE ab1", "DUPLICATE aa1", "HIDE ab1 ON mobile"]) {
    const root = site();
    const before = fs.readFileSync(path.join(root, G), "utf8");
    const r = run(root, cmds, "layout@sculptra-in-west-des-moines-ia");
    const after = fs.readFileSync(path.join(root, G), "utf8");
    const declared = { removed: new Set(r.idsRemoved), added: new Set(r.idsAdded) };
    assert.deepStrictEqual(GATE.validateFile(G, before, after, { declared }), [], cmds);
  }
});

t("HIDE and SHOW per device", () => {
  const root = site();
  run(root, "HIDE ab1 ON mobile, tablet");
  assert.deepStrictEqual(read(root).elements[1].settings, { hide_mobile: "hidden-mobile", hide_tablet: "hidden-tablet" });
  run(root, "SHOW ab1 ON tablet");
  assert.deepStrictEqual(read(root).elements[1].settings, { hide_mobile: "hidden-mobile" });
});

t("one bad command refuses them all, and the page is not written", () => {
  const root = site();
  const before = fs.readFileSync(path.join(root, G), "utf8");
  for (const bad of ["MOVE ac1 BEFORE ab1\nREMOVE zzz9", "MOVE ab1 INTO ab2", "MOVE ab1 INTO ab3", "MOVE the benefits up", 'REMOVE ab1 CONTAINING "Benefits"\nMOVE ab4 AFTER aa1', "REMOVE ab1", 'REMOVE ab1 CONTAINING "Sculptra in Grimes"',
    'REMOVE ab1 CONTAINING "Benefits" NOT "Long-term"',"COPY nowhere:bb1 AFTER aa1", "COPY sculptra-in-west-des-moines-ia:bb1"]) {
    assert.throws(() => run(root, bad), /layout|command/, bad);
    assert.strictEqual(fs.readFileSync(path.join(root, G), "utf8"), before, bad);
  }
});

// An FAQ, a team card, and a legacy column row, shaped like the real ones.
function richPage() {
  const root = site();
  const j = read(root);
  const q = (n) => ({ item_title: `Question ${n}`, _id: `q${n}` });
  const a = (n) => c(`an${n}`, [w(`at${n}`, "text-editor", { editor: `<p>Answer ${n}</p>` })]);
  j.elements.push(c("faq1", [{ id: "acc1", elType: "widget", widgetType: "nested-accordion", settings: { items: [q(1), q(2), q(3)] }, elements: [a(1), a(2), a(3)] }]));
  j.elements.push(c("team1", [c("card1", [w("n1", "heading", { title: "Ayushi Patel" })]), c("card2", [w("n2", "heading", { title: "Dr Chen" })])]));
  j.elements.push({ id: "row1", elType: "section", settings: {}, elements: [
    { id: "col1", elType: "column", settings: { _column_size: 33 }, elements: [w("p1", "heading", { title: "Maria Lopez" })] },
    { id: "col2", elType: "column", settings: { _column_size: 33 }, elements: [w("p2", "heading", { title: "Jo Kim" })] },
    { id: "col3", elType: "column", settings: { _column_size: 34 }, elements: [w("p3", "heading", { title: "Sam Ray" })] }] });
  fs.writeFileSync(path.join(root, G), JSON.stringify(j, null, 4));
  return root;
}
const acc = (root) => { const f = (els) => { for (const e of els) { if (e.id === "acc1") return e; const h = f(e.elements || []); if (h) return h; } }; return f(read(root).elements); };

t("an accordion's questions and answers move, go and duplicate together", () => {
  const root = richPage();
  run(root, 'MOVE an3 BEFORE an1');
  assert.deepStrictEqual(acc(root).settings.items.map((i) => i.item_title), ["Question 3", "Question 1", "Question 2"]);
  assert.deepStrictEqual(acc(root).elements.map((e) => e.id), ["an3", "an1", "an2"]);
  run(root, 'REMOVE an1 CONTAINING "Answer 1"');
  assert.deepStrictEqual(acc(root).settings.items.map((i) => i.item_title), ["Question 3", "Question 2"]);
  run(root, "DUPLICATE an2");
  const x = acc(root);
  assert.deepStrictEqual(x.settings.items.map((i) => i.item_title), ["Question 3", "Question 2", "Question 2"]);
  assert.notStrictEqual(x.settings.items[2]._id, x.settings.items[1]._id);
  assert.strictEqual(x.elements.length, 3);
  // Out of the accordion, into another, or from another page: refused.
  assert.throws(() => run(root, "MOVE an2 AFTER faq1"), /only be reordered or duplicated inside it/);
  assert.throws(() => run(root, "COPY sculptra-in-west-des-moines-ia:bb1 INTO acc1 LAST", "layout@sculptra-in-west-des-moines-ia"), /cannot go inside an accordion/);
});

t("REMOVE <accordion> ITEM <n> CONTAINING \"<question>\" takes one FAQ out, question and answer (test bank, 4 Nov)", () => {
  const root = richPage();
  run(root, 'REMOVE acc1 ITEM 1 CONTAINING "Question 2"');
  assert.deepStrictEqual(acc(root).settings.items.map((i) => i.item_title), ["Question 1", "Question 3"]);
  assert.deepStrictEqual(acc(root).elements.map((e) => e.id), ["an1", "an3"]);
  // The number off by one, the words right: the row that holds the words goes.
  run(root, 'REMOVE acc1 ITEM 0 CONTAINING "Question 3"');
  assert.deepStrictEqual(acc(root).settings.items.map((i) => i.item_title), ["Question 1"]);
  assert.throws(() => run(root, 'REMOVE acc1 ITEM 0 CONTAINING "No such question"'), /no single item/);
});

t("DUPLICATE <button> TEXT/LINK makes a new button styled like it (test bank, 4 Nov)", () => {
  const root = site();
  const j = read(root);
  j.elements.push(c("cta1", [w("btnA", "button", { text: "Discover Our Team", button_text_color: "#FAF8F5", __dynamic__: { link: '[elementor-tag id="x" name="internal-url" settings="%7B%7D"]' } })]));
  fs.writeFileSync(path.join(root, G), JSON.stringify(j, null, 4));
  run(root, 'DUPLICATE btnA AFTER btnA TEXT "KNOW MORE ABOUT US" LINK {{SITE_URL}}/about-us/');
  const kids = read(root).elements.find((e) => e.id === "cta1").elements;
  assert.strictEqual(kids.length, 2);
  assert.strictEqual(kids[0].settings.text, "Discover Our Team");
  assert.strictEqual(kids[1].settings.text, "KNOW MORE ABOUT US");
  assert.strictEqual(kids[1].settings.link.url, "{{SITE_URL}}/about-us/");
  assert.strictEqual(kids[1].settings.button_text_color, "#FAF8F5");
  assert.ok(!(kids[1].settings.__dynamic__ || {}).link);
  assert.throws(() => run(root, 'DUPLICATE cta1 TEXT "x" LINK /y/'), /for copying a button/);
});

t("an accordion already out of step is left for a person", () => {
  const root = richPage();
  const j = read(root);
  j.elements[4].elements[0].settings.items.pop();
  fs.writeFileSync(path.join(root, G), JSON.stringify(j, null, 4));
  assert.throws(() => run(root, 'REMOVE an1 CONTAINING "Answer 1"'), /out of step/);
});

t("removing a team card checks it is one person, not the team", () => {
  const root = richPage();
  assert.throws(() => run(root, 'REMOVE team1 CONTAINING "Ayushi" NOT "Dr Chen"'), /one level too high/);
  const r = run(root, 'REMOVE card1 CONTAINING "ayushi" NOT "Dr Chen"');
  assert.deepStrictEqual(r.removedText, ["Ayushi Patel"]);
});

t("a container left empty goes with its last child, and never the page", () => {
  const root = richPage();
  const r = run(root, 'REMOVE ac2 CONTAINING "How It Works"');
  assert.deepStrictEqual(r.cascaded, ["ac1"]);
  assert.ok(!tops(root).includes("ac1"));
  const lone = site();
  const j = read(lone); j.elements = [c("only", [w("o1", "heading", { title: "Only" })])];
  fs.writeFileSync(path.join(lone, G), JSON.stringify(j, null, 4));
  assert.throws(() => run(lone, 'REMOVE o1 CONTAINING "Only"'), /nothing on it/);
});

t("a legacy row is re-filled to 100% after a column goes", () => {
  const root = richPage();
  const r = run(root, 'REMOVE col2 CONTAINING "Jo Kim" NOT "Maria"');
  const row = read(root).elements.find((e) => e.id === "row1");
  // Proportional, whole numbers, exactly 100: 33 and 34 of 67 become 49 and 51.
  assert.deepStrictEqual(row.elements.map((x) => x.settings._column_size), [49, 51]);
  assert.deepStrictEqual(r.reflowed, ["col1", "col3"]);
});

t("a small change makes a small diff", () => {
  const root = site();
  const before = fs.readFileSync(path.join(root, G), "utf8").split("\n");
  run(root, "HIDE ad1 ON mobile");
  const after = fs.readFileSync(path.join(root, G), "utf8").split("\n");
  assert.ok(after.length - before.length <= 3, `${after.length - before.length} lines added`);
});

t("related pages: a linked page, and the same service at the other location", () => {
  const pages = [
    { path: "/services/iv-therapy-in-west-des-moines/", slug: "iv-therapy-in-west-des-moines", type: "service" },
    { path: "/services/iv-therapy-and-vitamin-injections-in-grimes-ia/", slug: "iv-therapy-and-vitamin-injections-in-grimes-ia", type: "service" },
    { path: "/services/nad-therapy-in-grimes-ia/", slug: "nad-therapy-in-grimes-ia", type: "service" },
    { path: "/services/nad-therapy-in-west-des-moines-ia/", slug: "nad-therapy-in-west-des-moines-ia", type: "service" },
    { path: "/membership/", slug: "membership", type: "page" },
  ];
  assert.deepStrictEqual(INV.relatedPages({ pages: ["/services/iv-therapy-and-vitamin-injections-in-grimes-ia/"], quote: "same design as the other page" }, pages),
    ["iv-therapy-in-west-des-moines"]);
  assert.deepStrictEqual(INV.relatedPages({ pages: ["/services/nad-therapy-in-grimes-ia/"],
    instruction: "copy the table from https://chooseoptimizewellness.gogroth.com/membership/" }, pages), ["membership", "nad-therapy-in-west-des-moines-ia"]);
  // One location: similar service names at the same place are not twins.
  const one = [
    { path: "/services/hydrafacial-body-treatments/", slug: "hydrafacial-body-treatments-in-raleigh-nc", type: "service" },
    { path: "/services/hydrafacial-in-raleigh-nc/", slug: "hydrafacial-in-raleigh-nc", type: "service" },
  ];
  assert.deepStrictEqual(INV.relatedPages({ pages: ["/services/hydrafacial-body-treatments/"] }, one), []);
  // Both locations edited: neither is a reference for the other.
  assert.deepStrictEqual(INV.relatedPages({ pages: ["/services/nad-therapy-in-grimes-ia/", "/services/nad-therapy-in-west-des-moines-ia/"] }, pages), []);
});

t("the place in a slug", () => {
  assert.strictEqual(LAYOUT.placeOf("sculptra-in-west-des-moines-ia"), "west-des-moines");
  assert.strictEqual(LAYOUT.placeOf("iv-therapy-in-west-des-moines"), "west-des-moines");
  assert.strictEqual(LAYOUT.placeOf("botox-in-raleigh-nc"), "raleigh");
  assert.strictEqual(LAYOUT.placeOf("membership"), null);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
