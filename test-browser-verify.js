// Site Inspector + change checker, in a real browser, against Elementor-like
// pages served locally: a before and an after for every kind of change, and the
// two real failures that started this (TED 86122 breadcrumb, TED 86124 em dash).
// Needs Playwright's Chromium (npx playwright install chromium); skips without it.
"use strict";
const assert = require("assert");
const http = require("http");
const I = require("./lib/browser/inspector");
const V = require("./lib/browser/verify");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); pass++; console.log("  ok   " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + "\n       " + String(e.message).split("\n").join("\n       ")); }
};

const W = (id, w, inner, extra = "") => `<div class="elementor-element elementor-widget elementor-widget-${w} ${extra}" data-id="${id}" data-element_type="widget" data-widget_type="${w}.default"><div class="elementor-widget-container">${inner}</div></div>`;
function page(o = {}) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>EvolveX</title><style>
@media(max-width:767px){.elementor-hidden-mobile{display:none}}
@media(min-width:768px) and (max-width:1024px){.elementor-hidden-tablet{display:none}}
@media(min-width:1025px){.elementor-hidden-desktop{display:none}}
${o.css || ""}
.elementor-221 .elementor-heading-title{text-transform:uppercase}
[data-id="h-style"] .elementor-heading-title{color:${o.color || "#222222"}}
.elementor-tab-content{display:none}
</style></head><body class="page-template page-id-10">
<header data-elementor-type="header" data-elementor-id="39" class="elementor elementor-39 elementor-location-header"><nav><a href="/">Home</a> <a href="${o.menuHref || "/about/"}">${o.menu || "About"}</a></nav></header>
<div data-elementor-type="wp-page" data-elementor-id="10" class="elementor elementor-10">
${W("crumbs", "template", `<div data-elementor-type="container" data-elementor-id="221" class="elementor elementor-221"><h1 class="elementor-heading-title">EvolveX Body Contouring in Artesia, NM test</h1><a href="/">Home</a> / EvolveX</div>`)}
${o.noHeading ? "" : W("h-remove", "heading", `<h2 class="elementor-heading-title">EvolveX Body Contouring in Artesia, NM</h2>`)}
${W("h-tier", "heading", `<h3 class="elementor-heading-title">${o.tier || "Medical Gym Membership — Tier 01"}</h3>`)}
${W("h-style", "heading", `<p class="elementor-heading-title">Begin your refresh.</p>`)}
${W("btn", "button", `<a class="elementor-button" href="${o.btnHref || "/contact/"}"${o.newTab ? ' target="_blank"' : ""}>Book Now</a>`)}
${W("img", "image", `<img src="${o.img || "/img/a.png"}" alt="">`)}
${W("promo", "text-editor", `<p>Summer promo for new clients only this month</p>`, o.hideMobile ? "elementor-hidden-mobile" : "")}
${W("acc", "accordion", `<div class="elementor-tab-title">FAQ one</div><div class="elementor-tab-content">${o.faq || "Results are not guaranteed, Individual results may vary."}</div>`)}
${o.dropOther ? "" : W("other", "text-editor", `<p>Serving Artesia since 2015 with care</p>`)}
${W("cta-d", "heading", `<h2 class="elementor-heading-title">${o.ctaDesktop || "Book your consultation"}</h2>`, "elementor-hidden-mobile")}
${W("cta-m", "heading", `<h2 class="elementor-heading-title">${o.ctaMobile || "Book your consultation"}</h2>`, "elementor-hidden-desktop elementor-hidden-tablet")}
${o.breakpoints ? `<script>window.elementorFrontendConfig={responsive:{breakpoints:{mobile:{value:${o.breakpoints.mobile},is_enabled:true},tablet:{value:${o.breakpoints.tablet},is_enabled:true}}}};</script>` : ""}
</div>
<footer data-elementor-type="footer" data-elementor-id="146" class="elementor elementor-146 elementor-location-footer">${W("f-links", "icon-list", `<ul><li><a href="/terms-conditions/">${o.terms || "Terms and Condition"}</a></li></ul>`)}<p>Call (575) 555-0100 today</p></footer>
</body></html>`;
}
// A real 2x2 PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR42mP8z8DwnwEJMDIwMDAwAAAP9gH/3oZ0EgAAAABJRU5ErkJggg==", "base64");

(async () => {
  if (!I.available()) { console.log("Chromium for Playwright is not installed - skipped (npx playwright install chromium)"); process.exit(0); }
  const variants = new Map();
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    if (u.pathname.startsWith("/img/")) {
      if (/missing/.test(u.pathname)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "content-type": "image/png" }); return res.end(PNG);
    }
    const o = variants.get(u.pathname);
    if (!o) { res.writeHead(404); return res.end("nope"); }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(page(o));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const snap = async (name, o, viewports = ["desktop", "mobile"]) => { variants.set("/" + name + "/", o); return I.snapshot(`${base}/${name}/`, { viewports, block: false }); };

  console.log("Site Inspector: what the browser reads");
  const s0 = await snap("base", {}, ["desktop", "tablet", "mobile"]);
  const d = s0.views.desktop, m = s0.views.mobile;
  await t("the page opens at desktop, tablet and mobile and every Elementor document is found", () => {
    assert.strictEqual(s0.status, 200);
    assert.deepStrictEqual(Object.keys(s0.views).sort(), ["desktop", "mobile", "tablet"]);
    assert.deepStrictEqual(d.docs.map((x) => x.type + "#" + x.id), ["header#39", "wp-page#10", "container#221", "footer#146"]);
  });
  await t("the breadcrumb's big title belongs to the shared template, not the page (TED 86122)", () => {
    const h1 = d.elements.find((e) => e.tag === "h1");
    assert.strictEqual(h1.doc.type, "container"); assert.strictEqual(h1.doc.id, "221");
    assert.strictEqual(h1.text, "EVOLVEX BODY CONTOURING IN ARTESIA, NM TEST", "the words as the visitor sees them (uppercased by CSS)");
  });
  await t("text folded into a closed accordion is read and labelled, not missed", () => {
    const faq = d.elements.find((e) => e.text && /not guaranteed/.test(e.text));
    assert.ok(faq, "accordion text found"); assert.strictEqual(faq.fold, "accordion"); assert.strictEqual(faq.visible, false);
  });
  await t("a block hidden on mobile is visible on desktop and hidden on mobile", async () => {
    const s = await snap("hidden", { hideMobile: true });
    const vis = (v) => v.elements.find((e) => e.text && /Summer promo/.test(e.text)).visible;
    assert.strictEqual(vis(s.views.desktop), true); assert.strictEqual(vis(s.views.mobile), false);
  });
  await t("a picture that does not load is reported, with the failed request", async () => {
    const s = await snap("broken", { img: "/img/missing.png" });
    const img = s.views.desktop.elements.find((e) => e.img);
    assert.strictEqual(img.img.loaded, false);
    assert.ok(s.views.desktop.failed.some((f) => /missing\.png/.test(f.url) && f.status === 404), JSON.stringify(s.views.desktop.failed));
  });
  await t("computed styles, links and positions are recorded", () => {
    const btn = d.elements.find((e) => e.tag === "a" && e.text === "Book Now");
    assert.ok(/\/contact\/$/.test(btn.href)); assert.ok(btn.box.w > 0 && btn.box.y > 0);
    const p = d.elements.find((e) => e.text === "Begin your refresh.");
    assert.strictEqual(p.style.color, "rgb(34, 34, 34)");
    assert.ok(m.elements.length > 0);
  });

  console.log("\nChange checker: before and after, per kind of change");
  const before = await snap("before", {});
  const item = (o) => ({ action: "do", pages: ["/"], ...o });
  await t("86124 replayed: an em dash in the title, '+' added -> done", async () => {
    const after = await snap("tier", { tier: "Medical Gym Membership — Tier 01+" });
    const r = V.verifyItem(item({ kind: "text", title: "Add + to Tier 01", literal: "Medical Gym Membership — Tier 01+", replaces: "Medical Gym Membership — Tier 01", ids: { changed: ["h-tier"] } }), before, after);
    assert.strictEqual(r.status, "done", r.note); assert.match(r.note, /Tier 01\+/);
  });
  await t("...and the same title left unchanged -> not done", async () => {
    const r = V.verifyItem(item({ kind: "text", literal: "Medical Gym Membership — Tier 01+", replaces: "Medical Gym Membership — Tier 01", ids: { changed: ["h-tier"] } }), before, before);
    assert.strictEqual(r.status, "not_done", r.note);
  });
  const removed = await snap("removed", { noHeading: true });
  await t("86122 replayed: the page's heading removed, the breadcrumb title left -> done, and it says where the other copy is", () => {
    const r = V.verifyItem(item({ kind: "section", title: "Remove hero heading 'EvolveX Body Contouring in Artesia, NM'", ids: { removed: ["h-remove"] } }), before, removed);
    assert.strictEqual(r.status, "done", r.note);
    const r2 = V.verifyItem(item({ kind: "text", replaces: "EvolveX Body Contouring in Artesia, NM" }), before, removed);
    assert.strictEqual(r2.status, "done", r2.note); assert.ok(r2.note.includes("a shared Elementor template (#221), which is not part of this page"), r2.note);
  });
  await t("86395 replayed: a footer link renamed in the footer template -> done, and it says where", async () => {
    const after = await snap("terms", { terms: "Terms and Conditions" });
    const it = item({ kind: "text", title: "Correct 'Terms and condition' label in footer", literal: "Terms and Conditions", replaces: "Terms and Condition" });
    const r = V.verifyItem(it, before, after);
    assert.strictEqual(r.status, "done", r.note); assert.match(r.note, /in the site footer/);
    assert.doesNotMatch(r.note, /still show/, "the new words contain the old ones - not a leftover copy");
    assert.strictEqual(V.verifyItem(it, before, before).status, "not_done");
  });
  await t("...but words that were already in the footer do not pass for a change to the page", () => {
    const r = V.verifyItem(item({ kind: "text", literal: "Terms and Condition" }), before, before);
    assert.strictEqual(r.status, "not_done", r.note);
  });
  await t("...and the heading still there -> not done", () => {
    const r = V.verifyItem(item({ kind: "section", ids: { removed: ["h-remove"] } }), before, before);
    assert.strictEqual(r.status, "not_done", r.note);
  });
  await t("a button sent to a new page, in a new tab -> done; to the wrong page -> not done", async () => {
    const after = await snap("link", { btnHref: "/book/", newTab: true });
    const ok = V.verifyItem(item({ kind: "link", instruction: "Point Book Now to /book/ and open it in a new tab", ids: { changed: ["btn"] } }), before, after);
    assert.strictEqual(ok.status, "done", ok.note);
    const wrong = V.verifyItem(item({ kind: "link", instruction: "Point Book Now to /book/", ids: { changed: ["btn"] } }), before, before);
    assert.strictEqual(wrong.status, "not_done", wrong.note);
  });
  await t("a picture swapped and loading -> done; swapped to a broken file -> not done", async () => {
    const after = await snap("img", { img: "/img/b.png" });
    assert.strictEqual(V.verifyItem(item({ kind: "image-swap", imaged: [{ to: "b.png" }], ids: { changed: ["img"] } }), before, after).status, "done");
    const broken = await snap("imgbad", { img: "/img/missing.png" });
    assert.strictEqual(V.verifyItem(item({ kind: "image-swap", imaged: [{ to: "missing.png" }], ids: { changed: ["img"] } }), before, broken).status, "not_done");
  });
  await t("'hide the promo on mobile' -> done when hidden on mobile only", async () => {
    const after = await snap("hide", { hideMobile: true });
    const r = V.verifyItem(item({ kind: "section", instruction: "Hide the summer promo on mobile", ids: { changed: ["promo"] } }), before, after);
    assert.strictEqual(r.status, "done", r.note);
    assert.strictEqual(V.verifyItem(item({ kind: "section", instruction: "Hide the summer promo on mobile", ids: { changed: ["promo"] } }), before, before).status, "not_done");
  });
  await t("a colour change to #8a6d3b -> done; unchanged -> not done", async () => {
    const after = await snap("style", { color: "#8a6d3b" });
    assert.strictEqual(V.verifyItem(item({ kind: "style", instruction: "Make 'Begin your refresh' #8a6d3b", ids: { changed: ["h-style"] } }), before, after).status, "done");
    assert.strictEqual(V.verifyItem(item({ kind: "style", instruction: "Make 'Begin your refresh' #8a6d3b", ids: { changed: ["h-style"] } }), before, before).status, "not_done");
  });
  await t("a menu item renamed -> done", async () => {
    const after = await snap("menu", { menu: "Our Story" });
    assert.strictEqual(V.verifyItem(item({ kind: "menu", literal: "Our Story" }), before, after).status, "done");
  });
  await t("new wording inside a closed accordion counts as on the page", async () => {
    const after = await snap("faq", { faq: "Results vary from person to person." });
    const r = V.verifyItem(item({ kind: "text", literal: "Results vary from person to person.", replaces: "Results are not guaranteed, Individual results may vary." }), before, after);
    assert.strictEqual(r.status, "done", r.note);
  });
  await t("something the edit did not touch disappeared -> listed for a person", async () => {
    const after = await snap("collateral", { tier: "Medical Gym Membership — Tier 01+", dropOther: true });
    const c = V.collateral(before, after, ["h-tier"]);
    assert.deepStrictEqual(c.map((x) => x.text), ["Serving Artesia since 2015 with care"], JSON.stringify(c));
    assert.deepStrictEqual(V.collateral(before, await snap("tier2", { tier: "Medical Gym Membership — Tier 01+" }), ["h-tier"]), [], "the edited heading itself is not collateral");
  });

  console.log("\nScreens: phone-only and tablet-only changes, separate desktop and phone copies");
  const three = ["desktop", "tablet", "mobile"];
  const b3 = await snap("b3", {}, three);
  const phoneItem = (o) => item({ kind: "text", literal: "Reserve your visit", replaces: "Book your consultation", devices: ["mobile"], ids: { changed: ["cta-m"] }, ...o });
  await t("a phone-only wording change made in the phone copy -> done, desktop untouched", async () => {
    const r = V.verifyItem(phoneItem(), b3, await snap("m-ok", { ctaMobile: "Reserve your visit" }, three));
    assert.strictEqual(r.status, "done", r.note); assert.ok(!r.warn, r.warn);
  });
  await t("...made in the desktop copy instead -> not done (it is not on the phone)", async () => {
    const r = V.verifyItem(phoneItem({ ids: { changed: ["cta-d"] } }), b3, await snap("m-wrong", { ctaDesktop: "Reserve your visit" }, three));
    assert.strictEqual(r.status, "not_done", r.note); assert.match(r.note, /mobile/);
  });
  await t("...made in both copies -> done, and flagged: desktop changed too", async () => {
    const r = V.verifyItem(phoneItem({ ids: { changed: ["cta-m", "cta-d"] } }), b3, await snap("m-both", { ctaMobile: "Reserve your visit", ctaDesktop: "Reserve your visit" }, three));
    assert.strictEqual(r.status, "done", r.note); assert.match(r.warn || "", /also changed on desktop, tablet, though the request was for mobile only/);
  });
  await t("an every-screen change sent with a phone screenshot, made in the phone copy only -> not done on desktop and tablet", async () => {
    const r = V.verifyItem(item({ kind: "text", literal: "Reserve your visit", replaces: "Book your consultation", seenOn: ["mobile"] }), b3, await snap("all-partial", { ctaMobile: "Reserve your visit" }, three));
    assert.strictEqual(r.status, "not_done", r.note); assert.match(r.note, /shows on mobile but not on desktop, tablet/);
  });
  await t("...made in every copy -> done", async () => {
    const r = V.verifyItem(item({ kind: "text", literal: "Reserve your visit", replaces: "Book your consultation", seenOn: ["mobile"] }), b3, await snap("all-ok", { ctaMobile: "Reserve your visit", ctaDesktop: "Reserve your visit" }, three));
    assert.strictEqual(r.status, "done", r.note);
  });
  await t("a phone-only size (22px in @media max-width 767px) -> done; applied to every screen -> done but flagged", async () => {
    const st = (sel) => item({ kind: "style", instruction: "Make 'Begin your refresh' 22px on mobile", devices: ["mobile"], ids: { changed: ["h-style"] } });
    const phoneOnly = await snap("st-m", { css: `@media(max-width:767px){[data-id="h-style"] .elementor-heading-title{font-size:22px}}` }, three);
    const r = V.verifyItem(st(), b3, phoneOnly);
    assert.strictEqual(r.status, "done", r.note); assert.ok(!r.warn, r.warn);
    const everywhere = await snap("st-all", { css: `[data-id="h-style"] .elementor-heading-title{font-size:22px}` }, three);
    const r2 = V.verifyItem(st(), b3, everywhere);
    assert.strictEqual(r2.status, "done", r2.note); assert.match(r2.warn || "", /also changed on desktop, tablet/);
  });
  await t("hide on tablet only -> done; hidden on tablet AND mobile -> done but flagged", async () => {
    const hideT = item({ kind: "section", instruction: "Hide the promo on iPad", devices: ["tablet"], ids: { changed: ["promo"] } });
    const ok = await snap("hide-t", { css: `@media(min-width:768px) and (max-width:1024px){[data-id="promo"]{display:none}}` }, three);
    const r = V.verifyItem(hideT, b3, ok); assert.strictEqual(r.status, "done", r.note); assert.ok(!r.warn, r.warn);
    const both = await snap("hide-tm", { css: `@media(max-width:1024px){[data-id="promo"]{display:none}}` }, three);
    const r2 = V.verifyItem(hideT, b3, both); assert.strictEqual(r2.status, "done", r2.note); assert.match(r2.warn || "", /also hidden on mobile/);
  });
  await t("the site's own breakpoints set the sizes: tablet up to 1320 px -> desktop is read at 1440", async () => {
    // A different host name, so the breakpoints learned here stay with it.
    variants.set("/bp/", { breakpoints: { mobile: 767, tablet: 1320 } });
    const s = await I.snapshot(`http://localhost:${server.address().port}/bp/`, { viewports: three, block: false });
    assert.deepStrictEqual(s.breakpoints, { mobile: 767, tablet: 1320 });
    assert.strictEqual(s.views.desktop.width, 1440); assert.strictEqual(s.views.tablet.width, 768); assert.strictEqual(s.views.mobile.width, 390);
  });

  server.close();
  await I.closeBrowser();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
