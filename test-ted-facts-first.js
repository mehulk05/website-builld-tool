// Facts first (Run Automation page, user 12 Nov 2026): before the check asks a
// person anything, what the request points at is looked up on the website and
// earlier in the same task, and used with where it came from. Asked only when it
// exists nowhere, or when places disagree or several match - never guessed.
//
// The site HTML below is a trimmed copy of freshfacesrx.gogroth.com (12 Nov):
// a Mindbody "Book Now" in the header, "Mon-Fri: 9AM-5PM" in the footer, an icon
// list that puts the days and the times on separate lines, and a phone number
// right before the street address.
//
// No network, no model.
"use strict";
const assert = require("assert");
const F = require("./lib/ted/site-facts");
const U = require("./lib/ted/understand");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

const HEADER = `<header><a href="/">Home</a><a href="/about/">About</a><a class="elementor-button" href="https://clients.mindbodyonline.com/consumerbooking?studioid=287790">Book Now</a></header>`;
const FOOTER = `<footer><p>Mon-Fri: 9AM-5PM</p><a href="tel:5038805755">(503) 880-5755</a><a href="/privacy-policy/">Privacy</a></footer>`;
const HOME = `<html><body>${HEADER}<h1>Physician-Led Medical Aesthetics</h1><h2>Body and Brain Wellness</h2>`
  + `<img src="/wp-content/uploads/2026/09/portland-300x200.webp" width="300"><img src="/wp-content/uploads/2026/09/portland.webp">`
  + `<img src="/wp-content/uploads/icon.svg"><p>Call (503) 880-5755 2235 NW Savier St, Portland, OR 97210</p>${FOOTER}</body></html>`;
const ABOUT = `<html><body>${HEADER}<h1>About</h1><img src="https://freshfacesrx.gogroth.com/wp-content/uploads/About-main.webp" alt="Our clinic">`
  + `<h2>Meet the team</h2><img data-src="/wp-content/uploads/Jodee-owner.webp" src="data:image/gif;base64,R0lG" alt="Jodee"><a href="/contact/">Contact us</a>${FOOTER}</body></html>`;
const CONTACT = `<html><body>${HEADER}<h1>Contact Us</h1><ul><li>Monday - Friday</li><li>9:00 am - 5:00 pm</li><li>Saturday</li><li>Closed</li></ul>`
  + `<a href="mailto:hello@freshfacesrx.com">Email us</a>${FOOTER}</body></html>`;
const SITE = { "/": HOME, "/about/": ABOUT, "/contact/": CONTACT };
const PAGES = [{ path: "/", title: "Home", slug: "home" }, { path: "/about/", title: "About", slug: "about" },
  { path: "/contact/", title: "Contact Us", slug: "contact" }, { path: "/botox/", title: "Botox", slug: "botox" }];
const fakeFetch = async (url) => {
  const p = new URL(url).pathname;
  return SITE[p] ? { ok: true, text: async () => SITE[p] } : { ok: false, text: async () => "" };
};

tests.push(["1. which pages are read", null]);

t("the home page always; then the pages the request names, by title or address", () => {
  assert.deepStrictEqual(F.pagesToRead(PAGES, "Use the same image as the About page").map((p) => p.path), ["/", "/about/"]);
  assert.deepStrictEqual(F.pagesToRead(PAGES, "link https://freshfacesrx.gogroth.com/botox/ here").map((p) => p.path), ["/", "/botox/"]);
});
t("\"the Botox page\" is the page titled \"Botox and Dysport\"; \"the main page\" picks nothing", () => {
  const pages = [...PAGES, { path: "/services/botox-and-dysport/", title: "Botox and Dysport", slug: "botox-and-dysport" }];
  assert.ok(F.pagesToRead(pages, "On the Botox page, use the same main image").some((p) => p.path === "/services/botox-and-dysport/"));
  assert.deepStrictEqual(F.pagesToRead(pages, "make the main page brighter").map((p) => p.path), ["/"]);
});
t("the contact page when the request is about hours, phone or address", () => {
  assert.deepStrictEqual(F.pagesToRead(PAGES, "update the timings in the footer").map((p) => p.path), ["/", "/contact/"]);
});
t("at most six pages", () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ path: `/service-${i}/`, title: `Service number ${i}`, slug: `service-${i}` }));
  assert.strictEqual(F.pagesToRead(many, many.map((p) => p.title).join(", ")).length, 6);
});

