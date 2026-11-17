// Placeholder text in an approved design: Claude writes the copy; reviews and facts are never made up.
// Shapes from White Orchid's real design (9 Nov 2026) and the real Claude run (17 Nov 2026).
"use strict";
const assert = require("assert");
const PC = require("./lib/gitops/placeholder-copy");
let pass = 0, fail = 0;
async function t(name, fn) { try { await fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.stack); } }

const PAGE = `<html><body>
<section class="hero"><h1>About White Orchid</h1><p class="lead">Placeholder introduction goes here. Lorem ipsum dolor sit amet.</p></section>
<section class="team"><h2>Placeholder Headline</h2>
  <div class="pcard"><h3>Aimee Gregory</h3><p class="role">Placeholder Title</p><details><summary>Read Bio</summary><p>Placeholder bio goes here. Lorem ipsum dolor sit amet.</p></details></div>
</section>
<section class="rv"><h2>What guests say</h2>
  <figure class="rv__slide"><div>★★★★★</div><blockquote>“Placeholder review text goes here. Lorem ipsum dolor sit amet.”</blockquote><figcaption>Guest Name · Placeholder detail</figcaption></figure>
</section>
<section class="tiers"><h2>Membership</h2><ul><li>Placeholder benefit</li><li>Placeholder benefit</li></ul></section>
<form><input placeholder="Your name"></form>
</body></html>`;
const visible = (html) => html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ");

(async () => {
  let prompt = "";
  const r = await PC.replacePlaceholders(PAGE, { businessName: "White Orchid Spa", pageTitle: "about",
    call: async (p) => { prompt = p; return (p.match(/^P\d+/gm) || []).map((id) => `${id}: Written ${id}.`).join("\n"); } });

  await t("ordinary copy is written by Claude: intro, bio, headline", () => {
    assert.strictEqual(r.written.length, 3, JSON.stringify(r.written));
    assert.ok(/Invent nothing that a reader could take as a fact/.test(prompt));
  });
  await t("a review card goes whole: stars, quote and reviewer line", () => {
    assert.strictEqual(r.reviewsRemoved, 1);
    assert.ok(!/★|Guest Name/.test(r.html));
  });
  await t("facts are removed and reported, never written: a person's title, membership benefits", () => {
    assert.deepStrictEqual(r.facts.map((f) => f.text), ["Placeholder Title", "Placeholder benefit", "Placeholder benefit"]);
    assert.ok(!/Placeholder Title|Placeholder benefit/.test(r.html));
    assert.ok(!/Placeholder Title|benefit/.test(prompt), "facts are not sent to Claude");
  });
  await t("no placeholder text is left for a visitor; a form field's placeholder attribute is not text", () => {
    assert.ok(!PC.LOREM.test(visible(r.html)), visible(r.html));
    assert.ok(r.html.includes('placeholder="Your name"'));
  });
  await t("Claude unavailable: the placeholder is removed and reported, never shipped", async () => {
    const x = await PC.replacePlaceholders(PAGE, { call: async () => { throw new Error("usage limit"); } });
    assert.ok(!PC.LOREM.test(visible(x.html)));
    assert.strictEqual(x.removed.length, 3);
    assert.ok(PC.describe("about", x).some((l) => /removed \(no copy written: usage limit\)/.test(l)));
  });
  await t("an answer that is itself a placeholder is not used", () => {
    assert.deepStrictEqual(PC.parseAnswer("P1: Lorem ipsum dolor sit amet\nP2: Our Team\n**P3**: Hello"), { 2: "Our Team", 3: "Hello" });
  });
  await t("the ship lines name what to review", () => {
    const lines = PC.describe("about", r);
    assert.ok(lines.some((l) => /copy Claude wrote \(3\) — review it before go-live/.test(l)));
    assert.ok(lines.some((l) => /1 review\(s\) in the design were placeholders and were removed — add real reviews/.test(l)));
    assert.ok(lines.some((l) => /3 placeholder fact\(s\) removed — need the client's real ones/.test(l)));
  });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
