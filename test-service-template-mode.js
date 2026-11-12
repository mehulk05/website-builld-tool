// Template mode: a service page built on a base page the team chose has the base's design, section by section,
// with its own words (Magnolia, 12 Nov 2026: /integrative-medicine/ on /services/ followed ~30% of the base).

const assert = require("assert");
const REF = require("./lib/theme-migration/references");
const TPL = require("./lib/theme-migration/templateCheck");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const page = (sections) => `<!doctype html><html><head><style>body{}</style></head><body><header>Menu Home Services</header>${sections}<footer>Footer words here</footer></body></html>`;
const BASE = page(`
  <section class="mfm-banner"><h1>Family Medicine in Stonewall, LA</h1><p>Stonewall, Louisiana</p></section>
  <section class="mfm-story"><h2>Primary Care That Looks at the Whole Person</h2><p>We care for every age.</p></section>
  <section class="mfm-sec mfm-team"><h2>Meet Your Providers</h2><p>Christine Taylor, nurse practitioner with nineteen years of care.</p></section>
  <section class="mfm-start"><h2>Start Care with Magnolia Family Medicine</h2><a href="/contact/">Request an Appointment</a></section>`);
const OWN = page(`
  <section class="pbanner"><h1>The best of both worlds.</h1></section>
  <section class="story"><h2>You shouldn't have to choose one approach.</h2><p>Integrative medicine brings both together.</p></section>
  <section class="other"><h2>Other ways we care for you</h2><p>Functional Medicine and Family Medicine.</p></section>`);

