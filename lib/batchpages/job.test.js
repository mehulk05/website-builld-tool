// node lib/batchpages/job.test.js
"use strict";
const assert = require("assert");
const { designOnLive } = require("./job");

// Shapes of real tedtest pages (2026-12-01): the home page and new-design pages render inside the site's shared
// Elementor header/footer; an old page is an Elementor canvas page that draws its own header and menu.
const shared = (body) => `<html><body class="page"><div data-elementor-type="header" data-elementor-id="36"></div>
  <div data-elementor-type="wp-page">${body}</div><div data-elementor-type="footer" data-elementor-id="35"></div></body></html>`;
const canvas = (body) => `<html><body class="page elementor-template-canvas"><div data-elementor-type="wp-page">
  <nav class="elementor-nav-menu">menu</nav>${body}</div></body></html>`;
const copy = "<div data-widget_type='heading.default'>A</div><div data-widget_type='text-editor.default'>B</div><div data-widget_type='image.default'>C</div>" + "<p>" + "words ".repeat(80) + "</p>";

const site = (pages) => ({ fetchText: async (url) => {
  const path = url.replace(/^https?:\/\/[^/]+/, "").replace(/\?.*$/, "");
  return path in pages ? { status: 200, text: pages[path] } : { status: 404, text: "" };
} });

(async () => {
  const d = site({ "/": shared(copy), "/lip-filler/": shared(copy), "/sculptra/": canvas(copy) });

  // A design page in the new design may be copied.
  assert.strictEqual((await designOnLive(d, "https://x.test", "/lip-filler/")).design, "new");
  // A page that draws its own header is not the new design: a batch must not copy it, and a written page that
  // shows it after publishing means the run failed (tedtest /sculptra-and-radiesse-test/, 2026-12-01).
  const old = await designOnLive(d, "https://x.test", "/sculptra/");
  assert.strictEqual(old.design, "old");
  assert.match(old.why, /own header/);
  // A page that is not there is not "new" either.
  assert.strictEqual((await designOnLive(d, "https://x.test", "/gone/")).design, "missing");
  // Unknown (no live site, or a home page without a shared header): no verdict, nothing is blocked on a guess.
  assert.strictEqual(await designOnLive(d, "", "/lip-filler/"), null);
  assert.strictEqual(await designOnLive(site({ "/": canvas(copy), "/lip-filler/": shared(copy) }), "https://x.test", "/lip-filler/"), null);
  // A page only in WordPress is found by slug with its post id, kind and live text; a portfolio item too.
  const { wordpressOnly } = require("./job");
  const rest = { fetchText: async (url) => {
    if (url.includes("/wp/v2/pages?slug=carboxytherapy")) return { status: 200, text: JSON.stringify([{ id: 195, slug: "carboxytherapy", title: { rendered: "Carboxy&#038;therapy" }, content: { rendered: "<h2>What it is</h2><p>CO2&nbsp;under the skin.</p><script>x()</script>" } }]) };
    if (url.includes("/wp/v2/astra-portfolio?slug=botox-dysport")) return { status: 200, text: JSON.stringify([{ id: 7, slug: "botox-dysport", title: { rendered: "Botox" }, content: { rendered: "<p>Lines</p>" } }]) };
    return { status: 200, text: "[]" };
  } };
  const c = await wordpressOnly(rest, "https://x.test", "carboxytherapy");
  assert.deepStrictEqual([c.id, c.kind, c.type, c.url, c.title], [195, "pages", "page", "/carboxytherapy/", "Carboxy&therapy"]);
  assert.match(c.text, /What it is\s+CO2 under the skin\./); assert.doesNotMatch(c.text, /x\(\)/);
  const pf = await wordpressOnly(rest, "https://x.test", "botox-dysport");
  assert.deepStrictEqual([pf.id, pf.kind, pf.type, pf.url], [7, "astra-portfolios", "astra-portfolio", "/portfolio/botox-dysport/"]);
  assert.strictEqual(await wordpressOnly(rest, "https://x.test", "nothing-here"), null);
  assert.strictEqual(await wordpressOnly(rest, "", "carboxytherapy"), null);
  // A redirect to the same site gives the path; another site, or no redirect, gives null. Kind filter on lookup.
  const { redirectOf } = require("./job");
  const hr = (status, location) => ({ headRedirect: async () => ({ status, location }) });
  assert.strictEqual(await redirectOf(hr(301, "https://x.test/portfolio/hydrafacial/"), "https://x.test", "/hydrafacial/"), "/portfolio/hydrafacial/");
  assert.strictEqual(await redirectOf(hr(301, "/portfolio/hydrafacial/"), "https://x.test", "/hydrafacial/"), "/portfolio/hydrafacial/");
  assert.strictEqual(await redirectOf(hr(301, "https://other.test/x/"), "https://x.test", "/hydrafacial/"), null);
  assert.strictEqual(await redirectOf(hr(200, null), "https://x.test", "/hydrafacial/"), null);
  assert.strictEqual(await wordpressOnly(rest, "https://x.test", "botox-dysport", "pages"), null);
  assert.strictEqual((await wordpressOnly(rest, "https://x.test", "botox-dysport", "astra-portfolios")).id, 7);
  console.log("batch job: all tests pass");
})().catch((e) => { console.error(e); process.exit(1); });