tests.push(["2. what a page shows", null]);

t("header and footer links, the footer hours and phone - read once, on the home page", () => {
  const f = F.pageFactsFromHtml(HOME, "https://freshfacesrx.gogroth.com/");
  assert.ok(f.header.links.some((l) => l.label === "Book Now" && /mindbodyonline/.test(l.url)));
  assert.deepStrictEqual(f.footer.hours, ["Mon-Fri: 9AM-5PM"]);
  assert.deepStrictEqual(f.footer.phones, ["(503) 880-5755"]);
});
t("pictures: full URLs, one per picture whatever its size, no icons, each with the heading above it", () => {
  const f = F.pageFactsFromHtml(HOME, "https://freshfacesrx.gogroth.com/");
  assert.deepStrictEqual(f.images.map((i) => i.src), ["https://freshfacesrx.gogroth.com/wp-content/uploads/2026/09/portland-300x200.webp"]);
  assert.strictEqual(f.images[0].under, "Body and Brain Wellness");
  const a = F.pageFactsFromHtml(ABOUT, "https://freshfacesrx.gogroth.com/about/", { skipChrome: true });
  assert.deepStrictEqual(a.images.map((i) => [i.src.split("/").pop(), i.alt, i.under]),
    [["About-main.webp", "Our clinic", "About"], ["Jodee-owner.webp", "Jodee", "Meet the team"]], "the lazy-loaded picture's real address");
});
t("another page: its own links only (the header and footer are not repeated)", () => {
  const a = F.pageFactsFromHtml(ABOUT, "https://freshfacesrx.gogroth.com/about/", { skipChrome: true });
  assert.deepStrictEqual(a.links.map((l) => l.label), ["Contact us"]);
  assert.strictEqual(a.header, null);
});
t("opening hours: on one line, or the days and the times on separate lines", () => {
  const c = F.pageFactsFromHtml(CONTACT, "https://freshfacesrx.gogroth.com/contact/", { skipChrome: true });
  assert.deepStrictEqual(c.hours, ["Monday - Friday 9:00 am - 5:00 pm", "Saturday Closed"]);
  assert.deepStrictEqual(c.emails, ["hello@freshfacesrx.com"]);
  assert.deepStrictEqual(F.hoursIn("Our hours\nTue-Sat 10am-6pm\nSun: Closed\nWe are closed on holidays"), ["Tue-Sat 10am-6pm", "Sun: Closed"]);
});
t("two locations' hours stay two, each with its location (freshfacesrx.gogroth.com footer)", () => {
  assert.deepStrictEqual(F.hoursIn("Portland Location\n(503) 880-5755\n2235 NW Savier St, Portland, OR 97210\nDaily: 9AM-6PM\nLake Oswego Location\n(971) 397-0319\nMon-Fri: 9AM-5PM"),
    ["Portland Location: Daily: 9AM-6PM", "Lake Oswego Location: Mon-Fri: 9AM-5PM"]);
});
t("a phone number once however it is written; the address not glued to the phone before it", () => {
  const f = F.pageFactsFromHtml(HOME, "https://freshfacesrx.gogroth.com/");
  assert.deepStrictEqual(f.phones, ["(503) 880-5755"]);
  assert.deepStrictEqual(f.addresses, ["2235 NW Savier St, Portland, OR 97210"]);
});
t("the site read: booking from the home page, and each named page's facts", async () => {
  const s = await F.siteFactsFor("https://freshfacesrx.gogroth.com", { pages: PAGES, text: "same hours as the Contact page, and the image from the About page", fetchImpl: fakeFetch });
  assert.ok(/mindbodyonline/.test(s.booking[0].url));
  assert.deepStrictEqual(s.pages.map((p) => p.path), ["/", "/about/", "/contact/"]);
  assert.deepStrictEqual(await F.siteFactsFor("", { fetchImpl: fakeFetch }), { booking: [], ctas: [], pages: [] });
});
t("a page that cannot be read is left out", async () => {
  const s = await F.siteFactsFor("https://freshfacesrx.gogroth.com", { pages: [...PAGES, { path: "/gone/", title: "Gone page" }], text: "the Gone page", fetchImpl: fakeFetch });
  assert.deepStrictEqual(s.pages.map((p) => p.path), ["/"]);
});

