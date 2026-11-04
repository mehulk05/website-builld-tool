// TED 95015 (Beauty Co, 3 Nov): "replace that whole content" in the footer.
//
// 1. The old text was cut at 400 characters, so the swap stopped at "…ut la" and
//    "bore et dolore magna aliqua…" stayed on the site.
// 2. "Replace that whole content" was swapped as its first five quoted words.
// 3. Both runs were reported "Completed": the checks only asked whether the old
//    words were gone and the new ones there, never what was left beside them.
// 4. The evidence said '"At Beauty Co, we combine…" is gone' - words that stay.
// 5. "The logo or business name changed" was flagged because the model's own
//    instruction said "the paragraph near the logo".

process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";
process.env.REVIEW_SECRET = process.env.REVIEW_SECRET || "test-review-secret";

const assert = require("assert");
const S = require("./server.js");
const U = require("./lib/ted/understand");
const G = require("./lib/ted/guardrails");
const V = require("./lib/browser/verify");
const P = require("./lib/ted/placeholder");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const NEW = "At Beauty Co, we combine advanced technology with hands-on clinical expertise to achieve outcomes that are visible, lasting, and built around you. Our team of skilled providers offers a comprehensive range of treatments across injectables, skincare, laser therapies, and functional wellness, all aligned with your individual goals.";
const LOREM = "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.";
// What run 3 left behind, and what run 4 was asked to fix.
const RUN3 = NEW + ", consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.";
const PAGES = [{ path: "/", title: "Home" }, { path: "/contact-us/", title: "Contact Us" }];

const block = (id, key, text) => `<!--G99 ${id} ${key}-->${text}<!--/G99 ${id}-->\n\n`;
const footer = (para) => [{
  rel: "resources/templates/footer/elementor.json::doc",
  content: block("f1", "editor", `<p>${para}</p>`) + block("f2", "title", "Navigation\n") + block("f3", "editor", "<p>Mon - Thu 9:00 AM - 6:00 PM</p>"),
}];
const order = (c) => ({ changes: [{ what: "footer text", where: "footer", placeFree: true, ...c }], constraints: [], unclear: [] });
const opts = (written) => ({ write: (rel, c) => written.set(rel, c), refused: [], advisory: true, maxHits: 60, loose: true, placeScope: true });

// A Site Inspector snapshot with one footer block.
const snap = (text) => {
  const v = { elements: [{ id: "f1", text, visible: true, doc: { type: "footer", id: "146" } }, { id: "p1", text: "Contact Us", visible: true, doc: { type: "wp-page", id: "10" } }] };
  return { views: { desktop: v, tablet: v, mobile: v } };
};

