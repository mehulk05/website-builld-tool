// Ask first, then run once (Run Automation page, user 12 Nov 2026): relaxed
// guardrails for a run a person started, embed code the team pasted, the
// "needs" each question carries, and the site's own booking links.
"use strict";
const assert = require("assert");
const G = require("./lib/ted/guardrails");
const U = require("./lib/ted/understand");
const F = require("./lib/ted/site-facts");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log("  ok   " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + "\n       " + String(e.message).split("\n").join("\n       ")); }
};
const PAGES = [{ path: "/", type: "home", slug: "home" }, { path: "/financing/", type: "page", slug: "financing" },
  { path: "/privacy-policy/", type: "page", slug: "privacy-policy" }, { path: "/pdrn/", type: "service", slug: "pdrn" },
  { path: "/about/", type: "page", slug: "about" }];

console.log("1. relaxed guardrails (a person started the run)");
const footer = { kind: "text", quote: "FOOTER, please update the disclaimer to: The information on this website is for general informational purposes", title: "Update the footer disclaimer", pages: ["footer"] };
t("a footer disclaimer: blocked by the webhook, allowed on a manual run", () => {
  assert.ok(G.blockedReason(footer));
  assert.strictEqual(G.blockedReason(footer, { relaxed: true }), null);
});
t("a legal page: blocked by the webhook, allowed on a manual run", () => {
  const it = { kind: "text", quote: "Update the second paragraph", title: "Update text", pages: ["/privacy-policy/"] };
  assert.ok(G.blockedReason(it));
  assert.strictEqual(G.blockedReason(it, { relaxed: true }), null);
});
t("embed code: allowed only for an item that asks for or places pasted code", () => {
  const ask = { kind: "section", quote: "add the Apply with Cherry button embed code here", title: "Add Cherry button", pages: ["/financing/"] };
  assert.ok(G.blockedReason(ask, { relaxed: true }), "no needs/embed: still blocked");
  assert.strictEqual(G.blockedReason({ ...ask, needs: { type: "code" } }, { relaxed: true }), null);
  assert.strictEqual(G.blockedReason({ ...ask, embed: true }, { relaxed: true }), null);
  assert.ok(G.blockedReason({ ...ask, embed: true }), "webhook run: blocked");
});
t("deleting pages, redirects and hiding pages stay blocked on a manual run", () => {
  for (const q of ["Please remove ALL pages of PDRN/Exosome Add-On across the beta site", "add a redirect to https://x.com", "set the about page to noindex", "remove the booking form"]) {
    assert.ok(G.blockedReason({ kind: "section", quote: q, title: q, pages: ["/pdrn/"], embed: true }, { relaxed: true }), q);
  }
});

console.log("2. the change itself: only the code the team pasted");
const SNIP = '<script src="https://pay.withcherry.com/widget.js"></script>\n<div id="cherry-apply"></div>';
const DIFF = '+++ b/resources/pages/financing/elementor.json\n+  "html": "<script src=\\"https://pay.withcherry.com/widget.js\\"></script>\\n<div id=\\"cherry-apply\\"></div>"';
t("the pasted <script> passes", () => {
  assert.deepStrictEqual(G.checkChange({ diff: DIFF, allowedSnippets: [SNIP] }).problems, []);
});
t("without a pasted snippet it is stopped, as before", () => {
  assert.ok(G.checkChange({ diff: DIFF }).problems.some((p) => /<script>/.test(p)));
});
t("any other <script> or <iframe> is still stopped", () => {
  const more = DIFF + '\n+<script src="https://evil.example/x.js"></script>\n+<iframe src="https://evil.example/"></iframe>';
  const p = G.checkChange({ diff: more, allowedSnippets: [SNIP] }).problems;
  assert.ok(p.some((x) => /<script>/.test(x)) && p.some((x) => /<iframe>/.test(x)), p.join("; "));
});
t("a link to the pasted code's host is the sender's, not a new website", () => {
  const d = '+++ b/resources/pages/financing/elementor.json\n+  "url": "https://pay.withcherry.com/apply/123"';
  assert.deepStrictEqual(G.checkChange({ diff: d, allowedSnippets: ['<a href="https://pay.withcherry.com/apply/123">Apply</a>'] }).newHosts, []);
  assert.deepStrictEqual(G.checkChange({ diff: d }).newHosts, ["pay.withcherry.com"]);
});

