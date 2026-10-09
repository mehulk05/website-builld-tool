// The three things the first live TED run (Vibe Aesthetics, TED #75633) got wrong.
//
// 1. "Change the heading 'Shadow Days' to 'Shadow Days with Blake'" also rewrote
//    the paragraph below it, which already said "Shadow Days with Blake, FNP" —
//    it went live as "Shadow Days with Blake with Blake, FNP".
// 2. A text change made ~900 characters into a paragraph was reported "not done":
//    the check only read the first 400 characters of each changed line.
// 3. "Replace the training photo with the photo used on the Contact page": the
//    images view showed only the Training page, so the model invented a media name.

process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";
process.env.REVIEW_SECRET = process.env.REVIEW_SECRET || "test-review-secret";

const assert = require("assert");
const S = require("./server.js");
const INV = require("./lib/ted/inventory.js");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const block = (id, key, text) => `<!--G99 ${id} ${key}-->${text}<!--/G99 ${id}-->\n\n`;
const trainingDoc = () => [{
  rel: "resources/pages/training/elementor.json::doc",
  content: block("154de1d", "title", "Hands-On Training\n")
    + block("c1d9bbd", "title", "Shadow Days\n")
    + block("7b8f1e4", "editor", "<p>Shadow Days with Blake, FNP are also available.</p><p>Please wear scrubs and comfortable shoes.</p>"),
}];
const order = (replaces, literal) => ({ changes: [{ what: "change it", where: "/training/", replaces, literal }], constraints: [], unclear: [] });
const tedOpts = (written, item) => ({
  write: (rel, c) => written.set(rel, c), refused: [], advisory: true, maxHits: 60,
  preferWhole: () => !/\b(all|every|everywhere)\b/i.test(`${item.quote} ${item.instruction}`),
});

