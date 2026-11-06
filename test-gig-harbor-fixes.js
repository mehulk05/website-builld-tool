"use strict";
// node test-gig-harbor-fixes.js — the 4 fixes from the Gig Harbor run (TED 95343, comment 52724):
//  1. "Remove Under Eyes": a whole accordion item, title + text (lib/ted/accordion-item.js)
//  2. "Make that photo taller": the image widget's height / object-fit / object-position (gitops-style.js)
//  3. "Remove the word mild": every copy on the page, not only the screenshot spots (lib/ted/remove-words.js)
//  4. "Edit text below": a screenshot followed by text = the NEW text for that spot (lib/ted/understand.js)
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const GJ = require("./gitops-json");
const STYLE = require("./gitops-style");
const RW = require("./lib/ted/remove-words");
const ACC = require("./lib/ted/accordion-item");
const U = require("./lib/ted/understand");

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n      ", e.message); } };

// ---- a GitOps repo with the /fillers/ page as Gig Harbor has it -------------------
const txt = (id, html) => ({ id, elType: "widget", widgetType: "text-editor", settings: { editor: html }, elements: [] });
const row = (id, html) => ({ id, elType: "container", settings: {}, elements: [txt(id + "t", html)] });
function fillers() {
  return {
    elements: [{
      id: "sec1", elType: "container", settings: {}, elements: [
        txt("intro", "<p>Some mild swelling for a couple of days is expected, and mild bruising may appear.</p>"),
        { id: "d877908", elType: "widget", widgetType: "nested-accordion",
          settings: { items: ["Lips", "Cheeks and Midface", "Jawline", "Nasolabial Folds", "Under Eyes"].map((x, i) => ({ _id: "r" + i, item_title: x })) },
          elements: [
            row("k0", "<p>Fuller lips.</p>"), row("k1", "<p>Lift the cheeks.</p>"), row("k2", "<p>A sharper jaw.</p>"),
            row("k3", "<p>Softer folds.</p>"), row("k4", "<p>Dermal fillers can brighten tired under eyes.</p>"),
          ] },
        { id: "img1", elType: "widget", widgetType: "image",
          settings: { image: { url: "x.webp", id: 1 }, height: { unit: "px", size: 622, sizes: [] }, "object-fit": "cover", "object-position": "center right" }, elements: [] },
      ],
    }],
  };
}
function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gh-fixes-"));
  const dir = path.join(root, "resources", "pages", "fillers");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "elementor.json"), JSON.stringify(fillers(), null, 2));
  return root;
}
const DOC = "resources/pages/fillers/elementor.json::doc";
const readJ = (root) => JSON.parse(fs.readFileSync(path.join(root, "resources/pages/fillers/elementor.json"), "utf8"));
const removal = (extra) => ({ n: 1, action: "do", kind: "text", literal: "", files: [DOC], ...extra });

console.log("1. whole accordion item");
t("the quote is the title + the item's text: found by the title", () => {
  const root = repo();
  const it = removal({ quote: "Remove under eye filler, we do not offer this service.", replaces: "Under Eyes Dermal fillers can brighten tired under eyes." });
  const hit = ACC.match(it, [{ rel: DOC, content: GJ.readVirtual(root, DOC) }]);
  assert.deepStrictEqual(hit && [hit.id, hit.n, hit.title], ["d877908", 4, "Under Eyes"]);
});
t("removed in code: its title row and its content go, the other 4 stay", () => {
  const root = repo();
  const it = removal({ quote: "Remove under eye filler", replaces: "Under Eyes" });
  const r = ACC.applyTedItems(root, [it], (rel) => GJ.readVirtual(root, rel));
  assert.strictEqual(r.swaps.length, 1);
  assert.ok(r.handled.has(1));
  assert.strictEqual(it.result.status, "done");
  const acc = readJ(root).elements[0].elements[1];
  assert.deepStrictEqual(acc.settings.items.map((x) => x.item_title), ["Lips", "Cheeks and Midface", "Jawline", "Nasolabial Folds"]);
  assert.deepStrictEqual(acc.elements.map((e) => e.id), ["k0", "k1", "k2", "k3"]);
});
t("a title that is only the start of a word is not a match", () => {
  const root = repo();
  const it = removal({ quote: "remove Lipstick tips", replaces: "Lipstick tips" });
  assert.strictEqual(ACC.match(it, [{ rel: DOC, content: GJ.readVirtual(root, DOC) }]), null);
});
t("the sender's own words 'under eye filler' find the title 'Under Eyes' and remove it", () => {
  const root = repo();
  const it = removal({ quote: "3. Remove under eye filler, we do not offer this service.", replaces: "under eye filler" });
  const r = ACC.applyTedItems(root, [it], (rel) => GJ.readVirtual(root, rel));
  assert.strictEqual(r.swaps.length, 1);
  assert.deepStrictEqual(readJ(root).elements[0].elements[1].settings.items.map((x) => x.item_title), ["Lips", "Cheeks and Midface", "Jawline", "Nasolabial Folds"]);
});
t("a one-word title is never matched loosely ('lip' in a sentence is not the Lips item)", () => {
  const root = repo();
  const it = removal({ quote: "Remove the lip flip mention", replaces: "lip flip" });
  assert.strictEqual(ACC.match(it, [{ rel: DOC, content: GJ.readVirtual(root, DOC) }]), null);
});
t("not a removal (a text change) is left alone", () => {
  const root = repo();
  const it = removal({ quote: "Change Under Eyes to Tear Troughs", replaces: "Under Eyes", literal: "Tear Troughs" });
  assert.strictEqual(ACC.applyTedItems(root, [it], (rel) => GJ.readVirtual(root, rel)).swaps.length, 0);
});

