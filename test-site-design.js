// Site design v5 (SITE-DESIGN-CONTRACT.md): page kinds, the same-kind rule, the one inventory, stuck runs, templates
// as each page's layout, and the content rules for template sections the old page has no content for.
// Real pages from Aivi Aesthetics #2365 (aiviaesthetics.gogroth.com, 26 Nov 2026).
const assert = require("assert");
const W = require("./lib/theme-migration/website");
const TM = require("./lib/theme-migration/index");
const REF = require("./lib/theme-migration/references");
const TPL = require("./lib/theme-migration/templateCheck");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};

t("kinds: Aivi's Home and Botox are not Locations; service-area pages are", () => {
  const k = (path, type) => W.kindOf({ path, type });
  assert.strictEqual(k("/", "Locations"), "home");
  assert.strictEqual(k("/botox-dysport/", "Locations"), "service");
  assert.strictEqual(k("/xeomin/", "Service"), "service");
  assert.strictEqual(k("/regenerative-aesthetics/", "Locations"), "service");
  assert.strictEqual(k("/skin-tightening/", "Other"), "service", "Aivi's scan filed it under Other");
  assert.strictEqual(k("/new-patient-leads/", "Forms & booking"), "other");
  assert.strictEqual(k("/service-areas/encino/dermaplaning-encino/", "Locations"), "location");
  assert.strictEqual(k("/calabasas-med-spa-services/", "Locations"), "location");
  assert.strictEqual(k("/services/", "Service"), "service-hub");
  assert.strictEqual(k("/contact/", "Core"), "contact");
  assert.strictEqual(k("/about/", "Core"), "about");
  assert.strictEqual(k("/blog/", "Blog"), "blog");
  assert.strictEqual(k("/med-spa-blog/benefits-of-botox/", "Blog"), "blog");
  assert.strictEqual(k("/privacy-policy/", "Utility"), "other");
  assert.strictEqual(k("/specials/", "Offers"), "other");
  assert.strictEqual(k("/sample-page/", "Core"), "other");
});

t("same kind only: Home cannot follow Botox; Xeomin can; a URL is classified by its path", () => {
  const bad = W.checkReference("home", { slug: "botox-dysport", type: "Locations" });
  assert.deepStrictEqual({ ok: bad.ok, error: bad.error, refKind: bad.refKind }, { ok: false, error: "kind_mismatch", refKind: "service" });
  assert.ok(/colours and fonts only/.test(bad.message), bad.message);
  assert.strictEqual(W.checkReference("service", { slug: "botox-dysport", type: "Locations" }).ok, true);
  assert.strictEqual(W.checkReference("home", { url: "https://aiviaesthetics.gogroth.com/botox-dysport/" }).ok, false);
  assert.strictEqual(W.checkReference("home", { url: "https://aiviaesthetics.gogroth.com/" }).ok, true);
  assert.strictEqual(W.checkReference("nonsense", { slug: "x" }).error, "bad_kind");
});

t("planPage: a hand-forced layout of another kind is used for colours and fonts only", () => {
  const refs = [{ id: "r1", file: "ref-1.html", label: "/botox-dysport/", slug: "botox-dysport", url: "/botox-dysport/", type: "Locations", role: "layout" }];
  const home = REF.planPage({ slug: "home", pageType: "Core" }, { refs, defaults: [] });
  assert.strictEqual(home.layout, null);
  assert.strictEqual(home.brand.length, 1);
  assert.strictEqual(home.brand[0].why, "another kind of page: colours and fonts only");
  const xeo = REF.planPage({ slug: "xeomin", pageType: "Service" }, { refs, defaults: [] });
  assert.ok(xeo.layout && xeo.layout.slug === "botox-dysport" && xeo.template, "Xeomin takes Botox as its template");
});

t("stuck: running with no heartbeat for 6 h; paused or fresh is not", () => {
  const now = Date.parse("2026-11-26T10:00:00Z");
  assert.strictEqual(W.isStale({ status: "running", heartbeatAt: "2026-11-24T04:30:00Z" }, now), true);
  assert.strictEqual(W.isStale({ status: "running", heartbeatAt: "2026-11-26T08:00:00Z" }, now), false);
  assert.strictEqual(W.isStale({ status: "paused", heartbeatAt: "2026-11-24T04:30:00Z" }, now), false);
  assert.strictEqual(W.isStale({ status: "running", heartbeatAt: null, lastPageAt: "2026-11-24T05:35:00Z" }, now), true);
});

