// "Add Kate Brown, CRNP to the team, with this bio" (Bright Eyes, TED 86589),
// "add these testimonials" (Riverview, TED 89263), "one more FAQ": one more of
// something the page already has, with the sender's words. Was a person's job.
//
// No network, no model: the model's answer is given.

process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const ADD = require("./lib/ted/add-item");
const U = require("./lib/ted/understand");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const card = (id, name, title, bio, img) => ({ id, elType: "container", settings: { flex_direction: "column" }, elements: [
  { id: `${id}i`, elType: "widget", widgetType: "image", settings: { image: { url: `https://x.test/${img}.webp`, id: 10 } }, elements: [] },
  { id: `${id}n`, elType: "widget", widgetType: "heading", settings: { title: name }, elements: [] },
  { id: `${id}t`, elType: "widget", widgetType: "text-editor", settings: { editor: `<p>${title}</p>` }, elements: [] },
  { id: `${id}b`, elType: "widget", widgetType: "text-editor", settings: { editor: `<p>${bio}</p>` }, elements: [] },
  { id: `${id}k`, elType: "widget", widgetType: "button", settings: { text: "Book Now", link: { url: "/book/" } }, elements: [] },
] });
const teamPage = () => ({ elements: [{ id: "sec1", elType: "container", settings: {}, elements: [
  { id: "h1", elType: "widget", widgetType: "heading", settings: { title: "Meet Our Team" }, elements: [] },
  { id: "row1", elType: "container", settings: { flex_direction: "row" }, elements: [
    card("ca", "Tabbetha Carver", "MSN, AGACNP-BC", "Tabbetha leads our injectables team.", "tabbetha"),
    card("cb", "Heather Carter", "Aesthetician", "Heather loves skin.", "heather"),
  ] },
  { id: "faq1", elType: "widget", widgetType: "accordion", settings: { tabs: [
    { _id: "r0", tab_title: "Does it hurt?", tab_content: "A little." },
  ] }, elements: [] },
] }] });
const KATE = { copy: "cb", after: "cb",
  words: [{ id: "cbn", key: "title", text: "Kate Brown" }, { id: "cbt", key: "editor", text: "<p>CRNP, Aesthetic &amp; Wellness Provider</p>" },
    { id: "cbb", key: "editor", text: "<p>Kate joined Bright Eyes in 2026.</p>" }],
  keep: [{ id: "cbk", key: "text" }] };
const all = (doc) => { const out = []; (function w(es) { for (const e of es || []) { out.push(e); w(e.elements); } })(doc.elements); return out; };

console.log("\nadding a card with the sender's words");

