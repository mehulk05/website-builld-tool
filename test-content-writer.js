// B4 (2026-10-02): the Writer failed the gate on every section, only on length. These pin the
// cleaning that brings its replies inside the rules, the checks the length failures used to
// hide, and that a passing Writer section is still reviewed by Claude. Texts are the real replies.
const assert = require("assert");
const path = require("path");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const { clean, writerSheet } = require("./lib/content/writer-gen.js");
const { gate } = require("./lib/content/gate.js");
const facts = { businessName: "NUVO Aesthetics Clinic", services: ["Botox and Dysport"], tone: "",
  formText: "Business name: NUVO Aesthetics Clinic\nPhone: (801) 514-7650\nLocation: Lehi, UT",
  siteText: "Physician-led care in Lehi.", guidelines: "x".repeat(8000) };

(async () => {
  console.log("cleaning a Writer reply");
  await t("our own instruction lines are removed", () =>
    assert.strictEqual(clean("Natural results in Lehi, UT. At most 12 words. Use only the facts above.", "headline", 12), "Natural results in Lehi, UT."));
  await t("a question keeps the question, not the answer that follows it", () =>
    assert.strictEqual(clean("- How long does dermal filler last? Most fillers last 6 to 18 months.", "question", 15), "How long does dermal filler last?"));
  await t("a title shaped like a <title> tag keeps its first part", () =>
    assert.strictEqual(clean("Botox & Dysport in Lehi | Smooth Wrinkles Naturally - Book Consultation Now", "title", 6), "Botox & Dysport in Lehi"));
  await t("an item label on its own line does not empty the field", () =>
    assert.strictEqual(clean("Reason #2:\nPhysician-led care", "title", 6), "Physician-led care"));
  await t("'Based on the facts above,' is dropped, the sentence kept", () =>
    assert.strictEqual(clean("Based on the facts above, NUVO offers physician-led care.", "body", 35), "NUVO offers physician-led care."));
  await t("a dangling dash at the end is removed", () =>
    assert.strictEqual(clean("Book Your Consultation Today -", "cta_label", 5), "Book Your Consultation Today"));
  await t("a paragraph keeps whole sentences up to the limit, never a cut mid-sentence", () => {
    assert.strictEqual(clean("One two three. Four five six seven eight nine.", "body", 5), "One two three.");
    const long = "Book your consultation today and discover how our team can help you";
    assert.strictEqual(clean(long, "cta_label", 5), long, "left long, so the gate sends it to Claude");
  });
  await t("the Writer gets the form and site text, not the guidelines block", () => {
    const sheet = writerSheet(facts, true);
    assert.ok(sheet.includes("Phone: (801) 514-7650") && !sheet.includes("xxxxxxxx"));
  });

  console.log("\nthe gate");
  const reasons = { id: "why_choose", purpose: "three reasons", groups: [{ name: "reason", count: 3, fields: [{ name: "title", maxWords: 6 }, { name: "body", maxWords: 35 }] }] };
  const item = (title) => ({ title, body: "Physician-led care in Lehi." });
  await t("copied instruction text fails", () => {
    const g = gate(reasons, { parseOk: true, content: { reasons: [item("Care. At most 6 words."), item("Calm rooms"), item("Lehi team")] } }, facts);
    assert.ok(!g.pass && g.echoed.includes("reason1.title"));
  });
  await t("three items that are the same point fail", () => {
    const g = gate(reasons, { parseOk: true, content: { reasons: [item("Physician-led care"), item("Physician-led care."), item("Lehi team")] } }, facts);
    assert.ok(!g.pass && g.duplicates.includes("reason2"));
  });
  await t("a heading shaped like a page title fails", () => {
    const s = { id: "x", purpose: "p", fields: [{ name: "heading", maxWords: 10 }] };
    assert.ok(gate(s, { parseOk: true, content: { heading: "Nuvo clinic | lehi ut | (801) 514-7650" } }, facts).stuffed.length);
  });
  await t("a web address that is not in the facts is made up", () => {
    const s = { id: "x", purpose: "p", fields: [{ name: "body", maxWords: 40 }] };
    const g = gate(s, { parseOk: true, content: { body: "Visit us at https://nvoa.com/ today." } }, facts);
    assert.ok(!g.pass && g.madeUp.some((d) => d.kind === "url"));
  });
  await t("a FAQ question with no question mark fails", () => {
    const s = { id: "x", purpose: "p", groups: [{ name: "faq", count: 1, fields: [{ name: "question", maxWords: 15 }, { name: "answer", maxWords: 50 }] }] };
    assert.ok(gate(s, { parseOk: true, content: { faqs: [{ question: "Botox results last months", answer: "About three months." }] } }, facts).notQuestions.length);
  });
  await t("a service page whose intro is about something else fails", () => {
    const s = { id: "service:botox", purpose: "p", service: "Botox and Dysport", fields: [{ name: "intro", maxWords: 80 }], mustMention: ["Botox and Dysport"] };
    const g = gate(s, { parseOk: true, content: { intro: "We offer medical-grade skincare products." } }, facts);
    assert.deepStrictEqual(g.offTopic, ["intro"]);
  });

  console.log("\nthe pack: a passing Writer section is still reviewed by Claude");
  const stub = (rel, exp) => { const p = require.resolve(rel); require.cache[p] = { id: p, filename: p, loaded: true, exports: exp }; };
  const good = { headline: "Natural results in Lehi", subheadline: "Physician-led care in Lehi.", cta_label: "Book a consultation" };
  let edits = 0;
  stub("./lib/content/writer-gen.js", { writerSection: async () => ({ content: { ...good }, parseOk: true, ms: 1 }) });
  stub("./lib/content/claude-edit.js", { claudeEdit: async (s, f, draft) => { edits++; return { content: { ...draft, cta_label: "Book a Consultation" }, parseOk: true, ms: 1 }; } });
  stub("./lib/content/claude-gen.js", { claudeSection: async () => { throw new Error("no fresh copy expected"); } });
  stub("./lib/llm/writer-call.js", { available: () => true });
  stub("./lib/content/pack-schema.js", { ...require("./lib/content/pack-schema.js"),
    sectionsFor: () => [{ id: "home_hero", page: "home", purpose: "banner", fields: [{ name: "headline", maxWords: 12 }, { name: "subheadline", maxWords: 30 }, { name: "cta_label", maxWords: 5 }] }] });
  delete require.cache[require.resolve("./lib/content/pack.js")];
  const { runContentPack } = require("./lib/content/pack.js");
  await t("writer pass → reviewed: Claude's edit is used", async () => {
    const { rows, pack } = await runContentPack({ mode: "writer-first", answers: { business_name: "NUVO Aesthetics Clinic" }, siteText: "Physician-led care in Lehi." });
    assert.strictEqual(edits, 1);
    assert.strictEqual(rows[0].path, "reviewed");
    assert.strictEqual(pack.home_hero.cta_label, "Book a Consultation");
  });
  await t("if the review fails, the Writer's passing copy stands", async () => {
    stub("./lib/content/claude-edit.js", { claudeEdit: async () => { throw new Error("claude down"); } });
    delete require.cache[require.resolve("./lib/content/pack.js")];
    const { rows, pack } = await require("./lib/content/pack.js").runContentPack({ mode: "writer-first", answers: { business_name: "NUVO Aesthetics Clinic" }, siteText: "Physician-led care in Lehi." });
    assert.strictEqual(rows[0].path, "writer");
    assert.deepStrictEqual(pack.home_hero, good);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