// status() as the engine returns it for Aivi, cut down.
const aivi = (migration) => ({
  clientKey: "aiviaesthetics.gogroth.com", betaUrl: "https://aiviaesthetics.gogroth.com",
  pages: [
    { slug: "home", path: "/", title: "AIVI Aesthetics", type: "Locations", design: "new", source: "tool" },
    { slug: "contact", path: "/contact/", title: "Contact Us", type: "Core", design: "new", source: "beta" },
    { slug: "botox-dysport", path: "/botox-dysport/", title: "Botox® in Agoura Hills, CA", type: "Locations", design: "new", source: "tool" },
    { slug: "xeomin", path: "/xeomin/", title: "xeomin", type: "Service", design: "old", source: "beta" },
    { slug: "daxxify", path: "/daxxify/", title: "Daxxify", type: "Locations", design: "old", source: "tool" },
    { slug: "about", path: "/about/", title: "About Us", type: "Core", design: "old", source: "beta" },
    { slug: "sample-page", path: "/sample-page/", title: "Sample Page", type: "Core", design: "empty", empty: true },
  ],
  migration,
});

t("one inventory: counts, kinds, template notes and page context from one payload", () => {
  const w = W.buildWebsite({ status: aivi(null), now: Date.parse("2026-11-26T10:00:00Z"),
    templates: [{ kind: "service", ref_slug: "botox-dysport", auto: true }, { kind: "home", ref_slug: "home", auto: true }],
    contexts: [{ slug: "xeomin", context: "Only for adults; no prices." }],
    designs: [{ job_id: "restyle-2", created_at: "2026-11-24T04:30:00Z", name: "New design" }, { job_id: "build-1", created_at: "2026-10-22T00:00:00Z", name: "Old design" }] });
  assert.deepStrictEqual(w.counts, { total: 6, inNew: 3, moving: 0, inOld: 3, missing: 0, empty: 0, attention: 0 });
  assert.strictEqual(w.design.new.jobId, "restyle-2");
  assert.strictEqual(w.design.old.length, 1);
  const by = Object.fromEntries(w.pages.map((p) => [p.slug, p]));
  assert.strictEqual(by["botox-dysport"].kind, "service");
  assert.strictEqual(by["botox-dysport"].note, "Service template");
  assert.strictEqual(by.home.kind, "home");
  assert.strictEqual(by.xeomin.context, "Only for adults; no prices.");
  assert.ok(!by["sample-page"], "empty placeholder stubs are not pages");
  assert.strictEqual(w.templates.find((x) => x.kind === "service").title, "Botox® in Agoura Hills, CA");
  assert.strictEqual(w.run, null);
});

t("one inventory: a page edited outside TED is new + outside; a 404 page is missing; a live placeholder is empty (Aivi, 1 Dec 2026)", () => {
  const st = { clientKey: "aivi", betaUrl: "https://a.test", pages: [
    { slug: "about", path: "/about/", title: "About Us", design: "new", outside: true },
    { slug: "chemical-peels", path: "/chemical-peels/", title: "Chemical peels", design: "missing", liveWhy: "the page is not on the beta site (404)" },
    { slug: "concerns", path: "/concerns/", title: "Concerns", design: "empty" },
    { slug: "acne-scar-subcision", path: "/acne-scar-subcision/", title: "Acne scar", design: "old", liveWhy: "draws its own header and menu" }] };
  const w = W.buildWebsite({ status: st });
  const by = Object.fromEntries(w.pages.map((p) => [p.slug, p]));
  assert.deepStrictEqual([by.about.design, by.about.outside], ["new", true]);
  assert.strictEqual(by["chemical-peels"].design, "missing");
  assert.strictEqual(by.concerns.design, "empty");
  assert.deepStrictEqual([by["acne-scar-subcision"].design, by["acne-scar-subcision"].liveWhy], ["old", "draws its own header and menu"]);
  assert.deepStrictEqual(w.counts, { total: 4, inNew: 1, moving: 0, inOld: 1, missing: 1, empty: 1, attention: 0 });
});

