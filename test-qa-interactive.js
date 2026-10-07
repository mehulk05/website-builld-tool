// Onboarding QA - Forms & Interactive: tried in a real browser on local pages,
// with every outgoing request stopped. Plus the item rules on recorded data
// (the floating buttons' settings as btyco.gogroth.com's page received them).
process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";

const assert = require("assert");
const http = require("http");
const INS = require("./lib/browser/inspector.js");
const Q = require("./lib/qa/interactive.js");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

const FORM = (required) => `<!doctype html><html><body style="margin:0"><form id="f" onsubmit="event.preventDefault();fetch('/api/lead',{method:'POST',body:'x'});">
  <input name="First Name" placeholder="First Name" ${required ? "required" : ""}><input name="Email" placeholder="Email" ${required ? "required" : ""}>
  ${"<p>field</p>".repeat(required ? 2 : 30)}<button type="submit">SUBMIT</button></form></body></html>`;
const PAGE = (body) => `<!doctype html><html><head><title>T</title><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>
  <div id="buisness-id" data-id="3758"></div>${body}</body></html>`;
const PAGES = {
  "/assets/widgets/new-form.html": FORM(true),
  "/assets/widgets/new-form-bad.html": FORM(false),
  "/contact/": PAGE(`<iframe src="/assets/widgets/new-form.html?bid=3758&fid=6502" style="width:100%;height:400px;border:0"></iframe>`),
  "/bad-form/": PAGE(`<iframe src="/assets/widgets/new-form-bad.html?bid=3758&fid=7777" style="width:100%;height:300px;border:0"></iframe>`),
  "/widgets/": PAGE(`
    <div data-id="acc1"><button aria-controls="p1" onclick="document.getElementById('p1').style.display='block'">What is Botox?</button><div id="p1" style="display:none">Answer one</div></div>
    <div data-id="acc2"><button aria-controls="p2">Broken question</button><div id="p2" style="display:none">Never opens</div></div>
    <div data-id="tabs"><button role="tab" aria-controls="t2" onclick="document.getElementById('t2').style.display='block'">Tab two</button><div id="t2" role="tabpanel" style="display:none">Tab two text</div></div>
    <div data-id="sl" data-widget_type="image-carousel.default"><div class="swiper" style="overflow:hidden;width:300px"><div class="swiper-wrapper" id="w" style="display:flex">
      <div class="swiper-slide" style="min-width:300px">One</div><div class="swiper-slide" style="min-width:300px">Two</div></div></div>
      <button class="swiper-button-next" aria-label="Next slide" onclick="document.getElementById('w').style.transform='translateX(-300px)'">&gt;</button></div>
    <a data-id="pl" href="#elementor-action%3Aaction%3Dpopup%3Aopen%26settings%3D${Buffer.from(JSON.stringify({ id: "900", toggle: false })).toString("base64")}"
       onclick="event.preventDefault();document.getElementById('pop').style.display='block'">Open offer</a>
    <div id="pop" data-elementor-type="popup" data-elementor-id="900" style="display:none;position:fixed;top:0;left:0;width:200px;height:200px;background:#fff">Offer
      <a class="dialog-close-button" href="#" onclick="event.preventDefault();document.getElementById('pop').style.display='none'">x</a></div>`),
};
let server, BASE, result;