console.log("2. taller photo");
t("height, object-fit and object-position are Elementor settings", () => {
  const doc = fillers();
  const r = STYLE.applyStyle(doc, `<!--G99 img1 style-->{"height":{"unit":"px","size":850,"sizes":[]},"object-position":"center center"}<!--/G99 img1-->`, "f.json");
  const s = doc.elements[0].elements[2].settings;
  assert.strictEqual(s.height.size, 850);
  assert.strictEqual(s["object-position"], "center center");
  assert.strictEqual(r.updated, 2);
});
t("object-position_tablet too; any other hyphen is still refused", () => {
  STYLE.applyStyle(fillers(), `<!--G99 img1 style-->{"object-position_tablet":"top center"}<!--/G99 img1-->`, "f.json");
  assert.throws(() => STYLE.applyStyle(fillers(), `<!--G99 img1 style-->{"font-size":"20px"}<!--/G99 img1-->`, "f.json"), /not an Elementor setting name/);
});
t("the ::style view tells the editor height, not object-position, makes a photo taller", () => {
  const view = STYLE.renderStyle(fillers(), "f.json", {}, {});
  assert.ok(/photo taller or shorter: the image widget's "height"/.test(view));
  assert.ok(/"object-position" only moves/.test(view));
});

console.log("3. remove the word = every copy");
t("every copy in a field goes; spaces and capitals stay right", () => {
  const v = `<!--G99 a editor--><p>Some mild swelling, and mild bruising.</p><!--/G99 a-->\n<!--G99 b title-->Mild redness fades.<!--/G99 b-->\n<!--G99 c editor--><p><strong>Mild</strong> tenderness, <em>mild</em>, ok</p><!--/G99 c-->`;
  const r = RW.sweepDoc(v, "mild");
  assert.strictEqual(r.count, 5);
  assert.ok(r.content.includes("<p>Some swelling, and bruising.</p>"));
  assert.ok(r.content.includes("-->Redness fades.<!--"));
  assert.ok(r.content.includes("<p>Tenderness, ok</p>"));
});
t("a field that IS the words (an accordion title) is never emptied", () => {
  const r = RW.sweepDoc(`<!--G99 a items.4.item_title-->Under Eyes<!--/G99 a-->`, "Under Eyes");
  assert.strictEqual(r.count, 0);
  assert.strictEqual(r.kept, 1);
});
t("the editor removed 2 of 3 'mild': the sweep removes the last one", () => {
  const root = repo();
  const it = removal({ quote: "Please remove mild from this", replaces: "mild" });
  const before = new Map([[it, 3]]);
  const out = RW.sweepItems([it], { read: (rel) => GJ.readVirtual(root, rel), write: (rel, c) => GJ.writeVirtual(root, rel, c), before });
  assert.strictEqual(out.length, 1);
  assert.ok(!/mild/i.test(readJ(root).elements[0].elements[0].settings.editor));
});
t("the request says 'the word': swept even if the editor did nothing", () => {
  const root = repo();
  const it = removal({ quote: "Remove the word mild", replaces: "mild" });
  RW.sweepItems([it], { read: (rel) => GJ.readVirtual(root, rel), write: (rel, c) => GJ.writeVirtual(root, rel, c), before: new Map([[it, 2]]) });
  assert.strictEqual(readJ(root).elements[0].elements[0].settings.editor, "<p>Some swelling for a couple of days is expected, and bruising may appear.</p>");
});
t("a service name the editor did not touch is not swept out of other sentences", () => {
  const root = repo();
  const it = removal({ quote: "Remove under eye filler", replaces: "under eyes" });
  const now = RW.countItems([it], (rel) => GJ.readVirtual(root, rel));
  const out = RW.sweepItems([it], { read: (rel) => GJ.readVirtual(root, rel), write: () => { throw new Error("must not write"); }, before: now });
  assert.strictEqual(out.length, 0);
});

console.log("4. screenshot then text = new text for that spot");
t("the rule is in the prompt; the old 'first is old, second is new' reading is gone", () => {
  const p = U.buildPrompt({ title: "t", text: "x", imageCount: 2, inventory: "/fillers/" });
  const s = typeof p === "string" ? p : JSON.stringify(p);
  assert.ok(/a SCREENSHOT followed by text means that text is the NEW text/.test(s));
  assert.ok(/NO screenshot between them are old/.test(s));
  assert.ok(!/the FIRST is the text on the site now/.test(s));
});

console.log("5. 'remove the highlighted text' + the passage as it is");
const PAGES = [{ path: "/sculptra/", slug: "sculptra" }, { path: "/fillers/", slug: "fillers" }];
const SCULPTRA = "Traditional dermal fillers add immediate volume to a specific area, while Sculptra stimulates the body's collagen production over time. Results develop gradually but tend to look more natural and last considerably longer.";
const one = (raw) => U.normalize({ items: [{ kind: "text", action: "do", pages: ["/sculptra/"], ...raw }] }, PAGES).items[0];
t("read as old = new: asked which words, never 'already done'", () => {
  const it = one({ quote: "Remove highlited text in the screenshot attached in the sculptra FAQ (saying it looks more natural than filler)", replaces: SCULPTRA, literal: SCULPTRA });
  assert.strictEqual(it.action, "question");
  assert.ok(/highlighted part/.test(it.question));
});
t("the marked words read right: done as a removal", () => {
  const it = one({ quote: "Remove highlited text in the screenshot (saying it looks more natural than filler)", replaces: "but tend to look more natural and", literal: "" });
  assert.strictEqual(it.action, "do");
  assert.strictEqual(it.literal, "");
});
t("no highlight: 'remove this text' + the passage = remove that passage", () => {
  const it = one({ quote: "Please remove this text: Keep your head upright", replaces: "Keep your head upright", literal: "Keep your head upright" });
  assert.strictEqual(it.action, "do");
  assert.deepStrictEqual([it.replaces, it.literal], ["Keep your head upright", ""]);
});
t("a real old -> new change with 'remove' in the sentence is not touched", () => {
  const it = one({ quote: 'remove the word "mild" - EDIT TEXT', replaces: "Some mild swelling for a couple of days", literal: "Swelling for a couple of days is normal and expected" });
  assert.strictEqual(it.action, "do");
  assert.strictEqual(it.literal, "Swelling for a couple of days is normal and expected");
});
t("the prompt says the copied passage is not new text", () => {
  const s = JSON.stringify(U.buildPrompt({ title: "t", text: "x", imageCount: 1, inventory: "/sculptra/" }));
  assert.ok(/is the passage AS IT IS on the site, never new text/.test(s));
});

console.log("6. rerun 6 Nov: the 3 that were reported done but were not");
t("'remove the word \"mild\"' read as two sentence edits: the last 'mild' still goes", () => {
  const root = repo();
  // The editor's sentence edits left the intro's two "mild"s; the item has new text, so it is not a plain removal.
  const it = removal({ quote: '7. On the EZ gel page remove the word "mild" when referencing swelling.', replaces: "Mild swelling may persist", literal: "Swelling may persist" });
  RW.sweepItems([it], { read: (rel) => GJ.readVirtual(root, rel), write: (rel, c) => GJ.writeVirtual(root, rel, c) });
  assert.ok(!/mild/i.test(readJ(root).elements[0].elements[0].settings.editor));
});
t("the word named in the request: quoted, curly-quoted or bare", () => {
  assert.deepStrictEqual(RW.quotedWords('remove the word "mild" when referencing swelling'), ["mild"]);
  assert.deepStrictEqual(RW.quotedWords("Remove the term “complimentary”"), ["complimentary"]);
  assert.deepStrictEqual(RW.quotedWords("remove the word mild"), ["mild"]);
  assert.deepStrictEqual(RW.quotedWords("remove the words from the banner"), []);
});
// The underarm page: "Soles of the Feet" is the only item of its accordion.
function underarm() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gh-under-"));
  const dir = path.join(root, "resources", "pages", "underarm");
  fs.mkdirSync(dir, { recursive: true });
  const acc = (id, title, kid, html) => ({ id, elType: "widget", widgetType: "nested-accordion", settings: { items: [{ _id: "r", item_title: title }] }, elements: [row(kid, html)] });
  fs.writeFileSync(path.join(dir, "elementor.json"), JSON.stringify({ elements: [{ id: "sec", elType: "container", settings: {}, elements: [
    txt("p1", "<p>Results can be applied to the underarms, palms, and soles of the feet.</p>"),
    acc("ed1f64a", "Underarms", "u1", "<p>Most common area.</p>"),
    acc("b77e485", "Soles of the Feet", "s1", "<p>Plantar hyperhidrosis responds well.</p>"),
  ] }] }, null, 2));
  return root;
}
const UDOC = "resources/pages/underarm/elementor.json::doc";
t("the only item of its accordion: the whole accordion goes; the item stays with the editor (Palms + the paragraph)", () => {
  const root = underarm();
  const it = removal({ files: [UDOC], quote: "8. Remove palms and soles of the feet from the underarm botox page.", replaces: "palms and soles of the feet" });
  const r = ACC.applyTedItems(root, [it], (rel) => GJ.readVirtual(root, rel));
  const els = JSON.parse(fs.readFileSync(path.join(root, "resources/pages/underarm/elementor.json"), "utf8")).elements[0].elements;
  assert.deepStrictEqual(els.map((e) => e.id), ["p1", "ed1f64a"]);
  assert.strictEqual(r.swaps.length, 1);
  assert.ok(!r.handled.has(1), "the rest of the request still goes to the editor");
  assert.ok(!it.result);
});
t("'under eye filler' is still finished in code (one word over the title)", () => {
  const root = repo();
  const it = removal({ quote: "Remove under eye filler, we do not offer this service.", replaces: "under eye filler" });
  const r = ACC.applyTedItems(root, [it], (rel) => GJ.readVirtual(root, rel));
  assert.ok(r.handled.has(1));
  assert.strictEqual(it.result.status, "done");
});
t("an FAQ the edit emptied (question and answer) is removed whole, not left as a blank row", () => {
  const root = repo();
  const rel = "resources/pages/fillers/elementor.json";
  const head = fs.readFileSync(path.join(root, rel), "utf8");
  const doc = JSON.parse(head);
  const acc = doc.elements[0].elements[1];
  acc.settings.items[2].item_title = "";
  acc.elements[2].elements[0].settings.editor = "";
  fs.writeFileSync(path.join(root, rel), JSON.stringify(doc, null, 2));
  const out = ACC.removeBlankItems(root, rel, head);
  assert.deepStrictEqual(out.map((x) => [x.title, x.whole]), [["Jawline", false]]);
  const now = readJ(root).elements[0].elements[1];
  assert.deepStrictEqual(now.settings.items.map((x) => x.item_title), ["Lips", "Cheeks and Midface", "Nasolabial Folds", "Under Eyes"]);
  assert.deepStrictEqual(now.elements.map((e) => e.id), ["k0", "k1", "k3", "k4"]);
});
t("only the answer emptied: also removed whole; an item empty before the run is not touched", () => {
  const root = repo();
  const rel = "resources/pages/fillers/elementor.json";
  const start = JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
  start.elements[0].elements[1].elements[0].elements[0].settings.editor = "";       // Lips: empty already
  const head = JSON.stringify(start, null, 2);
  const doc = JSON.parse(head);
  doc.elements[0].elements[1].elements[3].elements[0].settings.editor = "<p> </p>"; // Nasolabial: emptied now
  fs.writeFileSync(path.join(root, rel), JSON.stringify(doc, null, 2));
  const out = ACC.removeBlankItems(root, rel, head);
  assert.deepStrictEqual(out.map((x) => x.title), ["Nasolabial Folds"]);
});
t("nothing emptied: the file is not touched", () => {
  const root = repo();
  const rel = "resources/pages/fillers/elementor.json";
  const head = fs.readFileSync(path.join(root, rel), "utf8");
  assert.deepStrictEqual(ACC.removeBlankItems(root, rel, head), []);
  assert.strictEqual(fs.readFileSync(path.join(root, rel), "utf8"), head);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
