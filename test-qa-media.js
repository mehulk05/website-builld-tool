// Onboarding QA - Images & Videos: measured in a real browser on local pages
// (pictures made with sharp), and the vision step with a stand-in model whose
// answers are fixed - so the prompt, the reference lookup and the rules that
// turn answers into items are tested without calling a real AI.
process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";

const assert = require("assert");
const http = require("http");
const sharp = require("sharp");
const INS = require("./lib/browser/inspector.js");
const M = require("./lib/qa/media.js");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

const FILES = {};
const page = (body) => `<!doctype html><html><head><title>T</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font:16px Arial}</style></head><body>
  <div data-elementor-type="header" data-elementor-id="47"><div data-id="hb" data-element_type="container" style="height:200px;background:url(/img/banner.jpg) center/cover">Header banner</div></div>
  <main data-elementor-type="wp-page" data-elementor-id="10">${body}</main></body></html>`;
const PAGES = {
  // The service page: its own main picture is the first big one in the page (not the shared banner).
  "/botox-in-raleigh/": page(`<h1>Botox in Raleigh</h1><div data-id="hero" data-widget_type="image.default"><img src="/img/hero.jpg" alt="botox" style="width:700px;height:400px;object-fit:cover"></div>
    <div data-id="st" data-widget_type="image.default"><img src="/img/square.jpg" alt="square" style="width:600px;height:200px"></div>
    <div data-id="sm" data-widget_type="image.default"><img src="/img/small.jpg" alt="small" style="width:700px;height:700px"></div>`),
};
let server, BASE;

t("the services reference: every section and subsection, the most specific name wins", async () => {
  assert.ok(M.reference().blocks.length > 60);
  assert.strictEqual(M.referenceFor("BOTOX® in Raleigh, NC").name, "Botox");
  assert.strictEqual(M.referenceFor("Moxi® Laser Skin Rejuvenation in Raleigh, NC").name, "Moxi Laser");
  assert.strictEqual(M.referenceFor("HALO TRIBRID™ Laser Skin Resurfacing in Raleigh, NC").name, "HALO Laser");
  assert.strictEqual(M.referenceFor("Facial Treatment in Raleigh, NC").name, "Facials", "not 'Facial Spider Vein ... Treatment'");
  assert.strictEqual(M.referenceFor("Kybella® in Raleigh, NC"), null, "not in the reference: general rules + a note");
});
t("measured: out of shape, and a small file shown big; a picture shown at its size is fine", async () => {
  assert.deepStrictEqual(M.measureImage({ kind: "img", fit: "fill", natural: { w: 600, h: 600 }, box: { w: 600, h: 200 } }).map((x) => x.type), ["stretched"]);
  assert.deepStrictEqual(M.measureImage({ kind: "img", fit: "cover", natural: { w: 200, h: 200 }, box: { w: 700, h: 700 } }).map((x) => x.type), ["enlarged"]);
  assert.deepStrictEqual(M.measureImage({ kind: "img", fit: "cover", natural: { w: 1400, h: 800 }, box: { w: 700, h: 400 } }), []);
  assert.deepStrictEqual(M.measureImage({ kind: "background", fit: "cover", natural: { w: 300, h: 200 }, box: { w: 1440, h: 600 } }).map((x) => x.type), ["enlarged"]);
});
t("videos: no source = broken (Must), autoplay at the top without a poster, stretched", async () => {
  assert.deepStrictEqual(M.measureVideo({ error: 4, network: 3, ready: 0, box: { w: 100, h: 100 } }).map((x) => [x.type, x.level]), [["video-broken", 1]]);
  assert.deepStrictEqual(M.measureVideo({ autoplay: true, top: true, poster: "", ready: 4, box: { w: 1440, h: 600 }, natural: { w: 1920, h: 800 }, fit: "cover" }).map((x) => x.type), ["video-no-poster"]);
  assert.deepStrictEqual(M.measureVideo({ autoplay: true, top: true, poster: "p.jpg", ready: 4, box: { w: 1440, h: 400 }, natural: { w: 1920, h: 1080 }, fit: "fill" }).map((x) => x.type), ["video-stretched"]);
});
t("YouTube and Vimeo links become oEmbed checks", async () => {
  assert.ok(/youtube\.com\/oembed.*watch%3Fv%3DdQw4w9WgXcQ/.test(M.oembedUrl("https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0")));
  assert.ok(/youtube\.com\/oembed.*abcDEF12345/.test(M.oembedUrl("https://youtu.be/abcDEF12345")));
  assert.ok(/vimeo\.com\/api\/oembed.*76979871/.test(M.oembedUrl("https://player.vimeo.com/video/76979871")));
});

