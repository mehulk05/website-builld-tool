// lib/gitops/site-links.js: links to the client's live site and to pages the beta has under another address
// (Magnolia Home ship, 18 Nov 2026: 7 placeholder pages and 2 links to the client's live site).
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const SL = require("./lib/gitops/site-links");

let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.stack.split("\n").slice(0, 3).join("\n       ")); } };
const J = (o) => JSON.stringify(o, null, 4);

/** A repo like Magnolia's: pages about (title "About Us"), contact, testimonials (a placeholder); portfolio items. */
function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "links-"));
  const put = (rel, o) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, J(o)); };
  put("resources/pages/about/resource.json", { slug: "about", title: "About Us", status: "publish" });
  put("resources/pages/contact/resource.json", { slug: "contact", title: "Contact", status: "publish" });
  put("resources/pages/testimonials/resource.json", { slug: "testimonials", title: "Testimonials", status: "publish", g99_placeholder: true });
  put("resources/pages/old/resource.json", { slug: "old", title: "Old", status: "draft" });
  for (const [slug, title] of [["family-medicine", "Family Medicine"], ["family-medicine-services", "Family Medicine Services"], ["men-s-health-services", "Men's Health Services"], ["hormone-replacement-therapy", "Hormone Replacement Therapy"]]) {
    put(`resources/astra-portfolios/${slug}/resource.json`, { slug, title, type: "astra-portfolio", status: "publish", public_url: `{{SITE_URL}}/portfolio/${slug}/` });
  }
  return dir;
}
const w = (id, settings) => ({ id, elType: "widget", widgetType: "button", settings, elements: [] });
function push() {
  return new Map([
    ["resources/menus.json", J({ menus: [{ slug: "g99-main", items: [
      { source_id: 1, title: "Home", url: "/", type: "custom" }, { source_id: 2, title: "About", url: "/about-us/", type: "custom" },
      { source_id: 3, title: "Services", url: "/services/", type: "custom" }, { source_id: 4, title: "Contact", url: "/contact/", type: "post_type", object: "page", object_git_id: "page-contact" }] }] }) + "\n"],
    ["resources/templates/g99-footer/elementor.json", J({ elements: [
      { id: "l1", elType: "widget", widgetType: "icon-list", settings: { icon_list: [
        { text: "About Us", link: { url: "https://www.magnoliafammed.com/about-us" } },
        { text: "Family Medicine", link: { url: "https://www.magnoliafammed.com/family-medicine" } },
        { text: "Testimonials", link: { url: "https://www.magnoliafammed.com/testimonials" } },
        { text: "Growth99", link: { url: "https://www.growth99.com/" } }] }, elements: [] }] })],
    ["resources/pages/home/elementor.json", J({ elements: [w("b1", { text: "Explore hormone therapy", link: { url: "/hrt/" } }),
      { id: "t1", elType: "widget", widgetType: "text-editor", settings: { editor: '<p>See <a href="/family-medicine/">our family care</a> or <a href="/nowhere-at-all/">this</a>.</p>' }, elements: [] }] })],
  ]);
}
const linksOf = (files) => { const out = {}; SL.eachLink(new Map(files), (u, l) => { out[String(l || "").replace(/<[^>]+>/g, "").trim()] = u; }); return out; };

