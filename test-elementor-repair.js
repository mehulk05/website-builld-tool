// Claude repair before any fallback, and per-block fallback (lib/gitops/elementor-agent: index.js repair turns,
// isolate.js). node test-elementor-repair.js
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { convertPage, allowedPhotos, repairBrief } = require("./lib/gitops/elementor-agent");
const { isolateBroken } = require("./lib/gitops/elementor-agent/isolate");
let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log("ok   " + name); } catch (e) { fail++; console.log("FAIL " + name + "\n     " + e.message); } };

const W = (id, type, settings) => ({ id, elType: "widget", widgetType: type, settings, elements: [] });
const page = (kids) => ({ elements: [{ id: "c1", elType: "container", settings: {}, elements: kids }] });
const H = (id) => W(id, "heading", { title: "Nutritional Supplementation", typography_text_transform: "none" });
const BAD_IMG = (id) => W(id, "image", { image: { url: "assets/img/supplement-wall-1536.webp", id: "" } });
const GOOD = "https://magnoliafammed.gogroth.com/wp-content/uploads/2026/11/provider-white-coat.webp";
const SRC = `<html><body><section style="background:url('https://x.com/banner.webp')"><h1>N</h1><img src="${GOOD}" srcset="${GOOD} 800w, assets/img/x.webp 1536w"></section><script>new URL("https://x.com/not-a-photo.webp")</script></body></html>`;

// A fake Claude: writes `docs[n]` on its n-th call (0 = the conversion itself).
const fakeClaude = (docs, briefs = []) => { let n = 0; return async (parts, opts) => {
  briefs.push(parts[0].text);
  const work = /Working folder: (\S+)/.exec(parts[0].text)[1];
  fs.writeFileSync(path.join(work, "out", "elementor.json"), JSON.stringify(docs[Math.min(n++, docs.length - 1)]));
  return "done";
}; };
const run = (docs, briefs) => convertPage({ slug: "t-" + Date.now() + Math.random().toString(36).slice(2, 6), html: SRC, call: fakeClaude(docs, briefs) });

(async () => {
  await t("allowedPhotos: real absolute photos only (no relative, no script URLs)", () => {
    assert.deepStrictEqual(allowedPhotos(SRC).sort(), ["https://x.com/banner.webp", GOOD].sort());
  });
  await t("repair brief lists the real photos and allows removing the image", () => {
    const b = repairBrief("/w", ["image w2: image url not absolute"], [GOOD], 1);
    assert.ok(b.includes(GOOD) && /remove that image widget/.test(b) && /image w2: image url not absolute/.test(b));
    assert.ok(/checked again/.test(repairBrief("/w", ["x"], [], 2)));
  });
  await t("isolate: a broken image widget is cut out, the rest stays", () => {
    const d = page([H("w1"), BAD_IMG("w2")]);
    const r = isolateBroken(d, ["image w2: image url not absolute"]);
    assert.ok(r.ok && r.dropped.length === 1 && d.elements[0].elements.length === 1 && d.elements[0].elements[0].id === "w1");
  });
  await t("isolate: a page-level problem cannot be cut out", () => {
    assert.strictEqual(isolateBroken(page([H("w1")]), ["page background #fff from the source is not in document_settings"]).ok, false);
    assert.strictEqual(isolateBroken(page([H("w1")]), ["container c1: child of a row container without width"]).ok, false);
  });
  await t("isolate: more than 3 broken widgets is too broken to ship half", () => {
    const ids = ["a", "b", "c", "d"];
    const r = isolateBroken(page(ids.map(BAD_IMG)), ids.map((i) => `image ${i}: image url not absolute`));
    assert.strictEqual(r.ok, false);
  });
  await t("convert: fixed on the 2nd repair turn → native, both turns ran, 2nd shows the new result", async () => {
    const briefs = [];
    const r = await run([page([H("w1"), BAD_IMG("w2")]), page([H("w1"), BAD_IMG("w2")]), page([H("w1"), W("w2", "image", { image: { url: GOOD, id: "" } })])], briefs);
    assert.ok(r.doc, r.reason);
    assert.strictEqual(briefs.length, 3);
    assert.ok(briefs[1].includes(GOOD) && !/checked again/.test(briefs[1]) && /checked again/.test(briefs[2]));
  });
  await t("convert: never fixed → only the broken image is left out, page stays native", async () => {
    const r = await run([page([H("w1"), BAD_IMG("w2")])]);
    assert.ok(r.doc, r.reason);
    assert.deepStrictEqual(r.report.dropped, ["image w2 (image url not absolute)"]);
    assert.strictEqual(JSON.stringify(r.doc).includes("supplement-wall"), false);
    assert.strictEqual(r.report.problems.length, 0);
  });
  await t("convert: a clean conversion makes no repair call", async () => {
    const briefs = [];
    const r = await run([page([H("w1")])], briefs);
    assert.ok(r.doc && briefs.length === 1);
  });
  await t("a relative image whose file the source page has is pointed there without a Claude round", async () => {
    const briefs = [];
    const img = W("w2", "image", { image: { url: "assets/img/provider-white-coat.jpg", id: "" } });
    const r = await run([page([H("w1"), img])], briefs);
    assert.ok(r.doc && briefs.length === 1, `${briefs.length} call(s)`);
    assert.strictEqual(r.doc.elements[0].elements[1].settings.image.url, GOOD);
  });
  await t("a relative image the ship's media manifest knows goes to its Media Library address", async () => {
    const siteDir = fs.mkdtempSync(path.join(require("os").tmpdir(), "g99-media-"));
    fs.mkdirSync(path.join(siteDir, "assets"));
    fs.writeFileSync(path.join(siteDir, "assets", "_media.json"), JSON.stringify({ monthPath: "2026/12", media: [{ ref: "twin-cities-team", file: "twin-cities-team.webp", src: "assets/img/team.jpg" }] }));
    const briefs = [];
    const r = await convertPage({ slug: "t-m" + Date.now(), html: SRC, siteDir, call: fakeClaude([page([H("w1"), W("w2", "image", { image: { url: "./assets/img/team.jpg" } })])], briefs) });
    assert.ok(r.doc && briefs.length === 1);
    assert.strictEqual(r.doc.elements[0].elements[1].settings.image.url, "{{SITE_URL}}/wp-content/uploads/2026/12/twin-cities-team.webp");
  });
  await t("repair rounds run on the same model as the conversion", async () => {
    const models = [];
    let n = 0;
    const docs = [page([H("w1"), BAD_IMG("w2")]), page([H("w1")])];
    const call = async (parts, opts) => {
      models.push((opts || {}).claudeModel || "default");
      const work = /Working folder: (\S+)/.exec(parts[0].text)[1];
      fs.writeFileSync(path.join(work, "out", "elementor.json"), JSON.stringify(docs[Math.min(n++, 1)]));
      return "done";
    };
    const r = await convertPage({ slug: "t-r" + Date.now(), html: SRC, call });
    assert.ok(r.doc);
    assert.deepStrictEqual(models, ["default", "default"]);
  });
  await t("the source's page background is set by the tool, with no Claude round", async () => {
    const briefs = [];
    const html = SRC.replace("<html>", "<html><head><style>body{background:#ffffff}</style></head>");
    const r = await convertPage({ slug: "t-bg" + Date.now(), html, call: fakeClaude([page([H("w1")])], briefs) });
    assert.ok(r.doc && briefs.length === 1, `${briefs.length} call(s): ${r.reason}`);
    assert.strictEqual(r.doc.document_settings.background_color, "#ffffff");
  });
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
