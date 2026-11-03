// "Migrate /wellness-center/peptide-therapy/bpc-157/ to the beta site"
// (AgeRejuvenation, TED 75585): a page from the client's own live site, its
// words copied onto a new beta page (user decision, 3 Nov 2026).
//
// No network, no model.

process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";

const assert = require("assert");
const LC = require("./lib/ted/live-copy");
const U = require("./lib/ted/understand");
const NP = require("./lib/ted/new-page");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

// A live Elementor page as WordPress serves it: header menu, the page's own
// document (with a phone copy of one block), footer and a pop-up.
const LIVE = `<html><head><title>BPC-157 Peptide Therapy in Tampa, FL | AgeRejuvenation</title><script>var x="<h2>not this</h2>";</script></head><body>
<div data-elementor-type="header" data-elementor-id="10"><nav><ul><li>Home</li><li>Peptides</li></ul></nav><h2>Call (813) 555-0100</h2></div>
<div data-elementor-type="wp-page" data-elementor-id="512">
  <h1 class="elementor-heading-title">BPC-157 Peptide Therapy</h1>
  <p>BPC-157 is a peptide that supports tissue repair &amp; recovery.</p>
  <h2>What Is BPC-157?</h2><p>A sequence of 15 amino acids found in gastric juice.</p>
  <h2>What Is BPC-157?</h2>
  <h3>Benefits of BPC-157</h3><ul><li>Faster recovery after workouts</li><li>Joint and tendon support</li></ul>
  <h2>FAQs</h2><p>Is it safe? Ask our providers - plans start at $199 per month.</p>
  <form><p>Your name</p></form>
</div>
<div data-elementor-type="footer" data-elementor-id="20"><h2>Get in Touch</h2><p>Mon - Fri 9-5</p></div>
<div data-elementor-type="popup" data-elementor-id="30"><h2>Join our list</h2></div>
</body></html>`;

console.log("\nreading a live page");
(async () => {
  await t("only the page's own words, in order, headings marked, the phone copy once", () => {
    const p = LC.extractPage(LIVE);
    assert.strictEqual(p.name, "BPC-157 Peptide Therapy");
    assert.deepStrictEqual(p.content.split("\n"), [
      "BPC-157 is a peptide that supports tissue repair & recovery.",
      "## What Is BPC-157?", "A sequence of 15 amino acids found in gastric juice.",
      "## Benefits of BPC-157", "- Faster recovery after workouts", "- Joint and tendon support",
      "## FAQs", "Is it safe? Ask our providers - plans start at $199 per month."]);
    assert.ok(!/Call|Get in Touch|Join our list|Your name|not this/.test(p.content), "no header, footer, pop-up, form or script");
    assert.deepStrictEqual(p.headings, ["What Is BPC-157?", "Benefits of BPC-157"], "FAQs is not one of the page's own headings");
  });
  await t("without an Elementor page, <main> is used and the title names it", () => {
    const p = LC.extractPage(`<title>About Us - Glow</title><header><h2>Menu</h2></header><main><h2>Our Story</h2><p>Founded in Lehi in 2015 by two nurses.</p></main><footer><p>c</p></footer>`);
    assert.strictEqual(p.name, "About Us");
    assert.match(p.content, /## Our Story\nFounded in Lehi/);
  });

  console.log("\npreparing the new-page items");
  const item = (fromUrl, extra = {}) => ({ kind: "new-page", action: "do", title: "Migrate BPC-157", newPage: { title: "", path: "/bpc-157/", content: "", keyTerms: [], fromUrl }, ...extra });
  const fetchOk = async () => ({ ok: true, status: 200, text: LIVE });
  await t("a page on the client's own live site is read into the new page", async () => {
    const it = item("https://www.agerejuvenation.com/wellness-center/peptide-therapy/bpc-157/");
    const n = await LC.prepareItems([it], { liveSite: "https://agerejuvenation.com/", fetch: fetchOk });
    assert.strictEqual(n, 1);
    assert.strictEqual(it.newPage.title, "BPC-157 Peptide Therapy");
    assert.match(it.newPage.content, /## Benefits of BPC-157/);
    assert.deepStrictEqual(it.newPage.keyTerms, ["What Is BPC-157?", "Benefits of BPC-157"]);
    assert.strictEqual(it.newPage.copiedFrom, it.newPage.fromUrl);
    assert.strictEqual(it.action, "do");
  });
  await t("another website is refused, with the reason", async () => {
    const it = item("https://competitor.example/bpc-157/");
    await LC.prepareItems([it], { liveSite: "https://agerejuvenation.com/", fetch: fetchOk });
    assert.strictEqual(it.action, "person");
    assert.match(it.reason, /not on the client's live website \(agerejuvenation\.com\)/);
  });
  await t("no live site in TED, or a page that cannot be read: a person copies it", async () => {
    const a = item("https://agerejuvenation.com/x/");
    await LC.prepareItems([a], { liveSite: "", fetch: fetchOk });
    assert.match(a.reason, /live website is not set in TED/);
    const b = item("https://agerejuvenation.com/x/");
    await LC.prepareItems([b], { liveSite: "https://agerejuvenation.com", fetch: async () => ({ ok: false, status: 404, text: "" }) });
    assert.match(b.reason, /HTTP 404/);
  });
  await t("a Live Site saved without https:// is still the client's site", async () => {
    assert.strictEqual(LC.hostOf("btyco.com"), "btyco.com");
    assert.strictEqual(LC.hostOf("https://www.btyco.com/"), "btyco.com");
    assert.strictEqual(LC.hostOf(""), "");
    const it = item("https://btyco.com/services/skintyte-bbl-in-raleigh-nc/");
    await LC.prepareItems([it], { liveSite: "btyco.com", fetch: fetchOk });
    assert.strictEqual(it.action, "do");
  });
  await t("a copied page makes no plan cards: its headings are not plans", () => {
    assert.deepStrictEqual(NP.planNames({ title: "BPC-157", keyTerms: ["What Is BPC-157?", "Benefits"], copiedFrom: "https://a.test/x/" }), []);
    assert.deepStrictEqual(NP.planNames({ title: "Membership", keyTerms: ["Basic", "Pro"] }), ["Basic", "Pro"], "a plans page is unchanged");
  });

  console.log("\nthe request reader");
  await t("'migrate this page' is a new page from the live site, with no content needed", () => {
    const { items } = U.normalize({ items: [{ quote: "migrate /wellness-center/peptide-therapy/bpc-157/ to the beta site", title: "Migrate BPC-157 page", kind: "new-page", action: "do",
      newPage: { fromUrl: "https://agerejuvenation.com/wellness-center/peptide-therapy/bpc-157/", title: "" } }] }, [{ path: "/", slug: "home", title: "Home" }]);
    assert.strictEqual(items[0].action, "do");
    assert.strictEqual(items[0].newPage.path, "/bpc-157/");
    assert.strictEqual(items[0].newPage.fromUrl, "https://agerejuvenation.com/wellness-center/peptide-therapy/bpc-157/");
  });
  await t("a page already on the beta site is a question, not a copy", () => {
    const { items } = U.normalize({ items: [{ quote: "migrate /about-us/", title: "Migrate About", kind: "new-page", action: "do", newPage: { fromUrl: "https://agerejuvenation.com/about-us/" } }] },
      [{ path: "/about-us/", slug: "about-us", title: "About Us" }]);
    assert.strictEqual(items[0].action, "question");
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