(async () => {
  console.log("A. one link at a time");
  await t("a link to the client's live site becomes the same path on this site; another site's link is left alone", () => {
    assert.strictEqual(SL.liveToBeta("https://www.magnoliafammed.com/about-us", "https://magnoliafammed.com"), "{{SITE_URL}}/about-us/");
    assert.strictEqual(SL.liveToBeta("https://magnoliafammed.com/", "https://www.magnoliafammed.com"), "{{SITE_URL}}/");
    assert.strictEqual(SL.liveToBeta("https://www.growth99.com/", "https://www.magnoliafammed.com"), undefined);
    assert.strictEqual(SL.liveToBeta("/about/", "https://www.magnoliafammed.com"), undefined);
    assert.strictEqual(SL.liveToBeta("https://www.magnoliafammed.com/x", null), undefined);
  });
  await t("the site's items: pages and posts (placeholders count, drafts do not), and portfolio items with their address", () => {
    const k = SL.knownItems(new Map(), repo());
    assert.deepStrictEqual([...k.pages.keys()].sort(), ["about", "contact", "testimonials"]);
    assert.strictEqual(k.others.get("family-medicine").url, "{{SITE_URL}}/portfolio/family-medicine/");
  });
  await t("a slug the site has as a portfolio item goes there; a title match must be the only one", () => {
    const k = SL.knownItems(new Map(), repo());
    assert.strictEqual(SL.resolveSlug("family-medicine", "", k), "{{SITE_URL}}/portfolio/family-medicine/");
    assert.strictEqual(SL.resolveSlug("about-us", "About Us", k), "{{SITE_URL}}/about/");
    assert.strictEqual(SL.resolveSlug("about-us", "About", k), null, "'About' is not 'About Us'");
    assert.strictEqual(SL.resolveSlug("services", "Our Services", k), null, "no item is titled 'Services'");
    assert.strictEqual(SL.resolveSlug("nowhere", "", k), null);
  });

  console.log("B. the whole push");
  await t("slugs left for the beta to answer are only the ones rules 1-3 could not place", () => {
    assert.deepStrictEqual(SL.unknownSlugs(push(), repo(), { liveOrigin: "https://www.magnoliafammed.com" }).sort(), ["hrt", "nowhere-at-all", "services"]);
  });
  await t("fixLinks: live-site links, portfolio items, the About page for every link to it, and the beta's own redirects", () => {
    const files = push();
    const notes = SL.fixLinks(files, repo(), { liveOrigin: "https://www.magnoliafammed.com",
      redirects: new Map([["services", "{{SITE_URL}}/portfolio/family-medicine-services/"], ["hrt", "{{SITE_URL}}/portfolio/hormone-replacement-therapy/"]]) });
    const l = linksOf(files);
    assert.strictEqual(l["About"], "{{SITE_URL}}/about/", "the header's 'About' follows the footer's 'About Us'");
    assert.strictEqual(l["About Us"], "{{SITE_URL}}/about/");
    assert.strictEqual(l["Services"], "{{SITE_URL}}/portfolio/family-medicine-services/");
    assert.strictEqual(l["Family Medicine"], "{{SITE_URL}}/portfolio/family-medicine/");
    assert.strictEqual(l["Testimonials"], "{{SITE_URL}}/testimonials/");
    assert.strictEqual(l["Growth99"], "https://www.growth99.com/");
    assert.strictEqual(l["Explore hormone therapy"], "{{SITE_URL}}/portfolio/hormone-replacement-therapy/");
    assert.strictEqual(l["our family care"], "{{SITE_URL}}/portfolio/family-medicine/");
    assert.strictEqual(l["this"], "/nowhere-at-all/", "no match: left for the placeholder step");
    assert.strictEqual(l["Home"], "/");
    const menu = JSON.parse(files.get("resources/menus.json")).menus[0].items;
    assert.strictEqual(menu.find((i) => i.title === "Contact").object, "page", "a link that was right is not touched");
    assert.strictEqual(menu.find((i) => i.title === "About").type, "custom");
    assert.ok(notes.some((n) => /3 link\(s\) to the client's live site/.test(n)), notes.join(" | "));
  });
  await t("nothing to fix: the push is left exactly as it was", () => {
    const files = new Map([["resources/menus.json", J({ menus: [{ items: [{ title: "Contact", url: "/contact/" }] }] }) + "\n"]]);
    const before = files.get("resources/menus.json");
    assert.deepStrictEqual(SL.fixLinks(files, repo(), {}), []);
    assert.strictEqual(files.get("resources/menus.json"), before);
  });

  console.log("C. asking the beta");
  const res = (status, location) => ({ status, headers: { get: () => location }, body: null });
  await t("a redirect to a page on the same site that answers 200 is used", async () => {
    const calls = [];
    const fetchImpl = async (u) => { calls.push(u);
      if (u === "https://beta.test/hrt/") return res(301, "https://beta.test/portfolio/hormone-replacement-therapy/");
      if (u === "https://beta.test/portfolio/hormone-replacement-therapy/") return res(200);
      if (u === "https://beta.test/away/") return res(301, "https://other.test/x/");
      if (u === "https://beta.test/gone/") return res(301, "https://beta.test/dead/");
      if (u === "https://beta.test/dead/") return res(404);
      return res(404); };
    const m = await SL.probeRedirects(["hrt", "away", "gone", "none"], "https://beta.test/", { fetchImpl });
    assert.deepStrictEqual([...m], [["hrt", "{{SITE_URL}}/portfolio/hormone-replacement-therapy/"]]);
  });
  await t("a site that does not answer gives nothing (the link stays for the placeholder step)", async () => {
    assert.deepStrictEqual([...(await SL.probeRedirects(["x"], "https://beta.test", { fetchImpl: async () => { throw new Error("down"); } }))], []);
    assert.deepStrictEqual([...(await SL.probeRedirects(["x"], "", {}))], []);
  });

  console.log("D. the push (server.js)");
  const S = fs.readFileSync(path.join(__dirname, "server.js"), "latin1");
  await t("the push resolves links before the site standard makes placeholders, and the ship passes the live site", () => {
    const a = S.indexOf("linkNotesG = SL.fixLinks(files, tmpG"), b = S.indexOf("siteStandardG = SS.applySiteStandard(files, siteDirG");
    assert.ok(a > 0 && b > a, "fixLinks runs before applySiteStandard");
    assert.ok(/liveSite: live \? live\.origin : null,/.test(S));
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
