// Onboarding QA: the client's details read from the TED task description, and
// the Client Info Match check comparing the rendered site with them.
//
// No network: pages come from a fake getPage, TED is never called.
process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";

const assert = require("assert");
const I = require("./lib/qa/intake.js");
const S = require("./server.js");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

const DESCRIPTION = `<p><strong>Task:</strong> QA the beta site.</p>
<p><strong>Business Name:</strong> Beauty Co</p>
<p><strong>Business Address:</strong> 1110 Mercantile Dr.<br>Raleigh, NC 27603</p>
<p><strong>Contact Number:</strong> (984) 222-0026</p>
<p><strong>Email Address:</strong> <a href="mailto:hello@btyco.com">hello@btyco.com</a></p>
<p><strong>Booking Link:</strong> <a href="https://app.aestheticrecord.com/online-booking/beautyco">Book here</a></p>
<p><strong>Social Media Links:</strong></p><ul><li>Instagram: <a href="https://www.instagram.com/beautyco_nc/">https://www.instagram.com/beautyco_nc/</a></li><li>Facebook: @BeautyCoRaleigh</li></ul>
<p><strong>Services/Treatments:</strong> Botox, Dermal Fillers, HydraFacial</p>
<p><strong>Trademark / Brand Naming:</strong> Botox&reg;; Always add &reg; on first mention</p>
<p><strong>Approved CTA:</strong> Book Your Consultation</p>
<p><strong>Figma:</strong> N/A</p>
<p><strong>Notes:</strong> anything else the PM writes</p>`;

// ---- intake --------------------------------------------------------------------
t("reads all ten fields from TED's editor HTML", async () => {
  const r = I.parseClientInfo(DESCRIPTION);
  assert.deepStrictEqual(r.missing, ["businessId"], "the 11th line (Growth99 Business ID) is not in this description");
  assert.strictEqual(r.fields.name, "Beauty Co");
  assert.deepStrictEqual(r.fields.address, ["1110 Mercantile Dr., Raleigh, NC 27603"]);
  assert.deepStrictEqual(r.fields.phone, ["9842220026"]);
  assert.deepStrictEqual(r.fields.email, ["hello@btyco.com"]);
  assert.deepStrictEqual(r.fields.booking, ["https://app.aestheticrecord.com/online-booking/beautyco"]);
  assert.deepStrictEqual(r.fields.social.map((s) => `${s.platform}:${s.handle}`), ["instagram:beautyco_nc", "facebook:beautycoraleigh"]);
  assert.deepStrictEqual(r.fields.services, ["Botox", "Dermal Fillers", "HydraFacial"]);
  assert.deepStrictEqual(r.fields.cta, ["Book Your Consultation"]);
  assert.ok(r.none.includes("figma"), "Figma N/A is an answer, not a gap");
});
t("plain text works too; TBD and empty labels are missing", async () => {
  const r = I.parseClientInfo("Phone: 984.222.0026 or 984-833-2893\nBooking Link: TBD\nEmail:\nServices:\n- Botox\n- Lip Filler\nRandom: x");
  assert.deepStrictEqual(r.fields.phone, ["9842220026", "9848332893"]);
  assert.deepStrictEqual(r.fields.services, ["Botox", "Lip Filler"]);
  for (const k of ["booking", "email", "name", "address", "social", "trademark", "cta", "figma"]) assert.ok(r.missing.includes(k), k);
});
t("another label ends a field - the rest of the description is not swallowed", async () => {
  const r = I.parseClientInfo("Services: Botox\nWhat to verify: everything on the site\nmore notes");
  assert.deepStrictEqual(r.fields.services, ["Botox"]);
});
t("no description at all: everything missing, nothing thrown", async () => {
  const r = I.parseClientInfo(null);
  assert.strictEqual(r.missing.length, 11);
});
t("the 11th line: Growth99 Business ID, as a label line or as a numbered question", async () => {
  assert.strictEqual(I.parseClientInfo("Growth99 Business ID: 3758").fields.businessId, "3758");
  assert.strictEqual(I.parseClientInfo("11. What is the Growth99 Business ID? - 3758").fields.businessId, "3758");
  const r = I.parseClientInfo("1. What is the Business Name? - BeautyCo");
  assert.strictEqual(r.fields.name, "BeautyCo");
  assert.ok(r.missing.includes("businessId"));
});
t("social URLs: accounts read, share buttons and single posts ignored", async () => {
  assert.deepStrictEqual(I.socialFromUrl("https://www.facebook.com/BeautyCo/"), { platform: "facebook", handle: "beautyco", url: "https://www.facebook.com/BeautyCo/" });
  assert.strictEqual(I.socialFromUrl("https://www.tiktok.com/@beauty.co").handle, "beauty.co");
  assert.strictEqual(I.socialFromUrl("https://www.linkedin.com/company/beauty-co/").handle, "beauty-co");
  assert.ok(I.socialFromUrl("https://www.facebook.com/sharer/sharer.php?u=x").share);
  assert.ok(I.socialFromUrl("https://www.instagram.com/p/C1abc/").share);
  assert.strictEqual(I.socialFromUrl("https://example.com/instagram"), null);
});
t("trademark rules: marked names and exact spellings become terms, sentences are left for a person", async () => {
  const r = I.trademarkTerms(["Botox®", "CoolSculpting(R) Elite", "HydraFacial", "Always add ® on first mention"]);
  assert.deepStrictEqual(r.terms.map((x) => x.term), ["Botox®", "CoolSculpting®", "HydraFacial"]);
  assert.deepStrictEqual(r.unread, ["Always add ® on first mention"]);
});
t("entities in plain text are decoded before splitting (Botox&reg; is one rule)", async () => {
  const r = I.parseClientInfo("Trademark: Botox&reg;; HydraFacial&trade;");
  assert.deepStrictEqual(r.fields.trademark, ["Botox®", "HydraFacial™"]);
});