console.log("3. what each question needs back");
const norm = (items, opts) => U.normalize({ items }, PAGES, 0, [], opts).items;
t("a question keeps its needs; a do item has none", () => {
  const [q, d] = norm([
    { quote: "add the Apply with Cherry button", title: "Cherry button", kind: "section", action: "question", question: "Please paste the Cherry embed code.", pages: ["/financing/"], needs: { type: "code", what: "Cherry embed code" } },
    { quote: "change x to y", title: "Text", kind: "text", action: "do", pages: ["/about/"], replaces: "x", literal: "y", needs: { type: "text" } },
  ], { relaxed: true });
  assert.deepStrictEqual(q.needs, { type: "code", what: "Cherry embed code", options: [] });
  assert.strictEqual(d.needs, null);
});
t("an unknown needs type is dropped; a question without one asks for words or a link", () => {
  const [a, b] = norm([
    { quote: "?", title: "Unclear", kind: "text", action: "question", question: "Which one?", pages: ["/about/"], needs: { type: "video" } },
    { quote: "link it", title: "Booking link", kind: "link", action: "question", question: "Where should it go?", pages: ["/about/"] },
  ]);
  assert.strictEqual(a.needs.type, "text");
  assert.strictEqual(b.needs.type, "link");
});
t("a choice with fewer than two options becomes words", () => {
  const [a, b] = norm([
    { quote: "?", title: "Pick", kind: "text", action: "question", question: "Which?", pages: ["/about/"], needs: { type: "choice", options: ["Only one"] } },
    { quote: "?", title: "Pick", kind: "text", action: "question", question: "Which?", pages: ["/about/"], needs: { type: "choice", options: ["Portland", "Lake Oswego"] } },
  ]);
  assert.strictEqual(a.needs.type, "text");
  assert.deepStrictEqual(b.needs.options, ["Portland", "Lake Oswego"]);
});
t("a code-made question (no page found) gets a needs type", () => {
  const [a] = norm([{ quote: "change the title", title: "Title", kind: "text", action: "do", pages: ["/nowhere/"], replaces: "a", literal: "b" }]);
  assert.strictEqual(a.action, "question");
  assert.strictEqual(a.needs.type, "text");
});
t("a person item keeps needs (a photo the team can give); a blocked one loses it", () => {
  const [p, blk] = norm([
    { quote: "add Emma with her photo", title: "Emma's photo", kind: "image-swap", action: "person", owner: "content", reason: "No photo attached", pages: ["/about/"], needs: { type: "photo", what: "Emma's headshot" } },
    { quote: "Please remove ALL pages of PDRN", title: "Delete PDRN pages", kind: "section", action: "do", pages: ["/pdrn/"], needs: { type: "text" } },
  ], { relaxed: true });
  assert.strictEqual(p.needs.type, "photo");
  assert.strictEqual(blk.action, "person");
  assert.strictEqual(blk.needs, null);
});
t("embed is kept only on a manual run's do item", () => {
  const raw = { quote: "add the Cherry button", title: "Cherry", kind: "section", action: "do", pages: ["/financing/"], literal: SNIP, embed: true };
  assert.strictEqual(norm([raw], { relaxed: true })[0].embed, true);
  assert.strictEqual(norm([raw])[0].embed, false, "webhook run: the code is never placed as an embed (and checkChange stops a <script>)");
  // Asked for in words, the webhook still refuses it outright.
  assert.strictEqual(norm([{ ...raw, quote: "add the Cherry embed code" }])[0].action, "person");
});
t("the footer disclaimer is a do item on a manual run, a person's on the webhook", () => {
  const raw = { ...footer, action: "do", replaces: "old", literal: "The information on this website is for general informational purposes" };
  assert.strictEqual(norm([raw], { relaxed: true })[0].action, "do");
  assert.strictEqual(norm([raw])[0].action, "person");
});

