// Easy / Medium / Hard and the open questions for a request on the Run
// Automation page (lib/ted/grade.js), and the grade and answers the pending
// store keeps for it (lib/ted/pending-store.js, memory mode).
//
// No network, no database, no model.

const assert = require("assert");
const G = require("./lib/ted/grade");
const { createPendingStore } = require("./lib/ted/pending-store");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

const doIt = (title = "change it") => ({ title, action: "do" });
const ask = (title = "which link?") => ({ title, action: "question", question: title, needs: { type: "link", what: "the link", options: [] } });
const photo = (title = "new headshot") => ({ title, action: "person", needs: { type: "photo", what: "the headshot", options: [] }, reason: "no photo" });
const cant = (title = "write copy") => ({ title, action: "person", owner: "content", reason: "needs a writer", needs: null });
const blocked = (title = "noindex") => ({ title, action: "person", blocked: true, needs: null, reason: "not allowed" });
const many = (n, f) => Array.from({ length: n }, (_, i) => f(String(i + 1)));

t("every item runs: easy", () => {
  const g = G.gradeChecklist({ items: many(4, doIt) });
  assert.strictEqual(g.grade, "easy");
  assert.deepStrictEqual(g.counts, { runs: 4, ask: 0, cant: 0 });
});
t("9 run + 1 question: easy (the question is answered first)", () => {
  assert.strictEqual(G.gradeChecklist({ items: [...many(9, doIt), ask()] }).grade, "easy");
});
t("9 run + 1 can't: easy, and the one item is listed for a person", () => {
  const g = G.gradeChecklist({ items: [...many(9, doIt), cant("grab the videos from the live site")] });
  assert.strictEqual(g.grade, "easy");
  assert.strictEqual(g.counts.cant, 1);
  assert.deepStrictEqual(g.items.filter((i) => i.bucket === "cant").map((i) => i.title), ["grab the videos from the live site"]);
  assert.match(g.why, /1 for a person/);
});
t("more questions than runs: medium", () => {
  assert.strictEqual(G.gradeChecklist({ items: [...many(2, doIt), ask("a"), ask("b"), photo()] }).grade, "medium");
});
t("half or more need an answer or a person: medium", () => {
  assert.strictEqual(G.gradeChecklist({ items: [doIt(), doIt(), ask(), ask()] }).grade, "medium");
  // Derm Institute TED 97727: 9 run, 7 questions, 2 for a person - was Easy.
  const g = G.gradeChecklist({ items: [...many(9, doIt), ...many(7, ask), cant(), cant()] });
  assert.strictEqual(g.grade, "medium");
  assert.match(g.why, /9 of 18 items need an answer or a person/);
  // Just under half stays easy.
  assert.strictEqual(G.gradeChecklist({ items: [...many(6, doIt), ask(), ask(), cant()] }).grade, "easy");
});
t("more than a third can't be done: hard", () => {
  // TED 96311 c.89566: carousel speed runs; the Plainview photo spot and the logo order
  // are questions; the video question, the photo zoom and the REVISED PAGES folder are a person's.
  const g = G.gradeChecklist({ items: [doIt("carousel speed 4s"), ask("which spot for the Plainview photo"), ask("logo order"),
    cant("grab the videos from the live site"), cant("zoom out the breadcrumb photo"), cant("revised pages in TED files")] });
  assert.strictEqual(g.grade, "hard");
  assert.match(g.why, /3 of 6 items need a person/);
});
t("exactly a third can't: not hard", () => {
  assert.strictEqual(G.gradeChecklist({ items: [doIt(), doIt(), cant()] }).grade, "easy");
});
t("only answers missing: medium, not hard", () => {
  // Solara TED 97732: the flyer PDF could not be read - one question, nothing for a person.
  const g = G.gradeChecklist({ items: [ask("paste the flyer text")] });
  assert.strictEqual(g.grade, "medium");
  assert.match(g.why, /waiting on 1 answer/);
  assert.strictEqual(G.gradeChecklist({ items: [ask(), ask()] }).grade, "medium");
});
t("nothing runs and a person is needed: hard", () => {
  assert.strictEqual(G.gradeChecklist({ items: [cant()] }).grade, "hard");
  assert.strictEqual(G.gradeChecklist({ items: [ask(), cant()] }).grade, "hard");
});
t("nothing at all: nothing to do", () => {
  // "Confirmed. This is received. Thanks!" (TED 95342) was Hard.
  assert.strictEqual(G.gradeChecklist({ items: [] }).grade, "none");
  assert.strictEqual(G.gradeChecklist(null).grade, "none");
  assert.ok(G.GRADES.includes("none"));
});
t("a blocked item is a person's even with needs", () => {
  assert.strictEqual(G.bucketOf({ ...blocked(), needs: { type: "text" } }), "cant");
  assert.strictEqual(G.bucketOf(photo()), "ask");
});
t("open questions: questions and answerable person items, numbered, blocked ones left out", () => {
  const qs = G.openQuestions({ items: [doIt(), ask("Where should Book Now go?"), photo("Kate's headshot"), blocked(), cant()] });
  assert.deepStrictEqual(qs.map((x) => [x.n, x.q, x.needs.type]), [[1, "Where should Book Now go?", "link"], [2, "Kate's headshot: please provide the headshot", "photo"]]);
});
t("the answers block reads as the preflight wrote it", () => {
  const given = [{ q: "Where?", a: "/book/", type: "link" }, { q: "Code?", a: "<div></div>", type: "code" }];
  assert.strictEqual(G.answersPrompt(given, 1),
    "\n\nANSWERS FROM THE TEAM to the questions asked about this request (they settle those questions; act on them):\n"
    + "- Question: Where?\n  Answer: /book/\n- Question: Code?\n  Answer (embed code - place it exactly as given): <div></div>");
  assert.match(G.answersPrompt(given, 2), /^\n\nANSWERS FROM THE TEAM \(round 2\)/);
});
t("the hash moves with the words, the pictures and the answers", () => {
  const a = G.requestHash("x", 1, []);
  assert.strictEqual(a, G.requestHash("x", 1, []));
  assert.notStrictEqual(a, G.requestHash("y", 1, []));
  assert.notStrictEqual(a, G.requestHash("x", 2, []));
  assert.notStrictEqual(a, G.requestHash("x", 1, [{ q: "q", a: "a" }]));
});