// How PMs actually answer: the skill's numbered questions (TED 2264, Anurag, 2026-10-06).
const QUESTIONS = `<p>1. What is the Business Name? - BeautyCo</p><p>2. What is the approved Business Address? -<br><a href="https://maps.app.goo.gl/abc">1110 Mercantile Dr., Suite 100 Raleigh, NC 27609</a></p>
<p>3. What is the Primary Contact Number?- (984) 222-0026</p><p>4. What is the approved Email Address? - <strong>hello@beautycoraleigh.com</strong></p>
<p>5. What is the approved Booking Link? -<a href="https://beautycoraleigh.myaestheticrecord.com/online-booking">https://beautycoraleigh.myaestheticrecord.com/online-booking</a></p>
<p>6. What are the approved Social Media Links/Handles? -<br><a href="https://www.facebook.com/beautycoraleigh">https://www.facebook.com/beautycoraleigh</a><br><a href="https://www.youtube.com/channel/UCVj0ydjfi4jW5GPaM174bLw?view_as=subscriber">https://www.youtube.com/channel/UCVj0ydjfi4jW5GPaM174bLw?view_as=subscriber</a></p>
<p>7. What are the Services/Treatments? - List all out from below page<br><a href="https://btyco.test/treatments/">https://btyco.test/treatments/</a></p>
<p>8. Are there any required Trademark Symbols or exact Brand Naming rules? -<br>List all out from below page<br><a href="https://btyco.test/treatments/">https://btyco.test/treatments/</a></p>
<p>9. Is there specific approved CTA wording? -  Book An Appointment or Book + Service name for service page</p><p>10. Do you have a Figma/Design Reference? -NA</p>`;
t("numbered questions: each answer lands in its field (email question is not the address)", async () => {
  const r = I.parseClientInfo(QUESTIONS);
  assert.deepStrictEqual(r.missing, ["businessId"]);
  assert.strictEqual(r.fields.name, "BeautyCo");
  assert.deepStrictEqual(r.fields.address, ["1110 Mercantile Dr., Suite 100 Raleigh, NC 27609"], "the map link is dropped");
  assert.deepStrictEqual(r.fields.email, ["hello@beautycoraleigh.com"]);
  assert.deepStrictEqual(r.fields.booking, ["https://beautycoraleigh.myaestheticrecord.com/online-booking"]);
  assert.deepStrictEqual(r.fields.social.map((s) => s.platform), ["facebook", "youtube"], "a URL's own ? is not a question");
  assert.deepStrictEqual(r.fields.cta, ["Book An Appointment", "Book + Service name for service page"]);
  assert.ok(r.none.includes("figma"));
});
t("'List all out from below page' + link: services and brand names are read from that page", async () => {
  const r = I.parseClientInfo(QUESTIONS);
  assert.deepStrictEqual(r.fromPage, { services: ["https://btyco.test/treatments/"], trademark: ["https://btyco.test/treatments/"] });
  assert.deepStrictEqual(r.fields.services, []);
});
t("a treatments page's service cards become the services list; 'Book' buttons and 'Read more' are not services", async () => {
  const html = `<html><head><title>T</title></head><body><header class="elementor-location-header"><a href="/about/">About</a></header>
    <h2>Injectables</h2><a href="/services/botox/"><h3>Botox ®</h3></a><a href="https://btyco.test/services/fillers/">Dermal Fillers</a>
    <a href="/services/skinvive/">SkinVive™</a><a href="/services/botox/">Read More</a><a class="elementor-button" href="/book/">Book An Appointment</a>
    <a href="https://other.example/x">Partner</a><a href="tel:9842220026">Call</a></body></html>`;
  assert.deepStrictEqual(S.listedServices(html, "https://btyco.test/treatments/"),
    [{ name: "Botox®", path: "/services/botox/" }, { name: "Dermal Fillers", path: "/services/fillers/" }, { name: "SkinVive™", path: "/services/skinvive/" }]);
  // A service called "... Consultation" is a service, not a booking button.
  assert.deepStrictEqual(S.listedServices(`<body><a href="/services/deka/">DEKA Consultation</a></body>`, "https://btyco.test/treatments/").map((x) => x.name), ["DEKA Consultation"]);
});
t("CTA patterns: 'Book + Service name for service page' is a pattern, plain wording is not", async () => {
  const t1 = S.ctaTemplate("Book + Service name for service page");
  assert.ok(t1 && t1.before === "book" && t1.after === "" && t1.servicePages);
  assert.strictEqual(t1.show, '"Book <service name>" on service pages');
  assert.ok(S.ctaTemplate("Book <service name> Today"));
  assert.strictEqual(S.ctaTemplate("Book An Appointment"), null);
});

