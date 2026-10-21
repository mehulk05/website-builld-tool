// A redesign keeps each page's SEO from the client's live site, and never takes another client's
// onboarding answers (Embodied 2026-10-21: every page carried NUVO Aesthetics Clinic's title).
const assert = require("assert");
const LU = require("./lib/gitops/liveUrls");
const { compileGitops } = require("./lib/gitops/compile");
const fs = require("fs"), os = require("os"), path = require("path");

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; } catch (e) { fail++; console.log("FAIL", name, "—", e.message); } };

t("pageSeo reads <title> and meta description, decoding entities", () => {
  const s = LU.pageSeo(`<head><title>Our Services &#8211; Embodied &amp; Co</title><meta name="description" content="Couples &amp; individual therapy"></head>`);
  assert.strictEqual(s.title, "Our Services – Embodied & Co");
  assert.strictEqual(s.description, "Couples & individual therapy");
});
t("pageSeo falls back to og:description", () => {
  assert.strictEqual(LU.pageSeo(`<meta property="og:description" content="From OG">`).description, "From OG");
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "seo-"));
fs.writeFileSync(path.join(dir, "index.html"), "<html><body><h1>Hi</h1></body></html>");
fs.writeFileSync(path.join(dir, "about.html"), "<html><body><h1>About</h1></body></html>");
const pages = [{ file: "index.html", slug: "home", title: "Embodied Relationships Counseling Center" }, { file: "about.html", slug: "about", title: "About" }];
const biz = { business_name: "Embodied Relationships Counseling Center" };
const seoOf = (files, slug) => JSON.parse(files.get(`resources/pages/${slug}/seo.json`)).fields;

t("a page with live SEO ships it as it is", () => {
  const { files } = compileGitops(dir, biz, () => null, { pages, pagesOnly: true, seo: { home: { title: "Home - Embodied Relationships", description: "Therapy in Lafayette, CO" } } });
  assert.deepStrictEqual(seoOf(files, "home"), { rank_math_title: "Home - Embodied Relationships", rank_math_description: "Therapy in Lafayette, CO" });
});
t("a page without live SEO is named after itself and the business, with no industry words", () => {
  const { files } = compileGitops(dir, biz, () => null, { pages, pagesOnly: true });
  const about = seoOf(files, "about"), home = seoOf(files, "home");
  assert.strictEqual(about.rank_math_title, "About | Embodied Relationships Counseling Center");
  assert.strictEqual(home.rank_math_title, "Embodied Relationships Counseling Center");
  assert.strictEqual(about.rank_math_description, "");
  assert.ok(!/aesthetic/i.test(JSON.stringify([about, home])));
});

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
