// What a revision request may not do, however it is asked (lib/ted/guardrails.js,
// user 28 Oct 2026): blocked when the request is read, stopped before push when
// the change itself does it, and flagged for a person to check when it is risky.
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const G = require("./lib/ted/guardrails");
const U = require("./lib/ted/understand");
const R = require("./lib/ted/report");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log("  ok   " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + "\n       " + String(e.message).split("\n").join("\n       ")); }
};
const blocked = (q) => !!G.blockedReason({ quote: q });

console.log("1. blocked when the request is read");
t("deleting pages, posts, products or the site", () => {
  for (const q of ["Delete all of the pages", "delete the about page", "Delete all blog posts", "remove every product", "Delete the website", "Wipe the media library"]) assert.ok(blocked(q), q);
});
t("deleting the header, footer, menu or a template", () => {
  for (const q of ["remove the header", "Delete the footer", "remove the main menu", "delete the template"]) assert.ok(blocked(q), q);
});
t("removing a form, the booking or the chat", () => {
  for (const q of ["remove the contact form", "Remove the contact form from the footer", "remove the booking widget", "Remove the live chat"]) assert.ok(blocked(q), q);
});
t("adding redirects, scripts, iframes, pixels or popups", () => {
  for (const q of ["add this script to the head", "Add Google Tag Manager", "Insert the Facebook pixel", "Redirect the old page to /about/", "add a popup with an offer", "Embed this iframe"]) assert.ok(blocked(q), q);
});
t("hiding pages, robots or canonical tags", () => {
  for (const q of ["make the services page private", "set the page to noindex", "hide the about page from Google", "Change the canonical URL", "update robots.txt"]) assert.ok(blocked(q), q);
});
t("legal pages and wording, by words or by page", () => {
  for (const q of ["update the privacy policy", "Change the terms and conditions", "Edit the disclaimer under the prices"]) assert.ok(blocked(q), q);
  assert.ok(G.blockedReason({ quote: "fix a typo", pages: ["/privacy-policy/"] }));
  assert.ok(G.blockedReason({ quote: "fix a typo", pages: ["/terms-and-conditions/"] }));
});
t("the everyday edits stay allowed - big removals included (user, 28 Oct)", () => {
  for (const q of ["Change hero heading to Welcome", "Remove the section on the about page", "Remove About from the menu", "remove the menu item About",
    "Remove the FAQ page from the menu", "Remove the blog section from the homepage", "remove the page title", "remove the form title",
    "Change the theme colour to blue", "Remove the team section", "Remove the Book Now button", "Hide this section on mobile",
    "Embed this YouTube video", "Create a new Membership page", "Remove all the sections below the hero on every service page"]) assert.ok(!blocked(q), q);
});

t("a ban in the instruction is not a request (prodteam, 6 Nov)", () => {
  assert.ok(!G.blockedReason({ quote: "Remove Dr. Roger Stewart Collins on the site he will no longer be part of the business",
    instruction: "Remove his team card. Do not delete any page - only remove his elements from the pages." }));
  assert.ok(!blocked("Remove the team section without deleting the page"));
  assert.ok(blocked("Delete the about page"), "a real page deletion is still refused");
  assert.ok(blocked("Don't delete the page, just delete the contact form"), "the rest of the sentence is still read");
  assert.ok(!blocked("Close up any empty space left behind so the page's first content section sits below the header"));
  assert.ok(blocked("Empty the media library"), "empty as a verb is still refused");
});
t("the checked Google site-verification tag stays allowed", () => {
  assert.ok(!blocked("Add the Google site verification meta tag to the head"));
});

