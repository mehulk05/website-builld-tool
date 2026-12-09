// Readability of shipped pages (lib/qa/readability.js) and the page background through the Elementor
// conversion: infratest's /request-an-appointment/ (2026-10-13) went native without its dark body
// background and its light h1 read 1.1:1 on white.
const assert = require("assert");
const RD = require("./lib/qa/readability");

let pass = 0, fail = 0;
const pending = [];
const t = (name, fn) => pending.push((async () => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
})());

// The shape of the page Claude built for infratest (migration 3).
const SOURCE = `<!doctype html><html><head><style>
:root{--bg:#0B1114;--ink:#E8F1F2;--accent:var(--teal, #14b8a6)}
*{box-sizing:border-box}body{margin:0;color:var(--ink);background:var(--bg)}
@media print{body{background:#fff}}
h1{color:var(--ink)}</style></head><body><main><h1>Request an appointment</h1>
<p>Tell us a little about what you are looking for and we will call you back within a day.</p></main></body></html>`;

t("contrast: WCAG ratios", () => {
  assert.strictEqual(RD.contrast("#000", "#fff"), 21);
  assert.strictEqual(RD.contrast("#fff", "#fff"), 1);
  assert.ok(RD.contrast("#E8F1F2", "#ffffff") < 1.2, "the measured 1.1:1");
  assert.ok(RD.contrast("#E8F1F2", "#0B1114") > 16, "the sibling page's 16.6:1");
  assert.strictEqual(RD.contrast("nonsense", "#fff"), null);
});

t("pageBackground: body background through :root variables; @media ignored", () => {
  assert.strictEqual(RD.pageBackground(SOURCE), "#0b1114");
  assert.strictEqual(RD.pageBackground("<style>body{color:red}</style>"), null);
  assert.strictEqual(RD.pageBackground("<style>html,body{background-color:rgb(250, 245, 240)}</style>"), "#faf5f0");
  assert.strictEqual(RD.pageBackground("<style>:root{--b:#123}body{background:var(--missing, var(--b)) url(x.png)}</style>"), "#112233");
  assert.strictEqual(RD.pageBackground("<style>.hero body{background:#000}</style>"), null, "a body inside something is not the page");
});

t("docKeepsBackground: page Style settings or a body rule in custom CSS; nothing = dropped", () => {
  const bg = RD.pageBackground(SOURCE);
  assert.strictEqual(RD.docKeepsBackground({ document_settings: { custom_css: ".elementor-element-c1{color:#E8F1F2}" } }, bg), false, "the infratest document");
  assert.strictEqual(RD.docKeepsBackground({ document_settings: { background_background: "classic", background_color: "#0B1114" } }, bg), true);
  assert.strictEqual(RD.docKeepsBackground({ document_settings: { custom_css: "body{background:#0b1114}" } }, bg), true);
  assert.strictEqual(RD.docKeepsBackground({ document_settings: { custom_css: "body{background:#ffffff}" } }, bg), false, "a different colour is not the page's");
  assert.strictEqual(RD.docKeepsBackground({}, null), true, "a source without a page background asks for nothing");
});

// Since Dec 2026 the source's background is set by the tool (one right answer, no Claude round), so a document
// without it ships with it rather than failing the gate.
t("Elementor agent: a document without the source's page background gets it set", async () => {
  const fs = require("fs"), path = require("path");
  const { convertPage } = require("./lib/gitops/elementor-agent");
  const docWith = (ds) => ({ schema_version: 1, elementor_version: "3", document_settings: ds, elements: [{ id: "c000001", elType: "container", settings: {}, elements: [
    { id: "w000001", elType: "widget", widgetType: "heading", settings: { title: "Request an appointment", typography_text_transform: "none", typography_font_family: "Inter" }, elements: [] }] }] });
  const run = (ds) => convertPage({ slug: "request-an-appointment", html: SOURCE, call: async (parts) => {
    const work = parts[0].text.match(/Working folder: (.+)/)[1].trim();
    fs.writeFileSync(path.join(work, "out", "elementor.json"), JSON.stringify(docWith(ds)));
    return "done";
  } });
  const set = await run({ custom_css: "" });
  assert.ok(set.doc, set.reason);
  assert.strictEqual(String(set.doc.document_settings.background_color).toLowerCase(), "#0b1114");
  const kept = await run({ background_background: "classic", background_color: "#0B1114", custom_css: "body{background:#0B1114}" });
  assert.ok(kept.doc, kept.reason);
});

