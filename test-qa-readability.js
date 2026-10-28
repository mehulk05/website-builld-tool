// Onboarding QA - Readability & Visibility: measured in a real browser on small
// local pages, one per case in the user's list (2026-10-13): light text on a light
// background, text over a bright picture, a picture hidden by an overlay or by a
// box, text too small to read, text on a background video, text over a face.
process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";

const assert = require("assert");
const http = require("http");
const INS = require("./lib/browser/inspector.js");
const R = require("./lib/qa/readability-visibility.js");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

// A picture of one colour (or two halves), as a data: URL the browser draws.
const svg = (w, h, body) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`)}`;
const PLAIN = (fill, w = 800, h = 400) => svg(w, h, `<rect width="${w}" height="${h}" fill="${fill}"/>`);
const HALVES = svg(800, 400, `<rect width="400" height="400" fill="#000"/><rect x="400" width="400" height="400" fill="#fff"/>`);

const HEAD = `<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font:16px/1.5 Arial,sans-serif;background:#fff;color:#111}
  section{position:relative;margin:0 0 30px;padding:40px 20px;background-size:cover;background-position:center}
  h2{margin:0;font-size:32px}</style>`;
const page = (body) => `<!doctype html><html><head><title>T</title>${HEAD}</head><body>${body}<div style="height:600px"></div></body></html>`;