(async () => {
  console.log("\nthe plan line");
  await t("a reference the team chose makes the page a TEMPLATE page", () => {
    const refs = REF.refsOf({ urls: [{ url: "/services/" }] }, "https://beta.test", ["integrative-medicine"], () => "Service hubs");
    const p = REF.planPage({ slug: "integrative-medicine", pageType: "Service hubs" }, { refs, defaults: [] });
    assert.strictEqual(p.template, true);
    assert.match(p.line, /TEMPLATE from out\/ref-1\.html/);
    assert.match(p.line, /background photo/);
  });
  await t("a page that only follows a new-design page of its type is not a template page", () => {
    const p = REF.planPage({ slug: "botox", pageType: "Treatments" }, { refs: [], defaults: [{ slug: "fillers", type: "Treatments", file: "fillers.html", from: "design" }] });
    assert.ok(!p.template);
    assert.match(p.line, /LAYOUT from out\/fillers\.html/);
  });

  console.log("\nthe reference keeps its design (stylesheets inline)");
  await t("same-site stylesheets are put inline, other sites' stay links, url() resolves against the stylesheet", async () => {
    const html = `<html><head><link rel='stylesheet' href='https://beta.test/wp-content/uploads/elementor/css/post-13.css?ver=1' media='all' /><link rel="stylesheet" href="https://fonts.googleapis.com/x.css"></head><body></body></html>`;
    const fetchText = async (u) => (u.includes("post-13") ? ".mfm-banner{background-image:url(../img/hero.webp)}" : "");
    const out = await REF.styledHtml(html, "https://beta.test/services/", fetchText);
    assert.match(out, /<style data-from="https:\/\/beta\.test\/wp-content\/uploads\/elementor\/css\/post-13\.css\?ver=1">/);
    assert.ok(out.includes("url(https://beta.test/wp-content/uploads/elementor/img/hero.webp)"));
    assert.ok(out.includes("fonts.googleapis.com"), "another site's stylesheet stays a link");
  });

  console.log("\nthe template check");
  const GOOD = page(`
    <section class="mfm-banner"><h1>The best of both worlds.</h1><p>Stonewall, Louisiana</p></section>
    <section class="mfm-story"><h2>You shouldn't have to choose one approach.</h2><p>Integrative medicine brings both together.</p><p>Other ways we care for you</p><p>Functional Medicine and Family Medicine.</p></section>
    <section class="mfm-sec mfm-team"><h2>Meet Your Providers</h2><p>Christine Taylor, nurse practitioner with nineteen years of care.</p></section>
    <section class="mfm-start"><h2>Start Care with Magnolia Family Medicine</h2><a href="/contact/">Request an Appointment</a></section>`);
  await t("the base's sections in its order, with every own word (moved into a base section) and shared base sections: passes", () => {
    const s = TPL.structureCheck(GOOD, BASE);
    const w = TPL.wordsCheck(OWN, GOOD, BASE);
    assert.strictEqual(s.score, 100); assert.ok(s.ok, s.report);
    assert.ok(w.ok, w.report);
  });
  await t("the page's own layout (today's Integrative Medicine) scores 0% and says which sections to use", () => {
    const s = TPL.structureCheck(OWN, BASE);
    assert.strictEqual(s.score, 0);
    assert.match(s.report, /section 1: the base's is "mfm-banner"/);
  });
  await t("an extra section is reported: its content belongs in the closest base section", () => {
    const s = TPL.structureCheck(GOOD.replace("<footer", `<section class="extra"><h2>Other ways</h2></section><footer`), BASE);
    assert.ok(!s.ok);
    assert.match(s.report, /more than the base/);
  });
  await t("a dropped own sentence is reported as missing", () => {
    const w = TPL.wordsCheck(OWN, GOOD.replace("<p>Functional Medicine and Family Medicine.</p>", ""), BASE);
    assert.ok(!w.ok);
    assert.match(w.report, /missing .*functional medicine and family medicine/);
  });
  await t("invented text (neither the page's nor the base's) is reported", () => {
    const w = TPL.wordsCheck(OWN, GOOD.replace("</section>\n    <section class=\"mfm-sec", "<p>Book your free spa weekend today now</p></section>\n    <section class=\"mfm-sec"), BASE);
    assert.ok(!w.ok);
    assert.match(w.report, /not from this page nor the base page/);
  });
  await t("the page's own words regrouped into one element are not foreign (migration 12)", () => {
    const regrouped = GOOD.replace("<h2>You shouldn't have to choose one approach.</h2>", "<p><span>Other ways we care for you</span> <span>You shouldn't have to choose one approach.</span></p>");
    const w = TPL.wordsCheck(OWN, regrouped, BASE);
    assert.deepStrictEqual(w.foreign, []);
  });
  await t("real invented copy is still foreign, even inside an own block", () => {
    const w = TPL.wordsCheck(OWN, GOOD.replace("Integrative medicine brings both together.", "Integrative medicine brings both together. Enjoy complimentary champagne facials monthly."), BASE);
    assert.ok(w.foreign.length >= 1, "invented words found");
  });
  await t("the banner photo counts when the page sets it in its CSS, not inline (migration 10)", () => {
    const viaCss = GOOD.replace("<style>body{}</style>", "<style>.mfm-banner{background:#20363F url(\"https://beta.test/wp-content/uploads/hero-photo.webp\") center/cover}</style>");
    assert.ok(TPL.structureCheck(viaCss, BASE, { bannerImage: "hero-photo.webp" }).banner);
    assert.ok(!TPL.structureCheck(GOOD, BASE, { bannerImage: "hero-photo.webp" }).banner, "no photo at all is still refused");
  });
  await t("Elementor pages: top-level containers are the sections (header/footer left out)", () => {
    const el = `<html><body><div data-elementor-type="header"><div class="e-con e-parent hdr"><h2>Menu</h2></div></div>
      <div class="e-con e-parent mfm-banner" data-id="aa1"><h1>Services</h1></div><div class="e-con e-parent mfm-story" data-id="bb2"><h2>Intro</h2></div>
      <style>.elementor-13 .elementor-element.elementor-element-aa1{background-image:url("https://beta.test/wp-content/uploads/hero-photo.webp")}</style></body></html>`;
    assert.deepStrictEqual(TPL.sectionsOf(el).map((s) => s.cls.join(" ")), ["mfm-banner", "mfm-story"]);
    assert.strictEqual(TPL.bannerImageOf(el), "hero-photo.webp");
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