(async () => {
  console.log("1. exact words are never cut");
  await t("old and new text over 400 characters come through whole", () => {
    const cl = U.normalize({ items: [{ quote: "replace this text", title: "Fix footer", kind: "text", action: "do", pages: ["footer"], replaces: RUN3, literal: NEW, instruction: "x" }] }, PAGES);
    assert.strictEqual(cl.items[0].replaces, RUN3);
    assert.ok(RUN3.length > 400);
  });
  await t("text too long to carry is dropped, not cut", () => {
    const cl = U.normalize({ items: [{ quote: "q", title: "t", kind: "text", action: "do", pages: ["footer"], replaces: "a ".repeat(2500), literal: NEW, instruction: "x" }] }, PAGES);
    assert.strictEqual(cl.items[0].replaces, "");
    assert.strictEqual(cl.items[0].literal, "");
  });
  await t("run 4: the full old text is swapped and no Lorem is left", () => {
    const written = new Map();
    const done = S.applyTextSwaps(order({ replaces: RUN3, literal: NEW }), footer(RUN3), "/tmp", opts(written));
    assert.strictEqual(done.length, 1);
    const out = written.get("resources/templates/footer/elementor.json::doc");
    assert.ok(out.includes(block("f1", "editor", `<p>${NEW}</p>`)), out.slice(0, 300));
  });

  console.log("2. \"replace that whole content\" replaces the whole block");
  await t("the sender's words or the model's reading mark the item whole", () => {
    const cl = U.normalize({ items: [{
      quote: "on the website footer, it shows a Lorem ipsum dolor sit amet dummy text, please replace that whole content to " + NEW,
      title: "Replace placeholder footer text", kind: "text", action: "do", pages: ["footer"],
      replaces: "Lorem ipsum dolor sit amet", literal: NEW, instruction: "Replace the ENTIRE content of that text element",
    }] }, PAGES);
    assert.strictEqual(cl.items[0].whole, true);
    const plain = U.normalize({ items: [{ quote: "change Book Now to Book Today", title: "t", kind: "text", action: "do", pages: ["/"], replaces: "Book Now", literal: "Book Today", instruction: "x" }] }, PAGES);
    assert.strictEqual(plain.items[0].whole, false);
  });
  await t("run 3: five quoted words widen to the whole paragraph, other blocks untouched", () => {
    const written = new Map();
    const done = S.applyTextSwaps(order({ replaces: "Lorem ipsum dolor sit amet", literal: NEW, whole: true }), footer(LOREM), "/tmp", opts(written));
    const out = written.get("resources/templates/footer/elementor.json::doc");
    assert.ok(out.includes(block("f1", "editor", `<p>${NEW}</p>`)), out.slice(0, 300));
    assert.ok(out.includes(block("f3", "editor", "<p>Mon - Thu 9:00 AM - 6:00 PM</p>")));
    assert.ok(!/consectetur|dolore magna/.test(out));
    assert.strictEqual(done[0].replaces, LOREM, "the report names the whole old paragraph");
  });
  await t("without the whole mark, the same words swap as before", () => {
    const written = new Map();
    S.applyTextSwaps(order({ replaces: "Lorem ipsum dolor sit amet", literal: "Hello there" }), footer(LOREM), "/tmp", opts(written));
    assert.ok(written.get("resources/templates/footer/elementor.json::doc").includes("<p>Hello there, consectetur adipiscing elit"));
  });
  await t("a whole block far larger than the new text is left to the planner", () => {
    const written = new Map();
    const done = S.applyTextSwaps(order({ replaces: "Lorem ipsum dolor sit amet", literal: "Short.", whole: true }), footer(LOREM.repeat(10)), "/tmp", opts(written));
    assert.strictEqual(done.length, 0);
    assert.strictEqual(written.size, 0);
  });
  await t("whole words outside a ::doc field are left to the planner", () => {
    const written = new Map();
    const files = [{ rel: "theme/footer.php", content: `<p>${LOREM}</p>` }];
    const done = S.applyTextSwaps(order({ replaces: "Lorem ipsum dolor sit amet", literal: NEW, whole: true }), files, "/tmp", opts(written));
    assert.strictEqual(done.length, 0);
  });

  console.log("3. leftover filler is not done");
  await t("placeholder finder: run 3 and run 4 leftovers, clean text, filler that was asked for", () => {
    assert.ok(P.leftover(RUN3, NEW).includes("consectetur"));
    assert.ok(P.leftover(NEW + "bore et dolore magna aliqua. Ut enim ad minim veniam", NEW).includes("dolore magna"));
    assert.strictEqual(P.leftover(NEW, NEW), "");
    assert.strictEqual(P.leftover(LOREM, LOREM), "");
  });
  await t("diff check: new words in, old words out, filler beside them -> not done", async () => {
    const wo = order({ replaces: RUN3.slice(0, 400), literal: NEW });
    const diff = [
      "diff --git a/resources/templates/footer/elementor.json b/resources/templates/footer/elementor.json",
      "--- a/resources/templates/footer/elementor.json",
      "+++ b/resources/templates/footer/elementor.json",
      "@@ -10,1 +10,1 @@",
      `-                        "editor": "<p>${RUN3}<\\/p>",`,
      `+                        "editor": "<p>${NEW}bore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.<\\/p>",`,
    ].join("\n");
    const v = await S.verifyWork(wo, diff, {}, "");
    assert.strictEqual(v.results[0].done, false, JSON.stringify(v.results[0]));
    assert.ok(/placeholder/.test(v.results[0].evidence));
  });
  await t("diff check: a clean swap still passes", async () => {
    const diff = [
      "diff --git a/f.json b/f.json", "--- a/f.json", "+++ b/f.json", "@@ -1,1 +1,1 @@",
      `-    "editor": "<p>${RUN3}<\\/p>",`, `+    "editor": "<p>${NEW}<\\/p>",`,
    ].join("\n");
    const v = await S.verifyWork(order({ replaces: RUN3, literal: NEW }), diff, {}, "");
    assert.strictEqual(v.results[0].done, true, JSON.stringify(v.results[0]));
  });
  await t("browser check: run 3 and run 4 footers are not done", () => {
    const r3 = V.verifyItem({ kind: "text", ids: { changed: ["f1"] }, replaces: "Lorem ipsum dolor sit amet", literal: NEW, whole: true }, snap(LOREM), snap(RUN3));
    assert.strictEqual(r3.status, "not_done", r3.note);
    const r4 = V.verifyItem({ kind: "text", ids: { changed: ["f1"] }, replaces: RUN3.slice(0, 400), literal: NEW }, snap(RUN3), snap(NEW + "bore et dolore magna aliqua. Ut enim ad minim veniam."));
    assert.strictEqual(r4.status, "not_done", r4.note);
    assert.ok(/placeholder/.test(r4.note), r4.note);
  });
  await t("browser check: a whole block with old non-filler words around the new ones is not done", () => {
    const r = V.verifyItem({ kind: "text", ids: { changed: ["f1"] }, replaces: "Welcome to our clinic", literal: "Hello and welcome", whole: true }, snap("Welcome to our clinic. We opened in 2015."), snap("Hello and welcome. We opened in 2015."));
    assert.strictEqual(r.status, "not_done", r.note);
  });

  console.log("4. evidence names what really went");
  await t("a clean fix says the old tail is gone, not the words that stay", () => {
    const r = V.verifyItem({ kind: "text", ids: { changed: ["f1"] }, replaces: RUN3, literal: NEW }, snap(RUN3), snap(NEW));
    assert.strictEqual(r.status, "done", r.note);
    assert.ok(!/"At Beauty Co[^"]*" is gone/.test(r.note), r.note);
    assert.ok(/"…, consectetur/.test(r.note), r.note);
  });

  console.log("5. the logo flag needs the logo to change");
  await t("'near the logo' in the instruction is not a logo change", () => {
    assert.strictEqual(G.flagReason({ kind: "text", quote: "please replace that whole content to " + NEW, title: "Replace placeholder footer text with Beauty Co description",
      instruction: "In the site-wide footer, find the text block near the logo and replace it", literal: NEW }), null);
  });
  await t("a real logo or business name change is still flagged", () => {
    assert.ok(/logo or business name/.test(G.flagReason({ kind: "image", quote: "please change the logo in the header", title: "Change header logo", instruction: "" })));
    assert.ok(/logo or business name/.test(G.flagReason({ kind: "text", quote: "update the business name to Beauty Co Raleigh", title: "Update business name", instruction: "" })));
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