const PAGES = {
  // Light grey on white, white on a pale button, a pale large heading; dark text passes.
  "/plain/": page(`<div data-id="p1" data-widget_type="text-editor.default"><p style="color:#aaaaaa">Light grey words on a white page that nobody can read well.</p></div>
    <div data-id="p2" data-widget_type="button.default"><a href="#" style="display:inline-block;padding:10px 16px;background:#cccccc;color:#ffffff">BOOK NOW</a></div>
    <div data-id="p3" data-widget_type="heading.default"><h2 style="color:#999999">A pale large heading</h2></div>
    <div data-id="p4" data-widget_type="text-editor.default"><p style="color:#222222">Dark words that read well on white.</p></div>
    <div class="site-logo"><span style="color:#eeeeee">PALE LOGO TEXT</span></div>
    <span aria-hidden="true" style="color:#f4f4f4">decoration</span>`),
  // White text on a white picture; on a dark picture; half over black and half over white, with and without a shadow.
  "/photo/": page(`<section data-id="s1" style="background-image:url('${PLAIN("#fafafa")}')"><div data-id="ph1" data-widget_type="heading.default"><h2 style="color:#fff">White on a white photo</h2></div></section>
    <section data-id="s2" style="background-image:url('${PLAIN("#202020")}')"><div data-id="ph2" data-widget_type="heading.default"><h2 style="color:#fff">White on a dark photo</h2></div></section>
    <style>.half{position:relative;height:60px}.half p{position:absolute;left:300px;width:600px;margin:0;white-space:nowrap;overflow:hidden;color:#fff;font-size:18px}
      @media (max-width:1000px){.half{display:none}}</style>
    <section class="half" data-id="s3" style="background-image:url('${HALVES}');background-size:100% 100%"><div data-id="ph3" data-widget_type="text-editor.default"><p>White words mostly on the dark half that run on into the bright half of it</p></div></section>
    <section class="half" data-id="s4" style="background-image:url('${HALVES}');background-size:100% 100%"><div data-id="ph4" data-widget_type="text-editor.default"><p style="text-shadow:0 0 4px #000">Shadowed white words mostly on the dark half running on into the bright half</p></div></section>`),
  // A background picture under a 90% overlay; one under a 40% overlay is fine.
  "/overlay/": page(`<section data-id="o1" style="background-image:url('${PLAIN("#c08040")}');height:200px"><div class="elementor-background-overlay" style="position:absolute;inset:0;background:rgba(0,0,0,.92)"></div><h2 data-id="oh1" style="position:relative;color:#fff">Almost hidden picture</h2></section>
    <section data-id="o2" style="background-image:url('${PLAIN("#c08040")}');height:200px"><div class="elementor-background-overlay" style="position:absolute;inset:0;background:rgba(0,0,0,.4)"></div><h2 data-id="oh2" style="position:relative;color:#fff">Picture that shows</h2></section>`),
  // Pictures: covered by a solid box, shrunk to one pixel, faded out, never lazy-loaded; one fine.
  "/pictures/": page(`<div style="position:relative;width:400px;height:300px" data-id="c1"><img data-id="ci1" alt="covered" src="${PLAIN("#3a7", 400, 300)}" width="400" height="300"><div style="position:absolute;inset:0;background:#fff"></div></div>
    <div data-id="c2" style="width:400px"><img alt="shrunk" src="${PLAIN("#37a", 400, 300)}" style="width:400px;height:1px"></div>
    <div data-id="c3"><img alt="faded" src="${PLAIN("#a37", 400, 300)}" width="400" height="300" style="opacity:.1"></div>
    <div data-id="c4"><img alt="lazy" class="lazyload" data-src="/real.jpg" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="400" height="300"></div>
    <div data-id="c5"><img alt="fine" src="${PLAIN("#7a3", 400, 300)}" width="400" height="300"></div>`),
  // Small print: 10 px everywhere, and a 13 px paragraph people read.
  "/small/": page(`<p data-id="sm1" style="font-size:10px">Tiny print under the footer.</p>
    <div data-id="sm2" data-widget_type="text-editor.default"><p style="font-size:13px">A long paragraph of reading text that is set at thirteen pixels on every screen size.</p></div>
    <p data-id="sm3" style="font-size:13px">Short 13 px</p>`),
  // A floating button over dark-on-white text: the button is not the text's background.
  "/fixed/": page(`<p data-id="fx1" style="color:#222;font-size:20px;margin-top:820px">Dark words that the floating button sits on top of when the page opens here</p>
    <div style="position:fixed;left:0;right:0;top:800px;height:80px;background:#000;z-index:9"></div>`),
  // Text on a background video (which does not play during the check).
  "/video/": page(`<section data-id="v1" style="height:240px;background:#fff"><div class="elementor-background-video-container" style="position:absolute;inset:0"><video muted autoplay loop style="width:100%;height:100%"></video></div><h2 data-id="vh1" style="position:relative;color:#fff">Words on a video</h2></section>`),
  // The same picture with words on it, on two pages: the AI looks at it once.
  // A background picture that never arrives (vibe-aesthetics /cancellation-policy/, 2026-10-27):
  // the white heading is not compared with the empty white box.
  "/unloaded/": page(`<section data-id="u1" style="background-image:url('/missing-hero.jpg');height:200px"><h2 data-id="uh1" style="color:#fff">Heading on a missing picture</h2></section>`),
  "/face-a/": page(`<section data-id="f1" style="background-image:url('${PLAIN("#d9b38c")}');height:300px"><h2 data-id="fh1" style="color:#000">Look at this face</h2></section>`),
  "/face-b/": page(`<section data-id="f1" style="background-image:url('${PLAIN("#d9b38c")}');height:300px"><h2 data-id="fh1" style="color:#000">Look at this face</h2></section>`),
  // The false alarms of the first prodteam run (2026-10-22), each as it is built there.
  "/false-alarms/": page(`
    <div style="display:flex;gap:30px;padding:20px">
      <div style="width:90px;overflow:hidden;border:1px solid #d0a990;padding:10px 0"><div data-id="fa1" data-widget_type="call-to-action.default"><a href="#" style="display:inline-block;width:160px;padding:14px 0;border-radius:30px;background:#d0a990;color:#fff;text-align:center;white-space:nowrap;font-weight:700">SHOP NOW TODAY</a></div></div>
    </div>
    <a href="tel:1" aria-label="Call Now Button" id="callnowbutton" style="display:inline-block;width:160px;height:40px;background:#d0a990 url('${PLAIN("#d0a990", 20, 20)}') center no-repeat"><span data-id="fa2" style="color:#d0a990">Call Now Button</span></a>
    <div data-id="fa3" data-widget_type="woocommerce-product-add-to-cart.default"><button type="submit" class="single_add_to_cart_button button alt disabled wc-variation-selection-needed" style="padding:10px 16px;border:0;background:#e7d3c7;color:#f1e6de">Add to cart</button></div>
    <div data-id="fa5" data-widget_type="text-editor.default"><p style="color:#ffffff;background:#ffffff">White words on white that nobody labelled</p></div>
    <div style="position:relative;width:400px;height:300px"><img data-id="fi1" class="wp-post-image" alt="product" src="${PLAIN("#3a7", 400, 300)}" width="400" height="300"><img class="zoomImg" alt="" src="${PLAIN("#3a7", 800, 600)}" style="position:absolute;top:0;left:0;width:400px;height:300px;opacity:0"></div>`),
};
let server, BASE;
const pg = (p) => ({ url: BASE + p, label: p.replace(/\//g, "") || "home", kind: "page" });
const find = (r, pred) => r.findings.filter(pred);

t("contrast arithmetic: WCAG's own examples, and the colour that would pass", () => {
  assert.strictEqual(Math.round(R.contrast([0, 0, 0], [255, 255, 255]) * 10) / 10, 21);
  assert.strictEqual(Math.round(R.contrast([0x77, 0x77, 0x77], [255, 255, 255]) * 100) / 100, 4.48);
  const fix = R.fixColour([0xaa, 0xaa, 0xaa], [255, 255, 255], 4.5);
  const rgb = [1, 3, 5].map((i) => parseInt(fix.slice(i, i + 2), 16));
  assert.ok(R.contrast(rgb, [255, 255, 255]) >= 4.5 && R.contrast(rgb, [255, 255, 255]) < 6, fix);
  const light = R.fixColour([0x55, 0x55, 0x55], [0, 0, 0], 4.5);
  const lrgb = [1, 3, 5].map((i) => parseInt(light.slice(i, i + 2), 16));
  assert.ok(lrgb[0] > 0x55 && R.contrast(lrgb, [0, 0, 0]) >= 4.5, `on black it lightens: ${light}`);
});
t("verdicts: plain background on the colour most text sits on; a picture also on its worst part; a shadow leaves it to a person", () => {
  const base = { color: [255, 255, 255], alpha: 1, large: false, shadow: false, under: "" };
  assert.strictEqual(R.judgeText(base, { median: 21, worst: 21, spread: 0, bg: [0, 0, 0] }), null);
  assert.strictEqual(R.judgeText(base, { median: 1.5, worst: 1.5, spread: 0, bg: [240, 240, 240] }).level, 1);
  assert.strictEqual(R.judgeText({ ...base, large: true }, { median: 2.6, worst: 2.6, spread: 0, bg: [150, 150, 150] }).level, 2);
  const photo = { ...base, under: "photo" };
  assert.strictEqual(R.judgeText(photo, { median: 8, worst: 1.2, spread: 0.9, bg: [20, 20, 20] }).level, 2);
  assert.strictEqual(R.judgeText({ ...photo, shadow: true }, { median: 8, worst: 1.2, spread: 0.9, bg: [20, 20, 20] }).level, 3);
  assert.strictEqual(R.judgeText(photo, { median: 8, worst: 6, spread: 0.2, bg: [20, 20, 20] }), null);
  // vibe-aesthetics' "BOOK AN APPOINTMENT" over skin tones reads fine (user, 2026-10-27): 3.5:1, 2.6:1 at worst.
  assert.strictEqual(R.judgeText(photo, { median: 3.5, worst: 2.6, spread: 0.4, bg: [174, 126, 93] }), null);
  assert.strictEqual(R.judgeText(photo, { median: 2.6, worst: 2.2, spread: 0.4, bg: [174, 126, 93] }).level, 2, "most of it hard to read");
  // A gradient that is one flat colour behind the text is judged as plain.
  assert.strictEqual(R.judgeText({ ...base, color: [208, 169, 144], under: "gradient" }, { median: 2, worst: 2, spread: 0.01, bg: [250, 248, 245] }).sub, "plain");
});

let RES = null;
t("a real browser run over the sample pages", async () => {
  const calls = [];
  const ai = async (parts) => {
    calls.push(parts.length - 1);
    return JSON.stringify({ results: Array.from({ length: parts.length - 1 }, (_, i) => ({ n: i + 1, people: true, faceCovered: i === 0, headCut: true, what: i === 0 ? "The heading covers the woman's eyes" : "The woman's head is cut off at the top" })) });
  };
  // The face pages' picture is one Images & Videos already reported as cut off.
  RES = await R.runReadability({ pages: Object.keys(PAGES).map(pg), ai, concurrency: 2, shots: 40, croppedAlready: [PLAIN("#d9b38c")] });
  RES.aiCalls = calls;
  assert.strictEqual(RES.unread.length, 0, JSON.stringify(RES.unread));
  assert.strictEqual(RES.pagesChecked, Object.keys(PAGES).length);
});
t("light text on a light background is found, with the colours, the ratio and a colour that passes", () => {
  const grey = find(RES, (f) => f.type === "contrast" && f.el.id === "p1")[0];
  assert.ok(grey, JSON.stringify(RES.findings.map((f) => [f.type, f.sub, f.el.id])));
  // 2.3:1 is below the line but readable with effort: Should fix (Must is for near-invisible, under 2:1).
  assert.deepStrictEqual([grey.sub, grey.fgHex, grey.bgHex, grey.level, grey.need], ["plain", "#aaaaaa", "#ffffff", 2, 4.5]);
  assert.ok(grey.ratio > 2.2 && grey.ratio < 2.4, String(grey.ratio));
  assert.ok(find(RES, (f) => f.type === "contrast" && f.el.id === "p2").length, "white on a pale button");
  const big = find(RES, (f) => f.type === "contrast" && f.el.id === "p3")[0];
  assert.ok(big && big.need === 3 && big.level === 2, "a large heading needs 3:1");
  assert.ok(!find(RES, (f) => f.type === "contrast" && f.el.id === "p4").length, "dark text passes");
  assert.ok(!RES.findings.some((f) => /PALE LOGO|decoration/.test(f.el.text || "")), "logos and decoration are exempt");
  assert.deepStrictEqual(grey.devices.sort(), ["desktop", "phone"], "one item for both devices");
  assert.ok(grey.shot && RES.shots.some((s) => s.id === grey.shot && s.buf.length > 1000), "a screenshot of it");
});
t("text over a picture: unreadable on white, fine on dark, half over white is Should fix, with a shadow a person decides", () => {
  const by = (id) => find(RES, (f) => f.type === "contrast" && f.el.id === id)[0];
  // A one-colour picture is a plain background behind the text: listed by its colour pair.
  assert.ok(by("ph1") && by("ph1").sub === "plain" && by("ph1").level === 1 && by("ph1").ratio < 1.2, JSON.stringify(by("ph1")));
  assert.ok(!by("ph2"), "white on dark passes");
  assert.ok(by("ph3") && by("ph3").level === 2 && by("ph3").worst < 2, JSON.stringify(by("ph3")));
  assert.ok(by("ph4") && by("ph4").level === 3, "shadowed: Needs verification");
});
t("a picture under a 90% overlay is found; under 40% it is not", () => {
  const o = find(RES, (f) => f.type === "picture" && f.sub === "overlay");
  assert.deepStrictEqual(o.map((f) => f.el.id), ["o1"], JSON.stringify(o.map((f) => [f.el.id, f.overlay])));
  assert.ok(o[0].overlay >= 0.9);
});
t("pictures covered, shrunk, faded or never loaded are found; a normal one is not", () => {
  const subs = (id) => find(RES, (f) => f.type === "picture" && f.el.id === id).map((f) => f.sub);
  assert.deepStrictEqual(subs("ci1"), ["covered"], "the picture carries its own Elementor id");
  assert.deepStrictEqual(subs("c2"), ["collapsed"]);
  assert.deepStrictEqual(subs("c3"), ["faded"]);
  assert.deepStrictEqual(subs("c4"), ["lazy"]);
  assert.deepStrictEqual(subs("c5"), []);
});
t("small text: under 12 px on computers and tablets, 13 px reading text to verify, short 13 px left alone, phones not here", () => {
  const s1 = find(RES, (f) => f.type === "small" && f.el.id === "sm1")[0];
  assert.ok(s1 && s1.sub === "under12" && s1.level === 2 && s1.size === 10);
  assert.deepStrictEqual(s1.devices.sort(), ["desktop", "tablet"]);
  const s2 = find(RES, (f) => f.type === "small" && f.el.id === "sm2")[0];
  assert.ok(s2 && s2.sub === "body" && s2.level === 3);
  assert.ok(!find(RES, (f) => f.type === "small" && f.el.id === "sm3").length);
});
t("a floating box over the text is not taken for its background", () => {
  assert.ok(!find(RES, (f) => f.el.id === "fx1").length, JSON.stringify(find(RES, (f) => f.el.id === "fx1")));
});
t("prodteam's false alarms (2026-10-22): a button cut off by its card, a hidden label, a disabled button, an invisible zoom layer", () => {
  const of = (id) => find(RES, (f) => f.el.id === id);
  // Measured on the part of the button that shows: white on tan, 2.2:1, a plain colour pair - not "1:1 over a pattern".
  const cut = of("fa1");
  assert.ok(cut.length && cut.every((f) => f.type === "contrast" && f.sub === "plain" && f.level === 2 && f.ratio > 2 && f.ratio < 2.4), JSON.stringify(cut.map((f) => [f.sub, f.level, f.ratio, f.bgHex])));
  assert.deepStrictEqual(of("fa2"), [], "a label hidden on purpose in its own button's colour");
  assert.deepStrictEqual(of("fa3"), [], "a disabled button (WCAG exempts it)");
  assert.deepStrictEqual(of("fi1"), [], "an invisible zoom layer does not cover the picture");
  assert.deepStrictEqual(find(RES, (f) => f.type === "picture" && f.pages.some((p) => p.url.includes("false-alarms"))).map((f) => [f.sub, f.el.text]), [], "nor is it a faded picture");
  // Text in its own background's colour with no label on it is still invisible text.
  assert.ok(of("fa5").some((f) => f.type === "contrast" && f.level === 1), JSON.stringify(of("fa5")));
});
t("text on a background picture that never loaded is not judged, and the report says so", () => {
  assert.ok(!RES.findings.some((f) => f.el && f.el.id === "uh1"), JSON.stringify(RES.findings.filter((f) => f.el && f.el.id === "uh1")));
  assert.ok(RES.notLoaded.some((x) => /missing-hero.jpg/.test(x.src) && /unloaded/.test(x.page.url)), JSON.stringify(RES.notLoaded));
});
t("text on a background video is left for a person to check", () => {
  const v = find(RES, (f) => f.type === "video");
  assert.ok(v.length === 1 && v[0].level === 3, JSON.stringify(v));
});
t("the AI looks at each picture with words on it once per device, and a covered face becomes an item with its picture", () => {
  const faceCands = RES.aiLooked;
  assert.ok(faceCands >= 2, String(faceCands));
  const face = RES.faces.find((f) => f.kind === "face");
  assert.ok(face && face.shot && RES.shots.some((s) => s.id === face.shot));
  assert.ok(RES.faces.some((f) => f.kind === "head"), "a head cut off at the picture's edge is listed");
  assert.ok(!RES.faces.some((f) => f.kind === "head" && /face-/.test(f.url)), "not again when Images & Videos already listed that picture");
  assert.ok(!RES.faces.some((f) => /subject/.test(f.kind || "")), "'covers the main subject' is gone");
  const shared = RES.faces.concat([]).filter((f) => f.url.includes("face-"));
  assert.ok(shared.every((f) => f.pages.length === 2), "face-a and face-b share one look");
});
t("the report's items: levels, wording, action and the colour to use", () => {
  const items = R.itemsOf(RES);
  const grey = items.find((i) => i.area === "contrast" && /#aaaaaa on #ffffff/.test(i.name));
  assert.ok(grey && grey.level === 2 && /contrast 2\.\d:1 \(needs 4\.5:1\)/.test(grey.name), grey && grey.name);
  assert.match(grey.action, /^Change the text colour to #[0-9a-f]{6} - the nearest shade .* Global Colors/);
  assert.ok(items.some((i) => i.area === "picture" && /90% overlay|9\d% overlay/.test(i.name)));
  assert.ok(items.some((i) => i.area === "face" && i.level === 2 && /Text covers a person's face/.test(i.name) && i.element === "The heading covers the woman's eyes"));
  assert.ok(items.some((i) => i.area === "head" && /head is cut off at the edge of the picture/.test(i.name)));
  // Plain words, no Elementor ids (user, 2026-10-27).
  assert.ok(!items.some((i) => /Elementor element|widget/.test(i.element || "")), JSON.stringify(items.map((i) => i.element)));
  assert.match(grey.element, /^the "Light grey words on a white page that nobody can..." text$/);
  assert.ok(items.every((i, k) => !k || items[k - 1].level <= i.level), "sorted Must, Should, Verify");
  // The same two colours on several elements are one item listing them.
  const two = R.itemsOf({ findings: [
    { type: "contrast", sub: "plain", fgHex: "#ffffff", bgHex: "#d0a990", need: 4.5, ratio: 2, fix: "#3e3e3d", level: 2, devices: ["desktop"], el: { id: "b1", widget: "button", text: "BOOK NOW", tag: "a" }, where: { siteWide: false, key: "u1", label: "Home" }, pages: [{ label: "Home", url: "u1" }], shot: "V1" },
    { type: "contrast", sub: "plain", fgHex: "#ffffff", bgHex: "#d0a990", need: 4.5, ratio: 2.1, fix: "#3e3e3d", level: 2, devices: ["phone"], el: { id: "b2", widget: "button", text: "CALL US", tag: "a" }, where: { siteWide: true, key: "footer:9", label: "Footer" }, pages: [{ label: "Home", url: "u1" }, { label: "About", url: "u2" }] },
  ] });
  assert.strictEqual(two.length, 1);
  assert.match(two[0].name, /Text #ffffff on #d0a990 is hard to read: contrast 2:1 \(needs 4\.5:1\) - 2 elements/);
  assert.match(two[0].element, /"BOOK NOW".*"CALL US"/);
  assert.deepStrictEqual([two[0].seenAt, two[0].shot, two[0].at.length], ["computers and phones", "V1", 2]);
});

t("the TED comment: counts, Measured lines, the screenshots inline, and what passed", () => {
  const S = require("./server.js");
  const c = { ...RES, items: R.itemsOf(RES), counts: { page: Object.keys(PAGES).length }, coverage: [], visionModels: { "deepseek-v4.1-flash:cloud": 2 } };
  const item = S.ONBOARDING_QA_CHECKLIST.find((x) => x.key === "readability");
  const verdict = S.readabilityVerdict(c);
  const r = S.readabilityItemReport({ draftId: "onboarding-qa-1", startedAt: "2026-10-13T10:00:00Z", payload: { liveUrl: BASE }, readabilityCheck: c }, item, verdict);
  assert.ok(/^Readability & Visibility - .*: Needs attention/.test(r.text), r.text.slice(0, 120));
  assert.match(r.text, /MUST FIX BEFORE LAUNCH \(\d+\)/);
  assert.match(r.text, /Measured: Text #aaaaaa on background #ffffff - contrast 2\.\d:1; the minimum for normal text is 4\.5:1 \(WCAG 2\.2\)\./);
  assert.match(r.text, /AI \(deepseek-v4\.1-flash:cloud\) looked at \d+ pictures that have text on them/);
  assert.ok(r.html.includes('<img src="data:image/jpeg;base64,') && !/Screenshot: [VF]\d+<br>/.test(r.html), "screenshots inline");
});

(async () => {
  if (!INS.available()) { console.log("  skip: no browser (npx playwright install chromium)"); console.log("\n0 passed, 0 failed"); process.exit(0); }
  server = http.createServer((req, res) => {
    const body = PAGES[req.url.split("?")[0]];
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
