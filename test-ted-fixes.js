// The fixes that came out of TED 74635 (NUVO), in one place.
//
//   1. A JSON file keeps its own indentation. NUVO's home page was 2-space and
//      was written back at 4, so changing one heading was a 1,459-line diff.
//   2. "Change X to Y" is not attempted when X is not on the page. NUVO's files
//      had no "OUR PHILOSOPHY" (the beta site was showing another client's
//      content), and the planner changed a different heading instead.
//   3. The plan comment says what cannot be done as asked, instead of promising it.
//
// No network, no model.

process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const G = require("./gitops-json");
const R = require("./lib/ted/report");
const S = require("./server.js");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

console.log("\n1. a JSON file keeps its own indentation");

const doc = { schema_version: 1, elements: [{ id: "h1", elType: "widget", widgetType: "heading", settings: { title: "Advanced Medical Aesthetics" }, elements: [] }] };
const roundTrip = (written) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gj-indent-"));
  const pg = path.join(dir, "resources", "pages", "home");
  fs.mkdirSync(pg, { recursive: true });
  fs.writeFileSync(path.join(pg, "elementor.json"), written);
  const rel = "resources/pages/home/elementor.json" + G.SEP + "doc";
  G.writeVirtual(dir, rel, G.readVirtual(dir, rel).replace("Advanced Medical Aesthetics", "Our philosophy"));
  const after = fs.readFileSync(path.join(pg, "elementor.json"), "utf8");
  return { after, changed: after.split("\n").filter((l, i) => l !== written.split("\n")[i]) };
};

