// Empty beta pages, the hybrid rule: our own stub is known by its tag (certain); any other empty page is Claude's
// call from the page's own text (the scan's emptyBeta). Code only measures (body text, word count).
// Magnolia Family Medicine, 12 Nov 2026: Claude was sent titles and headings only and called 8 stubs "built".

const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const P = require("./lib/placeholder");
const { scanSite } = require("./lib/coverage/scan");
const SS = require("./lib/gitops/siteStandard");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};
const chrome = (b) => `<!doctype html><html><body><header><nav>${"Home Services About Contact ".repeat(10)}</nav></header>`
  + `<main>${b}</main><footer>${"Magnolia Family Medicine Stonewall LA ".repeat(8)}</footer></body></html>`;

(async () => {
  console.log("\nour stub: by its tag");
  await t("a tagged stub is a placeholder, whatever its line says", () => {
    assert.ok(P.isPlaceholderHtml(chrome(`<div class="elementor-element e-con g99-placeholder"><p>Coming soon — new wording</p></div>`)));
  });
  await t("an old stub without the tag is still known by its line (until the next ship tags it)", () => {
    assert.ok(P.isPlaceholderHtml(chrome("<p>We&#8217;re preparing this page.</p>")));
  });
  await t("a real page is not a placeholder", () => {
    assert.ok(!P.isPlaceholderHtml(chrome(`<h1>X-Rays</h1><p>${"On-site digital x-rays in Stonewall. ".repeat(20)}</p>`)));
  });

  console.log("\nsiteStandard tags the stub it makes, and an old one on the next ship");
  await t("a new stub's section carries css_classes g99-placeholder", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ph-"));
    const files = new Map([["resources/menus.json", JSON.stringify({ menus: [{ items: [{ url: "/ultrasound/", title: "Ultrasound" }] }] })]]);
    const made = SS.placeholderPages(files, dir, { businessName: "Magnolia Family Medicine" });
    assert.deepStrictEqual(made, ["ultrasound"]);
    assert.ok(files.get("resources/pages/ultrasound/elementor.json").includes(`"css_classes": "${P.PLACEHOLDER_CLASS}"`));
  });
  await t("an old stub (no tag) gets the tag", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ph-"));
    const files = new Map([
      ["resources/pages/x-rays/resource.json", JSON.stringify({ slug: "x-rays", g99_placeholder: true })],
      ["resources/pages/x-rays/elementor.json", JSON.stringify({ document_settings: { hide_title: "yes" }, elements: [
        { id: "a", elType: "container", settings: { _title: "Coming soon" }, elements: [] }] })],
    ]);
    SS.placeholderPages(files, dir, {});
    assert.ok(files.get("resources/pages/x-rays/elementor.json").includes(P.PLACEHOLDER_CLASS));
  });

  console.log("\nthe scan: tag OR Claude");
  const STUB = chrome(`<h1>In-House Labs</h1><div class="e-con g99-placeholder"><p>Coming soon.</p></div>`);
  const THIN = chrome(`<h1>Ultrasound</h1><p>Ultrasound</p><a href="/contact/">Book now</a>`);   // not ours, empty
  const CONTACT = chrome(`<h1>Contact</h1><p>Call us or send the form.</p><form><input name="email"></form>`); // short, real
  const REAL = chrome(`<h1>X-Rays</h1><p>${"On-site digital x-rays in Stonewall with same-day results. ".repeat(12)}</p>`);
  const BETA = ["in-house-labs", "ultrasound", "contact", "x-rays"].map((s) => ({ link: `https://beta.test/${s}/`, title: { rendered: s }, status: "publish" }));
  const PAGE = { "in-house-labs": STUB, ultrasound: THIN, contact: CONTACT, "x-rays": REAL };
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/wp-json/wp/v2/pages")) return { ok: true, text: async () => (u.includes("page=1") ? JSON.stringify(BETA) : "[]") };
    const m = u.match(/beta\.test\/([^/]+)\//);
    if (m && PAGE[m[1]]) return { ok: true, text: async () => PAGE[m[1]] };
    return { ok: true, text: async () => `<title>${u.split("/").filter(Boolean).pop() || "home"}</title>` };
  };
  const live = ["/in-house-labs", "/ultrasound", "/contact", "/x-rays"];
  const row = (p) => ({ path: p, title: p.slice(1), kind: "page", category: "Treatments", group: "", status: "built", betaPath: p + "/", note: "" });
  let sent = "";
  const { result, totals } = await scanSite({ liveUrl: "https://live.test", betaUrl: "https://beta.test/",
    crawl: async () => ({ origin: "https://live.test", discoveredVia: "sitemap", pages: live.map((p) => ({ path: p, source: "page" })) }),
    // Claude reads the text: ultrasound is empty; it does not list our stub (the tag covers it) or the contact page.
    callJSON: async (parts) => { sent = parts[0].text; return { pages: live.map(row), betaOnly: [],
      emptyBeta: [{ path: "/ultrasound/", note: "only its title and a Book now button" }, { path: "/not-a-beta-page/", note: "x" }], notes: [] }; } });
  const by = (p) => result.rows.find((r) => r.path === p);

  await t("Claude is sent each beta page's body text and word count, header and footer left out", () => {
    assert.match(sent, /words in the page body/);
    assert.ok(sent.includes("On-site digital x-rays"), "x-rays body text");
    assert.ok(!/\/x-rays\/ \|[^\n]*Home Services About/.test(sent), "menu text is not in the body");
  });
  await t("the prompt asks for emptyBeta and says a short working page is not empty", () => {
    assert.match(sent, /emptyBeta/);
    assert.match(sent, /contact page with its form/);
  });
  await t("our tagged stub is empty even though Claude did not list it", () => {
    assert.strictEqual(by("/in-house-labs").status, "missing");
    assert.ok(by("/in-house-labs").placeholder);
    assert.match(by("/in-house-labs").note, /our placeholder page/);
  });
  await t("a thin page Claude called empty is empty, with Claude's reason", () => {
    assert.strictEqual(by("/ultrasound").status, "missing");
    assert.ok(by("/ultrasound").placeholder);
    assert.match(by("/ultrasound").note, /Book now button/);
  });
  await t("a short real page (contact) stays built", () => {
    assert.strictEqual(by("/contact").status, "built");
    assert.ok(!by("/contact").placeholder);
  });
  await t("a path Claude invented is ignored; a real page stays built", () => {
    assert.strictEqual(by("/x-rays").status, "built");
    assert.strictEqual(totals.real.built, 2);
  });

  console.log("\nthe build check");
  await t("a freshly built page that is the stub or nearly empty is refused; a real one passes", () => {
    assert.match(P.emptyPageProblem(STUB), /placeholder/);
    assert.match(P.emptyPageProblem(THIN), /nearly empty/);
    assert.strictEqual(P.emptyPageProblem(REAL), "");
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
