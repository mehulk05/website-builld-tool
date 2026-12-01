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
  console.log("batch job: all tests pass");
})().catch((e) => { console.error(e); process.exit(1); });