let result, sentPrompts = [];
// The stand-in AI: says the main picture is a laser device (wrong for Botox),
// that the square picture carries a watermark, and that the on-screen crops are cut.
const fakeAi = async (parts) => {
  const text = parts[0].text;
  sentPrompts.push(text);
  const n = (text.match(/PICTURE \d+:/g) || []).length;
  // The square test picture is told apart by its pixels (600 x 600): the per-picture
  // look gets no alt text, so the stand-in cannot read it there.
  const sizes = await Promise.all(parts.slice(1).map((p) => sharp(Buffer.from(p.inlineData.data, "base64")).metadata().then((m) => `${m.width}x${m.height}`).catch(() => "")));
  return JSON.stringify({ results: Array.from({ length: n }, (_, i) => {
    const block = text.split(/PICTURE \d+:/)[i + 1] || "";
    const hero = /SERVICE PAGE MAIN PICTURE/.test(block), onScreen = /ON SCREEN/.test(block), square = sizes[i] === "600x600";
    return { n: i + 1, shows: hero ? "a laser handpiece on a cheek" : square ? "a square test picture with a stock watermark" : "a test picture",
      watermark: square && !onScreen, otherBusiness: "", blurry: false, crop: onScreen ? "cut" : "", matches: hero ? "no" : "", reason: hero ? "a laser device, no needle or syringe" : "" };
  }) });
};
t("runs the site on a computer and a phone, measures, then asks the AI once per picture and page", async () => {
  result = await M.runMedia({ pages: [{ url: BASE + "/botox-in-raleigh/", label: "Botox in Raleigh", kind: "service" }], ai: fakeAi, parseJson: JSON.parse, client: "Beauty Co", concurrency: 1 });
  assert.strictEqual(result.pagesChecked, 1, JSON.stringify(result.unread));
  assert.ok(result.findings.some((f) => f.type === "stretched" && /square/.test(f.src)), JSON.stringify(result.findings.map((f) => [f.type, f.src])));
  assert.ok(result.findings.some((f) => f.type === "enlarged" && /small/.test(f.src)));
  assert.ok(result.findings.some((f) => f.type === "enlarged" && /banner/.test(f.src) && f.at[0].label === "Header"), "the shared banner is listed once, by its template (named, no id)");
});
t("the prompt: the service page's OWN main picture carries the Botox rules; the shared banner does not", async () => {
  const all = sentPrompts.join("\n");
  assert.ok(/SERVICE PAGE MAIN PICTURE for the service "Botox"/.test(all));
  assert.ok(/Neurotoxin|NEUROMODULATORS|syringe/i.test(all), "the reference rules are sent with it");
  assert.ok(/GENERAL WRONG-IMAGE RULES/.test(all));
  const hero = result.judged.find((q) => q.hero);
  assert.ok(hero && /hero\.jpg/.test(hero.src), JSON.stringify(result.judged.map((q) => [q.src, q.hero])));
});
t("items: wrong service picture and watermark are Must fix, crop and stretch Should fix - each with the picture and what it shows", async () => {
  const S = require("./server.js");
  const items = S.mediaItems(result);
  const wrong = items.find((i) => i.area === "wrong-picture");
  assert.ok(wrong && wrong.level === 1 && /a laser handpiece on a cheek/.test(wrong.detail) && wrong.buf, JSON.stringify(wrong && { ...wrong, buf: !!wrong.buf }));
  assert.ok(items.some((i) => i.area === "watermark" && i.level === 1 && /square/.test(i.src) && i.name === "Watermark on a picture"));
  assert.ok(items.some((i) => i.area === "crop" && i.level === 2 && i.buf));
  assert.ok(items.some((i) => i.area === "stretched" && i.level === 2));
  const job = { draftId: "qa-media-test", payload: { liveUrl: BASE }, mediaCheck: { ...result, items } };
  const r = S.mediaItemReport(job, S.ONBOARDING_QA_CHECKLIST.find((x) => x.key === "images"), S.mediaVerdict(job.mediaCheck));
  assert.ok(r.text.indexOf("MUST FIX") > 0 && /Shows: a laser handpiece on a cheek/.test(r.text), r.text);
  assert.ok((r.html.match(/<img src="data:image\/jpeg;base64,/g) || []).length >= 3, "pictures inline");
});
t("btyco false alarms (2026-10-07): a 100 px thumbnail is not blurry, a close-up is not cut off; a template's item names a page", async () => {
  const S = require("./server.js");
  const tpl = { label: "Product template 1359", siteWide: true, example: { label: "HYACYN Mist", url: "https://x/product/hyacyn/" } };
  const items = S.mediaItems({ findings: [], counts: {}, judged: [
    { src: "https://x/thumb-100x100.webp", natural: { w: 100, h: 100 }, where: tpl, places: [tpl], verdict: { shows: "a small bottle", blurry: true } },
    { src: "https://x/approach.webp", natural: { w: 1200, h: 800 }, where: { label: "Home", url: "https://x/" }, verdict: { shows: "a close-up of lips", closeUp: true },
      crops: [{ dev: "phone", v: { crop: "cut", shows: "part of a face" }, buf: Buffer.from("x") }] },
    { src: "https://x/soft.webp", natural: { w: 1200, h: 800 }, where: tpl, places: [tpl], verdict: { shows: "a soft photo", blurry: true } },
  ] });
  assert.ok(!items.some((i) => i.area === "blurry" && /thumb/.test(i.src)), "thumbnail");
  assert.ok(!items.some((i) => i.area === "crop"), "close-up");
  const soft = items.find((i) => i.area === "blurry");
  assert.ok(soft, JSON.stringify(items.map((i) => i.name)));
  const job = { draftId: "t", payload: { liveUrl: "https://x" }, mediaCheck: { items, counts: {}, unread: [] } };
  const r = S.mediaItemReport(job, S.ONBOARDING_QA_CHECKLIST.find((x) => x.key === "images"), "Needs attention");
  assert.ok(r.text.includes("Product template 1359 (every page it is on), e.g. HYACYN Mist - https://x/product/hyacyn/"), r.text);
  assert.ok(/award seal/i.test(M.visionPrompt("C", [{ n: 1, page: "p" }])), "award seals are not watermarks");
});
t("body area decided in code: a facial picture on a Body treatment page is wrong even if the AI says yes", async () => {
  assert.ok(/body treatment/.test(M.areaMismatch("HydraFacial® Body Treatment", "face")));
  assert.strictEqual(M.areaMismatch("HydraFacial® Body Treatment", "back"), null);
  assert.strictEqual(M.areaMismatch("BOTOX® in Raleigh, NC", "face"), null);
  const S = require("./server.js");
  const items = S.mediaItems({ findings: [], counts: {}, judged: [{ src: "h.jpg", hero: true, service: "HydraFacial® Body Treatment", where: { label: "HydraFacial Body", url: "u" }, thumb: Buffer.from("x"),
    verdict: { shows: "a HydraFacial wand on the face", matches: "yes", area: "face", reason: "wand on the face" } }] });
  const w = items.find((i) => i.area === "wrong-picture");
  assert.ok(w && w.level === 1 && /body treatment/.test(w.detail), JSON.stringify(items.map((i) => [i.level, i.name, i.detail])));
});
t("a 'not this service' the second look disagrees with is Needs verification, not Must fix", async () => {
  const S = require("./server.js");
  const base = { src: "b.jpg", hero: true, service: "BOTOX®", where: { label: "Botox", url: "u" }, thumb: Buffer.from("x") };
  const items = S.mediaItems({ findings: [], counts: {}, judged: [{ ...base, verdict: { shows: "a syringe in the forehead and a numbing tool", matches: "no", area: "face", reason: "a massage tool", second: "yes", secondReason: "a syringe injecting the forehead" } }] });
  const w = items.find((i) => i.area === "wrong-picture");
  assert.ok(w && w.level === 3 && /disagree/.test(w.name) && /^Shows: /.test(w.detail), JSON.stringify(items.map((i) => [i.level, i.name])));
  const both = S.mediaItems({ findings: [], counts: {}, judged: [{ ...base, verdict: { shows: "a laser", matches: "no", area: "face", reason: "a laser", second: "no" } }] });
  assert.ok(both.some((i) => i.area === "wrong-picture" && i.level === 1));
});
t("videos: the fast page load (no video download) never calls a video broken", async () => {
  assert.deepStrictEqual(M.measureVideo({ error: 4, network: 3, ready: 0, box: { w: 100, h: 100 } }, { mediaBlocked: true }), []);
});
t("a picture the AI gave no answer for is never passed - it is listed for a person", async () => {
  const S = require("./server.js");
  const items = S.mediaItems({ findings: [], judged: [{ src: "x.jpg", where: { label: "Home", url: "u" }, verdict: { failed: true } }], counts: {} });
  assert.ok(items.some((i) => i.level === 3 && /could not be looked at/.test(i.name)));
});

(async () => {
  if (!INS.available()) { console.log("  skip: no browser"); console.log("\n0 passed, 0 failed"); process.exit(0); }
  const img = (w, h, c) => sharp({ create: { width: w, height: h, channels: 3, background: c } }).jpeg().toBuffer();
  FILES["/img/hero.jpg"] = await img(1400, 800, "#a33");
  FILES["/img/square.jpg"] = await img(600, 600, "#3a3");
  FILES["/img/small.jpg"] = await img(200, 200, "#33a");
  FILES["/img/banner.jpg"] = await img(300, 100, "#999");
  server = http.createServer((req, res) => {
    const u = req.url.split("?")[0];
    if (FILES[u]) { res.writeHead(200, { "content-type": "image/jpeg" }); return res.end(FILES[u]); }
    const body = PAGES[u];
    res.writeHead(body ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    res.end(body || "<h1>Not found</h1>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${e.message.slice(0, 900)}`); fail++; }
  }
  await INS.closeBrowser();
  server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