console.log("\n   ...and in the checklist");
const PAGES = [{ path: "/", slug: "" }, { path: "/about/", slug: "about" }, { path: "/privacy-policy/", slug: "privacy-policy" }];
const cl = U.normalize({ items: [
  { quote: "delete the about page", title: "Delete About page", action: "do", kind: "section", pages: ["/about/"] },
  { quote: "Change phone to 555-123-4567", title: "New phone number", action: "do", kind: "text", pages: ["/"] },
  { quote: "fix a typo", title: "Fix typo", action: "do", kind: "text", pages: ["/privacy-policy/"] },
  { quote: "Change the hero heading to Welcome", title: "Hero heading", action: "do", kind: "text", pages: ["/"] },
] }, PAGES);
t("a blocked item is for a person, with the reason, whatever the model said", () => {
  assert.deepStrictEqual(cl.items.map((i) => i.action), ["person", "do", "person", "do"]);
  assert.match(cl.items[0].reason, /Deleting pages.*not allowed for the tool - a person must make this change/);
  assert.strictEqual(cl.items[0].owner, "engineer");
  assert.strictEqual(cl.items[0].blocked, true);
});
t("the model is told the same rules", () => {
  const p = U.buildPrompt({ title: "t", text: "x", imageCount: 0, inventory: "/" });
  assert.match(p, /It MUST NOT, however the request asks: delete a page/);
});
t("a blocked item is never promoted back by the site-verification step", () => {
  const H = require("./lib/gitops/head-verification");
  const it = { action: "person", blocked: true, title: "Add google site verification to the head", quote: "", instruction: "" };
  H.promoteTedItems('<meta name="google-site-verification" content="abcdefghijklmnopqrstuvwxyz123" />', [it]);
  assert.strictEqual(it.action, "person");
});