tests.push(["3. the check is told to use them, and to say where from", null]);

t("the prompt shows what the site shows, with the rule: facts first, never guess", async () => {
  const siteFacts = await F.siteFactsFor("https://freshfacesrx.gogroth.com", { pages: PAGES, text: "same hours as the Contact page and the About page image", fetchImpl: fakeFetch });
  const p = U.buildPrompt({ text: "x", imageCount: 0, inventory: "/", siteFacts, referenceContext: '{"earlierInTask":"Comment from Jefferson: [Screenshot 2]"}' });
  assert.match(p, /WHAT THE SITE SHOWS NOW/);
  assert.match(p, /PAGE \/contact\/ \(Contact Us\):\n {2}headings: "Contact Us"\n {2}opening hours: "Monday - Friday 9:00 am - 5:00 pm"; "Saturday Closed"/);
  assert.match(p, /footer opening hours: "Mon-Fri: 9AM-5PM"/);
  assert.match(p, /pictures \(in page order\): \[1\] https:\/\/freshfacesrx\.gogroth\.com\/wp-content\/uploads\/About-main\.webp alt "Our clinic" under "About"/);
  assert.match(p, /PAGE \/about\/ \(About\):[\s\S]*?opening hours: none in this page's own content \(the footer's are listed under PAGE \/\)/,
    "a page without hours says so, so the footer's are never credited to it");
  assert.match(p, /Never credit a page with what only its header or footer shows/);
  assert.match(p, /FACTS FIRST/);
  assert.match(p, /Never guess, never pick/);
  assert.match(p, /Ask for something only when it exists nowhere/);
  assert.match(p, /DO use it to settle what the request leaves open/);
  assert.match(p, /"source":""/);
});
t("the prompt stays bounded on a big site", () => {
  const big = { pages: Array.from({ length: 6 }, (_, k) => ({ path: `/p${k}/`, title: "", headings: [], hours: [], phones: [], emails: [], addresses: [], header: null, footer: null,
    images: Array.from({ length: 30 }, (_, i) => ({ src: `https://x.com/wp-content/uploads/a-very-long-picture-name-number-${i}-on-page-${k}.webp`, alt: "a".repeat(90), under: "b".repeat(70) })),
    links: Array.from({ length: 45 }, (_, i) => ({ label: "c".repeat(70), url: `https://x.com/${"d".repeat(60)}-${i}` })) })) };
  const p = U.buildPrompt({ text: "x", imageCount: 0, inventory: "/", siteFacts: big });
  const part = p.slice(p.indexOf("WHAT THE SITE SHOWS NOW"), p.indexOf("FACTS FIRST"));
  assert.ok(part.length < 15000, `${part.length} characters`);
});
t("a value said to come from the site that is not on it is asked, never used (Fresh Faces, made-up hours)", async () => {
  const siteFacts = await F.siteFactsFor("https://freshfacesrx.gogroth.com", { pages: PAGES, text: "hours on the Contact page; the About page image", fetchImpl: fakeFetch });
  const items = [
    { n: 1, title: "Footer hours", quote: "same hours as the Contact page", action: "do", literal: "Mon-Fri: 9AM-6PM, Sat: 10AM-4PM", source: "site footer" },
    { n: 2, title: "Footer hours", quote: "same hours as the Contact page", action: "do", literal: "Monday - Friday 9:00 am - 5:00 pm", source: "site /contact/: opening hours" },
    { n: 3, title: "Botox image", quote: "x", action: "do", literal: "https://freshfacesrx.gogroth.com/wp-content/uploads/About-main.webp", source: "site /about/ picture [1]" },
    { n: 4, title: "Booking", quote: "x", action: "do", literal: "", source: "site header: Book Now -> https://clients.mindbodyonline.com/consumerbooking?studioid=287790" },
    { n: 5, title: "Booking", quote: "x", action: "do", literal: "https://made-up-booking.example.com/", source: "site header: Book Now" },
    { n: 6, title: "Text", quote: "x", action: "do", literal: "Something new the sender wrote", source: "" },
  ];
  U.checkSourced(items, siteFacts);
  assert.deepStrictEqual(items.map((i) => i.action), ["question", "do", "do", "do", "question", "do"]);
  assert.match(items[0].question, /"Mon-Fri: 9AM-6PM, Sat: 10AM-4PM" was not found on the site/);
  assert.match(items[0].question, /The site shows: Mon-Fri: 9AM-5PM; Monday - Friday 9:00 am - 5:00 pm; Saturday Closed/);
  assert.strictEqual(items[0].needs.type, "text");
  assert.strictEqual(items[4].needs.type, "link");
  assert.strictEqual(items[0].source, "");
});
t("a link or value the sender gave is not asked about, whatever its source says (Gretchen 94688, Derm 97727)", async () => {
  const siteFacts = await F.siteFactsFor("https://freshfacesrx.gogroth.com", { pages: PAGES, text: "hours on the Contact page; the About page image", fetchImpl: fakeFetch });
  const request = "The client has a new booking portal: All Clinics URL https://gfacemd.portal.podium.com\nMangomint: https://booking.mangomint.com/832975?_gl=1*6ijfa";
  const items = [
    { n: 1, title: "Book Now to portal", quote: "x", action: "do", literal: "https://gfacemd.portal.podium.com", source: "site header: Book Now" },
    { n: 2, title: "Keep Mangomint", quote: "x", action: "do", literal: "https://booking.mangomint.com/832975", source: "site header: Book Now" },
    { n: 3, title: "Email link", quote: "x", action: "do", literal: "https://quoted-in-the-item.example.com/", source: "site footer", },
    { n: 4, title: "Made up", quote: "x", action: "do", literal: "https://made-up-booking.example.com/", source: "site header: Book Now" },
  ];
  items[2].quote = "point it at https://quoted-in-the-item.example.com/";
  U.checkSourced(items, siteFacts, request);
  assert.deepStrictEqual(items.map((i) => i.action), ["do", "do", "do", "question"]);
});
t("a page in the site's page list is on the site, even if no page read links to it (Gretchen TED 94688)", () => {
  // The Andover menu's Reviews goes to /reviews/ - the bug reported - so no page read links to /reviews-andover/.
  const siteFacts = { pages: [{ path: "/home-andover/", headings: [], hours: [], phones: [], emails: [], addresses: [], links: [{ label: "Reviews", url: "https://gfacemd.gogroth.com/reviews/" }], images: [] }], booking: [], ctas: [] };
  const pages = [{ path: "/", type: "home", slug: "home" }, { path: "/home-andover/", slug: "home-andover" }, { path: "/reviews-andover/", slug: "reviews-andover" },
    { path: "/reviews-mashpee/", slug: "reviews-mashpee" }, { path: "/reviews-boston/", slug: "reviews-boston" }];
  const opts = { pages, liveUrl: "https://gfacemd.gogroth.com" };
  const items = [
    { n: 1, title: "Fix Andover Reviews link", quote: "x", action: "do", literal: "https://gfacemd.gogroth.com/reviews-andover", source: "site page" },
    { n: 2, title: "Near miss", quote: "x", action: "do", literal: "https://gfacemd.gogroth.com/andover-reviews/", source: "site page", instruction: "Point Reviews to https://gfacemd.gogroth.com/andover-reviews/" },
    { n: 3, title: "Several", quote: "x", action: "do", literal: "https://gfacemd.gogroth.com/reviews/2/", source: "site page" },
    { n: 4, title: "Made up", quote: "x", action: "do", literal: "https://gfacemd.gogroth.com/testimonials-andover/", source: "site page" },
    { n: 5, title: "Another site", quote: "x", action: "do", literal: "https://other-example.com/reviews-andover/", source: "site page" },
  ];
  U.checkSourced(items, siteFacts, "", opts);
  assert.deepStrictEqual(items.map((i) => i.action), ["do", "do", "question", "question", "question"]);
  assert.strictEqual(items[1].literal, "https://gfacemd.gogroth.com/reviews-andover/");
  assert.match(items[1].instruction, /reviews-andover\//);
  assert.match(items[2].question, /Which of these pages is it\?/);
  assert.strictEqual(items[2].needs.type, "choice");
  assert.deepStrictEqual(items[2].needs.options, ["https://gfacemd.gogroth.com/reviews-andover/", "https://gfacemd.gogroth.com/reviews-mashpee/", "https://gfacemd.gogroth.com/reviews-boston/"]);
  assert.strictEqual(items[3].needs.type, "link");
});
t("mailto: and tel: are compared without the prefix", async () => {
  const siteFacts = { pages: [{ path: "/", headings: [], hours: [], phones: ["(803) 957-3005"], emails: ["info@clinic-example.com"], addresses: [], links: [], images: [] }], booking: [], ctas: [] };
  const items = [
    { n: 1, title: "Email clickable", quote: "x", action: "do", literal: "mailto:info@clinic-example.com", source: "site footer email" },
    { n: 2, title: "Phone", quote: "x", action: "do", literal: "tel:(803) 957-3005", source: "site footer phone" },
    { n: 3, title: "Other email", quote: "x", action: "do", literal: "mailto:nobody@else-example.com", source: "site footer email" },
  ];
  U.checkSourced(items, siteFacts, "");
  assert.deepStrictEqual(items.map((i) => i.action), ["do", "do", "question"]);
});
t("without site facts (the edit step, a webhook run) nothing is changed", () => {
  const items = [{ n: 1, title: "x", quote: "x", action: "do", literal: "made up", source: "site footer" }];
  U.checkSourced(items, { booking: [], ctas: [] });
  assert.strictEqual(items[0].action, "do");
});
t("\"/\" is the home page even when it is listed by its own address (Beyond Aesthetics TED 90873)", () => {
  assert.strictEqual(U.matchPage("/", [{ path: "/", type: "home", slug: "home" }]), "/");
  assert.strictEqual(U.matchPage("/", [{ path: "/home/", type: "page", slug: "home" }]), "/home/");
  assert.strictEqual(U.matchPage("https://x.gogroth.com/", [{ path: "/homepage/", type: "page", slug: "homepage" }]), "/homepage/");
  assert.strictEqual(U.matchPage("/", [{ path: "/about/", type: "page", slug: "about" }]), null);
});
t("an item keeps where its value came from", () => {
  const [it] = U.normalize({ items: [{ quote: "same hours as the contact page", title: "Footer hours", kind: "text", action: "do", pages: ["footer"],
    literal: "Monday - Friday 9:00 am - 5:00 pm", source: "site /contact/: opening hours 'Monday - Friday 9:00 am - 5:00 pm'" }] }, PAGES, 0, []).items;
  assert.strictEqual(it.source, "site /contact/: opening hours 'Monday - Friday 9:00 am - 5:00 pm'");
  assert.strictEqual(U.normalize({ items: [{ quote: "x", title: "x", kind: "text", action: "do" }] }, PAGES, 0, []).items[0].source, "");
});

tests.push(["4. the server's wiring", null]);

t("the check reads the site and keeps what it found; a run on one comment gets the task's earlier pictures", () => {
  const src = require("fs").readFileSync(require("path").join(__dirname, "server.js"), "utf8");
  assert.match(src, /readSite: true,[\s\S]{0,200}P\.tedSiteFacts = siteFacts/, "the pre-run check reads the pages the request names");
  assert.match(src, /job\.preflight\.found = checklist\.items\.filter\(\(i\) => i\.source/, "what it found, with where, for the page");
  assert.match(src, /tedRequestFrom\(taskId, \{ title: "", description: task\.description \|\| "" \}, before, \{ includeTaskMedia: true, prefix: "earlier" \}\)/);
  assert.match(src, /refImages: \[\.\.\.\(request\.media \|\| \[\]\)[\s\S]{0,220}\.\.\.earlierShots\]/);
  assert.match(src, /const name = `ted-\$\{taskId\}-\$\{prefix\}-\$\{n\}/, "earlier pictures do not overwrite the request's own");
});

(async () => {
  for (const [name, fn] of tests) {
    if (!fn) { console.log((pass + fail ? "\n" : "") + name); continue; }
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