t("a 2-space file stays 2-space: one heading, one changed line", () => {
  const { after, changed } = roundTrip(JSON.stringify(doc, null, 2));
  assert.strictEqual(changed.length, 1, `${changed.length} lines changed`);
  assert.match(after, /^\{\n  "schema_version"/);
});
t("a tab-indented file stays tab-indented", () => {
  const { after, changed } = roundTrip(JSON.stringify(doc, null, "\t"));
  assert.strictEqual(changed.length, 1);
  assert.match(after, /^\{\n\t"schema_version"/);
});
t("a one-line file stays on one line", () => {
  const { after } = roundTrip(JSON.stringify(doc));
  assert.ok(!after.trim().includes("\n"));
});
t("the exporter's 4 spaces are still 4", () => {
  const { changed } = roundTrip(JSON.stringify(doc, null, 4));
  assert.strictEqual(changed.length, 1);
});
t("indentOf reads what a file uses", () => {
  assert.strictEqual(G.indentOf('{\n  "a": 1\n}'), 2);
  assert.strictEqual(G.indentOf('{\n    "a": 1\n}'), 4);
  assert.strictEqual(G.indentOf('{\n\t"a": 1\n}'), "\t");
  assert.strictEqual(G.indentOf('{"a":1}'), 0);
});

console.log("\n2. the text to replace must be on the page");

// What NUVO's home page view looked like: the hero heading, no "philosophy" anywhere.
const nuvoView = `<!--G99 abc123 title-->Advanced<br><span style="color:#b3893f;text-transform:uppercase;">Medical Aesthetics</span><br>Designed Around You<!--/G99 abc123-->`;
t("text that is not there is not found (the NUVO case)", () => {
  assert.strictEqual(S.literalPresent("OUR PHILOSOPHY", nuvoView), false);
});
t("text that is there is found, whatever its case or markup", () => {
  assert.strictEqual(S.literalPresent("medical aesthetics", nuvoView), true);
  assert.strictEqual(S.literalPresent("MEDICAL AESTHETICS", nuvoView), true);
});

console.log("\n2b. wording that is already on the page (TED 86119, Sandpoint)");

// The page file as the exporter writes it: escaped quotes, a ’, markup.
const sandpoint = `{"editor": "<p>You\\u2019re tired of pencils.<\\/p>\\n<p>At Refined Aesthetics, our permanent makeup artist offers this microblading semi-permanent treatment for <strong>$400<\\/strong>, including your 6-week touch-up appointment.<\\/p>"}`;
const asked = { literal: "At Refined Aesthetics, our permanent makeup artist offers this microblading semi-permanent treatment for $400, including your 6-week touch-up appointment.", replaces: "", pages: ["/services/microblading/"] };
t("the exact new wording, already there, is 'already in place' through escapes and markup", () => {
  assert.strictEqual(S.alreadyInPlace(asked, sandpoint), true);
});
t("a different price, a short value, or old words still there are not", () => {
  assert.strictEqual(S.alreadyInPlace({ ...asked, literal: asked.literal.replace("$400", "$450") }, sandpoint), false);
  assert.strictEqual(S.alreadyInPlace({ ...asked, literal: "$400" }, sandpoint), false);
  assert.strictEqual(S.alreadyInPlace({ ...asked, replaces: "You’re tired of pencils." }, sandpoint), false);
  assert.strictEqual(S.alreadyInPlace({ ...asked, literal: "" }, sandpoint), false);
});

const liveSnap = (text) => ({ views: { desktop: { elements: [
  { id: "heading", text, visible: true, fold: false, doc: { type: "wp-page" } },
] } } });
t("Git-only wording is not already in place when the live page still has the old wording", () => {
  const it = { ...asked, replaces: "Old sentence", literal: asked.literal };
  assert.strictEqual(S.alreadyInPlace(it, sandpoint, liveSnap("Old sentence")), false);
});
t("Git/live drift is identified before a rerun can silently skip the request", () => {
  const it = { replaces: "Old sentence", literal: "New sentence", pages: ["/"] };
  assert.strictEqual(S.gitLiveDrift(it, '{"title":"New sentence"}', liveSnap("Old sentence")), true);
  assert.strictEqual(S.gitLiveDrift(it, '{"title":"Old sentence"}', liveSnap("Old sentence")), false);
});
t("a merged PR with missing live items is classified separately from a diff miss", () => {
  const rows = [
    { title: "Heading", result: { status: "not_done", how: "browser" } },
    { title: "Style", result: { status: "not_done", how: "reviewed" } },
  ];
  assert.deepStrictEqual(S.liveVerificationMisses(rows).map((i) => i.title), ["Heading"]);
});
t("a merged-but-missing edit never tells the requester nothing changed", () => {
  const copy = S.editFailureCopy({ deployedSha: "af6bdb75", baseBranch: "beta" }, "Heading is missing");
  assert.match(copy, /merged into beta/i);
  assert.match(copy, /Heading is missing/);
  assert.doesNotMatch(copy, /Nothing was changed on the live site/i);
});

console.log("\n3. the result says what cannot be done as asked");

const checklist = { items: [
  { n: 1, action: "do", title: "Change the philosophy heading", pages: ["/"], result: { status: "not_done", note: '"OUR PHILOSOPHY" is not on / in this site\'s files, so nothing was changed for it.' } },
  { n: 2, action: "do", title: "Rename a menu item", pages: ["header"], result: { status: "done" } },
] };
const plan = R.outcomeComment(checklist, { assignee: { id: "15", name: "Apurva Ghute" } });
t("an impossible item is not counted as completed", () => {
  assert.match(plan, /Requested changes: 2<br>Completed: 1<br>Out of my capability: 1/);
});
t("it is listed as out of my capability, with the reason, and the assignee is tagged", () => {
  assert.match(plan, /Out of my capability<\/strong> <span data-member-id="15"/);
  assert.match(plan, /is not on \/ in this site&#39;s files|is not on \/ in this site's files/);
});

console.log("\n5. learnings from the runs of 2026-10-05");

t("a block that differs only in line endings is left byte for byte (amaniaesthetics.com PR #2)", () => {
  const doc = { elements: [{ id: "a1", elType: "widget", widgetType: "html", settings: { html: "<style>\r\n.logo { gap: 0; }\r\n</style>" } },
    { id: "h1", elType: "widget", widgetType: "heading", settings: { title: "Single Session / Maintenance" } }] };
  const view = G.renderDoc("x/elementor.json", G.collectDoc(doc)).replace(/\r\n/g, "\n").replace("Single Session / Maintenance", "Single Session / Maintenance+");
  const r = G.applyDoc(doc, view);
  assert.strictEqual(doc.elements[0].settings.html, "<style>\r\n.logo { gap: 0; }\r\n</style>");
  assert.strictEqual(doc.elements[1].settings.title, "Single Session / Maintenance+");
  assert.strictEqual(r.updated, 1);
  assert.deepStrictEqual(r.changedIds, ["h1"], "the edit says which element it changed, for the browser check");
});
t("the edit view says which screens a copy shows on, inherited from its section; the writer ignores the note", () => {
  const doc = { elements: [
    { id: "s1", elType: "container", settings: { hide_mobile: "hidden-mobile" }, elements: [{ id: "hd", elType: "widget", widgetType: "heading", settings: { title: "Book your consultation" } }] },
    { id: "s2", elType: "container", settings: { hide_desktop: "hidden-desktop", hide_tablet: "hidden-tablet" }, elements: [{ id: "hm", elType: "widget", widgetType: "heading", settings: { title: "Book your consultation" } }] },
    { id: "all", elType: "widget", widgetType: "heading", settings: { title: "Everywhere" } }] };
  const view = G.renderDoc("pages/home/elementor.json", G.collectDoc(doc));
  assert.ok(view.includes("<!-- shows on: desktop, tablet -->\n<!--G99 hd title-->"), view);
  assert.ok(view.includes("<!-- shows on: mobile only -->\n<!--G99 hm title-->"), view);
  assert.ok(!/shows on[^\n]*\n<!--G99 all/.test(view), "a block on every screen carries no note");
  const r = G.applyDoc(doc, view.replace("<!--G99 hm title-->Book your consultation", "<!--G99 hm title-->Reserve your visit"));
  assert.deepStrictEqual(r.changedIds, ["hm"]);
  assert.strictEqual(doc.elements[0].elements[0].settings.title, "Book your consultation", "the desktop copy is untouched");
});
t("a style rule added to a page's CSS names the element it aims at", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "g99-css-"));
  fs.mkdirSync(path.join(dir, "resources", "pages", "home"), { recursive: true });
  fs.writeFileSync(path.join(dir, "resources", "pages", "home", "elementor.json"), JSON.stringify({ elements: [], document_settings: { custom_css: ".a{color:red}" } }));
  const r = G.writeVirtual(dir, "resources/pages/home/elementor.json::css", ".a{color:red}\n@media (max-width: 767px){.elementor-element.elementor-element-ab12cd3 .elementor-heading-title{font-size:22px}}");
  assert.deepStrictEqual(r.changedIds, ["ab12cd3"]);
});
t("repository JSON reads as text: \\u2014 is an em dash (TED 86124)", () => {
  assert.strictEqual(S.readableJson('"Medical Gym Membership \\u2014 Tier 01+"'), '"Medical Gym Membership — Tier 01+"');
});
// The page as it renders: the page's own document, with the shared Breadcrumbs
// template (#221) inside it printing the page title as the big heading.
const amani = `<html><head><title>x</title></head><body>
<div data-elementor-type="wp-post" data-elementor-id="5583" class="elementor elementor-5583">
  <div class="elementor-element"><div data-elementor-type="container" data-elementor-id="221" class="elementor elementor-221"><h1 class="elementor-heading-title">EvolveX Body Contouring in Artesia, NM test</h1><nav>Home / EvolveX</nav></div></div>
  <div class="elementor-element"><h2 class="elementor-heading-title">Your Body Plan, Upgraded.</h2><p>EvolveX body contouring in Artesia, NM is a non-surgical treatment.</p></div>
</div></body></html>`;
t("a removed heading still printed only by a shared template is 'shared' (TED 86122)", () => {
  const s = S.sharedOnlyCopies(amani, "EvolveX Body Contouring in Artesia, NM");
  assert.strictEqual(s.state, "shared");
  assert.match(s.where, /#221/);
});
t("the same words inside a sentence do not count; the page's own heading does", () => {
  assert.strictEqual(S.sharedOnlyCopies(amani, "Your Body Plan, Upgraded.").state, "own");
  assert.strictEqual(S.sharedOnlyCopies(amani, "Not on this page at all").state, "gone");
  assert.strictEqual(S.sharedOnlyCopies("<p>no elementor here</p>", "anything").state, "unknown");
});

(async () => {
  const at = async (name, fn) => { try { await fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); } };
  await at("a dash in the asked wording is found in the change (TED 86124: 1 of 3 became 3 of 3)", async () => {
    const diff = ["+++ b/resources/astra-portfolios/evolvex/elementor.json",
      '-  "title": "Medical Gym Membership \\u2014 Tier 01",', '+  "title": "Medical Gym Membership \\u2014 Tier 01+",'].join("\n");
    const v = await S.verifyWork({ changes: [{ what: "Add + to Tier 01", where: "/evolvex/", literal: "Medical Gym Membership — Tier 01+", replaces: "Medical Gym Membership — Tier 01" }] }, diff, {}, "");
    assert.strictEqual(v.results[0].done, true, JSON.stringify(v.results[0]));
  });
  const sites = {
    "migraterevengemd.gogroth.com": { state: "none" },
    "revengemd.gogroth.com": { state: "connected", repo: "G99agency/revengemd.com", branch: "beta" },
    "hormonetherapyoforlando.gogroth.com": { state: "connected", repo: "G99agency/hormonetherapyoforlando.com", branch: "beta" },
    "hormonetherapyoforlando1.gogroth.com": { state: "none" },
    "contourmedicalaesthetics.gogroth.com": { state: "connected", repo: "G99agency/contourmedicalaesthetics.com", branch: "beta" },
    "slow.gogroth.com": { state: "unknown" },
    "partner.gogroth.com": { state: "none" },
  };
  const ask = async (u) => ({ host: new URL(u).host, ...sites[new URL(u).host] });
  const conn = (url, repo, text, branch = "beta") => S.checkSiteConnection(url, repo, branch, { ask, requestText: text, sameRepo: async () => false });
  await at("TED's beta site with no plugin stops the run (Revenge MD)", async () => {
    const r = await conn("https://migraterevengemd.gogroth.com", "G99agency/revengemd.com");
    assert.strictEqual(r.ok, false); assert.match(r.why, /no G99 GitOps plugin/);
    assert.strictEqual((await conn("https://revengemd.gogroth.com", "G99agency/revengemd.com")).ok, true);
  });
  await at("a site wired to another client's repo stops the run (Hormone Therapy / Contour)", async () => {
    const r = await conn("https://contourmedicalaesthetics.gogroth.com", "G99agency/hormonetherapyoforlando.com");
    assert.strictEqual(r.ok, false); assert.match(r.why, /deploys from G99agency\/contourmedicalaesthetics\.com/);
  });
  await at("the request naming the same site with a '1' that is not connected stops the run (TED 86126)", async () => {
    const r = await conn("https://hormonetherapyoforlando.gogroth.com", "G99agency/hormonetherapyoforlando.com", "Please update https://hormonetherapyoforlando1.gogroth.com/ text");
    assert.strictEqual(r.ok, false); assert.match(r.why, /request is about hormonetherapyoforlando1\.gogroth\.com, which is not connected/);
  });
  await at("another client's site named in the request is not a reason to stop; a site that cannot be asked is not blocked", async () => {
    assert.strictEqual((await conn("https://revengemd.gogroth.com", "G99agency/revengemd.com", "copy the layout of https://partner.gogroth.com/")).ok, true);
    const r = await conn("https://slow.gogroth.com", "G99agency/slow.com");
    assert.strictEqual(r.ok, true); assert.strictEqual(r.unknown, true);
  });
  await at("a renamed repository is the same repository: no stop (Elevate, TED 2326)", async () => {
    const ask2 = async (u) => ({ host: new URL(u).host, state: "connected", repo: "G99agency/elevatefunctionalmed.com", branch: "beta" });
    const asked = [];
    const same = async (a, b) => { asked.push([a, b]); return true; };
    const r = await S.checkSiteConnection("https://elevatefunctionalmedicine.gogroth.com", "G99agency/elevatefunctionalmedicine", "beta", { ask: ask2, sameRepo: same });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.renamedTo, "G99agency/elevatefunctionalmed.com");
    assert.deepStrictEqual(asked, [["G99agency/elevatefunctionalmed.com", "G99agency/elevatefunctionalmedicine"]]);
    const other = await S.checkSiteConnection("https://elevatefunctionalmedicine.gogroth.com", "G99agency/someoneelse.com", "beta", { ask: ask2, sameRepo: async () => false });
    assert.strictEqual(other.ok, false); assert.match(other.why, /deploys from G99agency\/elevatefunctionalmed\.com/);
    const unknown = await S.checkSiteConnection("https://elevatefunctionalmedicine.gogroth.com", "G99agency/elevatefunctionalmedicine", "beta", { ask: ask2, sameRepo: async () => null });
    assert.strictEqual(unknown.ok, false); assert.match(unknown.why, /GitHub could not be asked/);
  });
  await at("a site on another branch stops the run", async () => {
    const r = await conn("https://revengemd.gogroth.com", "G99agency/revengemd.com", "", "main");
    assert.strictEqual(r.ok, false); assert.match(r.why, /deploys the beta branch/);
  });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