(async () => {
  console.log("exact-text swaps");
  await t("the heading changes; a sentence already reading the new words is left alone", () => {
    const written = new Map();
    const files = trainingDoc();
    S.applyTextSwaps(order("Shadow Days", "Shadow Days with Blake"), files, "/tmp", tedOpts(written, { quote: "Change the heading", instruction: "" }));
    const out = written.get("resources/pages/training/elementor.json::doc");
    assert.ok(out.includes(block("c1d9bbd", "title", "Shadow Days with Blake\n")), "heading not changed");
    assert.ok(out.includes("<p>Shadow Days with Blake, FNP are also available.</p>"), "paragraph was rewritten");
    assert.ok(!out.includes("with Blake with Blake"), "doubled");
  });

  await t("without the TED preference (a theme file), a sentence already reading the new words is still skipped", () => {
    const written = new Map();
    const files = [{ rel: "front-page.php", content: "<h2>Shadow Days</h2><p>Shadow Days with Blake, FNP.</p>" }];
    S.applyTextSwaps(order("Shadow Days", "Shadow Days with Blake"), files, "/tmp", { write: (r, c) => written.set(r, c), maxHits: 60 });
    assert.strictEqual(written.get("front-page.php"), "<h2>Shadow Days with Blake</h2><p>Shadow Days with Blake, FNP.</p>");
  });

  await t("a heading named once: its desktop and mobile copies change, a sentence mentioning it does not", () => {
    const written = new Map();
    const files = [{
      rel: "resources/pages/home/elementor.json::doc",
      content: block("a1", "title", "Book Now") + block("a2", "title", "Book Now") + block("a3", "editor", "<p>Call or Book Now online.</p>"),
    }];
    S.applyTextSwaps(order("Book Now", "Book Today"), files, "/tmp", tedOpts(written, { quote: "Change the Book Now heading to Book Today", instruction: "" }));
    const out = written.get("resources/pages/home/elementor.json::doc");
    assert.strictEqual(out.split("Book Today").length - 1, 2, "both heading copies");
    assert.ok(out.includes("Call or Book Now online."), "sentence changed");
  });

  await t("\"every\" in the request changes the sentence too", () => {
    const written = new Map();
    const files = [{
      rel: "resources/pages/home/elementor.json::doc",
      content: block("a1", "title", "Book Now") + block("a3", "editor", "<p>Call or Book Now online.</p>"),
    }];
    S.applyTextSwaps(order("Book Now", "Book Today"), files, "/tmp", tedOpts(written, { quote: "change every Book Now to Book Today", instruction: "" }));
    assert.strictEqual(written.get("resources/pages/home/elementor.json::doc").split("Book Today").length - 1, 2);
  });

  await t("words only ever inside sentences: every copy changes, as before", () => {
    const written = new Map();
    const files = trainingDoc();
    S.applyTextSwaps(order("comfortable shoes", "comfortable, closed-toe shoes"), files, "/tmp", tedOpts(written, { quote: "change it", instruction: "" }));
    assert.ok(written.get("resources/pages/training/elementor.json::doc").includes("scrubs and comfortable, closed-toe shoes."));
  });

  console.log("work check");
  await t("a text change far into a long line is found", async () => {
    const long = "x".repeat(900);
    const diff = [
      "diff --git a/resources/pages/training/elementor.json b/resources/pages/training/elementor.json",
      "--- a/resources/pages/training/elementor.json",
      "+++ b/resources/pages/training/elementor.json",
      "@@ -1,1 +1,1 @@",
      `-  "editor": "<p>${long}</p><p>Please wear scrubs and comfortable shoes.</p>",`,
      `+  "editor": "<p>${long}</p><p>Please wear scrubs and comfortable, closed-toe shoes.</p>",`,
    ].join("\n");
    const v = await S.verifyWork(order("Please wear scrubs and comfortable shoes.", "Please wear scrubs and comfortable, closed-toe shoes."), diff, {}, "");
    assert.strictEqual(v.results[0].done, true, JSON.stringify(v.results[0]));
  });
  await t("a short label changed in a testimonial is not confirmed as a wellness service rename", async () => {
    const diff = [
      "diff --git a/resources/pages/home/elementor.json b/resources/pages/home/elementor.json",
      "--- a/resources/pages/home/elementor.json",
      "+++ b/resources/pages/home/elementor.json",
      "@@ -1,1 +1,1 @@",
      '-  "editor": "Special shoutout for Vitamin Injections"',
      '+  "editor": "Special shoutout for Vitamin Therapy"',
    ].join("\n");
    const wo = { changes: [{ what: "Rename Vitamin Injections to Vitamin Therapy", where: "/", replaces: "Vitamin Injections", literal: "Vitamin Therapy" }] };
    const reviewer = async () => [{ n: 1, done: false, lines: [] }];
    const v = await S.verifyWork(wo, diff, {}, "Change Vitamin Injections to Vitamin Therapy on wellness", reviewer);
    assert.strictEqual(v.results[0].done, false, JSON.stringify(v.results[0]));
  });

  console.log("pages a picture can come from");
  const pages = [
    { path: "/training/", slug: "training", title: "Training", type: "page" },
    { path: "/contact/", slug: "contact", title: "Contact", type: "page" },
    { path: "/about-us/", slug: "about-us", title: "About Us", type: "page" },
    { path: "/services/", slug: "services", title: "Services", type: "page" },
  ];
  await t("\"the photo used on the Contact page\" brings the Contact page", () => {
    const it = { pages: ["/training/"], quote: "Replace the training photo with the photo used on the Contact page.", instruction: "" };
    assert.deepStrictEqual(INV.relatedPages(it, pages), ["contact"]);
  });
  await t("the page being edited is not its own reference; \"About Us page\" and /services/ are found", () => {
    const it = { pages: ["/training/"], quote: "On the Training page use the About Us page photo", instruction: "like on /services/" };
    assert.deepStrictEqual(INV.relatedPages(it, pages).sort(), ["about-us", "services"]);
  });
  await t("a word that is not followed by \"page\" does not count", () => {
    const it = { pages: ["/training/"], quote: "contact us for training details", instruction: "" };
    assert.deepStrictEqual(INV.relatedPages(it, pages), []);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