console.log("4. the prompt");
t("relaxed: legal wording allowed, embed code asked for; strict prompt unchanged", () => {
  const relaxed = U.buildPrompt({ text: "x", imageCount: 0, inventory: "/", relaxed: true });
  const strict = U.buildPrompt({ text: "x", imageCount: 0, inventory: "/" });
  assert.ok(/Legal wording .* is ordinary text on this run/.test(relaxed));
  assert.ok(/"needs": \{"type": "code"\}/.test(relaxed));
  assert.ok(/change a legal page or legal wording/.test(strict));
  assert.ok(!/ordinary text on this run/.test(strict));
});
t("the site's booking links are in the prompt, with the rule to use them", () => {
  const p = U.buildPrompt({ text: "x", imageCount: 0, inventory: "/", siteFacts: { booking: [{ label: "Book Now", url: "https://clients.mindbodyonline.com/x", where: "header" }], ctas: [] } });
  assert.ok(p.includes('"Book Now" -> https://clients.mindbodyonline.com/x (header)'));
  assert.ok(/use that link: put it in "literal" and make the item "do"/.test(p));
  assert.ok(!U.buildPrompt({ text: "x", imageCount: 0, inventory: "/" }).includes("LINKS THE SITE ALREADY USES (from its home page)"));
});

console.log("5. the site's own booking links");
const HOME = `<html><body>
  <div data-elementor-type="header"><nav><a href="/about/">About</a>
    <a class="elementor-button" href="https://clients.mindbodyonline.com/consumerbooking?studioid=287790&#038;x=1#/SelectServices">Book Now</a>
    <a href="https://clients.mindbodyonline.com/asp/main_shop.asp?pMode=2">Gift Cards</a></nav></div>
  <div data-elementor-type="wp-page">
    <a class="elementor-button" href="https://example-spa.com/request/">Request a Consultation</a>
    <a href="/appointment-policies/">Appointment Policies</a>
    <a class="elementor-button" href="/services/">Explore Services</a>
    <a href="tel:5035550100">Call to book</a>
  </div></body></html>`;
const facts = F.linksFromHtml(HOME, "https://example-spa.com/");
t("finds the header's Book Now first, with its booking system", () => {
  assert.strictEqual(facts.booking[0].label, "Book Now");
  assert.strictEqual(facts.booking[0].where, "header");
  assert.strictEqual(facts.booking[0].provider, "Mindbody");
  assert.strictEqual(facts.booking[0].url, "https://clients.mindbodyonline.com/consumerbooking?studioid=287790&x=1#/SelectServices");
});
t("finds booking words on the site's own pages", () => {
  assert.ok(facts.booking.some((b) => b.label === "Request a Consultation" && b.where === "page"));
});
t("a gift card shop, a policies page and a phone number are not booking links", () => {
  assert.ok(!facts.booking.some((b) => /Gift|Polic|Call/.test(b.label)), facts.booking.map((b) => b.label).join(", "));
});
t("other buttons are listed as buttons", () => {
  assert.ok(facts.ctas.some((c) => c.label === "Explore Services" && c.url === "https://example-spa.com/services/"));
});
t("no page, no links", async () => {
  assert.deepStrictEqual(F.linksFromHtml("", "https://x.com/"), { booking: [], ctas: [] });
});

(async () => {
  const none = await F.siteFacts("not a url");
  t("siteFacts with no address reads nothing", () => assert.deepStrictEqual(none, { booking: [], ctas: [] }));
  const failing = await F.siteFacts("https://x.example", async () => { throw new Error("offline"); });
  t("siteFacts on a site that cannot be reached reads nothing", () => assert.deepStrictEqual(failing, { booking: [], ctas: [] }));
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
