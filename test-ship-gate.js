// Ship gate (lib/qa/ship-gate.js) against real failures, in a real browser.
// Must FAIL: Aivi Aesthetics after the 2026-11-30 manual ship (header lost About/Contact/Shop, Rejuran at the top
// level, BOOK button 428 px on a 375 px phone), Magnolia's lost Services dropdown (2026-11-18), the menu-name
// deploy rejection (2026-11-30). Must PASS: the same Aivi header once fixed.
"use strict";
const assert = require("assert");
const http = require("http");
const G = require("./lib/qa/ship-gate");
const insp = require("./lib/browser/inspector");

// One header like Aivi's (Elementor header template): left menu, logo, right menu, BOOK button.
function page({ right = true, wideBook = false, rejuranTop = false, magnoliaDropdown = true, phone = "(818) 851-9900", form = true, brokenImg = false, bodyHidden = false }) {
  const left = ["Services", ...(rejuranTop ? ["Rejuran® Healer in Agoura Hills"] : []), "Concerns", "Pricing", "Specials"]
    .map((t) => `<li><a href="/${t.toLowerCase().replace(/[^a-z]+/g, "-")}/">${t}</a></li>`).join("");
  const drop = magnoliaDropdown ? ["Botox", "Fillers", "Hydrafacial", "Microneedling"].map((t) => `<li><a href="/services/${t.toLowerCase()}/">${t}</a></li>`).join("") : "";
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>
    body{margin:0;font-family:sans-serif${bodyHidden ? ";overflow-x:hidden} .book.wide{margin-left:250px!important" : ""}} header{display:flex;align-items:center;gap:12px;padding:10px 16px}
    nav ul{display:flex;gap:12px;list-style:none;margin:0;padding:0} .book{display:inline-block;padding:10px 16px;border:1px solid #000;white-space:nowrap}
    .book.wide{padding:10px 28px;letter-spacing:1.68px;margin-left:330px} .drop{display:none;gap:8px;list-style:none;padding:0} header:hover + .drop{display:flex}
    @media (max-width:767px){ nav{display:none} } main{padding:16px} img{width:120px;height:80px}
  </style></head><body>
  <div data-elementor-type="header"><header>
    <nav><ul>${left}</ul></nav><span>AIVI</span>
    ${right ? `<nav><ul><li><a href="/about/">About</a></li><li><a href="/contact/">Contact</a></li><li><a href="/shop/">Shop</a></li></ul></nav>` : ""}
    <a class="book${wideBook ? " wide" : ""}" href="https://aivi.janeapp.com">BOOK</a>
  </header><ul class="drop">${drop}</ul></div>
  <main><h1>Rejuran® Healer</h1><p>Call ${phone}</p>
    ${brokenImg ? `<img src="/missing.png" alt="x">` : `<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="x">`}
    ${form ? `<div class="g99-form-embed"><iframe style="height:400px;width:100%" srcdoc="<p>form</p>"></iframe></div>` : `<div class="g99-form-embed"></div>`}
  </main>
  <div data-elementor-type="footer"><footer><a href="/privacy/">Privacy</a></footer></div></body></html>`;
}

const before = { headerLinks: ["Services", "Concerns", "Pricing", "Specials", "About", "Contact", "Shop", "Botox", "Fillers", "Hydrafacial", "Microneedling"]
  .map((l) => ({ label: l, href: l === "Botox" || l === "Fillers" || l === "Hydrafacial" || l === "Microneedling" ? `/services/${l.toLowerCase()}/` : `/${l.toLowerCase()}/` })) };
const menuWith = (top) => ({ menus: [{ slug: "main-menu-growth99", items: [
  { source_id: 1, parent_source_id: 0, title: "Services", url: "{{SITE_URL}}/services/" },
  { source_id: 2, parent_source_id: top ? 0 : 1, title: "Rejuran® Healer in Agoura Hills", url: "{{SITE_URL}}/rejuran-healer-in-agoura-hills/" },
  { source_id: 3, parent_source_id: 0, title: "Concerns", url: "{{SITE_URL}}/concerns/" }] }] });

let n = 0, failed = 0;
async function t(name, fn) { try { await fn(); n++; console.log("ok   " + name); } catch (e) { failed++; console.log("FAIL " + name + "\n     " + e.message); } }

(async () => {
  if (!insp.available()) { console.log("SKIP: no browser (playwright) on this machine"); process.exit(0); }
  const pages = { broken: page({ right: false, wideBook: true, rejuranTop: true }), fixed: page({}), magnolia: page({ magnoliaDropdown: false }), cutbook: page({ wideBook: true, bodyHidden: true }),
    wrongphone: page({ phone: "(310) 994-7816" }), noform: page({ form: false }) };
  const srv = http.createServer((q, r) => { const k = q.url.split("/")[1].split("?")[0]; if (pages[k]) { r.writeHead(200, { "content-type": "text/html" }); r.end(pages[k]); } else { r.writeHead(404); r.end(); } });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const env = { GATE_MODE: "block" };
  const gate = (key, extra = {}) => G.runShipGate({ siteUrl: base, pages: [{ slug: "rejuran-healer-in-agoura-hills", url: `${base}/${key}`, isNew: true }],
    before, menusDoc: menuWith(false), deploy: { status: "success", commit: "6ccbf8a9" }, expectedPhone: "(818) 851-9900", ...extra }, { env, checkPages: null });

  await t("Aivi after the Nov 30 ship is BLOCKED: right menu lost, Rejuran top-level, BOOK too wide on phones", async () => {
    const g = await gate("broken", { menusDoc: menuWith(true) });
    const by = Object.fromEntries(g.checks.map((c) => [c.id, c]));
    assert.strictEqual(g.verdict, "blocked");
    assert.strictEqual(by.header.result, "fail"); assert.ok(/About/.test(by.header.detail) && /Contact/.test(by.header.detail) && /Shop/.test(by.header.detail), by.header.detail);
    assert.strictEqual(by.menu.result, "fail"); assert.ok(/Rejuran/.test(by.menu.detail));
    assert.strictEqual(by.fits.result, "fail"); assert.ok(/@375/.test(by.fits.detail) && /BOOK/.test(by.fits.detail), by.fits.detail);
    assert.ok(G.repairBrief(g).includes("BOOK"));
  });
  await t("the same page once fixed PASSES every check", async () => {
    const g = await gate("fixed");
    assert.strictEqual(g.verdict, "pass", JSON.stringify(g.checks.filter((c) => c.result !== "pass"), null, 1));
    assert.deepStrictEqual(g.checks.map((c) => c.result), ["pass", "pass", "pass", "pass", "skip", "pass"]);
  });
  await t("live ship (no menus.json): Rejuran at the top level of the header is caught from the page itself", async () => {
    const g = await gate("broken", { menusDoc: null });
    const m = g.checks.find((c) => c.id === "menu");
    assert.strictEqual(m.result, "fail", m.detail); assert.ok(/rejuran/.test(m.detail));
    const ok = await gate("fixed", { menusDoc: null });
    assert.strictEqual(ok.checks.find((c) => c.id === "menu").result, "pass");
  });
  await t("Magnolia live (2026-11-30 false alarm): dropdown links hidden until hover still count as kept", async () => {
    const h = (await gate("fixed")).checks.find((c) => c.id === "header");
    assert.strictEqual(h.result, "pass", h.detail);
  });
  await t("Magnolia: the Services dropdown links lost → header check fails and names them", async () => {
    const g = await gate("magnolia");
    const h = g.checks.find((c) => c.id === "header");
    assert.strictEqual(h.result, "fail"); assert.ok(/Botox/.test(h.detail) && /Microneedling/.test(h.detail), h.detail);
  });
  await t("menu-name deploy rejection → deploy check fails, gate blocked", async () => {
    const g = await gate("fixed", { deploy: { status: "rejected", error: "menu 'g99-main': The menu name Main menu (Growth99) conflicts with another menu name." } });
    assert.strictEqual(g.verdict, "blocked"); assert.strictEqual(g.checks[0].result, "fail"); assert.ok(/conflicts/.test(g.checks[0].detail));
  });
  await t("wrong phone and an empty form box → basics fails", async () => {
    assert.strictEqual((await gate("wrongphone")).checks.find((c) => c.id === "basics").result, "fail");
    assert.ok(/form box is empty/.test((await gate("noform")).checks.find((c) => c.id === "basics").detail));
  });
  await t("warn mode (the default): failures are warnings, the verdict is not blocked", async () => {
    const g = await G.runShipGate({ siteUrl: base, pages: [{ slug: "rejuran-healer-in-agoura-hills", url: `${base}/broken`, isNew: true }], before, menusDoc: menuWith(true), deploy: { status: "success" } }, { env: {}, checkPages: null });
    assert.strictEqual(g.verdict, "pass"); assert.strictEqual(g.blockers.length, 0);
    assert.ok(g.warnings.length >= 3, "warnings: " + g.checks.map((c) => `${c.id}=${c.result}/${c.mode}`).join(" "));
  });
  await t("can't check is never a block: nothing deployed + no pages → unverified", async () => {
    const g = await G.runShipGate({ siteUrl: base, pages: [], deploy: { status: "none" } }, { env, checkPages: null });
    assert.strictEqual(g.verdict, "unverified"); assert.strictEqual(g.blockers.length, 0);
  });
  await t("no browser → every page check is a skip, not a block", async () => {
    const g = await G.runShipGate({ siteUrl: base, pages: [{ slug: "x", url: `${base}/broken` }], deploy: { status: "success" } }, { env, available: () => false, openPage: () => { throw new Error("no"); }, checkPages: null });
    assert.strictEqual(g.verdict, "unverified"); assert.ok(g.checks.slice(1).every((c) => c.result === "skip"));
  });
  await t("Aivi live (2026-11-30): body hides sideways scroll but BOOK is cut at 375 → fits fails", async () => {
    const fit = (await gate("cutbook")).checks.find((c) => c.id === "fits");
    assert.strictEqual(fit.result, "fail", fit.detail); assert.ok(/cut off/.test(fit.detail) && /BOOK/.test(fit.detail), fit.detail);
  });
  await t("a page that cannot be opened is a skip for fits", async () => {
    const g = await G.runShipGate({ siteUrl: base, pages: [{ slug: "x", url: "http://127.0.0.1:1/nothing" }], deploy: { status: "success" } }, { env, checkPages: null });
    assert.strictEqual(g.checks.find((c) => c.id === "fits").result, "skip");
    assert.strictEqual(g.checks.find((c) => c.id === "basics").result, "skip", "basics must not pass a page it never read");
    assert.strictEqual(g.verdict, "unverified", "nothing read = unverified, never pass");
  });
  srv.close();
  await insp.closeBrowser().catch(() => {});
  console.log(`${n} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