t("tries every page on a computer and a phone", async () => {
  result = await Q.runInteractive({ pages: ["/contact/", "/bad-form/", "/widgets/"].map((p) => ({ url: BASE + p, label: p, kind: "page" })), concurrency: 2 });
  assert.strictEqual(result.pagesChecked, 3, JSON.stringify(result.unread));
});
t("finds the Growth99 form, its business and form id, and that it loaded", async () => {
  const c = result.perPage.find((p) => /\/contact\//.test(p.url));
  const f = c.devices.desktop.g99Forms[0];
  assert.deepStrictEqual([f.bid, f.fid, f.loaded, f.shown], ["3758", "6502", true, true]);
  assert.strictEqual(c.devices.desktop.business, "3758");
});
t("empty submit: a form with required fields refuses it; one without tries to send - and nothing leaves the browser", async () => {
  const good = result.formTests.find((x) => x.fid === "6502" && x.device === "desktop");
  assert.ok(good && good.pressed && good.invalid > 0 && !good.triedToSend, JSON.stringify(good));
  const bad = result.formTests.find((x) => x.fid === "7777" && x.device === "desktop");
  assert.ok(bad && bad.pressed && bad.triedToSend, JSON.stringify(bad));
  assert.ok(result.attempted.some((a) => /\/api\/lead/.test(a.url) && a.method === "POST"), "the POST was stopped, not sent");
});
t("a form taller than its box is 'cut'", async () => {
  const b = result.perPage.find((p) => /\/bad-form\//.test(p.url)).devices.desktop.g99Forms[0];
  assert.ok(b.cut && b.contentHeight > b.h, JSON.stringify(b));
});
t("accordion, tab, slider and pop-up: working ones pass, the broken accordion is caught", async () => {
  const on = (kind, re) => result.interactive.filter((x) => x.kind === kind && re.test(x.text || x.id));
  assert.ok(on("accordion", /What is Botox/).every((x) => x.ok) && on("accordion", /What is Botox/).length >= 1);
  const broken = on("accordion", /Broken/);
  assert.ok(broken.length && broken.every((x) => !x.ok && /did not open/.test(x.why)));
  assert.ok(on("tab", /Tab two/).every((x) => x.ok) && on("tab", /Tab two/).length >= 1);
  assert.ok(on("slider", /./).length && on("slider", /./).every((x) => x.ok), JSON.stringify(on("slider", /./)));
  const pop = on("popup", /Open offer/);
  assert.ok(pop.length && pop.every((x) => x.ok && x.closes && x.popup === "900"), JSON.stringify(pop));
});
t("items: the broken accordion is Must fix, the empty-sending form is Must fix, the cut form Should fix", async () => {
  const S = require("./server.js");
  const items = S.formsItems(result, { betaUrl: BASE });
  assert.ok(items.some((i) => i.level === 1 && i.area === "accordion" && /did not open/.test(i.name)), items.map((i) => i.name).join(" | "));
  assert.ok(items.some((i) => i.level === 1 && /tries to send with nothing filled in on computers/.test(i.name)));
  assert.ok(items.some((i) => i.level === 2 && /taller than its box/.test(i.name)));
  assert.ok(items.passed.some((p) => /Nothing was sent/.test(p)));
});
t("form rules: base64 ids, one copy per device is fine, shop and account forms are not listed", async () => {
  const S = require("./server.js");
  const dev = (forms, other = []) => ({ business: "3758", integration: false, buttons: [], g99Forms: forms, otherForms: other, autoPopups: [] });
  const tr = { url: "https://b.test/training-request/", label: "Training Request", devices: {
    desktop: dev([{ bid: "3758", fid: "22847", shown: true, loaded: true, h: 900 }, { bid: "3758", fid: "22847", shown: false, loaded: true, h: 0 }]),
    phone: dev([{ bid: "3758", fid: "22847", shown: false, loaded: true, h: 0 }, { bid: "3758", fid: "22847", shown: true, loaded: true, h: 900 }]) } };
  const acct = { url: "https://b.test/my-account/", label: "My account", devices: { desktop: dev([], [{ id: "", action: "", fields: 3, widget: "text-editor", shown: true }]), phone: dev([]) } };
  const items = S.formsItems({ perPage: [tr, acct], devices: [{ name: "desktop" }, { name: "phone" }], formTests: [], interactive: [], attempted: [] }, { betaUrl: "https://b.test" });
  const names = items.map((i) => i.name).join(" | ");
  assert.ok(!/hidden on/.test(names), names);
  assert.ok(!/Another form/.test(names), names);
  assert.ok(!/another business/.test(names), names);
});
t("business ID: checked against the task description's line; without it, the majority is used and the line is asked for", async () => {
  const S = require("./server.js");
  const pg = (url, b) => ({ url, label: url, devices: { desktop: { business: b, integration: true, buttons: [{ shown: true }], g99Forms: [], otherForms: [], autoPopups: [] }, phone: { business: b, integration: true, buttons: [{ shown: true }], g99Forms: [], otherForms: [], autoPopups: [] } } });
  const r = { perPage: [pg("https://b.test/", "3758"), pg("https://b.test/a/", "3758")], devices: [{ name: "desktop" }, { name: "phone" }], formTests: [], interactive: [], attempted: [] };
  // The whole site on another business: only the description can catch it.
  const wrong = S.formsItems(r, { betaUrl: "https://b.test", businessId: "9999" });
  assert.ok(wrong.some((i) => i.level === 1 && /Business ID 3758 on 2 pages - the client's Growth99 Business ID is 9999/.test(i.name)), wrong.map((i) => i.name).join(" | "));
  const right = S.formsItems(r, { betaUrl: "https://b.test", businessId: "3758" });
  assert.ok(!right.some((i) => /Business ID/.test(i.name)) && right.passed.some((p) => /Business ID 3758 \(task description\)/.test(p)));
  const none = S.formsItems(r, { betaUrl: "https://b.test" });
  assert.ok(none.some((i) => i.level === 3 && /Growth99 Business ID not in the task description - compared with the ID most pages use \(3758\)/.test(i.name)));
});
t("floating buttons' settings: live domain missing, Book Now link differs, no chatbot / virtual consultation", async () => {
  const S = require("./server.js");
  const features = { allowedDomains: ["https://btyco.gogroth.com/", "https://btyco.com/"], map: { features: [
    { appointment: { displayName: "Book Now", url: "https://beautycoraleigh.myaestheticrecord.com/login" } },
    { contactForm: { displayName: "Contact", url: "https://widget-ui.growth99.com/assets/widgets/new-form.html?bid=Mzc1OA==&fid=NjUwMg==" } },
    { review: { displayName: "Reviews", url: "https://reviews.growth99.com/widget/?id=Mzk2OQ==" } }] } };
  const page = { url: "https://btyco.gogroth.com/", label: "Home", devices: { desktop: { business: "3758", integration: true, g99Forms: [], buttons: [{ text: "Book Now", shown: true }] }, phone: { business: "3758", integration: true, g99Forms: [], buttons: [] } } };
  const r = { perPage: [page], devices: [{ name: "desktop" }, { name: "phone" }], features, formTests: [], interactive: [], attempted: [] };
  const items = S.formsItems(r, { betaUrl: "https://btyco.gogroth.com", liveUrl: "https://www.btyco-new.com/", booking: ["https://beautycoraleigh.myaestheticrecord.com/online-booking"] });
  const names = items.map((i) => `${i.level} ${i.name}`).join(" | ");
  assert.ok(/1 The live domain btyco-new\.com is not in/.test(names), names);
  assert.ok(/1 The floating "Book Now" button goes to a different booking link/.test(names), names);
  assert.ok(/3 The chatbot is not switched on/.test(names) && /3 Virtual consultation is not switched on/.test(names), names);
  assert.ok(/2 Floating buttons do not show on phones on 1 page/.test(names), names);
  assert.ok(!/Contact button opens business/.test(names), "Mzc1OA== is 3758 - same business");
  const missingId = S.formsItems({ ...r, perPage: [{ ...page, devices: { desktop: { ...page.devices.desktop, business: null }, phone: page.devices.phone } }] }, { betaUrl: "https://btyco.gogroth.com" });
  assert.ok(missingId.some((i) => i.level === 1 && /without the business ID - the script then shows business 1413/.test(i.name)));
});

(async () => {
  if (!INS.available()) { console.log("  skip: no browser"); console.log("\n0 passed, 0 failed"); process.exit(0); }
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
