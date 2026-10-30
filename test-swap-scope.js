// Does an exact-pair swap stay inside what was asked for?
//
// The bug this covers: applyTextSwaps' ceiling is Infinity unless the caller
// sets maxHits, and only the content-review path ever did. So an ordinary edit
// replaced every occurrence it could find. "Change this one button from #bf9664
// to #1f2124" recoloured all ten occurrences of the brand tan on the NUVO home
// page — six of which were not buttons — while the request said in those words
// to leave the others alone. PR #101, reverted.
//
// The rule that catches it already existed: a single token (a bare word, a hex
// colour) may only be swapped where it is unique. It was simply never consulted,
// because it is only reached when a ceiling is set at all.

process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";
// Undo links are only minted when there is a secret to sign them with.
process.env.REVIEW_SECRET = process.env.REVIEW_SECRET || "test-review-secret";

const assert = require("assert");
const S = require("./server.js");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

// A stand-in for the NUVO home page: the brand tan used on one button and on
// several things that are not buttons.
const homePage = () => [{
  rel: "resources/pages/home/elementor.json",
  content: JSON.stringify({
    button: { background: "#bf9664" },
    heading: { color: "#bf9664" },
    divider: { color: "#bf9664" },
    icons: ["#bf9664", "#bf9664"],
    border: "#bf9664",
    css: ".c-btn{background:#bf9664}.c-rule{border-color:#bf9664}.c-tag{color:#bf9664}",
  }),
}];

const order = (replaces, literal, what) => ({ changes: [{ what: what || "colour change", replaces, literal }] });

// The options a live edit run now uses. write is captured rather than touching disk.
const editOpts = (sink, refused) => ({
  maxHits: S.EDIT_SWAP_MAX_HITS, refused, advisory: true,
  write: (rel, content) => sink.set(rel, content),
});

console.log("\nswap scope\n");

t("the ceiling is set for ordinary edits, not left at Infinity", () => {
  assert.strictEqual(typeof S.EDIT_SWAP_MAX_HITS, "number");
  assert.ok(S.EDIT_SWAP_MAX_HITS > 0, "a ceiling of 0 or NaN would read as unset and mean Infinity");
});

t("a hex colour used all over the page is NOT replaced everywhere", () => {
  const files = homePage(), written = new Map(), refused = [];
  const applied = S.applyTextSwaps(order("#bf9664", "#1f2124"), files, "/tmp", editOpts(written, refused));

  assert.strictEqual(applied.length, 0, "the blanket replace must not happen");
  assert.strictEqual(written.size, 0, "and nothing may be written");
  assert.ok(files[0].content.includes("#bf9664"), "the brand colour must survive untouched");
  assert.ok(!files[0].content.includes("#1f2124"), "and the new colour must not appear");
  assert.strictEqual(refused.length, 1, "the decision must be recorded, not silent");
  // 6 in the structured settings + 3 in the inline CSS.
  assert.strictEqual(refused[0].hits, 9, "and it must say how widespread the match was");
});

t("the decline reads as advisory, not as an instruction to the sender", () => {
  const refused = [];
  S.applyTextSwaps(order("#bf9664", "#1f2124"), homePage(), "/tmp", editOpts(new Map(), refused));
  // A reviewer is told to reselect; an edit is not refused at all, so telling
  // someone to "select the whole phrase" would describe an action nobody is
  // being asked to take.
  assert.match(refused[0].reason, /left to the planner/i);
  assert.doesNotMatch(refused[0].reason, /select the whole phrase/i);
});

t("a genuinely unique value still swaps", () => {
  const files = homePage(), written = new Map(), refused = [];
  const applied = S.applyTextSwaps(order("#f8f3ee", "#ffffff"), files, "/tmp", editOpts(written, refused));
  assert.strictEqual(applied.length, 0, "a value that is not present is simply not found");

  const files2 = [{ rel: "resources/pages/home/elementor.json", content: '{"button":{"background":"#bf9664"},"heading":{"color":"#1f2124"}}' }];
  const written2 = new Map(), refused2 = [];
  const applied2 = S.applyTextSwaps(order("#bf9664", "#1f2124"), files2, "/tmp", editOpts(written2, refused2));

  assert.strictEqual(applied2.length, 1, "one occurrence is unambiguous and must still be applied");
  assert.strictEqual(refused2.length, 0);
  assert.ok(files2[0].content.includes('"background":"#1f2124"'), "the button should have changed");
});

