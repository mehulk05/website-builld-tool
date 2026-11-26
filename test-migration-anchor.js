// Theme migration copies from the design as it shipped, gives service pages the approved services page, and a
// wave ships only pages that end up like the design's pages (Magnolia, migration 5, 9 Nov 2026). Stubbed: no
// database, no Claude, no WordPress.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const DP = require("./lib/theme-migration/designPages");
const REF = require("./lib/theme-migration/references");
const CH = require("./lib/oneshot/chrome");
const SS = require("./lib/gitops/siteStandard");
const DA = require("./lib/design-agent");
const { createThemeMigration } = require("./lib/theme-migration");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};
const gz = (s) => zlib.gzipSync(Buffer.from(s, "utf8"));

const DESIGN_HOME = '<html><body><header class="g99-site-header"><img src="logo.webp"></header><main><h1>Home</h1></main></body></html>';
const DESIGN_SERVICES = '<html><body><header class="g99-site-header"></header><main class="svc-hero"><h1>Services</h1></main></body></html>';
const STALE_HOME = '<html><body><header class="old"><span class="brand-mark">M</span></header><main><h1>Home</h1></main></body></html>';
const OLD_PAGE = "<html><body><main><h1>Integrative medicine</h1><p>Whole person care.</p></main></body></html>";

/** A theme migration over a fake pool: just the queries runBatch makes. */
const TYPES = { "integrative-medicine": "Service hubs", "family-medicine": "Service hubs", "botox": "Treatments", "contact-us": "Core", "privacy": "Legal" };
function harness({ built = [] } = {}) {
  const updates = [];
  const seen = {};
  const query = async (text, params) => {
    if (/FROM client_designs/.test(text)) return { rows: [{ job_id: "restyle-1", brief: "# Brief" }] };
    if (/FROM page_designs/.test(text) && /NOT LIKE/.test(text)) return { rows: ["home", "about", "services"].map((slug) => ({ slug })) };
    if (/FROM page_designs/.test(text)) return { rows: ["home", "about", "services", "integrative-medicine"].map((slug) => ({ slug })) };
    if (/JOIN generations g ON g.id = p.generation_id/.test(text)) {
      seen.designJob = params[1]; seen.designSlugs = params[2];
      const by = { home: DESIGN_HOME, services: DESIGN_SERVICES, about: "<html><body><h1>About</h1></body></html>" };
      return { rows: params[2].filter((s) => by[s]).map((slug) => ({ slug, html_gz: gz(by[slug]) })) };
    }
    if (/SELECT slug, page_type, attempts, feedback/.test(text)) return { rows: params[1].map((slug) => ({ slug, page_type: TYPES[slug] || "Pages", attempts: 0, feedback: null })) };
    if (/SELECT slug, page_type FROM theme_migration_pages WHERE migration_id/.test(text)) return { rows: Object.entries(TYPES).map(([slug, page_type]) => ({ slug, page_type })) };
    if (/DISTINCT ON \(page_type\)/.test(text)) return { rows: built };
    if (/^\s*UPDATE/.test(text)) { updates.push({ text, params }); return { rows: [] }; }
    return { rows: [] };
  };
  const work = {};
  const claude = async (parts) => {
    const dir = parts[0].text.match(/The working folder is (.+)\n/)[1];
    work.request = fs.readFileSync(path.join(dir, "REQUEST.md"), "utf8");
    work.out = Object.fromEntries(fs.readdirSync(path.join(dir, "out")).map((f) => [f, fs.readFileSync(path.join(dir, "out", f), "utf8")]));
    for (const f of fs.readdirSync(path.join(dir, "site"))) fs.writeFileSync(path.join(dir, "out", f), fs.readFileSync(path.join(dir, "site", f), "utf8"));
    return "done";
  };
  const TM = createThemeMigration({
    pool: () => ({ query }), claude, DA,
    fetchText: async (u) => { (seen.fetched = seen.fetched || []).push(u); if (/broken/.test(u)) throw new Error("404"); return `<html><body><h1>REF ${u}</h1></body></html>`; },
    db: { latestScan: async () => null, latestPages: async () => [{ slug: "home", html: STALE_HOME }, { slug: "services", html: STALE_HOME }, { slug: "integrative-medicine", html: OLD_PAGE }] },
  });
  return { TM, updates, work, seen };
}
const M = { id: 5, client_key: "magnoliafammed.gogroth.com", design_job_id: "restyle-1", phase: "theme", business_name: "Magnolia" };