const row = (text) => ({ id: "1:2", taskId: "1", commentId: "2", text, images: 0 });
t("store: a grade survives the next sweep's upsert", async () => {
  const s = createPendingStore();
  await s.upsert([row("make it blue")]);
  await s.setGrade("1:2", { grade: "medium", counts: { runs: 1, ask: 2, cant: 0 }, questions: [{ n: 1, q: "Which blue?" }], hash: "h1" });
  await s.upsert([row("make it blue")]);
  const r = await s.get("1:2");
  assert.strictEqual(r.grade, "medium");
  assert.strictEqual(r.questions.length, 1);
  assert.strictEqual(r.gradeHash, "h1");
});
t("store: saved answers add up by round, clear the questions; new words mark them stale", async () => {
  const s = createPendingStore();
  await s.upsert([row("make it blue")]);
  await s.setGrade("1:2", { grade: "medium", questions: [{ n: 1, q: "Which blue?" }], hash: "h1" });
  let r = await s.saveAnswers("1:2", [{ q: "Which blue?", a: "#0055ff", type: "text" }], "Sejal");
  assert.deepStrictEqual([r.answers.length, r.answerRound, r.questions.length, r.answersBy], [1, 1, 0, ["Sejal"]]);
  r = await s.saveAnswers("1:2", [{ q: "Which page?", a: "/", type: "link" }], "Sejal");
  assert.deepStrictEqual([r.answers.length, r.answerRound, r.answersBy], [2, 2, ["Sejal"]]);
  await s.upsert([row("make it blue")]);
  assert.strictEqual((await s.get("1:2")).answersStale, false, "same words: not stale");
  await s.upsert([row("make it dark blue")]);
  r = await s.get("1:2");
  assert.strictEqual(r.answersStale, true);
  assert.strictEqual(r.answers.length, 2, "answers are kept");
  r = await s.clearAnswers("1:2");
  assert.deepStrictEqual([r.answers.length, r.answersStale], [0, false]);
});
t("store: a failed grade keeps the last good one", async () => {
  const s = createPendingStore();
  await s.upsert([row("x")]);
  await s.setGrade("1:2", { grade: "easy", hash: "h1" });
  const r = await s.setGrade("1:2", { error: "model timed out", hash: "h2" });
  assert.deepStrictEqual([r.grade, r.gradeError, r.gradeHash], ["easy", "model timed out", "h2"]);
  assert.ok(r.gradeErrorAt);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); pass++; console.log("  ok  " + name); }
    catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
