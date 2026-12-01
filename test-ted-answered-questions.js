// Questions the reader's code asks ("Which page is meant? ... is not a page on the
// site", "up to 4 new pages per request") are settled by the team's saved answers,
// never asked again (TED 100620 c.135931, 1 Dec 2026: "asking the same question
// again and again"). No network, no model: a scripted model answers.
const assert = require("assert");
const U = require("./lib/ted/understand");
const G = require("./lib/ted/grade");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

const PAGES = [
  { path: "/", title: "Home", type: "home", slug: "home" },
  { path: "/clinical-trials/", title: "Clinical Trials", type: "page", slug: "clinical-trials" },
  { path: "/contact/", title: "Contact", type: "page", slug: "contact" },
];
const heading = { kind: "words", action: "do", title: "Fix wrong heading on Prurigo Nodularis blog post", quote: "The second section heading still reads \"What Causes Atopic Dermatitis?\"",
  pages: ["/understanding-prurigo-nodularis/"], instruction: "Change the heading to Living with Prurigo Nodularis." };
const read = (items, answers = []) => U.normalize({ items }, PAGES, 0, [], { answers });
const asked = (checklist) => G.openQuestions(checklist).map((q) => q.q);

t("a blog post the page list does not hold is asked once", () => {
  const c = read([heading]);
  assert.strictEqual(c.items[0].action, "question");
  assert.deepStrictEqual(asked(c), ['Which page is meant? "/understanding-prurigo-nodularis/" is not a page on the site.']);
});
t("answered, and the answer names no page on the site: a person's, not asked again", () => {
  const q = asked(read([heading]))[0];
  const c = read([heading], [{ q, a: "It is the blog post /understanding-prurigo-nodularis/" }]);
  assert.strictEqual(c.items[0].action, "person");
  assert.strictEqual(c.items[0].needs, null);
  assert.ok(/blog posts/.test(c.items[0].reason) && c.items[0].reason.includes("It is the blog post"), c.items[0].reason);
  assert.deepStrictEqual(asked(c), []);
});
t("answered with a page the site has: it runs there", () => {
  const q = asked(read([heading]))[0];
  const c = read([heading], [{ q, a: "Use https://beta.example.com/clinical-trials/ instead" }]);
  assert.strictEqual(c.items[0].action, "do");
  assert.deepStrictEqual(c.items[0].pages, ["/clinical-trials/"]);
  assert.deepStrictEqual(asked(c), []);
});

// Complexions TED-style: nine new pages, and changes on one of them (/booking/).
const NEW = ["Booking", "Albany Reviews", "Saratoga Reviews", "Facials", "Peels", "Lasers", "Botox", "Fillers", "Gift Cards"];
const newItems = NEW.map((title) => ({ kind: "new-page", action: "do", title: `Create ${title} page`, quote: `create a ${title} page`,
  newPage: { title, path: `/${title.toLowerCase().replace(/ /g, "-")}/`, content: `Everything the sender gave for the ${title} page, word for word, long enough.` } }));
const onBooking = [
  { kind: "words", action: "do", title: "Remove 'Learn more' links on the booking page", quote: "remove the learn more", pages: ["/booking/"] },
  { kind: "section", action: "do", title: "Add both location maps to the booking page", quote: "add the google maps for both locations", pages: ["/booking/"] },
];

t("a change on a page this request creates is not 'which page is meant'", () => {
  const c = read([...newItems, ...onBooking]);
  for (const it of c.items.slice(-2)) {
    assert.strictEqual(it.action, "person");
    assert.ok(it.reason.includes('"/booking/" is the new page this request creates'), it.reason);
  }
  assert.ok(!asked(c).some((q) => /is not a page on the site/.test(q)));
});
t("more than 4 new pages: asked once; the answer picks them and nothing is asked again", () => {
  const first = read([...newItems, ...onBooking]);
  const q = asked(first).find((x) => /new pages; up to 4/.test(x));
  assert.ok(q, "asked which 4 first");
  const c = read([...newItems, ...onBooking], [{ q, a: "Booking, Albany Reviews, Saratoga Reviews and Gift Cards first" }]);
  const made = c.items.filter((i) => i.kind === "new-page" && i.action === "do").map((i) => i.newPage.title);
  assert.deepStrictEqual(made, ["Booking", "Albany Reviews", "Saratoga Reviews", "Gift Cards"]);
  assert.ok(c.items.filter((i) => i.kind === "new-page" && i.action === "person").every((i) => /Not among the 4 new pages chosen/.test(i.reason)));
  assert.deepStrictEqual(asked(c), []);
});
t("an answer naming none of the new pages: the first 4 asked for are made", () => {
  const q = asked(read(newItems)).find((x) => /new pages; up to 4/.test(x));
  const c = read(newItems, [{ q, a: "any is fine" }]);
  assert.deepStrictEqual(c.items.filter((i) => i.action === "do").map((i) => i.newPage.title), NEW.slice(0, 4));
  assert.deepStrictEqual(asked(c), []);
});

t("the answers are read from the request as the grader and the preflight write them", () => {
  const text = "Please fix the post." + G.answersPrompt([{ q: "Q one?", a: "line 1\nline 2" }, { q: "Q two?", a: "/contact/" }])
    + G.answersPrompt([{ q: "Q three?", a: "yes" }], 2);
  assert.deepStrictEqual(U.teamAnswers(text), [{ q: "Q one?", a: "line 1\nline 2" }, { q: "Q two?", a: "/contact/" }, { q: "Q three?", a: "yes" }]);
  assert.deepStrictEqual(U.teamAnswers("no answers here"), []);
});
t("end to end: understand() reads the answers and settles the question", async () => {
  const q = 'Which page is meant? "/understanding-prurigo-nodularis/" is not a page on the site.';
  const out = await U.understand({ title: "Blog fixes", text: "Fix the heading." + G.answersPrompt([{ q, a: "the blog post" }]), images: [], pages: PAGES, inventory: "" },
    async () => JSON.stringify({ summary: "", items: [heading] }));
  assert.strictEqual(out.items[0].action, "person");
  assert.deepStrictEqual(asked(out), []);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); pass++; console.log("  ok   " + name); }
    catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