t("one inventory: Aivi's 2-day-old run shows its pages as stuck, with a date", () => {
  const m = { id: 7, status: "running", phase: "theme", createdAt: "2026-11-24T04:30:00Z", heartbeatAt: "2026-11-24T05:35:00Z",
    counts: { running: 2 }, pages: [{ slug: "xeomin", status: "running", updatedAt: "2026-11-24T05:35:00Z" }, { slug: "daxxify", status: "running", updatedAt: "2026-11-24T05:35:00Z" }] };
  const w = W.buildWebsite({ status: aivi(m), now: Date.parse("2026-11-26T10:00:00Z") });
  assert.strictEqual(w.run.stale, true);
  assert.deepStrictEqual(w.counts, { total: 6, inNew: 3, moving: 0, inOld: 1, missing: 0, empty: 0, attention: 2 });
  const x = w.pages.find((p) => p.slug === "xeomin");
  assert.deepStrictEqual({ design: x.design, note: x.note }, { design: "stuck", note: "no report since 2026-11-24" });
  const fresh = W.buildWebsite({ status: aivi({ ...m, heartbeatAt: "2026-11-26T09:55:00Z" }), now: Date.parse("2026-11-26T10:00:00Z") });
  assert.strictEqual(fresh.pages.find((p) => p.slug === "xeomin").design, "moving");
  const ok = W.buildWebsite({ status: aivi({ ...m, status: "awaiting_ok", heartbeatAt: "2026-11-26T09:55:00Z" }), now: Date.parse("2026-11-26T10:00:00Z") });
  assert.strictEqual(ok.pages.find((p) => p.slug === "xeomin").note, "waiting for your OK on the first page");
});

t("templates become each page's layout; the team's run-wide layout wins; the template page itself is skipped", () => {
  const typeOf = (s) => ({ xeomin: "Service", daxxify: "Locations", "botox-dysport": "Locations", about: "Core" }[s] || "Pages");
  const tpls = [{ kind: "service", ref_slug: "botox-dysport" }, { kind: "home", ref_slug: "home" }];
  const r = TM.withTemplates(null, tpls, ["xeomin", "daxxify", "botox-dysport", "about"], typeOf);
  assert.deepStrictEqual(r.references.xeomin.urls, [{ url: "/botox-dysport/", role: "layout" }]);
  assert.deepStrictEqual(r.references.daxxify.urls, [{ url: "/botox-dysport/", role: "layout" }]);
  assert.ok(!r.references["botox-dysport"], "the template is not its own layout");
  assert.ok(!r.references.about, "no About template: keeps its own sections");
  const team = { urls: [{ url: "/hydrafacial/", role: "layout" }] };
  assert.strictEqual(TM.withTemplates(team, tpls, ["xeomin"], typeOf), team);
  const perPage = { references: { xeomin: { urls: [{ url: "/hydrafacial/", role: "layout" }] } } };
  assert.deepStrictEqual(TM.withTemplates(perPage, tpls, ["xeomin"], typeOf).references.xeomin.urls, [{ url: "/hydrafacial/", role: "layout" }]);
});

const page = (sections) => `<!doctype html><html><body><header>H</header>${sections}<footer>F</footer></body></html>`;
const botox = page(`<section class="hero"><h1>Botox in Agoura Hills</h1><p>Smooth frown lines with Botox.</p></section>
<section class="how"><h2>How Botox works</h2><p>Botox relaxes the muscles that cause lines.</p></section>
<section class="team"><h2>Meet our injectors</h2><p>Our nurse injectors have years of experience.</p></section>`);
const xeoOld = page(`<section><h1>Xeomin</h1><p>Xeomin is a pure neurotoxin without additives.</p></section>`);