t("a repeated phrase under the ceiling still swaps", () => {
  const files = [{ rel: "a.json", content: "Book a Consultation ... Book a Consultation ... Book a Consultation" }];
  const written = new Map(), refused = [];
  const applied = S.applyTextSwaps(order("Book a Consultation", "Schedule a Visit"), files, "/tmp", editOpts(written, refused));

  assert.strictEqual(applied.length, 1, "a multi-word phrase repeated a few times is a normal edit");
  assert.strictEqual(refused.length, 0);
  assert.ok(!files[0].content.includes("Book a Consultation"));
});

t("a phrase over the ceiling is held back", () => {
  const many = Array(S.EDIT_SWAP_MAX_HITS + 1).fill("Book a Consultation").join(" ... ");
  const files = [{ rel: "a.json", content: many }];
  const written = new Map(), refused = [];
  const applied = S.applyTextSwaps(order("Book a Consultation", "Schedule a Visit"), files, "/tmp", editOpts(written, refused));

  assert.strictEqual(applied.length, 0);
  assert.strictEqual(refused.length, 1);
  assert.strictEqual(refused[0].hits, S.EDIT_SWAP_MAX_HITS + 1);
});

t("hits are counted across files, not per file", () => {
  const files = [
    { rel: "resources/pages/home/elementor.json", content: '{"a":"#bf9664"}' },
    { rel: "resources/pages/about/elementor.json", content: '{"a":"#bf9664"}' },
  ];
  const written = new Map(), refused = [];
  const applied = S.applyTextSwaps(order("#bf9664", "#1f2124"), files, "/tmp", editOpts(written, refused));

  assert.strictEqual(applied.length, 0, "one occurrence per file is still two occurrences");
  assert.strictEqual(refused[0].hits, 2);
});

t("the review path keeps its own stricter rules", () => {
  // Unchanged by this fix: a reviewer's correction is still capped at 5, still
  // visible-text only, and still told how to retype it.
  const files = [{ rel: "a.json", content: "tan tan tan" }];
  const refused = [];
  S.applyTextSwaps(order("tan", "charcoal"), files, "/tmp", { maxHits: 5, refused });
  assert.strictEqual(refused.length, 1);
  assert.match(refused[0].reason, /select the whole phrase/i);
});

