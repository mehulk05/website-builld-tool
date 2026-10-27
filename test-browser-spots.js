// The thread photo shows where the change is (lib/browser/spots.js), not the top of
// the page: TED 92794, "Meet the Full Team" -> "Meet the Team" in the homepage's Our
// Team section, photographed as the hero. The first half runs anywhere; the second
// opens a tall Elementor-like page in a real browser and skips without Chromium.
"use strict";
const assert = require("assert");
const http = require("http");
const S = require("./lib/browser/spots");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); pass++; console.log("  ok   " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + "\n       " + String(e.message).split("\n").join("\n       ")); }
};

const el = (o) => ({ visible: true, kind: "", ids: [o.id], doc: { type: "wp-page", id: "10" }, box: { x: 0, y: 0, w: 300, h: 40 }, ...o });
const PAGE = [
  el({ id: "hero", kind: "widget", text: "Come Back to Your Body", box: { x: 0, y: 120, w: 600, h: 300 } }),
  el({ id: "team", kind: "section", ids: ["team"], box: { x: 0, y: 3000, w: 1280, h: 700 } }),
  el({ id: "team-btn", kind: "widget", ids: ["team-btn", "team"], text: "Meet the Team", box: { x: 500, y: 3500, w: 200, h: 50 } }),
  el({ id: "team-btn", tag: "a", ids: ["team-btn", "team"], text: "Meet the Team", href: "/about/", box: { x: 510, y: 3505, w: 180, h: 40 } }),
  el({ id: "hdr", doc: { type: "header", id: "39" }, text: "About", box: { x: 600, y: 60, w: 50, h: 20 } }),
  el({ id: "faq", kind: "widget", text: "Folded answer", visible: false }),
];
const VIEW = { width: 1280, height: 900, pageHeight: 6000 };

