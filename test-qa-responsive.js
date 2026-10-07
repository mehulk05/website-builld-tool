// Onboarding QA - Responsive: measured in a real browser on small local pages,
// one per case met on btyco.gogroth.com (2026-10-06): a moving ticker, a title
// cut with "...", footer links that wrap, slider dots packed together.
process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";

const assert = require("assert");
const http = require("http");
const INS = require("./lib/browser/inspector.js");
const R = require("./lib/qa/responsive.js");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

const HEAD = `<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font:16px/1.4 Arial,sans-serif}
  .wrap{padding:0 16px}.tall{height:2400px}
  @media (max-width:767px){.desk-only{display:none}}</style>`;
const HEADER = (sticky) => `<header data-elementor-type="header" data-elementor-id="47" class="elementor-location-header" style="${sticky ? "position:sticky;top:0;" : ""}background:#222;color:#fff;height:60px;z-index:5">
  <nav class="menu" style="display:flex;gap:20px"><a href="/about/">About</a><a href="/services/">Services</a><a href="/contact/">Contact</a><a href="tel:+19842220026">Call</a></nav>
  <a class="elementor-menu-toggle" href="#" role="button" aria-label="Menu" style="display:none;width:40px;height:40px"
     onclick="event.preventDefault();document.getElementById('m').style.display='block'">=</a>
  <div id="m" class="elementor-nav-menu--dropdown" style="display:none"><a href="/about/">About</a><a href="/services/">Services</a><a href="tel:+19842220026">Call</a></div>
  <style>@media (max-width:767px){.menu{display:none!important}.elementor-menu-toggle{display:block!important}}</style></header>`;
const page = (body, opts = {}) => `<!doctype html><html><head><title>T</title>${HEAD}</head><body>${HEADER(opts.sticky)}<main class="wrap">${body}</main><div class="tall"></div></body></html>`;

const PAGES = {
  // A script that sizes a box once, on load (like btyco's header menu): wide on a
  // computer, and still wide after the window is resized to a phone - but a phone
  // that loads the page gets a narrow box.
  "/stale/": page(`<div id="st" data-id="st1" style="height:30px;background:#eee">set on load</div>
    <script>document.getElementById("st").style.width = (innerWidth > 1000 ? 900 : 200) + "px";</script>`, { sticky: true }),
  "/wide/": page(`<div data-id="w1" data-widget_type="image.default" style="width:500px;height:40px;background:#ccc">wide box</div>`, { sticky: true }),
  "/ticker/": page(`<div style="overflow:hidden;width:100%"><div data-id="t1" style="white-space:nowrap;width:3000px;animation:slide 20s linear infinite">MEDICAL CLINIC IN RALEIGH • MEDICAL CLINIC IN RALEIGH • MEDICAL CLINIC IN RALEIGH • MEDICAL CLINIC</div></div>
    <style>@keyframes slide{to{transform:translateX(-50%)}}html,body{overflow-x:hidden}</style>`, { sticky: true }),
  "/ellipsis/": page(`<div style="display:flex;width:300px"><span data-id="p1" style="display:block;width:150px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">SCULPTRA INJECTIONS: REVITALIZING YOUR LOOK</span>
    <span data-id="p2" style="display:block;width:150px">CELEBRATE BOTOX DAY</span></div>
    <p style="width:200px">@ 2026 Beautycoraleigh. All Rights Reserved. <a href="/privacy/">Privacy Policy</a> | <a href="/terms/">Terms &amp; Conditions</a></p>`, { sticky: true }),
  "/overlap/": page(`<div style="position:relative;height:80px"><h2 data-id="h1" style="position:absolute;top:0;margin:0">Book An Appointment Today</h2>
    <p data-id="h2" style="position:absolute;top:6px;margin:0">Ready to take the next step with us</p></div>
    <p data-id="s1" style="font-size:10px">tiny print that nobody can read</p>
    <div data-id="dots" data-widget_type="nested-carousel.default"><span role="button" aria-label="Go to slide 1" style="display:inline-block;width:14px;height:14px"></span><span role="button" aria-label="Go to slide 2" style="display:inline-block;width:14px;height:14px"></span><span role="button" aria-label="Go to slide 3" style="display:inline-block;width:14px;height:14px"></span></div>
    <ul style="list-style:none;padding:0"><li style="margin:6px 0"><a href="/a/" style="display:inline-block;height:20px">ABOUT US</a></li><li style="margin:6px 0"><a href="/b/" style="display:inline-block;height:20px">BLOGS</a></li></ul>
    <h3 class="desk-only">Only on computers</h3>`),
  // Words past their widget's edge (btyco, checked by eye 2026-10-07): left-aligned
  // into empty space looks fine; centred text sits off-centre; words reaching the
  // right-most 66 px go under the floating buttons.
  "/spill/": page(`<div data-id="sp1" data-widget_type="heading.default" style="width:120px;margin:10px 0"><h2 style="margin:0;font-size:20px">FOUNDER/OWNERSHIPS</h2></div>
    <div data-id="sp2" data-widget_type="heading.default" style="width:120px;margin:10px auto"><h2 style="margin:0;font-size:20px;text-align:center">MICRONEEDLINGS</h2></div>
    <div data-id="sp3" data-widget_type="text-editor.default" style="width:110px;margin:10px 0 10px 200px"><p style="margin:0">https://example.com/privacy</p></div>`, { sticky: true }),
  // A word wider than the phone: the page scrolls sideways, and the report says which word.
  "/words/": page(`<div data-id="wd1" data-widget_type="flip-box.default" style="width:300px"><h3 style="margin:0;font-size:44px;text-align:center">MICRONEEDLING</h3></div>`, { sticky: true }),
};
let server, BASE;