t("the outcome comment says what was held back", () => {
  const job = {
    draftId: "edit-test", payload: { businessName: "NUVO Aesthetics Clinic v2", liveUrl: "https://example.com/" },
    swapDeclined: [{ n: 1, replaces: "#bf9664", literal: "#1f2124", hits: 10 }],
  };
  const text = S.tedOutcomeComment(job, { ok: true, detail: "done" });
  assert.match(text, /Held back from a blanket replace/i, "a silent decline is the same failure, quieter");
  assert.match(text, /#bf9664/);
  assert.match(text, /10 times/);
});

t("a run with nothing held back says nothing about it", () => {
  const job = { draftId: "edit-test", payload: { businessName: "X", liveUrl: "" }, swapDeclined: [] };
  const text = S.tedOutcomeComment(job, { ok: true, detail: "done" });
  assert.doesNotMatch(text, /Held back/i);
});

// edit-1790223652168: 0 of 1 items confirmed, and TED was still told
// "Change is live". An unconfirmed item must change the headline.
t("an item not found in the change is never reported as live", () => {
  const job = { draftId: "edit-test", payload: { businessName: "Beauty Co", liveUrl: "https://btyco.gogroth.com" } };
  const text = S.tedOutcomeComment(job, { ok: true, detail: "done", unconfirmed: ["Change the title"] });
  assert.doesNotMatch(text, /Change is live/);
  assert.match(text, /not confirmed/i);
  assert.match(text, /- Change the title/);
});

t("a merge whose deploy could not be checked is not reported as live", () => {
  const job = { draftId: "edit-test", payload: { businessName: "Beauty Co", liveUrl: "" }, deployUnconfirmed: true };
  const text = S.tedOutcomeComment(job, { ok: true, detail: "done" });
  assert.doesNotMatch(text, /Change is live/);
  assert.match(text, /deploy not confirmed/i);
});

// A TED-task outcome had no way back: the undo link only ever went on
// content-review comments. Every merged outcome now carries one.
const undoFrom = (text) => {
  const m = text.match(/Undo this change: \S+\/undo\?t=(\S+)/);
  return m ? S.verifyUndoToken(m[1]) : null;
};
const shipped = (extra) => ({
  draftId: "edit-1790228189956", prUrl: "https://github.com/G99agency/btyco.com/pull/6",
  editSummary: '"OUR PHILOSOPHY" -> "ABOUT US" in elementor.json::doc',
  payload: {
    businessName: "Beauty Co", liveUrl: "https://btyco.gogroth.com", githubRepo: "G99agency/btyco.com",
    siteId: "s1", themeSlug: "beauty-co", kind: "gitops", themePath: "resources", muPath: "",
    tedSubtaskId: "4242", requestedBy: "Yashwant",
  },
  ...extra,
});

for (const [name, job, outcome] of [
  ["live", shipped(), { ok: true, detail: "done" }],
  ["deployed but not confirmed", shipped(), { ok: true, detail: "done", unconfirmed: ["Change the title"] }],
  ["merged, deploy not confirmed", shipped({ deployUnconfirmed: true }), { ok: true, detail: "done" }],
]) {
  t(`a "${name}" outcome carries a working undo link`, () => {
    const d = undoFrom(S.tedOutcomeComment(job, outcome));
    assert.ok(d, "no verifiable undo link in the comment");
    assert.strictEqual(d.src, "edit");
    assert.strictEqual(d.repo, "G99agency/btyco.com");
    assert.strictEqual(d.pr, "6");
    assert.strictEqual(d.taskId, "4242", "the undo must answer on the subtask the outcome went to");
    // The GitOps shape rides along — guessing web/app/themes/<slug> is what
    // made every undo on a GitOps site abort as "outside the theme".
    assert.strictEqual(d.siteKind, "gitops");
    assert.strictEqual(d.themePath, "resources");
    assert.strictEqual(d.jobId, "edit-1790228189956");
  });
}

t("a failed run has nothing to undo and offers no link", () => {
  const text = S.tedOutcomeComment(shipped(), { ok: false, detail: "boom" });
  assert.doesNotMatch(text, /Undo this change/);
});

t("a PR merged before live verification failed still offers a safe undo link", () => {
  const text = S.tedOutcomeComment(shipped({ deployedSha: "af6bdb75" }), { ok: false, detail: "live page still has old text" });
  assert.ok(undoFrom(text), "the merged PR must remain reversible from TED");
  assert.match(text, /live page still has old text/);
});

t("a run with no pull request offers no link", () => {
  const text = S.tedOutcomeComment(shipped({ prUrl: "" }), { ok: true, detail: "done" });
  assert.doesNotMatch(text, /Undo this change/);
});

t("the content-review undo link now carries the site's shape too", () => {
  const job = shipped({ reviewRefused: [] });
  job.payload = { ...job.payload, tedTaskId: "77", reviewPath: "/", workOrder: { changes: [{ replaces: "a", literal: "b" }] } };
  const d = undoFrom(S.tedReviewOutcomeComment(job, { ok: true }));
  assert.ok(d, "no verifiable undo link in the review comment");
  assert.strictEqual(d.src, undefined, "review links keep their original wording");
  assert.strictEqual(d.themePath, "resources");
});

t("an undo token that has been tampered with is refused", () => {
  const tok = S.mintUndoToken({ repo: "a/b", pr: 1, src: "edit" });
  const [body, sig] = tok.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url")), repo: "evil/x" })).toString("base64url");
  assert.strictEqual(S.verifyUndoToken(`${forged}.${sig}`), null);
  assert.ok(S.verifyUndoToken(tok));
});

// The TED screenshot used to be the site root's hero whatever was edited.
const PAGE = [
  '<div data-elementor-type="header"><div class="elementor-element e-con e-parent" data-id="hdr1">',
  '<a href="/about-us/" title="About Us">About Us</a></div></div>',
  '<div data-elementor-type="wp-page">',
  '<div class="elementor-element e-con e-parent" data-id="hero1"><h1>Welcome</h1></div>',
  '<div class="elementor-element e-con e-parent" data-id="sec2"><div class="e-con e-child" data-id="kid">',
  '<h2>ABOUT US</h2><p>Skin &amp; body care</p></div></div></div>',
].join("");

t("the screenshot targets the section holding the new wording, not the hero", () => {
  assert.strictEqual(S.sectionSelectorFor(PAGE, ["Skin & body care"]), '[data-id="sec2"]');
});

t("a body match beats the same words in the header menu", () => {
  assert.strictEqual(S.sectionSelectorFor(PAGE, ["About Us"]), '[data-id="sec2"]');
});

t("wording that is not on the page gives no section, so the whole page is taken", () => {
  assert.strictEqual(S.sectionSelectorFor(PAGE, ["nowhere to be found"]), null);
});

t("the page comes from the files the run changed", () => {
  assert.strictEqual(S.changedPagePath({ payload: {}, editPlan: [{ path: "resources/pages/about-us/elementor.json" }] }), "/about-us/");
  assert.strictEqual(S.changedPagePath({ payload: {}, editPlan: [{ path: "resources/pages/home/elementor.json::doc" }] }), "/");
  assert.strictEqual(S.changedPagePath({ payload: {}, editPlan: [], swapFiles: ["resources/pages/contact/elementor.json"] }), "/contact/");
});

// ---- "where" narrows a repeated phrase to the section it names ---------------
// The bug this covers (NUVO PR #221): "On the homepage hero, change the button
// text 'Book a Visit' to 'Book Your Visit'. Change nothing else." changed three
// buttons — the hero's, the top menu's and the mobile menu's — because a phrase
// under the ceiling was replaced everywhere and `where` was never consulted.
console.log("\nswap scope: the named place\n");

// The shape of the NUVO home page's editable view: one G99 widget per section,
// the button text far below the section tag that names it.
const nuvoHome = () => [{
  rel: "resources/pages/home/elementor.json::doc",
  content: [
    '<!--G99 w1 html--><header class="c-nav"><nav><ul><li><a href="/about/">About</a></li></ul>',
    '<a href="/contact/" class="c-nav__book">Book a Visit</a></nav></header><!--/G99 w1-->',
    '<!--G99 w2 html--><div class="nav-drawer"><a href="/about/">About</a>',
    '<a href="/contact/" class="nav-drawer__book">Book a Visit</a></div><!--/G99 w2-->',
    '<!--G99 w3 html--><section class="hero" aria-label="Welcome"><div class="hero__media"><img src="x.webp" alt="clinic interior"></div>',
    '<div class="hero__scrim"></div><div class="hero__body"><span class="eyebrow">LEHI, UTAH</span><h1>A Modern,<br><em>Innovative</em> Space</h1>',
    '<p>' + "Welcome to our clinic, where we focus on natural, lasting results. ".repeat(12) + '</p>',
    '<div class="btn-wrap"><a href="/contact/" class="btn">Book a Visit</a><a href="/about/" class="btn btn--ghost">Our Story</a></div></div></section><!--/G99 w3-->',
    '<!--G99 w4 html--><footer class="site-footer"><p>Questions? Call us.</p></footer><!--/G99 w4-->',
  ].join("\n"),
}];
const placeOrder = (where, extra) => ({ changes: [{
  what: "Change the button text", where, replaces: "Book a Visit", literal: "Book Your Visit", ...(extra || {}),
}] });
const editPlaceOpts = (sink, refused) => ({ ...editOpts(sink, refused), placeScope: true });
const count = (s, x) => s.split(x).length - 1;

t("'homepage hero' changes only the hero's button", () => {
  const files = nuvoHome(), refused = [];
  const applied = S.applyTextSwaps(placeOrder("homepage hero"), files, "/tmp", editPlaceOpts(new Map(), refused));
  const out = files[0].content;
  assert.strictEqual(applied.length, 1);
  assert.strictEqual(count(out, "Book Your Visit"), 1, "exactly one button may change");
  assert.ok(/class="btn">Book Your Visit/.test(out), "and it must be the hero's");
  assert.ok(/c-nav__book">Book a Visit/.test(out), "the top-menu button stays as it was");
  assert.ok(/nav-drawer__book">Book a Visit/.test(out), "and so does the mobile-menu button");
  assert.strictEqual(refused.length, 0);
});

t("'the menu' changes both menu buttons and leaves the hero alone", () => {
  const files = nuvoHome();
  S.applyTextSwaps(placeOrder("the menu"), files, "/tmp", editPlaceOpts(new Map(), []));
  const out = files[0].content;
  assert.strictEqual(count(out, "Book Your Visit"), 2);
  assert.ok(/class="btn">Book a Visit/.test(out), "the hero button is not in the menu");
});

t("a 'where' that names only a page narrows nothing, as before", () => {
  const files = nuvoHome();
  S.applyTextSwaps(placeOrder("homepage"), files, "/tmp", editPlaceOpts(new Map(), []));
  assert.strictEqual(count(files[0].content, "Book Your Visit"), 3,
    "'on the homepage' says which page, not which copy — a changed phone number must still change everywhere");
});

t("an explicit 'everywhere' overrides the named place", () => {
  const files = nuvoHome();
  S.applyTextSwaps(placeOrder("homepage hero", { everywhere: true }), files, "/tmp", editPlaceOpts(new Map(), []));
  assert.strictEqual(count(files[0].content, "Book Your Visit"), 3);
});

t("a named place that holds none of the copies changes nothing and says so", () => {
  const files = nuvoHome(), refused = [], written = new Map();
  const applied = S.applyTextSwaps(placeOrder("the footer"), files, "/tmp", editPlaceOpts(written, refused));
  assert.strictEqual(applied.length, 0, "guessing a copy outside the footer is the mistake this prevents");
  assert.strictEqual(written.size, 0);
  assert.strictEqual(count(files[0].content, "Book Your Visit"), 0);
  assert.strictEqual(refused.length, 1);
  assert.match(refused[0].reason, /none of them is in "the footer"/);
  assert.match(refused[0].reason, /left to the planner/i);
});

t("a single copy is never narrowed away", () => {
  // One occurrence is already unambiguous; the place check exists for repeats.
  const files = [{ rel: "a::doc", content: '<footer class="site-footer"><a class="btn">Book a Visit</a></footer>' }];
  const applied = S.applyTextSwaps(placeOrder("homepage hero"), files, "/tmp", editPlaceOpts(new Map(), []));
  assert.strictEqual(applied.length, 1);
  assert.ok(files[0].content.includes("Book Your Visit"));
});

t("the place rule is off unless the caller asks for it", () => {
  // The review path picks its copy by index instead; it must not change here.
  const files = nuvoHome();
  S.applyTextSwaps(placeOrder("homepage hero"), files, "/tmp", editOpts(new Map(), []));
  assert.strictEqual(count(files[0].content, "Book Your Visit"), 3);
});

// TED 92867 (Beauty Co, 28 Oct): "All service pages: change the heading
// 'Frequently Asked Questions' to 'FAQs'". 31 pages, one heading each. The item's
// pages were passed as the swap's "where", their address words ("services",
// "raleigh") read as section names, no copy sat in a section by those names, so
// the swap was refused — and one plan over 31 pages found nothing to change.
console.log("\nthe same change on many pages (TED 92867)\n");

const SLUGS = Array.from({ length: 31 }, (_, i) => `service-${i}-in-raleigh-nc`);
const servicePages = () => SLUGS.map((slug, i) => ({
  rel: `resources/portfolio/${slug}/elementor.json::doc`,
  content: `<!-- G99 EDITABLE VIEW -->\n<!--G99 h${i}a title-->Service ${i} in Raleigh, NC<!--/G99 h${i}a-->\n`
    + `<!--G99 f${i}b title-->Frequently Asked Questions<!--/G99 f${i}b-->\n<!--G99 q${i}c tab_title-->How long does it last?<!--/G99 q${i}c-->\n`,
}));
// The work order a TED run builds from its checklist item.
const tedOrder = (quote, pages) => ({ changes: [{ n: 1, what: "Shorten FAQ heading to FAQs on all service pages", where: pages.join(", "), placeFree: true,
  everywhere: pages.length > 1 && S.TED_WANTS_EVERY.test(quote), replaces: "Frequently Asked Questions", literal: "FAQs" }] });
const tedOpts = (sink, refused, files) => ({ maxHits: 60, refused, advisory: true, loose: true, placeScope: true,
  scope: () => files.map((f) => f.rel), write: (rel, content) => sink.set(rel, content) });

t("every service page's FAQ heading changes, though the addresses name no section", () => {
  const files = servicePages(), written = new Map(), refused = [];
  const pages = SLUGS.map((s) => `/services/${s}/`);
  const done = S.applyTextSwaps(tedOrder("All service pages: change the heading", pages), files, "/tmp", tedOpts(written, refused, files));
  assert.strictEqual(refused.length, 0, refused.map((r) => r.reason).join(" | "));
  assert.strictEqual(written.size, 31);
  assert.strictEqual(done[0].files.length, 31);
  for (const f of files) assert.ok(f.content.includes(">FAQs<") && !f.content.includes("Frequently Asked Questions"));
});
t("before the fix: the same order read the addresses as places and refused", () => {
  const files = servicePages(), written = new Map(), refused = [];
  const order = tedOrder("All service pages", SLUGS.map((s) => `/services/${s}/`));
  delete order.changes[0].placeFree; order.changes[0].everywhere = false;
  S.applyTextSwaps(order, files, "/tmp", tedOpts(written, refused, files));
  assert.strictEqual(written.size, 0);
  assert.match(refused[0].reason, /none of them is in/);
});
t("'all service pages' over 60 copies still changes every one of them", () => {
  const many = Array.from({ length: 70 }, (_, i) => ({ rel: `resources/portfolio/p${i}/elementor.json::doc`,
    content: `<!--G99 f${i} title-->Frequently Asked Questions<!--/G99 f${i}-->` }));
  const written = new Map(), refused = [];
  S.applyTextSwaps(tedOrder("Change it on every service page", many.map((_, i) => `/p${i}/`)), many, "/tmp", tedOpts(written, refused, many));
  assert.strictEqual(written.size, 70, refused.map((r) => r.reason).join(" | "));
});
t("one page and no 'all': the ceiling still holds", () => {
  const one = [{ rel: "resources/pages/home/elementor.json::doc",
    content: Array.from({ length: 70 }, (_, i) => `<!--G99 x${i} title-->Frequently Asked Questions<!--/G99 x${i}-->`).join("\n") }];
  const written = new Map(), refused = [];
  S.applyTextSwaps(tedOrder("Homepage: change the button", ["/"]), one, "/tmp", tedOpts(written, refused, one));
  assert.strictEqual(written.size, 0);
  assert.match(refused[0].reason, /too many to change blindly/);
});

t("a change planned on one page is repeated on each page's same view, and a shared block once", () => {
  const files = SLUGS.slice(0, 5).map((s) => `resources/portfolio/${s}/elementor.json::style`).concat(["resources/templates/cta-1/elementor.json::doc"]);
  const dirs = S.itemPageDirs(files);
  assert.deepStrictEqual(dirs, SLUGS.slice(0, 5).map((s) => `resources/portfolio/${s}`), "templates are not pages");
  const planned = [{ path: `${dirs[0]}/elementor.json::style`, op: "modify", instruction: "Make the FAQ heading bold" },
    { path: "resources/templates/cta-1/elementor.json::doc", op: "modify", instruction: "…" }];
  const out = S.spreadPlan(planned, dirs[0], dirs, new Set(files));
  assert.deepStrictEqual(out.map((f) => f.path).sort(), files.slice().sort());
  assert.ok(out.every((f) => f.instruction), "each page gets the instruction");
});
t("a page without that view is skipped, not invented", () => {
  const files = ["resources/portfolio/a/elementor.json::style", "resources/portfolio/b/elementor.json::doc"];
  const out = S.spreadPlan([{ path: "resources/portfolio/a/elementor.json::style", op: "modify" }], "resources/portfolio/a", S.itemPageDirs(files), new Set(files));
  assert.deepStrictEqual(out.map((f) => f.path), ["resources/portfolio/a/elementor.json::style"]);
});

// TED 92841 (Beauty Co, 28 Oct): four menu changes made, then the check-the-work
// retry re-planned "Gift Cards bigger" into the header's styles; that file had no
// item, its failure threw, and the run ended with nothing on the site.
console.log("\none failing file does not end the run (TED 92841)\n");

t("a retry's failing file is skipped, so the first pass's changes still go out", () => {
  assert.strictEqual(S.fileFailureOwner(undefined, { retry: true }, [{ n: 1 }]), "skip");
  assert.strictEqual(S.fileFailureOwner(undefined, { retry: true }, null), "skip", "an email or Studio edit's retry too");
});
t("on a checklist run a file with no item is skipped; an item's file is that item's answer", () => {
  assert.strictEqual(S.fileFailureOwner(undefined, {}, [{ n: 1 }]), "skip");
  assert.strictEqual(S.fileFailureOwner({ n: 2 }, {}, [{ n: 2 }]), "item");
});
t("a plain one-plan edit still fails as it did", () => {
  assert.strictEqual(S.fileFailureOwner(undefined, {}, null), "throw");
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exitCode = fail ? 1 : 0;
