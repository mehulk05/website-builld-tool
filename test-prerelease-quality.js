// Does the pre-release run only claim what it actually did, in words a
// non-developer can act on?
//
// Every case here is something the first full run on prodteam (QA client 2264,
// perform-pr-1790781754852, 2026-09-30) got wrong:
//   - 101 images renamed about-us-…-alt-alt-alt… because none had alt text;
//   - the URL rule applied to the membership page, glossary, 404 page …;
//   - four working menu links "fixed" with redirects, because the repository
//     did not know the addresses Permalink Manager serves them at;
//   - a second call bar and a second 404 page added beside the plugins that
//     already provided both;
//   - an SVG logo set as the sharing image, which Rank Math does not print;
//   - the business name changed on four pages and nowhere else;
//   - "Fixed" reported for changes that never reached the page;
//   - PageSpeed cut off by our own two-minute limit;
//   - subtask descriptions and comments full of developer wording.

process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";
process.env.PSI_RETRY_WAIT_MS = "0";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const S = require("./server.js");
const GP = require("./gitops-prerelease.js");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "g99pq-"));
  for (const [rel, v] of Object.entries(files)) {
    const abs = path.join(root, "resources", rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, typeof v === "string" || Buffer.isBuffer(v) ? v : JSON.stringify(v, null, 4));
  }
  return root;
}
const doc = (html) => ({ schema_version: 1, elementor_version: "3", document_settings: {},
  elements: [{ id: "c1", elType: "container", settings: {}, isInner: false,
    elements: [{ id: "w1", elType: "widget", widgetType: "html", settings: { html }, elements: [] }] }] });
const page = (slug, extra = {}) => ({ schema_version: 1, git_id: `page-${slug}`, type: "page", slug, title: slug, status: "publish", content: "", ...extra });

// A site shaped like prodteam: services are portfolio items served under
// /services/ by Permalink Manager, one of them at an address that does not
// match its slug; the menu nests them under Treatments.
function prodteamLike() {
  return tree({
    "site.json": { schema_version: 1, source_url: "{{SITE_URL}}", front_page_git_id: "page-home", blogname: "BeautyCo" },
    "rank-math-settings.json": { titles: { knowledgegraph_name: "BeautyCo", website_name: "Beauty Co", social_url_facebook: "https://www.facebook.com/beautycoraleigh" } },
    "plugin-settings.json": { schema_version: 1, plugins: {
      "404page": { label: "Smart Custom 404 Error Page", options: { "404page_settings": { page_id: "gitid:page-custom-404" } } },
      "call-now-button": { label: "Call Now Button", options: { cnb: { active: "1", number: "984-222-0026" } } },
    } },
    "permalinks.json": { schema_version: 1, uris: {
      "post:astra-portfolio-deka-consultation-in-raleigh-nc-1": "services/deka-consultation",
      "post:astra-portfolio-botox-in-raleigh-nc-2": "services/botox-in-raleigh-nc",
    } },
    "menus.json": { schema_version: 1, menus: [{ source_id: 1, slug: "main", name: "Main", items: [
      { source_id: 10, parent_source_id: 0, title: "Home", url: "{{SITE_URL}}/" },
      { source_id: 11, parent_source_id: 0, title: "Treatments", url: "{{SITE_URL}}/treatments/" },
      { source_id: 12, parent_source_id: 11, title: "Injectables", url: "{{SITE_URL}}/injectables/" },
      { source_id: 13, parent_source_id: 12, title: "Hydrafacial", url: "{{SITE_URL}}/hydrafacial/" },
      { source_id: 14, parent_source_id: 0, title: "Membership", url: "{{SITE_URL}}/membership/" },
    ] }] },
    "pages/home/resource.json": page("home", { git_id: "page-home", public_url: "{{SITE_URL}}/" }),
    "pages/home/elementor.json": doc("<h1>Welcome to BeautyCo</h1><p>Beauty Co is Raleigh's med spa. Email info@beautyco.com or book at beautycoraleigh.myaestheticrecord.com.</p>"),
    "pages/membership/resource.json": page("membership", { public_url: "{{SITE_URL}}/membership/" }),
    "pages/custom-404/resource.json": page("custom-404", { public_url: "{{SITE_URL}}/custom-404/" }),
    "pages/glossary-of-terminology/resource.json": page("glossary-of-terminology"),
    "pages/injectables/resource.json": page("injectables", { public_url: "{{SITE_URL}}/injectables/" }),
    "pages/hydrafacial/resource.json": page("hydrafacial", { public_url: "{{SITE_URL}}/hydrafacial/" }),
    "pages/treatments/resource.json": page("treatments", { public_url: "{{SITE_URL}}/treatments/" }),
    "astra-portfolios/deka-consultation-in-raleigh-nc/resource.json": { git_id: "astra-portfolio-deka-consultation-in-raleigh-nc-1", type: "astra-portfolio", slug: "deka-consultation-in-raleigh-nc", public_url: "{{SITE_URL}}/services/deka-consultation/", title: "DEKA Consultation", status: "publish" },
    "astra-portfolios/botox-in-raleigh-nc/resource.json": { git_id: "astra-portfolio-botox-in-raleigh-nc-2", type: "astra-portfolio", slug: "botox-in-raleigh-nc", public_url: "{{SITE_URL}}/services/botox-in-raleigh-nc/", title: "Botox", status: "publish" },
    "templates/header/resource.json": { type: "elementor_library", slug: "header", title: "Header", status: "publish" },
    "templates/header/elementor.json": doc("<p>BeautyCo — Raleigh, NC</p>"),
    "posts/botox-day/resource.json": { type: "post", slug: "botox-day", title: "Celebrate Botox Day at BeautyCo", status: "publish", content: "<p>BeautyCo's biggest savings.</p>" },
  });
}
const rmrf = (root) => fs.rmSync(root, { recursive: true, force: true });

