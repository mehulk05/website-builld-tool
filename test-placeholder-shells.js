// White Orchid sandbox ship, 18 Nov 2026: the design's "Image placeholder" slots shipped as full-width pictures, three
// membership tiers shipped with "Membership Level" and "$00 / month", and the reviews carousel shipped with no slides.
// lib/gitops/placeholder-copy.js removes them (and says so); lib/qa/design-match.js now notices both kinds of failure.
"use strict";
const assert = require("assert");
const cheerio = require("cheerio");
const PC = require("./lib/gitops/placeholder-copy");
const DM = require("./lib/qa/design-match");

let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.stack.split("\n").slice(0, 3).join("\n       ")); } };
const writer = async (prompt) => prompt.split("\n").filter((l) => /^P\d+ /.test(l)).map((l) => `${l.match(/^P(\d+)/)[0]}: Thoughtful care written for this place`).join("\n");
const run = (html) => PC.replacePlaceholders(html, { businessName: "White Orchid", pageTitle: "Home", call: writer });
// Shapes taken from White Orchid's approved Home design (v7).
const SHOP = `<section class="shop" id="shop"><h2>Our Shop</h2><p>Medical-grade skincare we trust.</p><div class="shop__list">
  <a class="shop__row" href="#c"><span class="shop__n">01</span><div class="shop__t"><h3>SkinMedica</h3><p>Clinical skincare for every skin type.</p></div>
  <span class="shop__ph" aria-hidden="true"><img src="assets/mark-gold.svg" alt="" width="88" height="60"><em>Image placeholder</em></span></a>
  <a class="shop__row" href="#c"><span class="shop__n">02</span><div class="shop__t"><h3>Alastin</h3><p>Skin renewal after treatments.</p></div>
  <span class="shop__ph" aria-hidden="true"><img src="assets/mark-gold.svg" alt="" width="88" height="60"><em>Image placeholder</em></span></a></div></section>`;
const TIER = (n) => `<article class="tier"><p class="tier__n">0${n}</p><h3>Membership Level</h3><p class="tier__price">$00<small>/ month</small></p>
  <ul><li>Placeholder benefit one</li><li>Placeholder benefit two</li></ul><a class="btn btn--gold" href="#contact">Join Now</a></article>`;
const MEMBERSHIP = `<section class="membership" id="membership"><header><img class="orn" src="assets/mark-gold.svg" alt="" width="88" height="60">
  <p class="eyebrow">Membership</p><h2>Placeholder Headline</h2><p>Placeholder copy goes here.</p></header><div class="tiers">${TIER(1)}${TIER(2)}${TIER(3)}</div></section>`;
const REVIEWS = `<section class="reviews" id="reviews"><p class="eyebrow">Placeholder Eyebrow</p><div class="rev__slides">
  <figure class="rev__slide"><blockquote>Lorem ipsum dolor sit amet.</blockquote><figcaption>Guest Name</figcaption></figure>
  <figure class="rev__slide"><blockquote>Lorem ipsum dolor sit amet.</blockquote><figcaption>Guest Name</figcaption></figure></div>
  <button class="rev__arrow" aria-label="Next">›</button></section>`;
const AESTHETICS = `<section id="aesthetics"><h2>Aesthetics</h2><p>Placeholder copy goes here.</p>
  <ul><li><b>01</b><a href="injectables.html">Injectable Artistry</a></li><li><b>02</b><a href="skin.html">Skin Renewal</a></li></ul></section>`;
const PAGE = `<html><body><main>${SHOP}${MEMBERSHIP}${REVIEWS}${AESTHETICS}</main></body></html>`;

(async () => {
  console.log("A. placeholders before the conversion");
  await t("an 'Image placeholder' slot goes with its stand-in picture; Claude writes nothing into it", async () => {
    const r = await run(PAGE);
    const $ = cheerio.load(r.html);
    assert.strictEqual($("#shop img").length, 0, "the stand-in mark is gone");
    assert.ok(!/image placeholder/i.test($("#shop").text()) && !/Thoughtful care/.test($("#shop .shop__row").text()), $("#shop").text());
    assert.ok($("#shop").text().includes("SkinMedica") && $("#shop").text().includes("Clinical skincare"), "the real words stay");
    assert.strictEqual(r.images.length, 2);
  });
  await t("placeholder prices are facts: removed and reported, never written", async () => {
    const r = await run(PAGE);
    assert.ok(!/\$00/.test(r.html));
    assert.ok(r.facts.some((f) => /\$00/.test(f.text)), JSON.stringify(r.facts));
  });
  await t("a section whose cards were all placeholders goes whole (membership); one left with nothing goes too (reviews)", async () => {
    const r = await run(PAGE);
    const $ = cheerio.load(r.html);
    assert.strictEqual($("#membership").length, 0);
    assert.strictEqual($("#reviews").length, 0);
    assert.deepStrictEqual(r.sections.sort(), ["membership", "reviews"]);
  });
  await t("a short real item is never taken for an empty card ('01 Injectable Artistry')", async () => {
    const r = await run(PAGE);
    const $ = cheerio.load(r.html);
    assert.strictEqual($("#aesthetics li").length, 2);
    assert.ok($("#aesthetics").text().includes("Injectable Artistry"));
  });
  await t("a page with no placeholders is returned exactly as it was", async () => {
    const html = `<html><body><section id="a"><h2>Real</h2><ul><li>One</li></ul><article class="tier"><h3>Gold</h3></article></section></body></html>`;
    assert.strictEqual((await run(html)).html, html);
  });
  await t("the ship's warnings name the removed pictures and sections", async () => {
    const lines = PC.describe("home", await run(PAGE)).join(" | ");
    assert.ok(/2 image placeholder\(s\) removed — need the client's real pictures/.test(lines), lines);
    assert.ok(/2 section\(s\) removed because only placeholders were in them .*membership.*reviews|reviews.*membership/.test(lines), lines);
  });

  console.log("B. the design check");
  const page = (o) => ({ headings: [], headerLinks: [], text: "", ...o });
  await t("a picture shown far larger than itself, and an empty block, need a person", async () => {
    const c = DM.compare(page({}), page({ oversized: ["mark-gold.svg (1400px, its own 88px)"], empty: ["1104px at 8196px"] }));
    assert.strictEqual(c.ok, false);
    assert.ok(c.action.some((a) => /1 picture\(s\) shown far larger than their own size: mark-gold\.svg/.test(a)), c.action.join(" | "));
    assert.ok(c.action.some((a) => /1 empty block\(s\) on the page .*1104px at 8196px/.test(a)), c.action.join(" | "));
  });
  await t("none of either: no finding", async () => {
    assert.deepStrictEqual(DM.compare(page({ oversized: [], empty: [] }), page({ oversized: [], empty: [] })), { ok: true, action: [], info: [] });
  });
  await t("the reader sent to the browser measures both, and reads the page's text, not what is on screen yet", async () => {
    assert.ok(/oversized/.test(DM.READER_SRC) && /empty/.test(DM.READER_SRC));
    assert.ok(/clone\.textContent/.test(DM.READER_SRC), "entrance animations hide on-screen text until scrolled to");
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