// ---- the check -------------------------------------------------------------------
const B = "https://beautyco.test";
const HEADER = `<header class="elementor-location-header"><a href="tel:+19842220026">(984) 222-0026</a>
  <a href="https://www.instagram.com/beautyco_nc/"><i></i></a><a href="https://www.facebook.com/"><i></i></a>
  <a class="elementor-button" href="https://app.aestheticrecord.com/online-booking/beautyco"><span>Book Your Consultation</span></a></header>`;
const FOOTER = `<footer class="elementor-location-footer"><p>1110 Mercantile Dr., Raleigh, NC 27603</p><a href="mailto:hello@btyco.com">hello@btyco.com</a></footer>`;
const page = (body, title = "Beauty Co") => `<html><head><title>${title}</title></head><body>${HEADER}<main>${body}</main>${FOOTER}</body></html>`;
const PAGES = {
  "/": page(`<h1>Natural results</h1><p>Text us at (984) 833-2893. We love Botox and Botox® alike.</p>
    <a class="elementor-button" href="https://www.vagaro.com/beautyco"><span>Book Now</span></a>`),
  "/contact-us/": page(`<a class="elementor-button" href="/book/"><span>Book Your Consultation</span></a>`),
  "/book/": page(`<iframe src="https://app.aestheticrecord.com/online-booking/beautyco?embed=1"></iframe>`),
  "/botox-in-raleigh/": page(`<h1>Botox® in Raleigh</h1><p>Our Botox® treatments.</p>
    <a class="elementor-button" href="https://app.aestheticrecord.com/online-booking/beautyco"><span>Book Botox Now</span></a>`),
  "/dermal-fillers/": page(`<h1>Dermal Fillers</h1><p>Pairs well with Botox.</p>
    <a class="elementor-button" href="https://app.aestheticrecord.com/online-booking/beautyco"><span>Book Dermal Fillers Now</span></a>`),
  "/coolsculpting/": page(`<h1>CoolSculpting</h1>`),
};
const DOCS = [
  { path: "/", name: "Home", kind: "page" }, { path: "/contact-us/", name: "Contact Us", kind: "page" },
  { path: "/book/", name: "Book", kind: "page" }, { path: "/botox-in-raleigh/", name: "Botox in Raleigh", kind: "service" },
  { path: "/dermal-fillers/", name: "Dermal Fillers", kind: "service" }, { path: "/coolsculpting/", name: "CoolSculpting", kind: "service" },
  { path: "/gone/", name: "Gone", kind: "page" },
];
const getPage = async (url) => PAGES[url.replace(B, "")] || null;
const run = (desc = DESCRIPTION, opts = {}) => S.checkClientInfo(DOCS, B, I.parseClientInfo(desc), { getPage, ...opts });
const find = (c, re) => c.items.find((i) => re.test(i.name));