t("widths: the five sizes (phones 380, 440; tablet 768; laptop 1320; desktop 1440), each with the layout the site serves", async () => {
  const w = R.widthsFor({ mobile: 767, tablet: 1320 });
  assert.deepStrictEqual(w.map((x) => x.w), [1440, 1320, 768, 440, 380]);
  assert.deepStrictEqual(w.map((x) => x.device), ["desktop", "tablet", "tablet", "phone", "phone"], "btyco: the 1320 laptop gets the tablet layout");
  assert.strictEqual(R.widthsFor({ mobile: 767, tablet: 1024 }).find((x) => x.w === 1320).device, "desktop");
});

let result;
t("runs every page at every width in a real browser", async () => {
  result = await R.runResponsive({ pages: Object.keys(PAGES).map((p) => ({ url: BASE + p, label: p, kind: "page" })), concurrency: 2, shots: 10 });
  assert.strictEqual(result.pagesChecked, 7, JSON.stringify(result.unread));
  assert.strictEqual(result.widths.length, 5);
});
const has = (type, re) => (result.findings || []).filter((f) => f.type === type && re.test(`${f.where.label} ${f.el && f.el.id} ${f.el && f.el.text}`));
t("a box wider than a phone: page scrolls sideways, the box is named, a screenshot is kept", async () => {
  const f = has("sidescroll", /\/wide\/ w1/);
  assert.ok(f.length && f.every((x) => x.device === "phone"), JSON.stringify(result.findings.map((x) => [x.type, x.device, x.where.label, x.el && x.el.id])));
  assert.ok(f[0].widths.includes(380) && f[0].widths.includes(440) && !f[0].widths.includes(768));
  assert.ok(f[0].shot && result.shots.some((s) => s.id === f[0].shot && s.buf.length > 1000));
});
t("seen only after resizing (a box sized once, on load): dropped by the fresh-load check", async () => {
  assert.strictEqual(has("sidescroll", /\/stale\//).length, 0, JSON.stringify(has("sidescroll", /./).map((f) => f.where.label)));
  assert.ok(result.confirmed.before > result.confirmed.after, JSON.stringify(result.confirmed));
});
t("a moving ticker is not 'cut off'", async () => {
  assert.strictEqual(has("cut", /\/ticker\//).length, 0, JSON.stringify(has("cut", /./)));
});
t("a title cut with ... and links that wrap are not 'overlapping'", async () => {
  assert.strictEqual(has("overlap", /\/ellipsis\//).length, 0, JSON.stringify(has("overlap", /./).map((f) => [f.el.text, f.other.text])));
});
t("words past their box: only when a visitor can see it - off-centre, or under the floating buttons", async () => {
  const at = (id) => has("cut", new RegExp(`/spill/ ${id}`)).filter((f) => f.device === "phone");
  assert.strictEqual(at("sp1").length, 0, "left-aligned words spilling into empty space: " + JSON.stringify(at("sp1")));
  assert.ok(at("sp2").some((f) => f.how === "off-centre"), JSON.stringify(has("cut", /\/spill\//)));
  assert.ok(at("sp3").some((f) => f.how === "floating buttons"), JSON.stringify(has("cut", /\/spill\//)));
});
t("a word wider than the phone: sideways item names the word, and no second 'cut' item for it", async () => {
  const f = has("sidescroll", /\/words\//);
  assert.ok(f.length && /MICRONEEDLING/.test(f[0].words || ""), JSON.stringify(f));
  process.env.TED_SUBTASK_POLL_MS = "0";
  const items = require("./server.js").responsiveItems(result).filter((i) => i.at.some((p) => /\/words\//.test(p.url || "")));
  assert.ok(items.some((i) => i.area === "sidescroll" && /Text runs past the screen edge on phones \("MICRONEEDLING"\)/.test(i.name)), JSON.stringify(items.map((i) => i.name)));
  assert.ok(!items.some((i) => i.area === "cut" && /phones 380/.test(i.seenAt)), JSON.stringify(items.map((i) => [i.name, i.seenAt])));
});
t("words placed on top of other words are found", async () => {
  const f = has("overlap", /\/overlap\//);
  assert.ok(f.length >= 1);
  assert.ok(/Book An Appointment|Ready to take/.test(f[0].el.text + f[0].other.text));
});
t("phone: 10 px text, and slider dots packed together; spaced footer links pass", async () => {
  assert.ok(has("smalltext", /tiny print/).length === 1);
  const dots = has("smalltarget", /\/overlap\/ dots/);
  assert.strictEqual(dots.length, 1, "three dots of one slider are one item");
  assert.strictEqual(has("smalltarget", /ABOUT US|BLOGS/).length, 0, "20 px links with room around them pass (WCAG 2.5.8 spacing)");
});
t("a heading hidden on phones is listed for a person", async () => {
  const g = result.headingGaps.find((x) => /\/overlap\//.test(x.url));
  assert.ok(g && g.headings.includes("Only on computers"));
});
// /ticker/ sets overflow-x:hidden on <body>, which really does stop a sticky header
// from sticking in a browser - a common way sites lose it.
t("sticky header: pages whose header scrolls away are counted (incl. body overflow-x:hidden)", async () => {
  const s = result.sticky.find((x) => x.header === "47");
  assert.ok(s, JSON.stringify(result.sticky));
  assert.deepStrictEqual(s.desktop.map((p) => p.label).sort(), ["/overlap/", "/ticker/"]);
  assert.deepStrictEqual(s.phone.map((p) => p.label).sort(), ["/overlap/", "/ticker/"]);
});
t("phone menu: the button opens it; a link only the computer menu has is missing", async () => {
  const m = result.menus.find((x) => x.header === "47");
  assert.ok(m && m.button && m.opens, JSON.stringify(m && { button: m.button, opens: m.opens, err: m.error }));
  assert.deepStrictEqual(m.missing.map((l) => l.text), ["Contact"]);
});
t("report: Must fix for sideways scroll, items name their screenshots, header items once", async () => {
  process.env.TED_SUBTASK_POLL_MS = "0";
  const S = require("./server.js");
  const items = S.responsiveItems(result);
  const side = items.find((i) => i.area === "sidescroll");
  assert.ok(side && side.level === 1 && /Screenshot|R\d/.test(side.shot || ""), JSON.stringify(side));
  assert.ok(items.some((i) => i.area === "menu" && i.level === 2 && /Contact/.test(i.name)));
  const job = { draftId: "qa-resp-test", payload: { liveUrl: BASE }, responsiveCheck: { ...result, items, counts: { page: 4 } } };
  const r = S.responsiveItemReport(job, S.ONBOARDING_QA_CHECKLIST.find((x) => x.key === "responsive"), S.responsiveVerdict(job.responsiveCheck));
  assert.ok(r.text.indexOf("MUST FIX BEFORE LAUNCH") > 0 && r.text.indexOf("SHOULD FIX") > r.text.indexOf("MUST FIX"), r.text);
  assert.ok(/Seen at: phones 380, 440 px/.test(r.text), r.text);
  // The screenshot sits in the comment, under its item, as a picture.
  assert.ok(r.html.includes('<img src="data:image/jpeg;base64,') && !/Screenshot: R\d+<br>/.test(r.html), "screenshots inline");
  assert.ok(/^Responsive - .*: Needs attention/.test(r.text));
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