(async () => {
  console.log("spots, offline");
  await t("found by the element the edit changed (the widget, not its inner link)", () => {
    const e = S.findSpot(PAGE, { ids: ["team-btn"] });
    assert.strictEqual(e.kind, "widget");
    assert.strictEqual(e.box.y, 3500);
  });
  await t("found by the new words when the edit recorded no ids (TED 92794)", () => {
    assert.strictEqual(S.findSpot(PAGE, { ids: [], text: "Meet the Team" }).id, "team-btn");
  });
  await t("found by words quoted in the item when it has no literal", () => {
    assert.strictEqual(S.findSpot(PAGE, { text: "", words: ["Meet the Full Team", "meet the team"] }).id, "team-btn");
  });
  await t("a removed element: the section it sat in", () => {
    assert.strictEqual(S.findSpot(PAGE, { ids: ["gone-btn"], near: ["gone-btn-col", "team"] }).id, "team");
  });
  await t("not found: hidden, too short, or not on the page", () => {
    assert.strictEqual(S.findSpot(PAGE, { text: "Folded answer" }), null);
    assert.strictEqual(S.findSpot(PAGE, { text: "ab" }), null);
    assert.strictEqual(S.findSpot(PAGE, { ids: ["nope"], text: "SEO title words" }), null);
  });
  await t("the photo is one screen centred on the element", () => {
    assert.deepStrictEqual(S.spotClip({ x: 500, y: 3500, w: 200, h: 50 }, VIEW), { x: 0, y: 3075, width: 1280, height: 900 });
  });
  await t("near the top or bottom it stays inside the page; a tall element starts at its top", () => {
    assert.strictEqual(S.spotClip({ x: 0, y: 100, w: 10, h: 10 }, VIEW).y, 0);
    assert.strictEqual(S.spotClip({ x: 0, y: 5980, w: 10, h: 10 }, VIEW).y, 5100);
    assert.strictEqual(S.spotClip({ x: 0, y: 2000, w: 10, h: 1500 }, VIEW).y, 2000);
    assert.strictEqual(S.spotClip({ x: 0, y: 0, w: 10, h: 10 }, { width: 390, height: 844, pageHeight: 500 }).height, 844);
  });
  await t("two items in the same place share one photo", () => {
    const g = S.groupSpots([{ key: "1", el: PAGE[2] }, { key: "2", el: PAGE[3] }, { key: "3", el: PAGE[0] }], VIEW);
    assert.deepStrictEqual(g.map((x) => x.keys), [["1", "2"], ["3"]]);
  });
  await t("thread photos: one per place, the whole page when an item was not found, at most three", () => {
    const buf = (s) => Buffer.from(s);
    const targets = new Map([["https://x/", [{ key: "1", vp: "desktop" }, { key: "2", vp: "desktop" }]], ["https://x/about/", [{ key: "3", vp: "mobile" }]]]);
    const res = {
      "https://x/ desktop": { spots: [{ keys: ["1"], shot: buf("team") }], missing: ["2"], full: buf("whole") },
      "https://x/about/ mobile": { spots: [{ keys: ["3"], shot: buf("phone") }], missing: [], full: null },
    };
    const out = S.threadShots(["https://x/", "https://x/about/"], (u, vp) => res[`${u} ${vp}`], targets);
    assert.deepStrictEqual(out.map((x) => x.name), ["studio-check-1-item-1.jpg", "studio-check-2-full-page.jpg", "studio-check-3-item-3-mobile.jpg"]);
    assert.strictEqual(Buffer.from(out[1].b64, "base64").toString(), "whole");
  });
  await t("thread photos: the top of the page only when nothing else could be taken", () => {
    const out = S.threadShots(["https://x/"], () => ({ spots: [], missing: ["?"], full: null, top: Buffer.from("top") }), new Map());
    assert.deepStrictEqual(out.map((x) => x.name), ["studio-check-1-top.jpg"]);
    assert.deepStrictEqual(S.threadShots(["https://x/"], () => ({ spots: [{ keys: ["1"], shot: Buffer.from("s") }], missing: [], full: null }), new Map()).length, 1);
  });

  const I = require("./lib/browser/inspector");
  if (!I.available()) { console.log(`\n${pass} passed, ${fail} failed (browser part skipped: npx playwright install chromium)`); process.exit(fail ? 1 : 0); }
  console.log("spots, in a real browser");
  const W = (id, w, inner) => `<div class="elementor-element elementor-widget elementor-widget-${w}" data-id="${id}" data-element_type="widget" data-widget_type="${w}.default"><div class="elementor-widget-container">${inner}</div></div>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Home</title>
<style>body{margin:0;font-family:sans-serif} section{display:block} .hero{height:1400px;background:#f6ede4} .gap{height:1600px;background:#fff} .team{height:700px;background:#0a5d7f;color:#fff} .tail{height:1200px}</style></head>
<body class="home page-id-10"><div data-elementor-type="wp-page" data-elementor-id="10" class="elementor elementor-10">
<section class="hero elementor-element" data-id="hero" data-element_type="container">${W("hero-h", "heading", `<h1 class="elementor-heading-title">Come Back to Your Body</h1>`)}</section>
<section class="gap elementor-element" data-id="gap" data-element_type="container">${W("gap-t", "text-editor", "<p>Our approach</p>")}</section>
<section class="team elementor-element" data-id="team" data-element_type="container">${W("team-h", "heading", `<h2 class="elementor-heading-title">Our Team</h2>`)}${W("team-btn", "button", `<a class="elementor-button" href="/about/">Meet the Team</a>`)}</section>
<section class="tail elementor-element" data-id="tail" data-element_type="container">${W("tail-t", "text-editor", "<p>Contact us</p>")}</section>
</div></body></html>`;
  const server = http.createServer((req, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(html); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const jpegHeight = (b) => { for (let i = 2; i < b.length - 8; i++) if (b[i] === 0xff && (b[i + 1] === 0xc0 || b[i + 1] === 0xc2)) return b.readUInt16BE(i + 5); return 0; };
  try {
    const snap = await I.snapshot(url, { viewports: ["desktop", "mobile"], spots: [
      { key: "1", vp: "desktop", ids: ["team-btn"], text: "Meet the Team" },
      { key: "2", vp: "desktop", ids: [], text: "", words: ["Meet the Team"] },
      { key: "3", vp: "mobile", ids: [], text: "Meet the Team" },
    ] });
    const d = snap.views.desktop.spots, m = snap.views.mobile.spots;
    const btn = snap.views.desktop.elements.find((e) => e.id === "team-btn" && e.kind);
    await t("desktop: one photo for both items, around the Our Team button, not the hero", () => {
      assert.deepStrictEqual(d.spots.map((s) => s.keys), [["1", "2"]]);
      assert.ok(btn.box.y > 3000, "button sits below the fold");
      assert.strictEqual(jpegHeight(d.spots[0].shot), 900);
      assert.deepStrictEqual(d.missing, []);
      assert.strictEqual(d.full, null);
    });
    await t("mobile: its own photo at phone size", () => {
      assert.deepStrictEqual(m.spots.map((s) => s.keys), [["3"]]);
      assert.strictEqual(jpegHeight(m.spots[0].shot), 844);
    });
    const miss = await I.snapshot(url, { viewports: ["desktop"], spots: [{ key: "1", vp: "desktop", ids: [], text: "Book your consultation" }] });
    await t("not found on the page: the whole page instead", () => {
      const r = miss.views.desktop.spots;
      assert.deepStrictEqual(r.spots, []);
      assert.deepStrictEqual(r.missing, ["1"]);
      assert.ok(jpegHeight(r.full) >= 4900, `full page is ${jpegHeight(r.full)}px tall`);
    });
  } finally {
    server.close();
    await I.closeBrowser();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