t("a number not in the description is Should fix while the confirmed one is on the site", async () => {
  const c = await run();
  const i = find(c, /Phone number not in the task description: \(984\) 833-2893/);
  assert.ok(i, JSON.stringify(c.items.map((x) => x.name)));
  assert.strictEqual(i.level, 2);
  assert.strictEqual(i.at[0].label, "Home");
  assert.ok(!find(c, /Confirmed phone/));
});
t("confirmed number absent: Must fix, and the other number is Must fix too", async () => {
  const c = await run(DESCRIPTION.replace("(984) 222-0026", "(919) 555-0100"));
  assert.strictEqual(find(c, /Confirmed phone number not on the site: \(919\) 555-0100/).level, 1);
  assert.strictEqual(find(c, /not in the task description: \(984\) 222-0026/).level, 1);
});
t("email and address match: listed under Passed", async () => {
  const c = await run();
  assert.ok(c.passed.some((p) => /^Email address: hello@btyco.com/.test(p)), c.passed.join(" | "));
  assert.ok(c.passed.some((p) => /^Address: 1110 Mercantile/.test(p)), c.passed.join(" | "));
});
t("booking: wrong system is Must fix; a button to the site's own page that embeds the booking link is fine", async () => {
  const c = await run();
  const w = find(c, /different booking link: https:\/\/www.vagaro.com\/beautyco/);
  assert.ok(w && w.level === 1);
  assert.ok(!find(c, /opens Book/), "the /book/ page carries the confirmed link");
});
t("social: home-page placeholder is Must fix; the confirmed Facebook account is missing (Should fix)", async () => {
  const c = await run();
  assert.strictEqual(find(c, /Facebook link goes to Facebook's home page/).level, 1);
  assert.strictEqual(find(c, /Confirmed Facebook account not linked on the site: @beautycoraleigh/).level, 2);
  assert.ok(!find(c, /Instagram/), "the Instagram link is the confirmed account");
});
t("services: missing service is Should fix, an extra service page needs verification", async () => {
  const c = await run();
  assert.strictEqual(find(c, /Service not on the site: HydraFacial/).level, 2);
  const extra = find(c, /service page not in the task description/);
  assert.ok(extra && extra.level === 3 && extra.at[0].label === "CoolSculpting");
  assert.ok(!find(c, /Botox/i) || !find(c, /Service not on the site: Botox/), "Botox in Raleigh is the Botox page");
});
t("trademark: a page never using ® is listed; a page using it only sometimes is counted", async () => {
  const c = await run();
  const i = find(c, /Botox never written with ® on 1 page/);
  assert.ok(i && i.level === 2 && i.at.length === 1 && i.at[0].label === "Dermal Fillers", JSON.stringify(c.items.map((x) => x.name)));
  // Home ("Botox and Botox®") and the Botox page's "Book Botox Now" button.
  assert.deepStrictEqual(c.minor, ["Botox: 2 mentions without ® on 2 pages where other mentions have it"]);
  assert.strictEqual(find(c, /Brand rule to check by hand/).level, 3);
});
t("CTA: other wording is Should fix; 'Book <service> Now' across service pages is ONE item", async () => {
  const c = await run();
  const i = find(c, /Button says "Book Now" - approved wording is "Book Your Consultation"/);
  assert.ok(i && i.level === 2, JSON.stringify(c.items.map((x) => x.name)));
  const svc = c.items.filter((x) => /<service name>/.test(x.name));
  assert.strictEqual(svc.length, 1, JSON.stringify(c.items.map((x) => x.name)));
  assert.deepStrictEqual(svc[0].at.map((p) => p.label).sort(), ["Botox in Raleigh", "Dermal Fillers"]);
});
t("a page that cannot be opened is listed, not guessed", async () => {
  const c = await run();
  assert.deepStrictEqual(c.unread.map((u) => u.name), ["Gone"]);
});
t("description without details: nothing compared, every gap under Needs Verification", async () => {
  const c = await run("<p>Please QA the site.</p>");
  // A social icon to facebook.com itself is wrong whatever the client's details are.
  const rest = c.items.filter((i) => !/Facebook's home page/.test(i.name));
  assert.strictEqual(c.items.length - rest.length, 1);
  assert.ok(rest.every((i) => i.level === 3), JSON.stringify(c.items.map((x) => [x.level, x.name])));
  assert.ok(find(c, /booking buttons? not compared/));
  assert.deepStrictEqual(c.missing.sort(), ["address", "booking", "cta", "email", "phone", "services", "social", "trademark"]);
  assert.strictEqual(S.clientInfoVerdict(c), "Needs attention");
});
t("services read from the site's treatments page; 'Book <service> Now' fits 'Book + Service name' on service pages", async () => {
  // The Dermal Fillers card opens the CoolSculpting page (a mislinked card, as on btyco.gogroth.com).
  PAGES["/treatments/"] = page(`<a href="/botox-in-raleigh/">Botox ®</a><a href="/coolsculpting/">Dermal Fillers</a><a href="/coolsculpting/">CoolSculpting</a>`);
  const desc = DESCRIPTION.replace(/<p><strong>Services\/Treatments:[\s\S]*?<\/p>/, `<p>7. What are the Services/Treatments? - List all out from below page<br>${B}/treatments/</p>`)
    .replace(/<p><strong>Approved CTA:[\s\S]*?<\/p>/, "<p>9. Is there specific approved CTA wording? - Book Your Consultation or Book + Service name for service page</p>");
  const c = await run(desc);
  delete PAGES["/treatments/"];
  const card = find(c, /"Dermal Fillers" on https:\/\/beautyco\.test\/treatments\/ opens a different service's page: CoolSculpting/);
  assert.ok(card && card.level === 3, c.items.map((x) => x.name).join(" | "));
  assert.ok(!find(c, /service pages? not in the task description/), "every service page is listed or linked");
  assert.ok(c.sources.some((s) => /3 services listed on https:\/\/beautyco\.test\/treatments\//.test(s)));
  assert.ok(!c.items.some((x) => /^Button says "[^"]*<service name>/.test(x.name)), "service-page buttons fit the pattern");
  const home = find(c, /Button says "Book Now"/);
  assert.ok(home && /"Book <service name>" on service pages/.test(home.name), home && home.name);
});
t("name differing from the TED client name is flagged for a person", async () => {
  const c = await run(undefined, { tedClientName: "Beauty Co Raleigh" });
  assert.strictEqual(find(c, /not the TED client name/).level, 3);
});
t("report: priority sections in order, every place with its link, missing details asked for", async () => {
  const c = await run(DESCRIPTION.replace(/<p><strong>Booking Link:[\s\S]*?<\/p>/, ""));
  const job = { draftId: "qa-test-1", payload: { liveUrl: B }, clientInfoCheck: c };
  const item = S.ONBOARDING_QA_CHECKLIST.find((x) => x.key === "client-info");
  const r = S.clientInfoItemReport(job, item, S.clientInfoVerdict(c));
  const m = r.text.indexOf("MUST FIX BEFORE LAUNCH"), s = r.text.indexOf("SHOULD FIX"), v = r.text.indexOf("NEEDS VERIFICATION");
  assert.ok(m > 0 && s > m && v > s, r.text);
  assert.ok(r.text.includes(`Home - ${B}/ - "`), "places carry the page link and nearby words");
  assert.ok(r.text.includes('Add a line "Booking Link: ..."'), r.text);
  assert.ok(r.text.includes("Passed ("));
  assert.ok(r.html.includes(`<a href="${B}/">`));
  assert.ok(/^Client Info Match - .*: Needs attention/.test(r.text));
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