const doc = (header, extra = []) => ({ elements: [
  ...(header ? [{ elType: "container", settings: { _title: "Site header" }, elements: [{ widgetType: "html", settings: { html: '<header class="g99-site-header">x</header>' } }] }] : []),
  { elType: "container", settings: {}, elements: [{ widgetType: "heading", settings: { title: "Integrative medicine" } }, ...extra] },
  { elType: "container", settings: { _title: "Site footer" }, elements: [] }] });

(async () => {
  console.log("A. anchor = the design's own version");
  await t("anchor home comes from the design's restyle version, not the newest stored copy", async () => {
    const h = harness();
    await h.TM.runBatch(M, ["integrative-medicine"]);
    assert.strictEqual(h.seen.designJob, "restyle-1");
    assert.ok(!h.seen.designSlugs.includes("integrative-medicine"), "a migrated page is not read as a design page");
    assert.strictEqual(h.work.out["home.html"], DESIGN_HOME);
    assert.ok(!/brand-mark/.test(h.work.out["home.html"]), "stale header copied");
    assert.ok(/Anchor page: home/.test(h.work.request));
  });
  await t("the page is checked against its own stored source and saved", async () => {
    const h = harness();
    await h.TM.runBatch(M, ["integrative-medicine"]);
    assert.ok(h.updates.some((u) => /status = 'checked'/.test(u.text) && u.params[1] === "integrative-medicine"));
  });
  await t("anchorOf prefers home, else the first stored design page", () => {
    assert.strictEqual(DP.anchorOf(["about", "home"], { home: "x", about: "y" }), "home");
    assert.strictEqual(DP.anchorOf(["about", "home"], { about: "y" }), "about");
    assert.strictEqual(DP.anchorOf([], {}), null);
  });

  console.log("B. layout and brand per page (references.js)");
  const planUpd = (h, slug) => JSON.parse(h.updates.find((u) => /SET plan = \$3/.test(u.text) && u.params[1] === slug).params[2]);
  await t("default: a new-design page of the same type is the layout (services hub for a Service hubs page)", async () => {
    const h = harness();
    await h.TM.runBatch(M, ["integrative-medicine"]);
    assert.strictEqual(h.work.out["services.html"], DESIGN_SERVICES);
    assert.ok(/- integrative-medicine \(Service hubs\): LAYOUT from out\/services\.html \(\/services\/\)/.test(h.work.request), h.work.request);
    assert.ok(/Mode: per page/.test(h.work.request) && !/Mode: replica/.test(h.work.request));
    const p = planUpd(h, "integrative-medicine");
    assert.strictEqual(p.layout.slug, "services"); assert.strictEqual(p.layout.why, "same type, new design");
  });
  await t("a page of the same type already built in this migration wins over the design's", async () => {
    const h = harness({ built: [{ page_type: "Service hubs", slug: "family-medicine", built_html_gz: gz("<html><body>fm</body></html>") }] });
    await h.TM.runBatch(M, ["integrative-medicine"]);
    assert.ok(/LAYOUT from out\/family-medicine\.html/.test(h.work.request));
  });
  await t("fallback: no same-type page → the closest (services hub, else home) as BRAND ONLY", () => {
    const defaults = [{ slug: "home", type: "Pages", file: "home.html", from: "design" }, { slug: "services", type: "Service hubs", file: "services.html", from: "design" }];
    const legal = REF.planPage({ slug: "privacy", pageType: "Legal" }, { refs: [], defaults });
    assert.strictEqual(legal.layout, null); assert.strictEqual(legal.brand[0].slug, "services");
    assert.ok(/LAYOUT: keep this page's own sections/.test(legal.line) && /BRAND ONLY from out\/services\.html/.test(legal.line));
    const noHub = REF.planPage({ slug: "privacy", pageType: "Legal" }, { refs: [], defaults: [defaults[0]] });
    assert.strictEqual(noHub.brand[0].slug, "home");
  });
  await t("URL reference of the same type overrides the default layout; fetched into out/ref-1.html", async () => {
    const h = harness();
    await h.TM.runBatch({ ...M, beta_url: "https://mag.test/", reference: { urls: [{ url: "/botox/" }], instructions: "", files: [], references: {} } }, ["integrative-medicine"]);
    assert.deepStrictEqual(h.seen.fetched, ["https://mag.test/botox/"]);
    assert.ok(/REF https:\/\/mag\.test\/botox\//.test(h.work.out["ref-1.html"]));
    assert.ok(/LAYOUT from out\/ref-1\.html \(\/botox\/\)/.test(h.work.request), h.work.request);
    assert.strictEqual(planUpd(h, "integrative-medicine").layout.why, "your reference");
  });
  await t("cross-type reference (home for a service page) is BRAND ONLY; layout stays a service page", async () => {
    const h = harness();
    await h.TM.runBatch({ ...M, beta_url: "https://mag.test/", reference: { urls: [{ url: "/" }], instructions: "", files: [], references: {} } }, ["integrative-medicine"]);
    assert.ok(/LAYOUT from out\/services\.html.*BRAND ONLY from out\/ref-1\.html \(\/\)/.test(h.work.request), h.work.request);
  });
  await t("Home and Blog share the scan's category, but Home is never Blog's layout (Magnolia live plan, 9 Nov)", () => {
    const home = { id: "ref-1", file: "ref-1.html", label: "/", slug: "home", type: "Pages" };
    const blog = REF.planPage({ slug: "blog", pageType: "Pages" }, { refs: [home], defaults: [] });
    assert.strictEqual(blog.layout, null, blog.line); assert.strictEqual(blog.brand[0].file, "ref-1.html");
    const about = REF.planPage({ slug: "about", pageType: "Pages" }, { refs: [home], defaults: [] });
    assert.strictEqual(about.layout, null, "Home is not About's layout either");
    const homeRedo = REF.planPage({ slug: "home", pageType: "Pages" }, { refs: [{ ...home, slug: "home" }], defaults: [] });
    assert.strictEqual(homeRedo.layout, null, "a page is never its own layout");
    const contact = REF.planPage({ slug: "contact", pageType: "Pages" }, { refs: [{ id: "ref-2", file: "ref-2.html", label: "/about/", slug: "about", type: "Pages" }], defaults: [] });
    assert.strictEqual(contact.layout, null, "About is not Contact's layout (different core pages)");
    const contactUs = REF.planPage({ slug: "contact-us", pageType: "Core" }, { refs: [{ id: "ref-3", file: "ref-3.html", label: "/contact/", slug: "contact", type: "Pages" }], defaults: [] });
    assert.strictEqual(contactUs.layout.file, "ref-3.html", "/contact/ is /contact-us/'s layout");
    const svc = REF.planPage({ slug: "x-rays", pageType: "Treatments" }, { refs: [], defaults: [{ slug: "services", type: "Locations", file: "services.html", from: "design" }] });
    assert.strictEqual(svc.layout.slug, "services", "/services/ counts as a service page whatever the scan calls it");
  });
  await t("explicit role overrides the type rule, within the same kind only (site design v5)", () => {
    const defaults = [{ slug: "services", type: "Service hubs", file: "services.html", from: "design" }];
    // Another kind forced as layout (Home onto a service page) is refused as layout: colours and fonts only.
    const wrong = REF.planPage({ slug: "integrative-medicine", pageType: "Service hubs" }, { refs: [{ id: "ref-1", file: "ref-1.html", label: "/", slug: "home", type: "Pages", role: "layout" }], defaults });
    assert.strictEqual(wrong.layout.file, "services.html"); assert.strictEqual(wrong.brand[0].file, "ref-1.html");
    assert.strictEqual(wrong.brand[0].why, "another kind of page: colours and fonts only");
    // The same kind forced by hand is still honoured.
    const forced = REF.planPage({ slug: "integrative-medicine", pageType: "Service hubs" }, { refs: [{ id: "ref-1", file: "ref-1.html", label: "/botox/", slug: "botox", type: "Treatments", role: "layout" }], defaults });
    assert.strictEqual(forced.layout.file, "ref-1.html"); assert.strictEqual(forced.layout.why, "forced by hand");
    const brandOnly = REF.planPage({ slug: "integrative-medicine", pageType: "Service hubs" }, { refs: [{ id: "ref-1", file: "ref-1.html", label: "/botox/", slug: "botox", type: "Treatments", role: "brand" }], defaults });
    assert.strictEqual(brandOnly.layout.file, "services.html"); assert.strictEqual(brandOnly.brand[0].file, "ref-1.html");
  });
  await t("mixed batch: each page gets its own layout; a service reference is brand only for a Core page", async () => {
    const h = harness();
    await h.TM.runBatch({ ...M, beta_url: "https://mag.test/", reference: { urls: [{ url: "/botox/" }], instructions: "", files: [], references: {} } }, ["integrative-medicine", "contact-us"]);
    assert.ok(/- integrative-medicine \(Service hubs\): LAYOUT from out\/ref-1\.html/.test(h.work.request));
    assert.ok(/- contact-us \(Core\): LAYOUT: keep this page's own sections.*BRAND ONLY from out\/ref-1\.html/.test(h.work.request), h.work.request);
  });
  await t("header and footer never come from a reference: every page line says the anchor's", async () => {
    const h = harness();
    await h.TM.runBatch({ ...M, beta_url: "https://mag.test/", reference: { urls: [{ url: "/botox/", role: "layout" }], instructions: "", files: [], references: {} } }, ["integrative-medicine", "contact-us"]);
    const lines = h.work.request.split("\n").filter((l) => /^- (integrative-medicine|contact-us) /.test(l));
    assert.strictEqual(lines.length, 2);
    for (const l of lines) assert.ok(/header and footer: the anchor's \(the site's shared ones\), never a reference's/.test(l), l);
    assert.ok(/Header and footer never come from a reference page/.test(h.work.request));
  });
  await t("instructions (global + per page) go under ## Instructions from the team; files saved under ref/", async () => {
    const h = harness();
    let dir;
    const ref = REF.normalizeReference({ instructions: "Use more white space.", files: [{ name: "notes.md", contentType: "text/markdown", dataBase64: Buffer.from("# hi").toString("base64") }],
      references: { "integrative-medicine": { instructions: "Keep the comparison table." } } });
    const orig = h.TM.runBatch;
    await orig({ ...M, beta_url: "https://mag.test/", reference: ref }, ["integrative-medicine"]);
    assert.ok(/## Instructions from the team\n\nUse more white space\.\nFor integrative-medicine: Keep the comparison table\./.test(h.work.request), h.work.request);
    assert.ok(/## Files from the team\n\n- ref\/notes\.md/.test(h.work.request));
  });
  await t("a reference that cannot be read is left out of the plan (default layout used)", async () => {
    const h = harness();
    await h.TM.runBatch({ ...M, beta_url: "https://mag.test/", reference: { urls: [{ url: "/broken/", role: "layout" }], instructions: "", files: [], references: {} } }, ["integrative-medicine"]);
    assert.ok(/LAYOUT from out\/services\.html/.test(h.work.request), h.work.request);
  });
  await t("validation: bad URL, role, file type, size and count are 400s", () => {
    const err = (r) => { try { REF.normalizeReference(r); return null; } catch (e) { return e; } };
    for (const r of [{ urls: ["javascript:alert(1)"] }, { urls: ["ftp://x/y"] }, { urls: ["//evil.com/x"] }, { urls: [{ url: "/a/", role: "copy" }] },
      { files: [{ name: "x.exe", dataBase64: "AA==" }] },
      { files: [{ name: "big.pdf", dataBase64: Buffer.alloc(5 * 1024 * 1024 + 1).toString("base64") }] },
      { files: Array.from({ length: 6 }, (_, i) => ({ name: `f${i}.txt`, dataBase64: "QQ==" })) },
      { references: { "../x": { urls: [] } } }]) {
      const e = err(r); assert.ok(e && e.status === 400, JSON.stringify(r).slice(0, 80));
    }
    const ok = REF.normalizeReference({ urls: ["/services/", "https://mag.test/botox/", { url: "/", role: "brand" }], files: [{ name: "a.png", dataBase64: "iVBO" }] });
    assert.strictEqual(ok.urls.length, 3); assert.strictEqual(ok.urls[2].role, "brand");
    assert.strictEqual(REF.normalizeReference({}), null);
  });
  await t("POST /api/theme/migrate passes reference to start (400 on a bad one) and /api/theme/plan exists", () => {
    const S = fs.readFileSync(path.join(__dirname, "server.js"), "latin1");
    assert.ok(/reference: body\.reference \|\| null,/.test(S));
    assert.ok(/reference: ask\.reference \|\| null,/.test(S));
    assert.ok(/p === "\/api\/theme\/plan" && req\.method === "POST"/.test(S));
    assert.ok(/return json\(res, e\.status \|\| 409, \{ error: e\.message \}\);/.test(S));
  });

  console.log("C. wave ships run the site standard");
  const SERVER = fs.readFileSync(path.join(__dirname, "server.js"), "latin1");
  await t("the standard no longer skips a wave", () => {
    const line = SERVER.match(/const standard = \(process\.env\.RESTYLE_SITE_STANDARD[^\n]*/)[0];
    assert.ok(!/P\.wave/.test(line), line);
  });
  await t("a wave takes the TED client and design folder from its design job and marks the standard as a wave", () => {
    assert.ok(/if \(P\.wave\) src\.payload = \{ \.\.\.src\.payload, \.\.\.\(await waveDesignPayload\(P\.wave\)\) \}/.test(SERVER));
    assert.ok(/pages, wave: !!P\.wave, businessName/.test(SERVER));
    assert.ok(/templatesInRepo: templatesInRepoG \|\| waveG/.test(SERVER), "a wave must not ship header/footer templates");
  });
  await t("the wave carries its design job and design slugs", () => {
    const SRC = fs.readFileSync(path.join(__dirname, "lib/theme-migration/index.js"), "utf8");
    assert.ok(/designJobId: m\.design_job_id, designSlugs: await designSlugsOf\(m\)/.test(SRC));
  });
  await t("siteStandard wave mode: wave pages on Default, templates and kit untouched", () => {
    const repo = fs.mkdtempSync(path.join(require("os").tmpdir(), "wave-std-"));
    const site = fs.mkdtempSync(path.join(require("os").tmpdir(), "wave-site-"));
    fs.mkdirSync(path.join(site, "assets"), { recursive: true });
    fs.writeFileSync(path.join(site, "assets", SS.MARK), JSON.stringify({ wave: true, pages: [{ slug: "integrative-medicine", file: "integrative-medicine.html" }] }));
    const files = new Map([
      ["resources/pages/integrative-medicine/resource.json", JSON.stringify({ page_template: "elementor_header_footer" })],
      ["resources/pages/integrative-medicine/elementor.json", JSON.stringify(CH.stripChrome(doc(true)))],
    ]);
    const r = SS.applySiteStandard(files, site, { repoDir: repo, topLevelChunks: () => [] });
    assert.strictEqual(JSON.parse(files.get("resources/pages/integrative-medicine/resource.json")).page_template, "default");
    assert.ok(![...files.keys()].some((k) => /^resources\/templates\/g99-(header|footer)\//.test(k)), "a wave shipped header/footer templates");
    assert.ok(r.notes.some((n) => /1 page\(s\) on the Default template/.test(n)), r.notes.join(" | "));
  });

  console.log("D. wave guard");
  const guard = (docs, o = {}) => DP.waveGuard({ slugs: ["integrative-medicine"], docs, standard: true, expected: "default", chromeEls: CH.chromeEls, stripChrome: CH.stripChrome, ...o });
  await t("a converted page with a marked site header ships on Default", () => {
    const g = guard({ "integrative-medicine": { doc: doc(true) } });
    assert.deepStrictEqual(g.ship, ["integrative-medicine"]); assert.strictEqual(g.template, "default");
  });
  await t("a page left as html (not converted) is kept_old", () => {
    const g = guard({});
    assert.deepStrictEqual(g.ship, []); assert.ok(/kept the old design: not converted/.test(g.kept[0].reason));
  });
  await t("a header that is not marked as the site header is kept_old", () => {
    const g = guard({ "integrative-medicine": { doc: doc(false, [{ widgetType: "html", settings: { html: '<header class="g99-site-header"><span class="brand-mark">M</span></header>' } }]) } });
    assert.ok(/not marked as the site header/.test(g.kept[0].reason));
  });
  await t("a second own header left after stripping is kept_old", () => {
    const g = guard({ "integrative-medicine": { doc: doc(true, [{ widgetType: "html", settings: { html: '<span class="brand-mark">M</span>' } }]) } });
    assert.ok(/still carries its own header/.test(g.kept[0].reason));
  });
  await t("without the standard the page would land on elementor_canvas: kept_old", () => {
    const g = guard({ "integrative-medicine": { doc: doc(true) } }, { standard: false });
    assert.ok(/elementor_canvas template, the design's pages use default/.test(g.kept[0].reason));
  });
  await t("templateOfRendered reads the body class", () => {
    assert.strictEqual(DP.templateOfRendered('<body class="page-template-default page page-id-1">'), "default");
    assert.strictEqual(DP.templateOfRendered('<body class="page page-template page-template-elementor_canvas">'), "elementor_canvas");
    assert.strictEqual(DP.templateOfRendered("<p>no body</p>"), null);
  });
  await t("shipEnded marks guarded pages kept_old and the rest shipped", async () => {
    const ups = [];
    const query = async (text, params) => {
      if (/SELECT \* FROM theme_migrations/.test(text)) return { rows: [{ ...M, status: "running" }] };
      if (/status = 'shipping'/.test(text) && /^SELECT/.test(text.trim())) return { rows: [{ slug: "integrative-medicine" }, { slug: "family-medicine" }] };
      if (/^\s*(UPDATE|INSERT)/.test(text)) ups.push({ text, params });
      return { rows: [] };
    };
    const TM = createThemeMigration({ pool: () => ({ query }), claude: async () => "", DA, db: {} });
    await TM.shipEnded(5, "ship-1", { status: "done", keptOld: [{ slug: "integrative-medicine", reason: "kept the old design: x" }] });
    TM.stop && TM.stop();
    assert.ok(ups.some((u) => /'kept_old'/.test(u.text) && u.params[1] === "integrative-medicine"));
    const shipped = ups.find((u) => /status = 'shipped'/.test(u.text));
    assert.deepStrictEqual(shipped.params[1], ["family-medicine"]);
  });
  await t("runRestyleShip: an all-held wave ends done with nothing pushed and reports keptOld", () => {
    assert.ok(/e\.nothingToShip = true; throw e;/.test(SERVER));
    assert.ok(/if \(e\.nothingToShip\) \{ job\.status = "done"/.test(SERVER));
    assert.ok(/unreadable, keptOld: job\.keptOld \|\| \[\] \}/.test(SERVER));
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