// A tiny site for the checks that must ask the real site.
function serve(routes) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const r = routes[req.url] || routes["*"] || { status: 404, body: "" };
      res.writeHead(r.status, { "content-type": "text/html", ...(r.headers || {}) });
      res.end(r.body || "");
    });
    srv.listen(0, "127.0.0.1", () => resolve({ srv, url: `http://127.0.0.1:${srv.address().port}` }));
  });
}

(async () => {
  console.log("\nimage names");
  await t("an old file name becomes the subject when there is no alt text", () => {
    const drop = new Set(["beautyco", "beauty", "co", "raleigh", "nc", "about", "us"]);
    assert.strictEqual(S.fileSubject("Kelly-At-BeautyCo-In-Raleigh-NC.webp", drop), "kelly");
    assert.strictEqual(S.fileSubject("Dr.-Roger-Stewart-Collins-At-BeautyCo-In-Raleigh-NC.webp", drop), "dr-roger-stewart-collins");
  });
  await t("collisions never stack -alt", () => {
    const taken = new Set();
    const names = Array.from({ length: 25 }, () => S.uniqueImageName("about-us-qa-test-in-raleigh-nc", taken, []));
    assert.strictEqual(new Set(names).size, 25, "all unique");
    assert.ok(names.every((n) => !/-alt/.test(n)), names.join(" "));
    assert.ok(names.every((n) => n.length < 50), "no name keeps growing");
  });

  console.log("\nURL structure: service pages only");
  {
    const root = prodteamLike();
    const pages = GP.readPages(root, { pageText: S.pageText }).pages;
    const services = GP.serviceEntries(root, pages);
    const slugs = services.map((s) => s.slug).sort();
    await t("services are what the site calls services — under /services/ or in the Treatments menu", () => {
      assert.deepStrictEqual(slugs, ["botox-in-raleigh-nc", "deka-consultation", "hydrafacial", "injectables"]);
    });
    await t("membership, glossary and the 404 page are not checked", () => {
      const r = S.findingsUrlStructure(pages, { city: "Raleigh", region: "NC" }, services);
      const flagged = r.findings.map((f) => f.page).sort();
      assert.ok(!flagged.some((s) => /membership|glossary|custom-404/.test(s)), flagged.join(", "));
      assert.ok(flagged.includes("deka-consultation"), "a real service without the location is still flagged");
      assert.ok(!flagged.includes("botox-in-raleigh-nc"), "one with the location passes");
    });
    await t("a services hub that links to About and Contact does not make them services", () => {
      const list = [{ slug: "about", path: "about" }, { slug: "contact", path: "contact" }, { slug: "morpheus8", path: "morpheus8" }];
      const r = S.findingsUrlStructure(pages, { city: "Georgetown", region: "TX" }, list);
      assert.deepStrictEqual(r.findings.map((f) => f.page), ["morpheus8"]);
    });
    // Growth99's multi-location convention: a plain page per service plus one
    // page per location. The per-location copies are correct, not duplicates.
    const svc = (...slugs) => slugs.map((s) => ({ slug: s, path: s }));
    await t("multi-location: plain page plus one page per location passes", () => {
      const r = S.findingsUrlStructure([], {}, svc("botox", "botox-in-austin-tx", "botox-in-dallas-tx", "fillers", "fillers-in-austin-tx", "fillers-in-dallas-tx"));
      assert.strictEqual(r.mode, "multi");
      assert.deepStrictEqual(r.findings, []);
    });
    await t("multi-location: a service without its plain page is flagged", () => {
      const r = S.findingsUrlStructure([], {}, svc("botox-in-austin-tx", "botox-in-dallas-tx", "fillers", "fillers-in-austin-tx", "fillers-in-dallas-tx"));
      assert.deepStrictEqual(r.findings.map((f) => f.plain), ["/botox is missing — the menu needs one plain page for this service, next to its location pages"]);
    });
    await t("multi-location: a service missing one location is put to a person", () => {
      const r = S.findingsUrlStructure([], {}, svc("botox", "botox-in-austin-tx", "botox-in-dallas-tx", "fillers", "fillers-in-austin-tx"));
      assert.strictEqual(r.findings.length, 1);
      assert.match(r.findings[0].plain, /^\/fillers-in-dallas-tx is missing — check whether this service is offered there$/);
    });
    await t("multi-location: a plain service page with no location pages at all is flagged for each location", () => {
      const r = S.findingsUrlStructure([], {}, svc("botox", "botox-in-austin-tx", "botox-in-dallas-tx", "hydrafacial"));
      assert.match(r.findings[0].plain, /\/hydrafacial-in-austin-tx, \/hydrafacial-in-dallas-tx are missing/);
    });
    await t("the URL Structure description explains the multi-location convention", () => {
      const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "urls");
      assert.match(item.verify, /plain page for each service \(\/botox\) plus one page per location/);
      assert.match(item.verify, /that is correct, not duplication/);
    });
    await t("a site with no identifiable service pages says so instead of checking everything", () => {
      const r = S.findingsUrlStructure(pages, { city: "Raleigh" }, []);
      assert.strictEqual(r.findings.length, 0);
      assert.match(r.detail, /no service pages/);
    });

    console.log("\ninternal links");
    await t("the addresses Permalink Manager serves are known, not dead", () => {
      const known = GP.knownPublicPaths(root);
      assert.ok(known.has("services/deka-consultation"));
      const menu = [{ slug: "(menus)", php: '<a href="/services/deka-consultation/">DEKA</a><a href="/vanished/">x</a>' }];
      const f = S.findingsInternalLinks(menu, [], known);
      assert.deepStrictEqual(f.map((x) => x.found), ["/vanished/"]);
    });

    console.log("\nwhat the site already has");
    await t("the Smart Custom 404 plugin counts as a custom 404 page", () => {
      const r = GP.fix404(root, "#000", "QA Test");
      assert.ok(r.existing && !r.changed.length, r.note);
      assert.ok(!fs.existsSync(path.join(root, "resources/templates/404")), "no second 404 template");
    });
    await t("the Call Now Button plugin counts as a call button", () => {
      const r = GP.fixCallNow(root, pages, [], "(984) 222-0026", "#000");
      assert.ok(r.existing && !r.changed.length, r.note);
      assert.match(r.note, /Call Now Button plugin/);
    });

    console.log("\nbusiness name: everywhere or nowhere");
    await t("every spelling of the old name is one pattern, never inside an address", () => {
      const re = S.nameVariantRe("Beauty Co");
      const text = "BeautyCo and Beauty Co and beauty-co, info@beautyco.com, beautycoraleigh.myaestheticrecord.com";
      const hits = text.match(re) || [];
      assert.deepStrictEqual(hits, ["BeautyCo", "Beauty Co", "beauty-co"]);
    });
    await t("the rename reaches pages, templates, posts and the SEO names — the site title is left for a person", () => {
      const r = S.fixBusinessNameEverywhere(root, "QA Test Clinic", ["Beauty Co", ...GP.siteNames(root)]);
      assert.ok(r.changed.length, r.note);
      const read = (rel) => fs.readFileSync(path.join(root, "resources", rel), "utf8");
      for (const rel of ["pages/home/elementor.json", "templates/header/elementor.json", "posts/botox-day/resource.json"]) {
        assert.ok(!/BeautyCo|Beauty Co/.test(read(rel).replace(/beautyco(raleigh)?\.|@beautyco/gi, "")), rel + " still has the old name");
        assert.match(read(rel), /QA Test Clinic/);
      }
      // prodteam d2191f80: changing blogname in a deploy makes Elementor refuse
      // the whole release ("Access denied."). It stays, and is handed to a person.
      assert.strictEqual(JSON.parse(read("site.json")).blogname, "BeautyCo");
      assert.strictEqual(r.siteTitle, "BeautyCo");
      const rm = JSON.parse(read("rank-math-settings.json")).titles;
      assert.strictEqual(rm.knowledgegraph_name, "QA Test Clinic");
      assert.strictEqual(rm.website_name, "QA Test Clinic");
      assert.strictEqual(rm.social_url_facebook, "https://www.facebook.com/beautycoraleigh", "URLs are untouched");
      assert.match(read("pages/home/elementor.json"), /info@beautyco\.com/, "email untouched");
    });
    await t("image descriptions (alt text) get the new name too", () => {
      const abs = path.join(root, "resources/pages/about-alt/elementor.json");
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(path.join(root, "resources/pages/about-alt/resource.json"), JSON.stringify(page("about-alt")));
      fs.writeFileSync(abs, JSON.stringify({ elements: [{ id: "i1", elType: "widget", widgetType: "image",
        settings: { image: { url: "x.jpg", alt: "Treatment space at Spa Luxe Test in Georgetown" }, html: "" }, elements: [] }] }, null, 4));
      const r = S.fixBusinessNameEverywhere(root, "Beauty Co", ["Spa Luxe Test"]);
      assert.match(r.note, /image description/);
      assert.strictEqual(JSON.parse(fs.readFileSync(abs, "utf8")).elements[0].settings.image.alt, "Treatment space at Beauty Co in Georgetown");
    });
    await t("blog posts and service items count as pages the new site has", () => {
      const live = ["https://btyco.com/discovering-how-long-dermal-fillers-last/", "https://btyco.com/services/deka-consultation/", "https://btyco.com/gone-page/"];
      const known = [...GP.knownPublicPaths(root), "discovering-how-long-dermal-fillers-last"];
      const f = S.findingsMissingPages([{ slug: "home" }], live, known);
      assert.deepStrictEqual(f.map((x) => x.found), ["https://btyco.com/gone-page/"]);
    });
    rmrf(root);
  }

  console.log("\nthe home page shares the site's logo");
  {
    let sharp = null;
    try { sharp = require("sharp"); } catch (_) { /* image tests need sharp */ }
    const svg = (fill) => `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><rect x="10" y="10" width="380" height="80" fill="${fill}"/></svg>`;
    const logoSite = (fill) => tree({
      "site.json": { blogname: "BeautyCo" },
      "media/main-logo.json": { ref: "main-logo", file: "Main-Logo.svg", alt: "", caption: "" },
      "media/Main-Logo.svg": svg(fill),
      "media/brand-logo-five.json": { ref: "brand-logo-five", file: "Brand-Logo-Five.svg", alt: "", caption: "" },
      "media/Brand-Logo-Five.svg": svg("#ff0000"),
      "templates/header/elementor.json": { elements: [{ id: "h", elType: "container", settings: {}, elements: [
        { id: "a", elType: "widget", widgetType: "image", settings: { image: { id: "media:brand-logo-five" } }, elements: [] },
        { id: "b", elType: "widget", widgetType: "image", settings: { image: { id: "media:main-logo" } }, elements: [] }] }] },
      "pages/home/resource.json": page("home", { git_id: "page-home", featured_image: "media:some-photo" }),
    });
    await t("the logo is the one the header shows, never a partner brand's", () => {
      const root = logoSite("#ffffff");
      assert.strictEqual(GP.findSiteLogo(root), "main-logo");
      rmrf(root);
    });
    if (sharp) {
      await t("a white logo is drawn on the brand colour, 1200×630 PNG", async () => {
        const root = logoSite("#ffffff");
        const c = await S.buildLogoShareCard(root, "Beauty Co", "#6793ac");
        const m = await sharp(c.buf).metadata();
        assert.deepStrictEqual([m.width, m.height, m.format], [1200, 630, "png"]);
        assert.strictEqual(c.background, "#6793ac");
        assert.strictEqual(c.ref, "beauty-co-logo-social-share");
        rmrf(root);
      });
      await t("a dark logo is drawn on white", async () => {
        const root = logoSite("#222222");
        const c = await S.buildLogoShareCard(root, "Beauty Co", "#6793ac");
        assert.strictEqual(c.background, "#ffffff");
        rmrf(root);
      });
      await t("the card becomes the home page's sharing image, and a second run changes nothing", async () => {
        const root = logoSite("#ffffff");
        const pages = GP.readPages(root, { pageText: S.pageText }).pages;
        const c = await S.buildLogoShareCard(root, "Beauty Co", "#6793ac");
        const r = GP.fixSocialImage(root, pages, c);
        assert.ok(r.logo && r.changed.includes("resources/media/beauty-co-logo-social-share.png"), JSON.stringify(r));
        assert.strictEqual(JSON.parse(fs.readFileSync(path.join(root, "resources/pages/home/resource.json"), "utf8")).featured_image, "media:beauty-co-logo-social-share");
        assert.ok(JSON.parse(fs.readFileSync(path.join(root, "resources/media/beauty-co-logo-social-share.json"), "utf8")).alt === "Beauty Co logo");
        const again = GP.fixSocialImage(root, pages, await S.buildLogoShareCard(root, "Beauty Co", "#6793ac"));
        assert.ok(!again.changed.length && again.existing, JSON.stringify(again));
        rmrf(root);
      });
      await t("a sharing image a person chose in Rank Math is kept", async () => {
        const root = logoSite("#ffffff");
        fs.writeFileSync(path.join(root, "resources/pages/home/seo.json"), JSON.stringify({ fields: { rank_math_facebook_image: "https://x/y.jpg" } }));
        const pages = GP.readPages(root, { pageText: S.pageText }).pages;
        const r = GP.fixSocialImage(root, pages, await S.buildLogoShareCard(root, "Beauty Co", "#6793ac"));
        assert.ok(!r.changed.length && r.existing, r.note);
        rmrf(root);
      });
    } else {
      console.log("  skip  logo card tests (sharp is not installed here)");
    }
  }

  console.log("\nchecking fixes on the live site");
  {
    const { srv, url } = await serve({
      "/": { status: 200, body: '<meta property="og:image" content="/wp-content/uploads/logo.svg">' },
      "*": { status: 404, body: "<h1>Page Not Found | BeautyCo</h1>" },
      "/old-page/": { status: 200, body: "still a page" },
    });
    const job = {
      prTasks: [
        { label: "Social sharing image", status: "fixed", detail: "" },
        { label: "Custom 404", status: "fixed", detail: "" },
        { label: "Call Now", status: "fixed", detail: "" },
        { label: "Internal links", status: "fixed", detail: "" },
      ],
      linkRedirects: [{ from: "/old-page/", to: "/new/" }],
    };
    await t("a fix that is not visible on the site is downgraded, with a plain reason", async () => {
      const seen = await S.verifyFixesLive(job, url);
      const st = Object.fromEntries(job.prTasks.map((x) => [x.label, x.status]));
      assert.deepStrictEqual(st, { "Social sharing image": "fail", "Custom 404": "fail", "Call Now": "fail", "Internal links": "fail" });
      assert.match(job.prTasks[0].detail, /SVG or GIF/);
      assert.match(job.prTasks[1].detail, /does not show it/);
      assert.strictEqual(seen.filter((s) => !s.ok).length, 4);
    });
    srv.close();
  }
  {
    const { srv, url } = await serve({
      "/": { status: 200, body: '<meta property="og:image" content="/hero.webp"><script>/* g99-call-now */</script>' },
      "*": { status: 404, body: "<h1>We couldn&#39;t find that page</h1>" },
      "/old-page/": { status: 301, headers: { location: "/new/" } },
    });
    const job = { prTasks: [
      { label: "Social sharing image", status: "fixed" }, { label: "Custom 404", status: "fixed" },
      { label: "Call Now", status: "fixed" }, { label: "Internal links", status: "fixed" }], linkRedirects: [{ from: "/old-page/", to: "/new/" }] };
    await t("a fix that is visible stays Fixed", async () => {
      await S.verifyFixesLive(job, url);
      assert.ok(job.prTasks.every((x) => x.status === "fixed"), JSON.stringify(job.prTasks));
    });
    srv.close();
  }
  {
    const { srv, url } = await serve({ "/alive/": { status: 200, body: "ok" }, "*": { status: 404, body: "" } });
    await t("a link is only dead if the site says 404", async () => {
      const f = [{ task: "internal-links", found: "/alive/", fix: "auto", message: "x" }, { task: "internal-links", found: "/gone/", fix: "auto", message: "x" }];
      const out = await S.confirmDeadLinks(f, url);
      assert.deepStrictEqual(out.map((x) => x.found), ["/gone/"]);
    });
    srv.close();
  }

  console.log("\nPageSpeed");
  await t("a test that runs out of time is tried again", async () => {
    const real = global.fetch;
    let calls = 0;
    global.fetch = async () => {
      calls++;
      if (calls === 1) { const e = new Error("This operation was aborted"); e.name = "AbortError"; throw e; }
      return { ok: true, status: 200, json: async () => ({ lighthouseResult: { categories: { performance: { score: 0.5 } }, audits: {} } }) };
    };
    try {
      const r = await S.pageSpeedRun("https://example.com/", "mobile");
      assert.ok(r.ok, r.reason);
      assert.strictEqual(calls, 2);
      assert.strictEqual(r.scores.performance, 50);
    } finally { global.fetch = real; }
  });

  console.log("\nwords the team reads");
  const JARGON = /PERFORM_PR|resource\.json|slug|og:image|GitOps|tel:|mailto:|Lighthouse|form factor|CI\b|pull request is in/i;
  await t("every subtask description is Task / What to verify / Fix, without developer words", () => {
    for (const item of S.PRE_RELEASE_CHECKLIST) {
      const d = S.checklistDescription(item);
      assert.match(d, /<strong>Task:<\/strong>/);
      assert.match(d, /<strong>What to verify:<\/strong>/);
      assert.match(d, /<strong>Fix:<\/strong>/);
      assert.ok(!JARGON.test(d), `${item.key}: ${d}`);
    }
  });
  await t("URL Structure says service pages only", () => {
    const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "urls");
    assert.match(item.verify, /Only service pages are checked/);
  });
  await t("the URL Structure comment is plain, with no setting names", () => {
    const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "urls");
    const job = {
      prTasks: [{ label: "Location + URL structure", status: "skipped", detail: "2 URL(s) need the location. On a GitOps site the slug is in resource.json and can be renamed here — set PERFORM_PR_RENAME_SLUGS=on to apply it" }],
      prFindings: [{ task: "url-structure", page: "deka-consultation", found: "/deka-consultation", expected: "/deka-consultation-in-raleigh-nc", outcome: "decision", message: "x" }],
      payload: {}, draftId: "perform-pr-1",
    };
    const { text } = S.checklistItemReport(job, item);
    assert.match(text, /What we found:/);
    assert.match(text, /\/deka-consultation → should be \/deka-consultation-in-raleigh-nc/);
    assert.match(text, /What happens next: /);
    assert.ok(!JARGON.test(text), text);
  });
  await t("detail lines use the team's words, not the audit's", () => {
    assert.strictEqual(S.plainFinding({ task: "cta", page: "blogs", message: "No call-to-action found — page has no booking link, tel: link or CTA copy" }), "blogs: no booking or contact button");
    assert.strictEqual(S.plainFinding({ task: "clickable-contact", page: "contact", message: 'Phone "424-363-4141" is plain text — not a tel: link' }), "contact: phone number 424-363-4141 is not tappable");
    assert.strictEqual(S.plainFinding({ task: "page-audit", page: "skin", message: "Published page with no content in the repository — elementor.json has no elements and resource.json no body" }), "skin: the page is published but empty");
  });
  await t("old fleet file names keep only what the photo shows", () => {
    const drop = new Set(["beautyco", "raleigh", "nc"]);
    assert.strictEqual(S.fileSubject("Meet-The-Team-At-BeautyCo-In-Raleigh-NC-Updated.webp", drop), "meet-team");
    assert.strictEqual(S.fileSubject("home-qa-test-in-raleigh-nc-alt-alt-alt-alt.svg", new Set(["home"])), "qa-test");
  });
  console.log("\nmerged, but the site refused the release");
  {
    const social = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "social");
    const base = () => ({ prTasks: [{ label: "Social sharing image", status: "fixed", detail: "" }], prFindings: [], payload: {}, draftId: "perform-pr-1", prUrl: "https://github.com/x/y/pull/1" });
    await t("a fix that never went live is not called Fixed", () => {
      const job = { ...base(), deployRejected: "the control plugin rejected d2191f80: Access denied." };
      const r = S.checklistItemReport(job, social);
      assert.strictEqual(r.verdict, "Not live");
      assert.match(r.text, /^Social Sharing Image: Fixed in the code, not live yet/);
      assert.match(r.text, /the website refused the update/);
      assert.ok(!/already fixed on the beta site/.test(r.text), r.text);
    });
    await t("the same fix after a good deploy is still Fixed", () => {
      const r = S.checklistItemReport(base(), social);
      assert.strictEqual(r.verdict, "Fixed");
      assert.match(r.text, /already fixed on the beta site/);
    });
    await t("the release task is not closed when the site refused the release", async () => {
      let closed = false;
      const real = global.fetch;
      global.fetch = async () => { closed = true; return { ok: true, headers: { get: () => "application/json" }, text: async () => "{}" }; };
      try { await S.closeTedTaskIfFinal({ ...base(), deployRejected: "Access denied." }, "62716", "final"); }
      finally { global.fetch = real; }
      assert.strictEqual(closed, false);
    });
  }
  await t("the site-title to-do is the only name line left once the rename is done", () => {
    const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "identity");
    const job = { payload: {}, draftId: "x",
      prTasks: [{ label: "Business name", status: "fixed", detail: "x" }, { label: "Contact details", status: "pass", detail: "" }],
      prFindings: [
        { task: "business-name", page: "about", message: 'Page names the brand as "Test Home The" but never as "QA"', outcome: "decision" },
        { task: "business-name", page: "(site title)", message: 'The site title still reads "BeautyCo". Change it to "QA" in WordPress → Settings → General → Site Title', outcome: "decision", siteTitle: true },
      ] };
    const { text } = S.checklistItemReport(job, item);
    assert.ok(!/Test Home The/.test(text), text);
    assert.match(text, /Settings → General → Site Title/);
  });
  await t("a spent PageSpeed quota is named as such, not as a test that did not finish", () => {
    const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "pagespeed");
    const job = { prTasks: [{ label: "PageSpeed", status: "skipped", detail: "" }], payload: {}, draftId: "x", prFindings: [],
      pageSpeed: [{ ok: false, strategy: "mobile", reason: "rate limited by Google — the PSI_API_KEY quota is spent" }, { ok: false, strategy: "desktop", reason: "rate limited by Google — the PSI_API_KEY quota is spent" }] };
    const { text, verdict } = S.checklistItemReport(job, item);
    assert.strictEqual(verdict, "Skipped");
    assert.match(text, /daily limit for PageSpeed tests on our account was used up/);
    assert.match(text, /What happens next: Nothing to do/);
  });
  {
    const { srv, url } = await serve({ "/discovering-how-long-dermal-fillers-last/": { status: 200, body: "post" }, "*": { status: 404, body: "" } });
    await t("a page is only reported missing if the beta site says 404 for it", async () => {
      const f = [{ found: "https://btyco.com/discovering-how-long-dermal-fillers-last/" }, { found: "https://btyco.com/gone-page/" }];
      const out = await S.confirmMissingPages(f, url);
      assert.deepStrictEqual(out.map((x) => x.found), ["https://btyco.com/gone-page/"]);
    });
    srv.close();
  }
  await t("a blog colour the run may not write is a to-do with the CSS, not 'no brand colour'", () => {
    const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "theme");
    const job = { payload: {}, draftId: "x",
      prTasks: [{ label: "Blog link colour", status: "skipped", detail: "blog link colour not set automatically — this site's Additional CSS is kept in WordPress, so add the brand colour (#3f6378) for blog links there" }],
      prFindings: [{ task: "theme-manual", page: "(blog)", outcome: "decision", message: "Blog links should use the brand colour #3f6378. Add this in WordPress → Appearance → Customize → Additional CSS, below what is already there: .entry-content a { color: #3f6378; }" }] };
    const r = S.checklistItemReport(job, item);
    assert.strictEqual(r.verdict, "Needs attention");
    assert.match(r.text, /extra CSS is kept in WordPress/);
    assert.match(r.text, /Appearance → Customize → Additional CSS/);
    assert.ok(!/No brand colour was found/.test(r.text));
  });
  await t("the CSS to paste is printed whole and unchanged", () => {
    // Run 4 printed "/* g99-perform-pr:blog-link  — in-content link  inherited…"
    // cut at 300 characters: a broken \\s in the message builder ate every "s".
    const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "theme");
    const css = "/* g99-perform-pr:blog-links — in-content links inherited the theme default, not the brand. */\n.entry-content a:not(.button):not(.btn),\n.elementor-widget-theme-post-content a:not(.button):not(.btn) {\n    color: #6793ac;\n    text-decoration: underline;\n}";
    const job = { payload: {}, draftId: "x",
      prTasks: [{ label: "Blog link colour", status: "skipped", detail: "blog link colour not set automatically — this site's Additional CSS is kept in WordPress, so add the brand colour (#6793ac) for blog links there" }],
      prFindings: [{ task: "theme-manual", page: "(blog)", outcome: "decision", css, message: "Blog links should use the brand colour #6793ac. Add the CSS below in WordPress → Appearance → Customize → Additional CSS, under what is already there." }] };
    const { text } = S.checklistItemReport(job, item);
    assert.ok(text.includes("CSS to add:\n" + css), text);
  });
  await t("a link check with nothing dead reads Passed, not 'Not applicable — 0 links'", () => {
    const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "links");
    const job = { payload: {}, draftId: "x", prFindings: [], prTasks: [{ label: "Internal links", status: "pass", detail: "every internal link resolves" }] };
    const r = S.checklistItemReport(job, item);
    assert.strictEqual(r.verdict, "Pass");
    assert.match(r.text, /Every link opens a real page/);
    assert.ok(!/0 links/.test(r.text));
  });
  await t("PageSpeed tips say which device, and a developer acts on them", () => {
    const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "pagespeed");
    const job = { payload: {}, draftId: "x", prTasks: [{ label: "PageSpeed", status: "fail", detail: "" }],
      pageSpeed: [{ ok: true, strategy: "mobile", scores: { performance: 74 } }, { ok: true, strategy: "desktop", scores: { performance: 97 } }],
      prFindings: [{ task: "pagespeed", page: "(mobile)", message: "Reduce unused CSS — about 450 ms" }, { task: "pagespeed", page: "(desktop)", message: "Reduce unused CSS — about 100 ms" }] };
    const { text } = S.checklistItemReport(job, item);
    assert.match(text, /Phone — to speed it up: Reduce unused CSS — about 450 ms/);
    assert.match(text, /Computer — to speed it up: Reduce unused CSS — about 100 ms/);
    assert.match(text, /A developer can use the speed tips above/);
  });
  console.log("\nURL Structure and Sitemap only report");
  await t("URL findings are proposals for a person, never automatic", () => {
    const r = S.findingsUrlStructure([], { city: "Raleigh", region: "NC" }, [{ slug: "botox", path: "botox" }, { slug: "fillers", path: "fillers" }]);
    assert.ok(r.findings.length === 2 && r.findings.every((f) => f.fix === "proposed"), JSON.stringify(r.findings.map((f) => f.fix)));
  });
  await t("both descriptions say nothing is changed automatically", () => {
    for (const key of ["urls", "sitemap"]) {
      const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === key);
      assert.match(item.fix, /^Nothing is changed automatically\./, key);
    }
  });
  await t("the URL comment flags and hands the renaming to a person", () => {
    const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "urls");
    const job = { payload: {}, draftId: "x", prTasks: [{ label: "Location + URL structure", status: "fail", detail: "single location · 2 service page(s) — 2 issue(s)" }],
      prFindings: [{ task: "url-structure", page: "botox", found: "/botox", expected: "/botox-in-raleigh-nc", fix: "proposed", message: "x" }] };
    const { text, verdict } = S.checklistItemReport(job, item);
    assert.strictEqual(verdict, "Needs attention");
    assert.match(text, /Page addresses are never changed automatically/);
    assert.match(text, /What happens next: A person should rename the pages listed above/);
    assert.ok(!/switched off for now/.test(text));
  });
  await t("the sitemap comment hands missing pages to a person", () => {
    const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "sitemap");
    const job = { payload: {}, draftId: "x", prTasks: [{ label: "Pages from the live site", status: "fail", detail: "1 of 10" }],
      prFindings: [{ task: "missing-pages", page: "(live site)", found: "https://btyco.com/old/", fix: "proposed", message: "\"old\" exists on the live site but not on the new site" }] };
    assert.match(S.checklistItemReport(job, item).text, /What happens next: A person should add the missing pages/);
  });
  await t("a PageSpeed test that did not finish says so plainly", () => {
    const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "pagespeed");
    const job = { prTasks: [{ label: "PageSpeed", status: "fail", detail: "" }], payload: {}, draftId: "x",
      pageSpeed: [{ ok: false, strategy: "mobile", reason: "stopped" }, { ok: false, strategy: "desktop", reason: "stopped" }],
      prFindings: [{ task: "pagespeed", page: "(mobile)", message: "PageSpeed did not complete: stopped" }] };
    const { text } = S.checklistItemReport(job, item);
    assert.match(text, /did not finish, so there are no scores this time/);
    assert.ok(!/aborted/.test(text));
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
