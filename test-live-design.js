// lib/theme-migration/liveDesign.js — which design a live beta page is in (rule measured on Aivi, 1 Dec 2026).
"use strict";
const assert = require("assert");
const { classify, refOf, detect } = require("./lib/theme-migration/liveDesign");

let n = 0, failed = 0;
const t = async (name, fn) => { try { await fn(); n++; console.log("ok   " + name); } catch (e) { failed++; console.log("FAIL " + name + "\n     " + e.message); } };
const words = "<p>" + "Real words a visitor reads on this page. ".repeat(12) + "</p>";
const shell = (body, { hdr = "36", ftr = "35", cls = "page-template-default elementor-kit-5" } = {}) =>
  `<html><body class="${cls}"><header data-elementor-type="header" data-elementor-id="${hdr}"></header>${body}<footer data-elementor-type="footer" data-elementor-id="${ftr}"></footer></body></html>`;
const page = (inner) => `<div data-elementor-type="wp-page" data-elementor-id="6"><div data-widget_type="heading.default"><h2>Hi</h2></div><div data-widget_type="text-editor.default">${words}</div>${inner}</div>`;
const REF = { header: "36", footer: "35" };

(async () => {
  await t("new: shared header + footer of the new design, no menu of its own (About, CO2 laser)", () => {
    assert.strictEqual(classify(shell(page("")), REF).design, "new");
    assert.deepStrictEqual(refOf(shell(page(""))), REF);
  });
  await t("old: an Elementor canvas page drawing its own header and menu (Acne scar, Daxxify)", () => {
    const html = `<html><body class="elementor-template-canvas elementor-kit-5">${page('<nav class="elementor-nav-menu"></nav>')}</body></html>`;
    const r = classify(html, REF);
    assert.strictEqual(r.design, "old"); assert.ok(/own header and menu/.test(r.why));
  });
  await t("old: a different header than the new design's", () => assert.strictEqual(classify(shell(page(""), { hdr: "12" }), REF).design, "old"));
  await t("empty: our placeholder page (Concerns, Pricing)", () => {
    const html = shell('<div data-elementor-type="wp-page"><div class="g99-placeholder" data-widget_type="text-editor.default">Coming soon</div></div>');
    assert.strictEqual(classify(html, REF).design, "empty");
  });
  await t("missing: 404 (Chemical peels, IV vitamin hydration)", () => {
    assert.strictEqual(classify("", REF, 404).design, "missing");
    assert.strictEqual(classify(shell(page(""), { cls: "error404" }), REF).design, "missing");
  });
  await t("detect reads the home page for the reference, classifies each page, skips unreadable ones", async () => {
    const site = {
      "https://b.test/": { status: 200, html: shell(page("")) },
      "https://b.test/about/": { status: 200, html: shell(page("")) },
      "https://b.test/acne/": { status: 200, html: `<body class="elementor-template-canvas">${page("<nav></nav>")}</body>` },
      "https://b.test/gone/": { status: 404, html: "" },
    };
    const fetchPage = async (u) => { if (!site[u]) throw new Error("down"); return site[u]; };
    const r = await detect("https://b.test/", [{ slug: "about", path: "/about/" }, { slug: "acne", path: "/acne/" }, { slug: "gone", path: "/gone/" }, { slug: "x", path: "/x/" }], { fetchPage });
    assert.deepStrictEqual(r.ref, REF);
    assert.deepStrictEqual(Object.fromEntries(Object.entries(r.pages).map(([k, v]) => [k, v.design])), { about: "new", acne: "old", gone: "missing" });
  });
  await t("detect without a readable home page answers nothing (never guesses)", async () => {
    const r = await detect("https://b.test", [{ slug: "about", path: "/about/" }], { fetchPage: async () => ({ status: 500, html: "" }) });
    assert.strictEqual(r.ref, null); assert.deepStrictEqual(r.pages, {});
  });
  console.log(`${n} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
})();