t("judge: light h1 on white fails, the dark page passes, text over a picture is not judged", () => {
  const bad = RD.judge({ h1: { fg: "#e8f1f2", bg: "#ffffff" }, body: { fg: "#e8f1f2", bg: "#ffffff" } });
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(bad.problems.length, 2);
  assert.ok(bad.h1.ratio < 1.2);
  assert.strictEqual(RD.judge({ h1: { fg: "#e8f1f2", bg: "#0b1114" }, body: null }).ok, true);
  assert.strictEqual(RD.judge({ h1: { overImage: true, text: "Hero" }, body: { fg: "#333333", bg: "#ffffff" } }).ok, true);
});

t("shipUntilReadable: an unreadable native page ships again as html and is checked again", async () => {
  const pages = [{ slug: "new-patients", url: "u1" }, { slug: "request-an-appointment", url: "u2" }, { slug: "about", url: "u3" }];
  let shippedHtml = new Set();
  const checks = [];
  const out = await RD.shipUntilReadable({
    pages,
    isNative: (s) => s !== "new-patients",
    check: async (list) => { checks.push(list.map((p) => p.slug)); return list.map((p) => (p.slug === "request-an-appointment" && !shippedHtml.has(p.slug)
      ? { slug: p.slug, ok: false, problems: ["h1 #e8f1f2 on #ffffff is 1.1:1"] } : { slug: p.slug, ok: true, problems: [] })); },
    reshipAsHtml: async (slugs) => { shippedHtml = new Set(slugs); },
  });
  assert.deepStrictEqual(out.reshipped, ["request-an-appointment"]);
  assert.deepStrictEqual(out.unreadable, []);
  assert.deepStrictEqual(checks, [["new-patients", "request-an-appointment", "about"], ["request-an-appointment"]]);
  assert.strictEqual(out.results.find((r) => r.slug === "request-an-appointment").reshipped, true);
});

t("shipUntilReadable: an html page that is unreadable is reported, not re-shipped; all readable = nothing done", async () => {
  let reshipCalls = 0;
  const out = await RD.shipUntilReadable({
    pages: [{ slug: "contact", url: "u" }], isNative: () => false,
    check: async () => [{ slug: "contact", ok: false, problems: ["body #777777 on #888888 is 1.2:1"] }],
    reshipAsHtml: async () => { reshipCalls++; },
  });
  assert.strictEqual(reshipCalls, 0);
  assert.deepStrictEqual(out.unreadable.map((r) => r.slug), ["contact"]);
  const fine = await RD.shipUntilReadable({ pages: [{ slug: "a", url: "u" }], isNative: () => true,
    check: async () => [{ slug: "a", ok: true, problems: [] }], reshipAsHtml: async () => { reshipCalls++; } });
  assert.deepStrictEqual(fine.reshipped, []);
  assert.strictEqual(reshipCalls, 0);
});

t("checkPages: a page that does not open is unchecked, never judged unreadable", async () => {
  const r = await RD.checkPages([{ slug: "x", url: "https://example.test/x/" }], { openPage: async () => { throw new Error("net::ERR_NAME_NOT_RESOLVED\nmore"); } });
  assert.strictEqual(r[0].ok, true);
  assert.strictEqual(r[0].unchecked, true);
  assert.strictEqual(r[0].error, "net::ERR_NAME_NOT_RESOLVED");
});

t("readInPage in a real browser: the native page on white vs the html page on its dark body", async () => {
  if (!require("./lib/browser/inspector").available()) { console.log("       (no playwright browser â€” skipped)"); return; }
  const { chromium } = require("playwright");
  const b = await chromium.launch();
  try {
    const page = await b.newPage();
    const read = async (html) => { await page.setContent(html); return RD.judge(await page.evaluate(RD.readInPage)); };
    const body = '<main><h1>Request an appointment</h1><p>Tell us a little about what you are looking for and we will call you back.</p></main>';
    const native = await read(`<style>h1,p{color:#E8F1F2}</style>${body}`);
    assert.strictEqual(native.ok, false);
    assert.ok(native.h1.ratio < 1.2, JSON.stringify(native.h1));
    const html = await read(`<style>body{background:#0B1114}h1,p{color:#E8F1F2}</style>${body}`);
    assert.strictEqual(html.ok, true);
    assert.ok(html.h1.ratio > 16, JSON.stringify(html.h1));
    const veil = await read(`<style>main{background:rgba(11,17,20,.5)}h1,p{color:#E8F1F2}</style>${body}`);
    assert.strictEqual(veil.h1.bg, "#85888a", "a half-transparent layer is composited over white");
    const hero = await read(`<style>main{background-image:linear-gradient(#000,#000)}h1,p{color:#fff}</style>${body}`);
    assert.strictEqual(hero.h1.overImage, true);
  } finally { await b.close(); }
});

Promise.all(pending).then(() => {
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