t("words: the template page's subject on the Xeomin page is refused (Botox text on Xeomin)", () => {
  const out = page(`<section class="hero"><h1>Xeomin</h1><p>Xeomin is a pure neurotoxin without additives.</p></section>
<section class="how"><h2>How Botox works</h2><p>Botox relaxes the muscles that cause lines.</p></section>
<section class="team"><h2>Meet our injectors</h2><p>Our nurse injectors have years of experience.</p></section>`);
  const w = TPL.wordsCheck(xeoOld, out, botox, { baseName: "botox dysport" });
  assert.strictEqual(w.ok, false);
  assert.ok(w.borrowed.some((b) => /botox/.test(b)), JSON.stringify(w.borrowed));
  assert.ok(/template page's subject/.test(w.report));
});

t("words: in write mode a section may be written from the page's facts, never from nowhere", () => {
  const facts = "Xeomin results show within 3 to 4 days and last about 3 months.";
  const out = page(`<section class="hero"><h1>Xeomin</h1><p>Xeomin is a pure neurotoxin without additives.</p></section>
<section class="how"><h2>Results</h2><p>Xeomin results show within 3 to 4 days and last about 3 months.</p></section>
<section class="team"><h2>Meet our injectors</h2><p>Our nurse injectors have years of experience.</p></section>`);
  assert.strictEqual(TPL.wordsCheck(xeoOld, out, botox, { baseName: "botox dysport", facts }).ok, true);
  assert.strictEqual(TPL.wordsCheck(xeoOld, out, botox, { baseName: "botox dysport" }).ok, false, "without the facts it is invented copy");
  const invented = out.replace("last about 3 months", "last up to two whole years guaranteed forever");
  assert.strictEqual(TPL.wordsCheck(xeoOld, invented, botox, { baseName: "botox dysport", facts }).ok, false);
});

t("structure: skip/ask may leave a base section out, in the base's order; write must keep all", () => {
  const dropped = page(`<section class="hero"><h1>Xeomin</h1><p>Xeomin is a pure neurotoxin without additives.</p></section>
<section class="team"><h2>Meet our injectors</h2><p>Our nurse injectors have years of experience.</p></section>`);
  assert.strictEqual(TPL.structureCheck(dropped, botox, { allowDropped: true }).ok, true);
  assert.strictEqual(TPL.structureCheck(dropped, botox).ok, false);
  const reordered = page(`<section class="team"><h2>Meet our injectors</h2></section><section class="hero"><h1>Xeomin</h1></section>`);
  assert.strictEqual(TPL.structureCheck(reordered, botox, { allowDropped: true }).ok, false, "order still kept");
  assert.deepStrictEqual(TM.needsCopy(botox, dropped), ["how botox works"]);
});

t("write mode: a page that leaves out a section its facts don't cover passes and is listed (bug: it kept its old design)", () => {
  const dropped = page(`<section class="hero"><h1>Xeomin</h1><p>Xeomin is a pure neurotoxin without additives.</p></section>
<section class="team"><h2>Meet our injectors</h2><p>Our nurse injectors have years of experience.</p></section>`);
  for (const m of TM.CONTENT_MODES) assert.strictEqual(TM.droppedAllowed(m), true, m);
  assert.strictEqual(TM.templateProblems(xeoOld, dropped, botox, { baseName: "botox dysport", facts: "", allowDropped: TM.droppedAllowed("write") }), "",
    "write mode followed its rule (left the section out) and must pass");
  assert.strictEqual(TM.listsMissing("write"), true); assert.strictEqual(TM.listsMissing("ask"), true); assert.strictEqual(TM.listsMissing("skip"), false);
  assert.deepStrictEqual(TM.needsCopy(botox, dropped), ["how botox works"]);
});

t("content rules: each mode says what to do, and none allows placeholder text", () => {
  assert.deepStrictEqual(TM.CONTENT_MODES, ["write", "skip", "ask"]);
  for (const k of TM.CONTENT_MODES) assert.ok(TM.CONTENT_RULE[k], k);
  assert.ok(/FACTS\.md/.test(TM.CONTENT_RULE.write) && /leave the section out/.test(TM.CONTENT_RULE.write));
  assert.ok(/placeholder/i.test(TM.CONTENT_RULE.write) && /placeholder/i.test(TM.CONTENT_RULE.ask));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