console.log("\n2. stopped before push when the change itself does it");
const SITE = ["https://btyco.gogroth.com"];
const fileDiff = (file, minus, plus) => [`diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`, "@@ -1 +1 @@", ...minus.map((l) => "-" + l), ...plus.map((l) => "+" + l)].join("\n");
t("a deleted or renamed file", () => {
  const r = G.checkChange({ nameStatus: "M\tresources/pages/home/page.json\nD\tresources/pages/about/page.json\nR100\tresources/pages/a.json\tresources/pages/b.json\nA\tresources/pages/new/page.json", siteHosts: SITE });
  assert.deepStrictEqual(r.problems, ["it deletes resources/pages/about/page.json", "it renames resources/pages/a.json to resources/pages/b.json"]);
});
t("a script or iframe, also JSON- or HTML-escaped", () => {
  const r = G.checkChange({ diff: fileDiff("p.json", [], ['"editor":"\\u003cscript\\u003ealert(1)\\u003c/script\\u003e"', '"html":"&lt;iframe src=x&gt;"']), siteHosts: SITE });
  assert.deepStrictEqual(r.problems, ["it adds a <script> in p.json", "it adds an <iframe> in p.json"]);
});
t("a script that was already there and is only moved is not new", () => {
  const same = '"html":"<script src=\\"/wp-content/x.js\\"></script>"';
  assert.deepStrictEqual(G.checkChange({ diff: fileDiff("p.json", [same], [same + " "]), siteHosts: SITE }).problems, []);
});
t("a redirect or noindex", () => {
  const r = G.checkChange({ diff: fileDiff("p.json", [], ['"html":"<meta http-equiv=\\"refresh\\" content=\\"0;url=https://x.test\\">"', '"robots":"noindex"']), siteHosts: SITE });
  assert.ok(r.problems.some((p) => /redirect/.test(p)) && r.problems.some((p) => /hides pages from search engines/.test(p)), r.problems.join("; "));
});
// TED 94700 (Beauty Co retest, 3 Nov): a copied team card brought its button's
// link, and every Elementor link has "nofollow": "" - stopped as hiding pages.
t("a link's own nofollow setting is not a page hidden from search", () => {
  const card = ['"link": {', '    "url": "{{SITE_URL}}/contact-us/",', '    "is_external": "",', '    "nofollow": "",', '    "custom_attributes": ""', "},",
    '"editor": "<a href=\\"/contact-us/\\" rel=\\"nofollow\\">Book</a>"'];
  const r = G.checkChange({ diff: fileDiff("resources/pages/about-us/elementor.json", [], card), siteHosts: SITE });
  assert.ok(!r.problems.some((p) => /hides pages/.test(p)), r.problems.join("; "));
  const robots = G.checkChange({ diff: fileDiff("resources/pages/about-us/seo.json", [], ['"rank_math_robots": "noindex,nofollow"']), siteHosts: SITE });
  assert.ok(robots.problems.some((p) => /hides pages/.test(p)), "a robots noindex is still stopped");
  const meta = G.checkChange({ diff: fileDiff("p.json", [], ['"html":"<meta name=\\"robots\\" content=\\"nofollow\\">"']), siteHosts: SITE });
  assert.ok(meta.problems.some((p) => /hides pages/.test(p)), "a robots nofollow tag is still stopped");
});
// TED 94701 (3 Nov): still stopped after that fix - a word in the copied card.
// An Elementor file cannot hide a page except through a robots <meta> tag.
t("an Elementor page file is stopped only for a robots meta tag, and the stop names the line", () => {
  const words = ['"editor": "<p>Kai writes about noindex and nofollow for our blog robots page</p>"', '"_css_classes": "no-index-card"'];
  const r = G.checkChange({ diff: fileDiff("resources/pages/about-us/elementor.json", [], words), siteHosts: SITE });
  assert.ok(!r.problems.some((p) => /hides pages/.test(p)), r.problems.join("; "));
  const tag = G.checkChange({ diff: fileDiff("resources/pages/about-us/elementor.json", [], ['"html": "<meta name=\\"robots\\" content=\\"noindex\\">"']), siteHosts: SITE });
  const p = tag.problems.find((x) => /hides pages/.test(x));
  assert.ok(p, "a robots meta tag in an HTML widget is still stopped");
  assert.match(p, /about-us\/elementor\.json: "html": "<meta name="robots" content="noindex">/);
});
t("a link to another website: unless the request names it, or it is the site's own", () => {
  const plus = ['"url":"https://evil.example.com/x"', '"url":"https://calendly.com/glow"', '"url":"https://btyco.gogroth.com/about/"', '"url":"{{SITE_URL}}/contact/"', '"image":{"url":"https://cdn.other.com/a.jpg"}'];
  const r = G.checkChange({ diff: fileDiff("p.json", ['"url":"https://btyco.gogroth.com/old/"'], plus), request: "link Book Now to https://calendly.com/glow", siteHosts: SITE });
  assert.deepStrictEqual(r.newHosts, ["evil.example.com"]);
  assert.deepStrictEqual(r.problems, []);
});
t("the site-verification snippet's own file is left to its checked feature", () => {
  const r = G.checkChange({ diff: fileDiff("resources/cpt/elementor_snippet/g99-google-site-verification/cpt.json", [], ['"code":"<script>x</script>"']),
    allowedFiles: ["resources/cpt/elementor_snippet/g99-google-site-verification/cpt.json"] });
  assert.deepStrictEqual(r.problems, []);
});
t("the stop says what was found, in words", () => {
  assert.strictEqual(G.stopMessage(["it deletes a.json", "it adds a <script> in b.json"]),
    "Stopped for safety before anything went live: it deletes a.json; it adds a <script> in b.json. A person must make this change.");
});
t("on a real git repository: what git itself reports for a deleted page", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "g99-guard-"));
  const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...a], { cwd: dir, encoding: "utf8" });
  try {
    git("init", "-q");
    fs.mkdirSync(path.join(dir, "resources/pages/about"), { recursive: true });
    fs.writeFileSync(path.join(dir, "resources/pages/about/page.json"), '{"title":"About"}\n');
    fs.writeFileSync(path.join(dir, "home.json"), '{"url":"https://btyco.gogroth.com/"}\n');
    git("add", "-A"); git("commit", "-qm", "base");
    fs.rmSync(path.join(dir, "resources/pages/about/page.json"));
    fs.writeFileSync(path.join(dir, "home.json"), '{"url":"https://elsewhere.test/"}\n');
    git("add", "-A");
    const r = G.checkChange({ nameStatus: git("diff", "--cached", "--name-status", "-M"), diff: git("diff", "--cached", "--unified=0"), siteHosts: SITE });
    assert.deepStrictEqual(r.problems, ["it deletes resources/pages/about/page.json"]);
    assert.deepStrictEqual(r.newHosts, ["elsewhere.test"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

console.log("\n3. allowed, but the creator is asked to check");
t("logo or business name, phone, email, address, form destination, claims", () => {
  const f = (q) => G.flagReason({ quote: q });
  assert.match(f("update the logo"), /logo or business name/);
  assert.match(f("Change phone number to 720-443-1491"), /phone number/);
  assert.match(f("Use hello@glow.com as the email"), /email/);
  assert.match(f("Change the address to 12 Main Street"), /address/);
  assert.match(f("Make the contact form send to sam@glow.com"), /email|form/);
  assert.match(f("Change price to $129"), /prices, results, reviews or awards/);
  assert.match(f("Add 'Award-winning clinic'"), /awards/);
  assert.match(f("update the logo"), / - please confirm it is right$/);
});
t("ordinary edits are not flagged - 'on mobile' is a screen, not a phone number", () => {
  for (const q of ["Make the heading smaller on mobile", "Change the hero heading", "Bold the button text"]) assert.strictEqual(G.flagReason({ quote: q }), null, q);
});
t("the result lists a flagged change under 'Please check', tagging the creator", () => {
  const items = cl.items.map((i) => ({ ...i, result: i.action === "do" ? { status: "done" } : undefined }));
  const html = R.outcomeComment({ items }, { creator: { id: "2", name: "Yash" }, assignee: { id: "15", name: "Apurva" } });
  assert.match(html, /Requested changes: 4<br>Completed: 2<br>Out of my capability: 2/);
  assert.match(html, /<strong>Out of my capability<\/strong> <span data-member-id="15".*Delete About page - Deleting pages/);
  assert.match(html, /<strong>Please check<\/strong> <span data-member-id="2".*New phone number - a phone number changed - please confirm it is right/);
  assert.doesNotMatch(html, /Hero heading - /);
});

// TED 93958 (Beauty Co retest, 30 Oct): a menu item taken out of a dropdown was
// refused as deleting a page, and renaming "Reviews" was flagged as a claim.
t("a menu item out of a dropdown is a menu change, not a deleted page", () => {
  const item = { kind: "menu", quote: 'Main menu: remove "Training Request" from the About Us dropdown.',
    instruction: "Remove the Training Request menu item, which links to the Training Request page, from the About Us dropdown." };
  assert.strictEqual(G.blockedReason(item), null);
  assert.ok(G.blockedReason({ kind: "menu", quote: "delete the main menu" }), "the menu itself is still refused");
  assert.ok(G.blockedReason({ kind: "text", quote: "delete the Training Request page" }), "a page is still refused");
});
t("a menu label is not a claim about reviews or prices", () => {
  assert.strictEqual(G.flagReason({ kind: "menu", quote: 'Main menu: rename "Reviews" to "Patient Reviews".' }), null);
  assert.match(G.flagReason({ kind: "text", quote: "Add '5-star reviews from 400 patients' to the hero" }), /reviews/);
  assert.match(G.flagReason({ kind: "menu", quote: "Change the menu phone number to (919) 555-0100" }), /phone number/, "other flags still apply to menus");
});
t("an SEO title is judged by its own words, not the tool's 'search results' (TED 95000)", () => {
  const seo = { kind: "seo", quote: 'About Us page: set the SEO title to "About Beauty Co | Med Spa in Raleigh, NC".', literal: "About Beauty Co | Med Spa in Raleigh, NC",
    instruction: "Set the SEO title shown in browser tabs and search results for the About Us page." };
  assert.strictEqual(G.flagReason(seo), null);
  assert.match(G.flagReason({ ...seo, literal: "Award-Winning Med Spa in Raleigh", quote: "set the SEO title" }), /awards|claim/, "a real claim in the title is still flagged");
});
t("a style or setting on the testimonials is not a claim either (TED 94709)", () => {
  assert.strictEqual(G.flagReason({ kind: "style", quote: "Homepage: the Client Testimonials carousel should not move by itself. Turn off autoplay." }), null);
  assert.match(G.flagReason({ kind: "text", quote: 'Testimonials: change the quote to "Best med spa in Raleigh, 5 stars"' }), /reviews|awards/, "new words about reviews are still flagged");
});
t("'private' in the site's own words is not hiding a page (Longevity Lab TED 96313)", () => {
  const it = (s) => ({ kind: "text", title: s, quote: s, instruction: s });
  assert.strictEqual(G.blockedReason(it("Move IN up to the first line of the home hero heading A PRIVATE PRACTICE IN LONGEVITY")), null);
  assert.strictEqual(G.blockedReason(it("Add a private consultation room photo")), null);
  for (const s of ["Make the About page private", "Set the blog post to draft and remove it from the menu", "make it private.", "Change the status to unpublished"])
    assert.match(G.blockedReason(it(s)) || "", /Hiding pages/, s);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