(async () => {
  await t("a team member is a copy of a card with the new words, right after it", () => {
    const doc = teamPage();
    const got = ADD.applyAnswer(doc, KATE);
    const row = all(doc).find((e) => e.id === "row1");
    assert.strictEqual(row.elements.length, 3);
    assert.strictEqual(row.elements[2].id, got.root, "after Heather");
    const words = all({ elements: [row.elements[2]] }).map((e) => e.settings.title || e.settings.editor || e.settings.text).filter(Boolean);
    assert.deepStrictEqual(words, ["Kate Brown", "<p>CRNP, Aesthetic &amp; Wellness Provider</p>", "<p>Kate joined Bright Eyes in 2026.</p>", "Book Now"]);
    assert.strictEqual(got.added.length, 6, "the card and its five widgets, all new ids");
    assert.ok(got.added.every((id) => !["cb", "cbn", "cbt", "cbb", "cbk", "cbi"].includes(id)));
    assert.strictEqual(all(doc).find((e) => e.id === "cbn").settings.title, "Heather Carter", "the original is untouched");
    assert.strictEqual(got.picture, true, "the copy still has Heather's photo");
  });
  await t("a field left with the copied card's words is refused, not shipped as someone else's bio", () => {
    const doc = teamPage(), before = JSON.stringify(doc);
    assert.throws(() => ADD.applyAnswer(doc, { ...KATE, words: KATE.words.slice(0, 2) }), /would still say "Heather loves skin\."/);
    assert.strictEqual(JSON.stringify(doc), before, "nothing changed");
  });
  await t("words aimed outside the copied card are refused", () => {
    assert.throws(() => ADD.applyAnswer(teamPage(), { ...KATE, words: [...KATE.words, { id: "h1", key: "title", text: "x" }] }), /not a word field of the card/);
  });
  await t("an FAQ question is a new row of the list", () => {
    const doc = teamPage();
    const got = ADD.applyAnswer(doc, { row: { id: "faq1", list: "tabs", fields: { tab_title: "How long does it last?", tab_content: "Three to four months." } } });
    const tabs = all(doc).find((e) => e.id === "faq1").settings.tabs;
    assert.strictEqual(tabs.length, 2);
    assert.strictEqual(tabs[1].tab_title, "How long does it last?");
    assert.strictEqual(tabs[1].tab_content, "Three to four months.");
    assert.strictEqual(got.rows, 1);
  });
  await t("'nothing to copy' from the model is the item's reason", () => {
    assert.throws(() => ADD.applyAnswer(teamPage(), { none: "The page has no testimonials to copy." }), /no testimonials to copy/);
  });

  // TED 93959 (Beauty Co retest, 30 Oct): the team is a nested carousel, each
  // person a slide, the name three levels down. The answer named a part of the
  // card while its words sat in the whole slide: "not a word field of the card".
  const slide = (id, name, role) => ({ id, elType: "container", settings: {}, elements: [{ id: `${id}w`, elType: "container", settings: {}, elements: [
    { id: `${id}p`, elType: "widget", widgetType: "image", settings: { image: { url: `https://x.test/${id}.webp`, id: 9 } }, elements: [] },
    { id: `${id}c`, elType: "container", settings: {}, elements: [
      { id: `${id}n`, elType: "widget", widgetType: "heading", settings: { title: name }, elements: [] },
      { id: `${id}r`, elType: "widget", widgetType: "heading", settings: { title: role }, elements: [] }] }] }] });
  const carouselPage = () => ({ elements: [{ id: "sec", elType: "container", settings: {}, elements: [
    { id: "car", elType: "widget", widgetType: "nested-carousel", settings: { carousel_items: [{ _id: "s1", slide_title: "Slide #1" }, { _id: "s2", slide_title: "Slide #2" }] },
      elements: [slide("karli", "Karli Dawson", "Patient Care Coordinator"), slide("kai", "Kai Ramirez", "Patient Care Coordinator")] }] }] });
  const jordan = { words: [{ id: "kain", key: "title", text: "Jordan Lee" }, { id: "kair", key: "title", text: "Aesthetic Nurse Injector" }] };
  await t("a carousel slide is copied whole when the answer names a part of it", () => {
    const doc = carouselPage();
    ADD.applyAnswer(doc, { ...jordan, copy: "kaic", after: "kain" });
    const car = all(doc).find((e) => e.id === "car");
    assert.strictEqual(car.elements.length, 3, "a third slide");
    assert.strictEqual(car.settings.carousel_items.length, 3, "the carousel's own list keeps step");
    const third = all({ elements: [car.elements[2]] }).map((e) => e.settings.title).filter(Boolean);
    assert.deepStrictEqual(third, ["Jordan Lee", "Aesthetic Nurse Injector"]);
    assert.ok(all({ elements: [car.elements[2]] }).some((e) => e.widgetType === "image"), "with its photo slot");
    assert.strictEqual(all(doc).find((e) => e.id === "kain").settings.title, "Kai Ramirez");
  });
  // TED 94698 (Beauty Co retest, 3 Nov): no slide id in the outline, so the model
  // answered "none". Now the words' ids are enough.
  await t("no card id: the card is found from the word fields named", () => {
    const doc = carouselPage();
    ADD.applyAnswer(doc, { ...jordan, after: "kain" });
    const car = all(doc).find((e) => e.id === "car");
    assert.strictEqual(car.elements.length, 3);
    assert.strictEqual(car.settings.carousel_items.length, 3);
    assert.deepStrictEqual(all({ elements: [car.elements[2]] }).map((e) => e.settings.title).filter(Boolean), ["Jordan Lee", "Aesthetic Nurse Injector"]);
  });
  await t("the model is told a missing card id is no reason to give up", () => {
    const p = ADD.prompt({ title: "Add Jordan Lee", quote: "", instruction: "" }, "", "");
    assert.match(p, /leave "copy" out/);
    assert.match(p, /A missing card id is never a reason for "none"/);
  });
  await t("a bio the sender did not give is left empty, not Kai's", () => {
    const doc = teamPage();
    ADD.applyAnswer(doc, { copy: "cb", after: "cb", words: [{ id: "cbn", key: "title", text: "Jordan Lee" }, { id: "cbt", key: "editor", text: "<p>Aesthetic Nurse Injector</p>" }, { id: "cbb", key: "editor", text: "" }], keep: [{ id: "cbk", key: "text" }] });
    const copy = all(doc).find((e) => e.id === "row1").elements[2];
    const bio = all({ elements: [copy] }).filter((e) => e.widgetType === "text-editor").map((e) => e.settings.editor);
    assert.deepStrictEqual(bio, ["<p>Aesthetic Nurse Injector</p>", ""]);
  });
  await t("and when it names the slide next to the words", () => {
    const doc = carouselPage();
    ADD.applyAnswer(doc, { ...jordan, copy: "karli", after: "kai" });
    const car = all(doc).find((e) => e.id === "car");
    assert.deepStrictEqual(car.elements.map((e) => all({ elements: [e] }).find((x) => x.widgetType === "heading").settings.title), ["Karli Dawson", "Kai Ramirez", "Jordan Lee"]);
  });

  console.log("\nin a run (a site on disk, the model's answer given)");
  const site = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "additem-"));
    const put = (rel, obj) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), JSON.stringify(obj, null, 4) + "\n"); };
    put("resources/site.json", { blogname: "Bright Eyes" });
    put("resources/pages/about-us/elementor.json", teamPage());
    return dir;
  };
  const item = (extra = {}) => ({ n: 1, kind: "add-item", action: "do", title: "Add Kate Brown to the team", quote: "add as a new member: Kate Brown, CRNP",
    instruction: "Add a team card for Kate Brown", pages: ["/about-us/"], files: ["resources/pages/about-us/elementor.json::doc"], newItem: { content: "Kate Brown, CRNP Aesthetic & Wellness Provider" }, ...extra });
  await t("writes the page, declares the new ids to the safety check, and checks the name on the page", async () => {
    const dir = site(), it = item();
    let asked = "";
    const r = await ADD.applyTedItems(dir, [it], async (parts) => { asked = parts[0].text; return JSON.stringify(KATE); });
    assert.match(asked, /Kate Brown, CRNP Aesthetic & Wellness Provider/, "the sender's words reach the model verbatim");
    assert.match(asked, /\[cb\]|cb\b/, "the page structure is shown");
    assert.ok(r.handled.has(1));
    assert.strictEqual(r.declared[0].rel, "resources/pages/about-us/elementor.json");
    assert.strictEqual(r.declared[0].added.length, 6);
    assert.strictEqual(it.literal, "Kate Brown");
    assert.deepStrictEqual(it.ids.added, r.declared[0].added);
    assert.match(it.flag, /picture of the card it was copied from/);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, "resources/pages/about-us/elementor.json"), "utf8"));
    assert.ok(JSON.stringify(saved).includes("Kate joined Bright Eyes in 2026."));
  });
  await t("with an attached photo the item goes on to the picture step, aimed at the new card", async () => {
    const it = item({ publish: [1] });
    const r = await ADD.applyTedItems(site(), [it], async () => JSON.stringify(KATE));
    assert.ok(!r.handled.has(1), "the planner still has the photo to place");
    assert.strictEqual(it.kind, "image-swap");
    assert.match(it.instruction, new RegExp(`element ${it.addedItem.root} only`));
    assert.ok(!it.flag);
  });
  // Stay Ageless, 2026-11: "Add the Juvéderm logo to the brand carousel" - six refused.
  const logoSite = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "additem-logo-"));
    const put = (rel, obj) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), JSON.stringify(obj, null, 4) + "\n"); };
    put("resources/site.json", { blogname: "Stay Ageless" });
    put("resources/pages/home/elementor.json", { elements: [{ id: "s1", elType: "container", settings: {}, elements: [
      { id: "5a4b1f1", elType: "widget", widgetType: "image-carousel", settings: { carousel: [
        { id: "media:botox", url: "{{SITE_URL}}/wp-content/uploads/botox.png" }, { id: "media:dysport", url: "{{SITE_URL}}/wp-content/uploads/dysport.png", alt: "Dysport" }] }, elements: [] }] }] });
    return dir;
  };
  const logo = (extra = {}) => ({ n: 1, kind: "add-item", action: "do", title: "Add Juvéderm logo to home brand carousel", quote: "add the Juvederm logo",
    instruction: "Add the Juvéderm logo to the brand carousel", pages: ["/"], files: ["resources/pages/home/elementor.json::doc"], newItem: { content: "Juvéderm" }, ...extra });
  const carousel = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "resources/pages/home/elementor.json"), "utf8")).elements[0].elements[0].settings.carousel;
  for (const [how, ans] of [["form 3", { picture: { id: "5a4b1f1", alt: "Juvéderm" } }], ["a 'row' answer, as the model gave", { row: { id: "5a4b1f1", list: "carousel", fields: { alt: "Juvéderm" } } }]]) {
    await t(`a logo for a picture carousel (${how}): one more slide, and the attached logo goes on it`, async () => {
      const dir = logoSite(), it = logo({ publish: [2] });
      const r = await ADD.applyTedItems(dir, [it], async () => JSON.stringify(ans));
      assert.strictEqual(it.result, undefined, JSON.stringify(it.result));
      assert.ok(!r.handled.has(1), "the picture step still places the logo");
      assert.strictEqual(it.kind, "image-swap");
      assert.match(it.instruction, /picture 5a4b1f1\.3 only/);
      const rows = carousel(dir);
      assert.strictEqual(rows.length, 3);
      assert.strictEqual(rows[2].alt, "Juvéderm");
    });
  }
  await t("a logo with no picture attached is not added (it would show the last logo twice)", async () => {
    const dir = logoSite(), it = logo();
    await ADD.applyTedItems(dir, [it], async () => JSON.stringify({ picture: { id: "5a4b1f1", alt: "Juvéderm" } }));
    assert.strictEqual(it.result.status, "not_done");
    assert.match(it.result.note, /no picture was attached/);
    assert.strictEqual(carousel(dir).length, 2);
  });
  await t("the model is told a carousel of pictures is never a reason to refuse", () => {
    assert.match(ADD.prompt(logo(), "", ""), /never a reason for "none" - use form 3/);
  });
  await t("a model answer that is not JSON is that item's 'not done', not the run's end", async () => {
    const it = item();
    const r = await ADD.applyTedItems(site(), [it], async () => "Sure! I will add Kate.");
    assert.ok(r.handled.has(1));
    assert.strictEqual(it.result.status, "not_done");
    assert.match(it.result.note, /could not add it/);
  });

  console.log("\nthe request reader");
  await t("'add' with the words given is an add-item the tool does", () => {
    const { items } = U.normalize({ items: [{ quote: "add Kate Brown, CRNP", title: "Add Kate Brown", kind: "add-item", action: "do", pages: ["/about-us/"], newItem: { content: "Kate Brown, CRNP" } }] },
      [{ path: "/about-us/", slug: "about-us", title: "About Us" }]);
    assert.strictEqual(items[0].kind, "add-item");
    assert.strictEqual(items[0].action, "do");
    assert.strictEqual(items[0].newItem.content, "Kate Brown, CRNP");
  });
  await t("'add the rest of the team' without words is for the content team", () => {
    const { items } = U.normalize({ items: [{ quote: "add the rest of the team", title: "Add the rest of the team", kind: "add-item", action: "do", pages: ["/about-us/"] }] },
      [{ path: "/about-us/", slug: "about-us", title: "About Us" }]);
    assert.strictEqual(items[0].action, "person");
    assert.strictEqual(items[0].owner, "content");
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
