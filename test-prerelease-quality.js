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
      // Injectables has Hydrafacial under it in the menu: a category, not a service.
      assert.deepStrictEqual(slugs, ["botox-in-raleigh-nc", "deka-consultation", "hydrafacial"]);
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
    await t("the dev site's page list has its pages and service pages at their real addresses", () => {
      const list = GP.sitePages(root);
      assert.ok(list.some((p) => p.path === "services/deka-consultation" && p.kind === "service" && p.title === "DEKA Consultation"));
      assert.ok(list.some((p) => p.path === "" && p.kind === "page"), "the front page answers on /");
      assert.ok(!list.some((p) => /^posts?\//.test(p.path)), "blog posts are not part of the page check");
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
      assert.match(r.text, /^Social Sharing Image - Home Page Logo Check: Fixed in the code, not live yet/);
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
    // The test env has no TED token, so a hand-back that is attempted ends in
    // "could not be updated: TED_API_TOKEN not set"; one that is skipped says "left open".
    const handBackLog = async (job) => {
      const out = [];
      const log = console.log, warn = console.warn;
      console.log = console.warn = (...a) => out.push(a.join(" "));
      try { await S.closeTedTaskIfFinal(job, "62716", "final"); }
      finally { console.log = log; console.warn = warn; }
      return out.join("\n");
    };
    await t("a finished run with no pull request still hands the release task back In Progress", async () => {
      const out = await handBackLog({ ...base(), prUrl: null, error: null });
      assert.match(out, /62716 could not be updated: TED_API_TOKEN not set/);
      assert.ok(!/left open/.test(out), out);
    });
    await t("a run that stopped with an error and no pull request leaves the release task alone", async () => {
      const out = await handBackLog({ ...base(), prUrl: null, error: "theme not found" });
      assert.match(out, /62716 left open - the run stopped before finishing \(theme not found\)/);
    });
    await t("the release task's summary is a table of every check and its result (2026-11-27)", () => {
      const results = Object.fromEntries(S.PRE_RELEASE_CHECKLIST.filter((i) => !i.woo).map((i) => [i.key, i.key === "favicon" ? "Pass" : "Needs attention"]));
      const job = { businessName: "Beauty Co", payload: { liveUrl: "https://prodteam.gogroth.com", tedTaskId: "62716" }, finishedAt: "2026-10-13T07:34:00Z",
        checklistResults: results, woo: { isWoo: false }, prFindings: [], status: "done" };
      const { text, html } = S.performPrSummary(job, null, "final");
      assert.ok(html.startsWith("<p><strong>Pre-release checks: Beauty Co</strong></p><table><tr><th>&#10060; Needs attention</th><th>&#9745;&#65039; Passed</th></tr><tr><td>12</td><td>1</td></tr></table>"), html.slice(0, 200));
      assert.ok(html.includes("<table><tr><th>Check</th><th>Result</th></tr><tr><td>Missing Pages Check</td><td>&#10060; Needs attention</td></tr>"), html);
      assert.ok(html.includes("<tr><td>Favicon</td><td>&#9745;&#65039; Passed</td></tr>"), "a passed check is ticked");
      assert.ok(html.includes("<tr><td>WooCommerce</td><td>&#10134; Not applicable - this site is not a shop</td></tr>"));
      assert.ok(html.includes("<p>Details and what to do are in each Pre-Release subtask. Onboarding QA starts next on this task: its results go on the QA subtasks.</p>"), "QA follows on the same task (2026-11-30)");
      assert.ok(html.endsWith("<p><br>Run 13 Oct 2026, 07:34 UTC</p>"), html.slice(-120));
      assert.ok(text.includes("Check | Result\nMissing Pages Check | Needs attention"), text);
      assert.ok(!/perform-pr-|Each check has its own/.test(text), "no job id, no old wording");
    });
    await t("Responsive is not a pre-release check any more (13, 15 with WooCommerce); an older run's Responsive report still renders", () => {
      // 2026-11-05: it runs once, in Onboarding QA (TED 22823 - it took the server down in pre-release).
      const keys = S.PRE_RELEASE_CHECKLIST.filter((i) => !i.woo).map((i) => i.key);
      assert.strictEqual(keys.length, 13);
      assert.ok(!keys.includes("responsive"));
      assert.strictEqual(S.PRE_RELEASE_CHECKLIST.length, 15);
      // The report of a run made before the change (its record still has the check).
      const item = { key: "responsive", title: "Responsive - Phone, Tablet & Desktop Layout Check", labels: ["Responsive"], slugs: ["responsive"], what: "", verify: "" };
      const job = { payload: { liveUrl: "https://prodteam.gogroth.com" }, draftId: "perform-pr-9",
        prTasks: [{ label: "Responsive", status: "fail", detail: "" }],
        prFindings: [{ task: "responsive", severity: "high", page: "https://prodteam.gogroth.com/", message: "Page scrolls sideways on phones" }],
        responsiveCheck: { pagesChecked: 12, counts: { page: 10, service: 2 }, widths: [], coverage: [], shots: [],
          items: [{ level: 1, area: "sidescroll", name: "Page scrolls sideways on phones", at: [{ label: "Home", url: "https://prodteam.gogroth.com/" }], seenAt: "phones 380 px", action: "Make the wide element fit the screen." }] } };
      const r = S.checklistItemReport(job, item);
      assert.strictEqual(r.verdict, "Needs attention");
      assert.match(r.text, /^Responsive: Needs attention/, "the comment names the check by its short name");
      assert.match(r.text, /Page scrolls sideways on phones/);
      assert.ok(r.html && /MUST FIX BEFORE LAUNCH/.test(r.html), "the QA report, as HTML");
    });
    await t("after a run the release task and every check are left In Progress for the developer, not Completed", () => {
      assert.strictEqual(S.PRE_RELEASE_HANDBACK_STATUS, "In Progress");
      // Both hand-backs (each check's sub-task, and the release task) use it.
      const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
      assert.strictEqual((src.match(/tedUpdateTask\(taskId, \{ aiAssigned: true, status: PRE_RELEASE_HANDBACK_STATUS \}\)/g) || []).length, 2);
      assert.ok(!/tedUpdateTask\(taskId, \{ aiAssigned: true, status: "Completed" \}\)/.test(src));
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
  console.log("\nthe page check lists every page, current site against dev site");
  {
    const beta = "https://prodteam.gogroth.com";
    // What the beta answers when asked for an address the repository does not hold.
    const answers = {
      [beta + "/wp-only/"]: { status: 200, url: beta + "/wp-only/" },
      [beta + "/services/full-face-assessment/"]: { status: 200, url: beta + "/services/full-face-assessment-in-raleigh-nc/" },
      [beta + "/old-promo/"]: { status: 200, url: beta + "/" },
    };
    const ask = async (u) => answers[u] || { status: 404, url: u };
    const live = [
      { url: "https://btyco.com/", kind: "page" },
      { url: "https://btyco.com/about/", kind: "page" },
      { url: "https://btyco.com/botox/", kind: "page" },
      { url: "https://btyco.com/gallery/", kind: "page" },
      { url: "https://btyco.com/fall-beauty-wellness-week/", kind: "page" },
      { url: "https://btyco.com/services/skin-skincare-consultation/", kind: "page" },
      { url: "https://btyco.com/wp-only/", kind: "page" },
      { url: "https://btyco.com/services/full-face-assessment/", kind: "page" },
      { url: "https://btyco.com/old-promo/", kind: "page" },
      { url: "https://btyco.com/a-blog-post/", kind: "post" },
      { url: "https://btyco.com/product/serum/", kind: "product" },
    ];
    const dev = [
      { path: "", title: "Home" }, { path: "about", title: "About" },
      { path: "services/botox-in-raleigh-nc", title: "Botox" }, { path: "our-gallery", title: "Our Gallery" },
      { path: "wellness", title: "Wellness" }, { path: "skin", title: "Skin" }, { path: "skincare", title: "Skincare" },
      { path: "iv-therapy", title: "IV Therapy &#038; Drips" }, { path: "cart", title: "Cart" },
    ];
    const rows = await S.comparePages(live, dev, beta, ask);
    const row = (u) => rows.find((r) => r.current === u);
    await t("a page at the same address is on both sides", () => {
      assert.strictEqual(row("https://btyco.com/about/").dev, beta + "/about/");
      assert.strictEqual(row("https://btyco.com/").dev, beta + "/");
    });
    await t("a renamed page is matched to its new address (botox -> botox-in-raleigh-nc, gallery -> our-gallery)", () => {
      assert.strictEqual(row("https://btyco.com/botox/").dev, beta + "/services/botox-in-raleigh-nc/");
      assert.strictEqual(row("https://btyco.com/gallery/").dev, beta + "/our-gallery/");
    });
    await t("a short new page name does not hide a missing old page (the prodteam 'wellness' bug)", () => {
      assert.strictEqual(row("https://btyco.com/fall-beauty-wellness-week/").dev, "");
      assert.strictEqual(row("https://btyco.com/services/skin-skincare-consultation/").dev, "");
    });
    await t("a page WordPress serves, or redirects to, counts — a redirect to the home page does not", () => {
      assert.strictEqual(row("https://btyco.com/wp-only/").dev, beta + "/wp-only/");
      assert.strictEqual(row("https://btyco.com/services/full-face-assessment/").dev, beta + "/services/full-face-assessment-in-raleigh-nc/");
      assert.strictEqual(row("https://btyco.com/old-promo/").dev, "");
    });
    await t("blog posts and products are left out; pages only on the dev site are listed", () => {
      assert.ok(!row("https://btyco.com/a-blog-post/") && !row("https://btyco.com/product/serum/"));
      const devOnly = rows.filter((r) => !r.current).map((r) => r.name);
      assert.deepStrictEqual(devOnly, ["Wellness", "Skin", "Skincare", "IV Therapy & Drips"]);
    });
    await t("missing pages are named from the live page, and come first", async () => {
      await S.namePageRows(rows, async (u) => u.includes("fall") ? "Fall Beauty Wellness Week" : "Some Page");
      const sorted = S.sortPageRows(rows);
      assert.strictEqual(sorted[0].dev, "");
      assert.ok(sorted.findIndex((r) => !r.current) > sorted.findIndex((r) => !r.dev));
      assert.ok(sorted.some((r) => r.name === "Fall Beauty Wellness Week"));
    });
    await t("the comment lists every page in the onboarding format, with no '…and N more'", () => {
      const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "sitemap");
      const many = Array.from({ length: 40 }, (_, i) => ({ name: `Page ${i}`, current: `https://btyco.com/p${i}/`, dev: "" }));
      const job = { payload: { liveUrl: beta }, draftId: "x", liveSite: { ok: true, url: "https://btyco.com/" },
        pageRows: [...many, { name: "About", current: "https://btyco.com/about/", dev: beta + "/about/" }, { name: "IV Therapy", current: "", dev: beta + "/iv-therapy/" }],
        prTasks: [{ label: "Pages from the live site", status: "fail", detail: "40 of 41" }],
        prFindings: many.map((r) => ({ task: "missing-pages", page: "(live site)", found: r.current, fix: "proposed", message: "x" })) };
      const r = S.checklistItemReport(job, item);
      assert.strictEqual(r.verdict, "Needs attention");
      // Every page is a table row (2026-11-27): the missing ones, then dev-only, then both.
      assert.match(r.text, /Page 39 \| \/p39\/ \(https:\/\/btyco\.com\/p39\/\)/);
      assert.match(r.text, /Only on the dev site \(1\)\nPage \| Dev site\nIV Therapy \| \/iv-therapy\/ \(https:\/\/prodteam\.gogroth\.com\/iv-therapy\/\)/);
      assert.match(r.text, /Missing on the dev site: 40 {2}\| {2}Only on the dev site: 1 {2}\| {2}On both: 1/);
      assert.ok(!/more|What happens next|Changes:/.test(r.text), "nothing folded away, no next-step or PR lines");
      assert.ok(r.html.includes('<tr><td>About</td><td><a href="https://btyco.com/about/">/about/</a></td><td><a href="https://prodteam.gogroth.com/about/">/about/</a></td></tr>'), r.html.slice(-600));
      // The missing pages are one numbered to-do (TED gives it a Done tick) with all 40 in its table; the counts lead.
      assert.ok(r.html.includes('<ol start="1"><li><strong>Missing on the dev site (40)</strong></li></ol><table><tr><th>Page</th><th>Current site</th></tr>'));
      assert.strictEqual((r.html.match(/<td>Page \d+<\/td>/g) || []).length, 40);
      assert.ok(r.html.includes("<table><tr><th>Missing on the dev site</th><th>Only on the dev site</th><th>On both</th></tr><tr><td>40</td><td>1</td><td>1</td></tr></table>"));
    });
  }
  await t("a page only the old site has is named from its address, like the onboarding team does", async () => {
    const r = [{ name: "", current: "https://x.com/services/medical-weight-loss-in-nashville-tn/", dev: "" }, { name: "", current: "https://x.com/iv-therapy-and-drips/", dev: "" }];
    await S.namePageRows(r);
    assert.deepStrictEqual(r.map((x) => x.name), ["Medical Weight Loss in Nashville TN", "IV Therapy and Drips"]);
  });
  // The live site is the TED client's Live Site URL, never a guess (user,
  // 2026-10-13). Whatever stops the comparison, the comment says it in one plain
  // sentence and still lists every beta page.
  {
    const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "sitemap");
    const betaRows = [{ name: "About Us", current: "", dev: "https://prodteam.gogroth.com/about-us/" }, { name: "Our Gallery", current: "", dev: "https://prodteam.gogroth.com/our-gallery/" }];
    const report = (liveSite) => S.checklistItemReport({ payload: { liveUrl: "https://prodteam.gogroth.com" }, draftId: "x", liveSite, pageRows: betaRows,
      prTasks: [{ label: "Pages from the live site", status: "skipped", detail: liveSite.reason }], prFindings: [] }, item);
    const listsBeta = (r) => {
      assert.ok(r.text.includes("Beta site pages (2)\nPage | Dev site\nAbout Us | /about-us/ (https://prodteam.gogroth.com/about-us/)\nOur Gallery | /our-gallery/"), r.text);
      assert.ok(!/Current site/i.test(r.text), "no Current site column when nothing was compared");
    };
    await t("no live site URL in TED: the comment says so and lists every beta page", () => {
      const r = report({ ok: false, state: "none", url: "", reason: "no live site URL in TED" });
      assert.ok(r.text.startsWith("Missing Pages Check: No Live Site URL in TED\n\nNo live site URL is added in TED for this client"), r.text.slice(0, 200));
      listsBeta(r);
    });
    await t("a live site URL in TED that does not open: said plainly, beta pages still listed", () => {
      const r = report({ ok: false, state: "unreachable", url: "https://btyco.com", reason: "the live site did not open (HTTP 0)" });
      assert.ok(r.text.startsWith("Missing Pages Check: Live Site Did Not Open"), r.text.slice(0, 120));
      assert.ok(r.text.includes("The live site URL in TED (btyco.com) did not open, so the pages could not be compared."), r.text);
      assert.ok(!/HTTP 0/.test(r.text), "no technical code in the comment");
      listsBeta(r);
    });
    await t("a live site with no sitemap, on any platform: said plainly, beta pages still listed", () => {
      const r = report({ ok: false, state: "no-sitemap", url: "https://btyco.com", reason: "no sitemap found on the live site" });
      assert.ok(r.text.startsWith("Missing Pages Check: No Sitemap Found"), r.text.slice(0, 120));
      assert.ok(r.text.includes("No sitemap was found on the live website (btyco.com), so the pages could not be compared."), r.text);
      listsBeta(r);
    });
    await t("a run recorded before the plain wording still reads right", () => {
      assert.ok(report({ ok: false, url: "https://btyco.com", reason: "no readable sitemap found on the live site" }).text.includes("No sitemap was found on the live website (btyco.com)"));
      assert.ok(report({ ok: false, url: "", reason: "no existing-site URL set" }).text.includes("No live site URL is added in TED"));
    });
  }
  await t("the live site is TED's URL or nothing - never guessed from the beta domain", async () => {
    let asked = 0;
    const none = await S.resolveLiveSite("", async () => { asked++; return { ok: true, status: 200 }; });
    assert.deepStrictEqual([none.ok, none.state, none.url, asked], [false, "none", "", 0]);
    assert.strictEqual(S.tedLiveSiteUrl("  btyco.com/ "), "https://btyco.com");
    assert.strictEqual(S.tedLiveSiteUrl("http://btyco.com"), "http://btyco.com");
    const down = await S.resolveLiveSite("btyco.com", async () => ({ ok: false, status: 0, error: "fetch failed" }));
    assert.deepStrictEqual([down.ok, down.state, down.url], [false, "unreachable", "https://btyco.com"]);
    // A Wix or Squarespace home page is a page whatever its content type says.
    const up = await S.resolveLiveSite("https://btyco.com", async () => ({ ok: false, status: 200, type: "application/xhtml+xml" }));
    assert.deepStrictEqual([up.ok, up.state, up.source], [true, "ok", "TED Live Site URL"]);
    assert.strictEqual(S.liveSiteCandidate, undefined, "the .com guess is gone");
  });
  await t("TED is the only source: what it lacks is named, nothing falls back to a site list", async () => {
    const info = (o) => async () => o;
    assert.deepStrictEqual(await S.tedPreReleaseSite("1", "Beauty Co", info(null)), { missing: ["client"] });
    assert.deepStrictEqual(await S.tedPreReleaseSite("", "Beauty Co", info({ githubRepo: "G99agency/x", betaSiteUrl: "https://x.gogroth.com" })), { missing: ["client"] });
    assert.deepStrictEqual(await S.tedPreReleaseSite("1", "Beauty Co", info({ githubRepo: "", betaSiteUrl: "" })), { missing: ["GitHub repo", "beta site URL"] });
    assert.deepStrictEqual(await S.tedPreReleaseSite("1", "Beauty Co", info({ githubRepo: "G99agency/x", betaSiteUrl: " " })), { missing: ["beta site URL"] });
    const ok = await S.tedPreReleaseSite("7", "Beauty Co", info({ githubRepo: "G99agency/btyco", betaSiteUrl: "https://prodteam.gogroth.com", liveSiteUrl: "btyco.com" }));
    assert.deepStrictEqual([ok.site.githubRepo, ok.site.liveUrl, ok.site.existingSiteUrl, ok.site.resolvedFrom], ["G99agency/btyco", "https://prodteam.gogroth.com", "btyco.com", "ted"]);
  });
  await t("the pre-release task is told exactly what to add in TED", () => {
    const when = new Date("2026-10-13T09:30:00Z");
    const both = S.tedMissingComment("Beauty Co", ["GitHub repo", "beta site URL"], when);
    // Why and what to do, in plain words (user, 29 Oct 2026; lib/ted/run-notes.js).
    assert.ok(both.includes("<strong>Pre-release checks for Beauty Co did not run.</strong>"), both);
    assert.ok(both.includes("<strong>Why:</strong> The client's TED profile has no GitHub repo and beta site URL.")
      && both.includes("<strong>To fix:</strong> Add the GitHub repo and beta site URL to the client in TED, then mark this task Completed again"), both);
    assert.ok(both.includes("Checked 2026-10-13 09:30 UTC") && !both.includes("[automated: Growth99 Studio]"), "dated, so TED does not drop a repeat as identical");
    assert.ok(S.tedMissingComment("Beauty Co", ["beta site URL"], when).includes("has no beta site URL."));
    assert.ok(S.tedMissingComment("<b>X</b>", ["client"], when).includes("could not be read from TED") && !S.tedMissingComment("<b>X</b>", ["client"], when).includes("<b>X"));
  });
  await t("Internal Links and WooCommerce emails say which part needed the live site URL", () => {
    const links = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "links");
    const base = { payload: { liveUrl: "https://prodteam.gogroth.com" }, draftId: "x", prFindings: [], prTasks: [{ label: "Internal links", status: "pass", detail: "" }] };
    const note = "No live site URL is added in TED for this client, so links that still point to the client's current website could not be picked out.";
    assert.ok(S.linksItemReport({ ...base, linkCheck: { rows: [], liveHost: "" } }, links, "pass").text.includes(note));
    assert.ok(!S.linksItemReport({ ...base, linkCheck: { rows: [], liveHost: "btyco.com" } }, links, "pass").text.includes(note));
    const woo = { from: "info@x.com", fromName: "Beauty Co", fromNameSource: "set", recipients: [], domain: "", colours: {}, brand: {}, problems: [] };
    const wooItem = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "woo-emails");
    assert.ok(S.wooEmailsReport({ ...base, wooEmails: woo }, wooItem, "pass").text.includes("its email domain is not known"));
    assert.ok(!S.wooEmailsReport({ ...base, wooEmails: { ...woo, domain: "btyco.com" } }, wooItem, "pass").text.includes("its email domain is not known"));
  });
  await t("a re-run reuses the subtask made under the old title, and renames it", () => {
    const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "sitemap");
    const old = S.checklistReuse(item, new Map([["Pre-Release: Sitemap & Page Check", "84975"]]));
    assert.deepStrictEqual(old, { id: "84975", title: "Pre-Release: Missing Pages Check - Live vs Beta", rename: true });
    const cur = S.checklistReuse(item, new Map([["Pre-Release: Missing Pages Check - Live vs Beta", "9"], ["Pre-Release: Sitemap & Page Check", "8"]]));
    assert.deepStrictEqual(cur, { id: "9", title: "Pre-Release: Missing Pages Check - Live vs Beta", rename: false });
    assert.strictEqual(S.checklistReuse(item, new Map()).id, "");
  });
  await t("a service with a page per location is one block, every location listed under Dev Site", async () => {
    const beta = "https://prodteam.gogroth.com";
    const dev = [
      { path: "services/skinpen-in-raleigh-nc", title: "SkinPen® Microneedling in Raleigh, NC", kind: "service" },
      { path: "services/skinpen-in-utah-la", title: "SkinPen® Microneedling in Utah, LA", kind: "service" },
      { path: "services/botox-in-raleigh-nc", title: "Botox in Raleigh, NC", kind: "service" },
      { path: "hydrafacial-in-cary-nc", title: "HydraFacial in Cary, NC", kind: "service" },
      { path: "hydrafacial-in-durham-nc", title: "HydraFacial in Durham, NC", kind: "service" },
      { path: "hydrafacial", title: "HydraFacial", kind: "service" },
      { path: "events-in-may", title: "Events in May", kind: "page" }, { path: "events-in-june", title: "Events in June", kind: "page" },
    ];
    const live = [{ url: "https://btyco.com/services/skinpen-in-raleigh-nc/", kind: "page" }, { url: "https://btyco.com/services/botox-in-raleigh-nc/", kind: "page" }];
    const rows = S.groupServiceLocations(await S.comparePages(live, dev, beta, async (u) => ({ status: 404, url: u })), dev, beta);
    const skin = rows.find((r) => r.name === "SkinPen® Microneedling");
    assert.ok(skin, JSON.stringify(rows.map((r) => r.name)));
    assert.strictEqual(skin.current, "https://btyco.com/services/skinpen-in-raleigh-nc/");
    assert.deepStrictEqual(skin.locations, [{ label: "Location 1", url: beta + "/services/skinpen-in-raleigh-nc/" }, { label: "Location 2", url: beta + "/services/skinpen-in-utah-la/" }]);
    assert.ok(!rows.some((r) => /utah/.test(r.dev) && !r.locations), "the second location is not also listed on its own");
    assert.ok(rows.find((r) => r.current === "https://btyco.com/services/botox-in-raleigh-nc/" && !r.locations), "one location page stays an ordinary block");
    const hydra = rows.find((r) => r.name === "HydraFacial");
    assert.deepStrictEqual(hydra.locations.map((x) => x.label), ["Main Page", "Location 1", "Location 2"]);
    assert.strictEqual(hydra.current, "");
    assert.ok(rows.some((r) => r.name === "Events in May") && rows.some((r) => r.name === "Events in June"), "only service pages are grouped");
    const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "sitemap");
    const job = { payload: { liveUrl: beta }, draftId: "x", liveSite: { ok: true, url: "https://btyco.com/" }, pageRows: rows,
      prTasks: [{ label: "Pages from the live site", status: "pass", detail: "" }], prFindings: [] };
    const r = S.checklistItemReport(job, item);
    assert.ok(r.text.includes("SkinPen® Microneedling | /services/skinpen-in-raleigh-nc/ (https://btyco.com/services/skinpen-in-raleigh-nc/) | Location 1 (" + beta + "/services/skinpen-in-raleigh-nc/), Location 2 (" + beta + "/services/skinpen-in-utah-la/)"), r.text);
    assert.ok(r.html.includes('<td><a href="' + beta + '/services/skinpen-in-raleigh-nc/">Location 1</a><br><a href="' + beta + '/services/skinpen-in-utah-la/">Location 2</a></td>'), "each location is a link on its own line, in the service's one row");
  });
  console.log("\nservice page URLs: location and the full list");
  {
    const beta = "https://prodteam.gogroth.com";
    const svc2 = (...l) => l.map(([slug, title, dir]) => ({ slug, title, path: (dir ? dir + "/" : "") + slug }));
    const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "urls");
    const report = (urls) => S.checklistItemReport({ payload: { liveUrl: beta }, draftId: "x",
      urlCheck: { mode: urls.mode, rows: urls.rows, locations: urls.locations, source: urls.source, note: urls.note },
      prTasks: [{ label: "Location + URL structure", status: urls.findings.length ? "fail" : "pass", detail: urls.detail }], prFindings: urls.findings }, item);
    await t("the location comes from the service addresses, not a contact page that disagrees", () => {
      const r = S.findingsUrlStructure([], { city: "Georgetown", region: "Texas" }, svc2(
        ["botox-in-raleigh-nc", "Botox in Raleigh, NC", "services"], ["fillers-in-raleigh-nc", "Fillers in Raleigh, NC", "services"], ["deka-consultation", "DEKA Consultation", "services"]));
      assert.strictEqual(r.mode, "single");
      assert.deepStrictEqual(r.findings.map((f) => f.expected), ["/deka-consultation-in-raleigh-nc"]);
      assert.strictEqual(r.source, "service page addresses");
      assert.match(r.note, /contact page says Georgetown, Texas, but 2 service page addresses say Raleigh, NC/);
    });
    await t("one page with an odd location does not make the site multi-location", () => {
      const r = S.findingsUrlStructure([], {}, svc2(["botox-in-raleigh-nc", "Botox"], ["fillers-in-raleigh-nc", "Fillers"], ["kybella-in-cary-nc", "Kybella"]));
      assert.strictEqual(r.mode, "single");
      assert.deepStrictEqual(r.findings.map((f) => f.expected), ["/kybella-in-raleigh-nc"]);
    });
    await t("with no location in any address, the contact page's city is used", () => {
      const r = S.findingsUrlStructure([], { city: "Evans", region: "GA" }, svc2(["botox", "Botox"]));
      assert.strictEqual(r.source, "contact page");
      assert.deepStrictEqual(r.findings.map((f) => f.expected), ["/botox-in-evans-ga"]);
    });
    await t("the single-location comment lists every service page: Should Be first, then Correct", () => {
      const r = S.findingsUrlStructure([], {}, svc2(["botox-in-raleigh-nc", "Botox® in Raleigh, NC", "services"], ["fillers-in-raleigh-nc", "Fillers in Raleigh, NC", "services"], ["deka-consultation", "DEKA Consultation", "services"]));
      const { text, html, verdict } = report(r);
      assert.strictEqual(verdict, "Needs attention");
      assert.ok(text.startsWith("Service Page URLs: Needs attention"), text.slice(0, 80));
      assert.ok(text.includes("Location: Raleigh, NC - taken from the service page addresses."), text);
      assert.ok(text.includes("Need a new address: 1  |  Correct: 2"), text);
      assert.ok(text.includes("Address needs the location (1)\nService | Current URL | Should be\nDEKA Consultation | /services/deka-consultation/ (" + beta + "/services/deka-consultation/) | /services/deka-consultation-in-raleigh-nc/ (" + beta + "/services/deka-consultation-in-raleigh-nc/)"), text);
      assert.ok(text.includes("Correct (2)\nService | URL\nBotox® in Raleigh, NC | /services/botox-in-raleigh-nc/"), text);
      assert.ok(text.indexOf("DEKA Consultation") < text.indexOf("Botox®"), "pages needing a change come first");
      assert.ok(!/more|What happens next|Changes:/.test(text));
      assert.ok(html.includes('<td>DEKA Consultation</td><td><a href="' + beta + '/services/deka-consultation/">/services/deka-consultation/</a></td><td><a href="' + beta + '/services/deka-consultation-in-raleigh-nc/">'), html);
    });
    await t("the multi-location comment has one block per service, a line per location", () => {
      const r = S.findingsUrlStructure([], {}, svc2(["botox", "Botox"], ["botox-in-austin-tx", "Botox in Austin, TX"], ["botox-in-dallas-tx", "Botox in Dallas, TX"],
        ["fillers", "Fillers"], ["fillers-in-austin-tx", "Fillers in Austin, TX"]));
      assert.strictEqual(r.mode, "multi");
      const { text } = report(r);
      assert.ok(text.includes("Locations: Austin, TX, Dallas, TX - taken from the service page addresses. 2 services on prodteam.gogroth.com."), text);
      assert.ok(text.includes("Pages missing: 1  |  Complete: 1"), text);
      assert.ok(text.includes("Service | Main page | Austin, TX | Dallas, TX\nFillers | /fillers/ (" + beta + "/fillers/) | /fillers-in-austin-tx/ (" + beta + "/fillers-in-austin-tx/) | Not Found"), text);
      assert.ok(text.indexOf("Fillers") < text.indexOf("Botox"), "incomplete services come first");
    });
    await t("a menu category with services under it is not a service itself", () => {
      const root = tree({
        "site.json": { schema_version: 1, source_url: "{{SITE_URL}}" },
        "menus.json": { menus: [{ name: "Main", items: [
          { source_id: 1, parent_source_id: 0, title: "Treatments", url: "{{SITE_URL}}/treatments/" },
          { source_id: 2, parent_source_id: 1, title: "Injectables", url: "{{SITE_URL}}/injectables/" },
          { source_id: 3, parent_source_id: 2, title: "Botox", url: "{{SITE_URL}}/botox/" },
          { source_id: 4, parent_source_id: 1, title: "Facials", url: "{{SITE_URL}}/facials/" } ] }] },
        "pages/injectables/resource.json": { slug: "injectables", title: "Injectables", status: "publish", public_url: "{{SITE_URL}}/injectables/" },
        "pages/botox/resource.json": { slug: "botox", title: "Botox", status: "publish", public_url: "{{SITE_URL}}/botox/" },
        "pages/facials/resource.json": { slug: "facials", title: "Facials", status: "publish", public_url: "{{SITE_URL}}/facials/" },
      });
      assert.deepStrictEqual(GP.serviceEntries(root, []).map((e) => e.slug).sort(), ["botox", "facials"]);
      rmrf(root);
    });
    await t("a re-run renames the old URL Structure subtask instead of adding one", () => {
      assert.deepStrictEqual(S.checklistReuse(item, new Map([["Pre-Release: URL Structure", "84976"]])),
        { id: "84976", title: "Pre-Release: Service Page URLs - Location Check", rename: true });
    });
  }
  console.log("\ninternal links: every area, report only");
  {
    const el = (widgetType, settings, elements = []) => ({ id: "x", elType: widgetType ? "widget" : "container", widgetType, settings, elements });
    const root = tree({
      "site.json": { schema_version: 1, source_url: "{{SITE_URL}}" },
      "menus.json": { menus: [{ name: "Main Menu", items: [{ source_id: 1, parent_source_id: 0, title: "About Us", url: "{{SITE_URL}}/about-us/" }, { source_id: 2, parent_source_id: 0, title: "Gift Cards", url: "https://giftcards.example.com/x" }] }] },
      "pages/home/resource.json": { slug: "home", title: "Home", status: "publish", public_url: "{{SITE_URL}}/" },
      "pages/home/elementor.json": { elements: [el(null, {}, [
        el("flip-box", { link: { url: "{{SITE_URL}}/services/botox-in-raleigh-nc/" } }),
        el("text-editor", { editor: '<p>See <a href="https://btyco.com/membership/">membership</a> or <a href="tel:555">call</a></p>' }),
        el("image", { image: { url: "{{SITE_URL}}/wp-content/uploads/a.jpg" }, link_to: "custom", link: { url: "{{SITE_URL}}/gone/" } }),
        el("icon-list", { icon_list: [{ text: "x", link: { url: "{{SITE_URL}}/old-page/" } }] }),
      ])] },
      "pages/draft-page/resource.json": { slug: "draft-page", title: "Draft", status: "draft", public_url: "{{SITE_URL}}/draft-page/" },
      "pages/draft-page/elementor.json": { elements: [el("button", { link: { url: "{{SITE_URL}}/nowhere/" } })] },
      "posts/a-post/resource.json": { slug: "a-post", title: "A &amp; B Post", status: "publish", public_url: "{{SITE_URL}}/a-post/" },
      "posts/a-post/elementor.json": { elements: [el("text-editor", { editor: '<a href="https://www.btyco.com/careers/">x</a>' })] },
      "products/serum/resource.json": { slug: "serum", title: "Serum", status: "publish", public_url: "{{SITE_URL}}/product/serum/", content: '<a href="/shop/">shop</a>' },
      "templates/footer/elementor.json": { elements: [el("button", { link: { url: "{{SITE_URL}}/contact-us/" } })] },
    });
    const links = GP.siteLinks(root, ["btyco.com"]);
    await t("links are collected from menus, pages, blog posts, products and templates", () => {
      const kinds = [...new Set(links.map((l) => l.from.kind))].sort();
      assert.deepStrictEqual(kinds, ["blog", "menu", "page", "product", "template"]);
      assert.ok(links.some((l) => l.place === "Flip box" && l.path === "/services/botox-in-raleigh-nc/"), "a flip box link");
      assert.ok(links.some((l) => l.place === "Image" && l.path === "/gone/"), "an image link");
      assert.ok(links.some((l) => l.place === "List item" && l.path === "/old-page/"), "a list item link");
      assert.ok(links.some((l) => l.from.kind === "product" && l.path === "/shop/"), "a link in a product description");
      assert.ok(links.find((l) => l.from.name === "Home").from.path === "/", "the front page is /");
    });
    await t("live-site links are kept, other websites, phone links, images and drafts are not", () => {
      assert.deepStrictEqual(links.filter((l) => l.live).map((l) => l.href).sort(), ["https://btyco.com/membership/", "https://www.btyco.com/careers/"]);
      assert.ok(!links.some((l) => /giftcards|tel:|wp-content/.test(l.href)));
      assert.ok(!links.some((l) => l.path === "/nowhere/"), "a draft page is not on the site");
    });
    const beta = "https://prodteam.gogroth.com";
    const answers = { "/about-us/": [200], "/services/botox-in-raleigh-nc/": [200], "/membership/": [200], "/careers/": [404], "/gone/": [404],
      "/old-page/": [200, "/new-page/"], "/shop/": [200], "/contact-us/": [200] };
    const ask = async (u) => { const p = new URL(u).pathname; const a = answers[p] || [404]; return { status: a[0], url: beta + (a[1] || p) }; };
    // The rendered pages: every link is where the editor says, except that the
    // footer template is not checked against a page at all.
    const rendered = {
      [beta + "/"]: '<a href="' + beta + '/about-us/">About Us</a><a href="' + beta + '/services/botox-in-raleigh-nc/">Botox</a><a href="https://btyco.com/membership/">membership</a><a href="' + beta + '/gone/"><img></a><a href="' + beta + '/old-page/">x</a>',
      [beta + "/a-post/"]: '<a href="https://www.btyco.com/careers/">x</a>',
      [beta + "/product/serum/"]: '<a href="/shop/">shop</a>',
    };
    const rows = await S.checkSiteLinks(links, beta, ask, async (u) => rendered[u] ?? null);
    const st = (path) => rows.find((r) => r.path === path).state;
    await t("each link gets one state: ok, broken, redirect or live", () => {
      assert.strictEqual(st("/about-us/"), "ok");
      assert.strictEqual(st("/gone/"), "broken");
      assert.strictEqual(st("/old-page/"), "redirect");
      assert.strictEqual(rows.find((r) => r.href === "https://btyco.com/membership/").newUrl, beta + "/membership/");
      assert.strictEqual(rows.find((r) => /careers/.test(r.href)).newUrl, "", "a live-site page the new site lacks");
    });
    await t("the comment lists every problem link with its page, place and status", () => {
      const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "links");
      const problems = rows.filter((r) => r.state !== "ok");
      const job = { payload: { liveUrl: beta }, draftId: "x", linkCheck: { rows },
        prTasks: [{ label: "Internal links", status: "fail", detail: "" }], prFindings: problems.map((r) => ({ task: "internal-links", page: r.from.name, found: r.url, fix: "proposed", message: "x" })) };
      const { text, html, verdict } = S.checklistItemReport(job, item);
      assert.strictEqual(verdict, "Needs attention");
      // One table per kind (2026-11-27): Page | Link | Where | what to change it to.
      assert.ok(text.startsWith("Internal Links: Needs attention"), text.slice(0, 80));
      assert.ok(text.includes("8 links on prodteam.gogroth.com"), text);
      assert.ok(text.includes("Broken: 1  |  To the live site: 2  |  Redirect: 1  |  Work: 4"), text);
      assert.ok(text.includes("Broken links (1)\nPage | Link | Where | Answer\nHome (" + beta + "/) | /gone/ (" + beta + "/gone/) | Image | 404"), text);
      assert.ok(text.includes("A & B Post (" + beta + "/a-post/)"), "names are decoded");
      assert.ok(text.includes("| No such page on the new site"), "a live-site page the new site lacks");
      assert.ok(text.includes("Text link \"membership\""), "the words a visitor clicks");
      assert.ok(text.includes("| btyco.com/membership/ (https://btyco.com/membership/) | Text link \"membership\" | /membership/ (" + beta + "/membership/)"), text);
      assert.ok(text.includes("| /new-page/ (" + beta + "/new-page/)"), "the address a redirect ends at");
      assert.ok(text.includes("List item \"x\""));
      assert.ok(text.indexOf("Broken links") < text.indexOf("Links to the live site") && text.indexOf("Links to the live site") < text.indexOf("Links that redirect"), "broken, then live, then redirects");
      assert.ok(!/Status:/.test(text));
      assert.ok(!/What happens next|Changes:/.test(text));
      assert.ok(html.includes('<ol start="3"><li><strong>Links that redirect (1)</strong></li></ol><table><tr><th>Page</th><th>Link</th><th>Where</th><th>Ends at</th></tr>'), html);
      assert.ok(html.includes("<p><strong>Fix:</strong> Change each link to the address it ends at.</p>"), html);
    });
    await t("a link the visitor cannot see is dropped; one WordPress rewrites is judged by the printed address", async () => {
      const page = { kind: "page", name: "Treatments", path: "/treatments/" };
      const ls = [
        { from: page, place: "Flip box", text: "IV Hydration Therapy", href: "{{SITE_URL}}/portfolio/iv/", path: "/portfolio/iv/", live: false },
        { from: page, place: "Text link", text: "Skin Consultation", href: "https://btyco.com/services/skin/", path: "/services/skin/", live: true },
      ];
      const html = '<a class="flip" href="' + beta + '/services/iv/"><h3>IV Hydration Therapy</h3><p>Hydrate</p></a><span>Skin Consultation</span>';
      const out = await S.checkSiteLinks(ls, beta, async (u) => ({ status: 200, url: u }), async () => html);
      assert.strictEqual(out.length, 1, "the unlinked Skin Consultation is not reported");
      assert.strictEqual(out[0].path, "/services/iv/");
      assert.strictEqual(out[0].state, "ok", "no redirect: WordPress printed the final address");
    });
    await t("Internal Links is report only and renames its old subtask", () => {
      const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "links");
      assert.match(item.fix, /^Nothing is changed automatically\./);
      assert.strictEqual(S.checklistReuse(item, new Map([["Pre-Release: Internal Links", "84977"]])).rename, true);
    });
    rmrf(root);
  }
  console.log("\npage styling after a deploy");
  {
    await t("the pages to look at: home always, plus each changed page at its address", () => {
      assert.deepStrictEqual(S.stylePathsFor([{ path: "resources/pages/membership/elementor.json" }, { path: "resources/pages/home/resource.json" },
        { path: "resources/templates/header/elementor.json" }, { path: "resources/posts/a-post/elementor.json::audit" }]), ["/", "/membership/", "/a-post/"]);
      assert.deepStrictEqual(S.stylePathsFor(null), ["/"]);
    });
    const site = "https://prodteam.gogroth.com";
    const pages = {
      "/": '<link rel="stylesheet" href="https://prodteam.gogroth.com/wp-content/uploads/elementor/css/post-4.css?ver=1"><link rel=\'stylesheet\' href=\'https://prodteam.gogroth.com/wp-content/uploads/elementor/css/post-34.css?ver=2\'>',
      "/membership/": '<link rel="stylesheet" href="https://prodteam.gogroth.com/wp-content/uploads/elementor/css/post-4.css?ver=1">',
    };
    const files = { "post-4.css": 200, "post-34.css": 404 };
    const fetchFn = async (u) => {
      const x = new URL(u);
      if (x.pathname.includes("/elementor/css/")) return { status: files[x.pathname.split("/").pop()] || 404, text: "" };
      return pages[x.pathname] ? { status: 200, text: pages[x.pathname] } : { status: 404, text: "" };
    };
    await t("a stylesheet a page loads that returns 404 is reported, once per page", async () => {
      const missing = await S.checkPageStyles(site, ["/", "/membership/", "/gone/"], fetchFn);
      assert.deepStrictEqual(missing, [{ page: "/", file: "post-34.css", status: 404 }]);
    });
    await t("a revision whose page lost its styling is never reported as 'Change is live'", () => {
      const job = { draftId: "edit-1", payload: { businessName: "Beauty Co", liveUrl: site + "/" }, styleMissing: [{ page: "/", file: "post-34.css", status: 404 }] };
      const text = S.tedOutcomeComment(job, { ok: true, detail: "Updated the heading." });
      assert.match(text, /^Change deployed, but page styling is missing — please check — Beauty Co/);
      assert.match(text, /https:\/\/prodteam\.gogroth\.com\/ — post-34\.css returns 404/);
      assert.match(text, /Elementor > Tools > Regenerate Files & Data/);
      assert.match(S.tedOutcomeComment({ ...job, styleMissing: [] }, { ok: true, detail: "x" }), /^Change is live — Beauty Co/);
    });
  }
  console.log("\nbusiness name, phone, email and address: report only");
  {
    const site = "https://prodteam.gogroth.com";
    const chrome = (title) => `<html><head><title>${title} | BeautyCo</title></head><body>`
      + `<header class="elementor elementor-47 elementor-location-header"><div><a href="tel:984-222-0026">Call</a> BeautyCo</div></header>`;
    const foot = `<footer class="elementor elementor-430 elementor-location-footer"><div>1110 Mercantile Dr., Suite 100 Raleigh, NC 27609 (984) 222-0026</div></footer>`
      + `<div data-elementor-type="popup" data-elementor-id="782" class="elementor"><div>(984) 222-0026</div></div>`
      + `<a aria-label="Call Now Button" href="tel:984-222-0026" id="callnowbutton" class="call-now-button"><span>Call</span></a></body></html>`;
    const pages = {
      "/": chrome("Home") + `<main><p>Welcome to Beauty Co in Raleigh.</p></main>` + foot,
      "/refund/": chrome("Refund") + `<main><p>Questions? Email hello@beautycoraleigh.com, or text message (984) 833-2893 today.</p><p>See prodteam.gogroth.com/terms for more.</p></main>` + foot,
      "/a-post/": chrome("A Post") + `<div data-elementor-type="single-post" data-elementor-id="738" class="elementor elementor-738 elementor-location-single"><div class="elementor-widget-theme-post-content"><p>At BeautyCo we care.</p></div><div class="sidebar">Call (984) 222-0026</div></div>` + foot,
      "/b-post/": chrome("B Post") + `<div data-elementor-type="single-post" data-elementor-id="738" class="elementor elementor-738 elementor-location-single"><div class="elementor-widget-theme-post-content"><p>Beauty Co is here.</p></div><div class="sidebar">Call (984) 222-0026</div></div>` + foot,
    };
    const docs = [{ kind: "page", name: "Home", path: "/" }, { kind: "page", name: "Refund &amp; Returns", path: "/refund/" }, { kind: "blog", name: "A Post", path: "/a-post/" }, { kind: "blog", name: "B Post", path: "/b-post/" }];
    const id = await S.checkIdentity(docs, site, "Beauty Co", async (u) => pages[new URL(u).pathname] ?? null);
    const v = (kind, key) => id.values[kind].get(key);
    await t("header, footer, popup, Call Now button and the post template count once, by name", () => {
      const main = v("phones", "9842220026");
      assert.deepStrictEqual([...main.at.keys()].sort(), ["Blog post template", "Call Now button", "Footer", "Header", "Popup 1 (e.g. mobile menu)"].sort());
    });
    await t("a different phone, a different spelling and a printed staging address are found where they are", () => {
      assert.deepStrictEqual([...v("phones", "9848332893").at.keys()], ["Refund & Returns"]);
      assert.deepStrictEqual([...v("names", "beautyco").at.keys()].sort(), ["A Post", "Header"].sort());
      assert.ok(v("names", "beauty co").at.has("Home") && v("names", "beauty co").at.has("B Post"));
      assert.ok(id.values.staging.has("prodteam.gogroth.com"));
      assert.strictEqual(id.values.addresses.size, 1, "the phone digits next to the address do not make a second address");
    });
    await t("the comment lists each value with where it appears and what to do", () => {
      const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "identity");
      const f = S.identityFindings(id);
      const job = { payload: { liveUrl: site }, draftId: "x", identityCheck: id,
        prTasks: [{ label: "Business name", status: "fail", detail: "" }, { label: "Contact details", status: "fail", detail: "" }], prFindings: [...f.name, ...f.contact] };
      const { text, verdict } = S.checklistItemReport(job, item);
      assert.strictEqual(verdict, "Needs attention");
      assert.ok(text.startsWith("Business Details: Needs attention"), text.slice(0, 80));
      assert.ok(text.includes("Expected: Beauty Co (the client name in TED)"));
      // Every other spelling and number is a row: value | where | the words around it.
      assert.ok(text.includes("Spelled | Where | Text"), text);
      assert.ok(text.includes('BeautyCo | A Post (https://prodteam.gogroth.com/a-post/) | "At BeautyCo we care."'), text);
      assert.ok(text.includes("Browser title says \"BeautyCo\" on 4 pages (website pages 2, blog posts 2) - one setting"), text);
      assert.ok(text.includes("Different number | Where | Text"), text);
      assert.ok(text.includes("(984) 833-2893 | Refund & Returns (https://prodteam.gogroth.com/refund/) | \"") && text.includes("text message (984) 833-2893 today."), text);
      assert.ok(text.includes("hello@beautycoraleigh.com - the only email on the site"));
      assert.ok(text.includes("1110 Mercantile Dr., Suite 100 Raleigh, NC 27609 - the only address on the site"));
      assert.ok(!/What happens next|Changes:/.test(text));
    });
    await t("it is report only and renames its old subtask", () => {
      const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "identity");
      assert.match(item.fix, /^Nothing is changed automatically\./);
      assert.deepStrictEqual(S.checklistReuse(item, new Map([["Pre-Release: Business Name & Contact Details", "84978"]])),
        { id: "84978", title: "Pre-Release: Business Details - Name, Phone, Email & Address Check", rename: true });
    });
  }
  console.log("\nCTA section on website and service pages: report only");
  {
    const site = "https://prodteam.gogroth.com";
    const shell = (body) => `<html><head><title>x</title></head><body><header class="elementor elementor-47 elementor-location-header"><div><h2>Book an Appointment</h2><a href="https://x.myaestheticrecord.com/online-booking">Book Now</a></div></header>${body}<footer class="elementor elementor-430 elementor-location-footer"><div><h3>Contact us today</h3><a href="tel:9842220026">Call</a></div></footer></body></html>`;
    const sec = (inner) => `<div class="elementor-element e-con e-flex" data-element_type="container">${inner}</div>`;
    const pages = {
      "/": shell(sec(`<h2>Welcome</h2>`) + sec(`<h2>BOOK AN APPOINTMENT TODAY</h2><p>Ready to take the next step?</p><a href="tel:984-222-0026">Call Us (984) 222-0026</a>`)),
      "/about-us/": shell(sec(`<h3>Kai Ramirez</h3><a href="https://x.myaestheticrecord.com/online-booking">Book</a>`)),
      "/treatments/": shell(sec(`<h3>DEKA Consultation</h3><a href="/contact-us/">Learn more</a>`) + sec(`<h2>Book An Appointment Today</h2><a href="tel:984-222-0026">Call Us</a>`)),
      "/services/botox/": shell(sec(`<h2>Ready to Smooth Fine Lines? Book Your Consultation Today</h2><a href="https://x.myaestheticrecord.com/online-booking">Book Now</a>`)),
    };
    const docs = [{ kind: "page", name: "Home", path: "/" }, { kind: "page", name: "About Us", path: "/about-us/" }, { kind: "page", name: "Treatments", path: "/treatments/" },
      { kind: "page", name: "Cart", path: "/cart/" }, { kind: "page", name: "My account", path: "/my-account/" }, { kind: "page", name: "Custom 404", path: "/custom-404/" },
      { kind: "service", name: "Botox", path: "/services/botox/" }, { kind: "blog", name: "A post", path: "/a-post/" }, { kind: "product", name: "Serum", path: "/product/serum/" }];
    const c = await S.checkCtaSections(docs, site, async (u) => pages[new URL(u).pathname] ?? null);
    const row = (p) => c.rows.find((r) => r.url === site + p);
    await t("a section with an asking heading and a book/call button counts; the header and footer do not", () => {
      assert.strictEqual(row("/").has, true);
      assert.strictEqual(row("/").heading, "BOOK AN APPOINTMENT TODAY");
      assert.strictEqual(row("/").action, "calls 984-222-0026");
      assert.strictEqual(row("/services/botox/").action, "goes to online booking");
      assert.strictEqual(row("/about-us/").has, false, "a team card with a Book button is not a CTA section, and the header's button does not count");
    });
    await t("a service card named 'Consultation' is not mistaken for the CTA section", () => {
      assert.strictEqual(row("/treatments/").heading, "Book An Appointment Today");
    });
    await t("an Elementor heading printed as <p> or <div> is still a heading (The Refresh Room, 2026-10-05)", async () => {
      const w = (tag, text) => `<div class="elementor-element elementor-widget elementor-widget-heading"><${tag} class="elementor-heading-title elementor-size-default">${text}</${tag}></div>`;
      const rr = {
        "/team/": shell(sec(w("p", "Call or click to schedule your treatment ") + `<a href="tel:6024560543">(602)456-0543</a><a href="https://therefreshroom.gogroth.com/contact-us/">Contact us</a>`)),
        "/": shell(sec(w("div", "Begin your refresh. ") + `<a href="/contact-us/">Contact us</a>`)),
        "/about-us/": shell(sec(w("p", "Start with a consultation") + `<a href="tel:6024560543">Call</a>`)),
        "/careers/": shell(sec(w("p", "Why Join") + `<p class="intro">Call or click to schedule your treatment</p><a href="/apply/">Apply</a>`)),
      };
      const d = Object.keys(rr).map((p) => ({ kind: "page", name: p, path: p }));
      const r = await S.checkCtaSections(d, site, async (u) => rr[new URL(u).pathname] ?? null);
      const get = (p) => r.rows.find((x) => x.url === site + p);
      assert.strictEqual(get("/team/").heading, "Call or click to schedule your treatment");
      assert.strictEqual(get("/").heading, "Begin your refresh.");
      assert.strictEqual(get("/about-us/").heading, "Start with a consultation");
      assert.strictEqual(get("/careers/").has, false, "a plain paragraph is not a heading, and Apply is not a CTA button");
    });
    await t("\"Let’s Connect\" with a curly apostrophe is an asking heading (Natalie Rose, 2026-10-08)", async () => {
      const rr = {
        "/": shell(sec(`<h2 class="elementor-heading-title elementor-size-default">Let’s Connect</h2><p>We invite you to book an appointment.</p><a class="elementor-button" href="#book-now">Book Now</a>`)),
        "/about/": shell(sec(`<h2>Let&#8217;s Talk</h2><a href="tel:2675854206">Call Us</a>`)),
      };
      const d = Object.keys(rr).map((p) => ({ kind: "page", name: p, path: p }));
      const r = await S.checkCtaSections(d, site, async (u) => rr[new URL(u).pathname] ?? null);
      const get = (p) => r.rows.find((x) => x.url === site + p);
      assert.strictEqual(get("/").heading, "Let’s Connect");
      assert.strictEqual(get("/").action, "goes to online booking");
      assert.strictEqual(get("/about/").has, true);
    });
    await t("blog posts and products are not checked; shop, account and 404 pages are skipped", () => {
      assert.deepStrictEqual(c.rows.map((r) => r.url.replace(site, "")).sort(), ["/", "/about-us/", "/services/botox/", "/treatments/"]);
      assert.deepStrictEqual(c.skipped.map((s) => s.name).sort(), ["Cart", "Custom 404", "My account"]);
    });
    await t("the comment lists pages without a CTA section, then every page that has one", () => {
      const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "cta");
      const job = { payload: { liveUrl: site }, draftId: "x", ctaCheck: c, prTasks: [{ label: "CTA on every page", status: "fail", detail: "" }],
        prFindings: [{ task: "cta", page: site + "/about-us/", found: site + "/about-us/", fix: "proposed", message: "x" }] };
      const { text, verdict } = S.checklistItemReport(job, item);
      assert.strictEqual(verdict, "Needs attention");
      assert.ok(text.startsWith("CTA Section: Needs attention"), text.slice(0, 60));
      assert.ok(text.includes("Skipped (shop, thank-you and 404 pages): Cart, Custom 404, My account."), text);
      assert.ok(text.includes("No CTA section: 1  |  Have one: 3"), text);
      assert.ok(text.includes(["No CTA section (1)", "Page", "About Us (" + site + "/about-us/)", "Fix: Add a CTA section above the footer"].join(String.fromCharCode(10))), text);
      assert.ok(!text.includes("Pages with a CTA section") && !text.includes("BOOK AN APPOINTMENT TODAY"), "pages that pass are counted, not listed");
      assert.match(item.fix, /^Nothing is changed automatically\./);
      assert.strictEqual(S.checklistReuse(item, new Map([["Pre-Release: CTA on Every Page", "84979"]])).rename, true);
    });
  }
  console.log("\nClickable contact: report only");
  {
    const site = "https://prodteam.gogroth.com";
    const shell = (body) => `<html><head><title>x</title><script type="application/ld+json" class="rank-math-schema">{"@type":"Organization","telephone":"(984) 222-0026"}</script></head><body><header class="elementor elementor-47 elementor-location-header"><a href="tel:984-222-0026">(984) 222-0026</a></header>${body}<footer class="elementor elementor-430 elementor-location-footer"><p>Email <a href="mailto: hello@beautycoraleigh.com">hello@beautycoraleigh.com</a></p></footer></body></html>`;
    const pages = {
      "/": shell(`<ul class="elementor-icon-list-items"><li><a href="tel:9842220026"><span class="elementor-icon-list-text">(984) 222-0026</span></a></li></ul><p>Call <a href="tel:9842220026">us</a> today.</p>`),
      "/refund/": shell(`<p>Questions? Call (984) 222-0026 or text (984) 833-2893 today.</p><p>Write to Hello@beautycoraleigh.com and see logo@2x.png</p>`),
      "/contact-us/": shell(`<a href="tel:9848332893">Call (984) 222-0026</a> <a href="tel:98422">Call now</a> <a href="mailto:">Email us</a> <a href="mailto:%20hi@x.com">hi@x.com</a>`),
      "/treatments/": shell(`<p>Book today.</p>`),
    };
    const docs = [{ kind: "page", name: "Home", path: "/" }, { kind: "page", name: "Refund Policy", path: "/refund/" },
      { kind: "page", name: "Contact Us", path: "/contact-us/" }, { kind: "service", name: "Treatments", path: "/treatments/" },
      { kind: "blog", name: "Gone", path: "/gone/" }];
    const c = await S.checkClickableContact(docs, site, async (u) => pages[new URL(u).pathname] ?? null);
    const find = (kind, shown) => c.groups.find((g) => g.kind === kind && (g.shown === shown || g.href === shown));
    await t("plain-text phones and emails are found with the words around them; linked ones are not", () => {
      const plain = c.groups.filter((g) => g.kind === "plain").map((g) => g.shown).sort();
      assert.deepStrictEqual(plain, ["(984) 222-0026", "(984) 833-2893", "Hello@beautycoraleigh.com"], JSON.stringify(plain));
      assert.match(find("plain", "(984) 833-2893").near, /or text \(984\) 833-2893 today/);
      assert.deepStrictEqual(find("plain", "(984) 833-2893").at, [{ label: "Refund Policy", url: site + "/refund/", siteWide: false }]);
    });
    await t("an icon-list item's own link counts as a link (the old repo check flagged it)", () => {
      assert.ok(!c.groups.some((g) => g.at.some((p) => p.label === "Home")), JSON.stringify(c.groups));
    });
    await t("a link that shows one number but dials another is flagged", () => {
      const m = find("mismatch", "(984) 222-0026");
      assert.ok(m && m.dials === "(984) 833-2893" && m.at[0].label === "Contact Us", JSON.stringify(c.groups));
    });
    await t("an incomplete call link and an empty or spaced email link are broken; the footer is listed once", () => {
      assert.ok(find("broken", "tel:98422"));
      assert.ok(find("broken", "mailto:"));
      const sp = find("broken", "mailto: hello@beautycoraleigh.com");
      assert.ok(sp && sp.should === "hello@beautycoraleigh.com");
      assert.deepStrictEqual(sp.at, [{ label: "Footer", url: site + "/", siteWide: true }]);
      // The site stores the space as %20; the comment shows it as a space.
      assert.ok(find("broken", "mailto: hi@x.com"), JSON.stringify(c.groups.map((g) => g.href)));
    });
    await t("working links are counted; an unreadable page is named", () => {
      assert.strictEqual(c.links.tel, 3, "header once + two on Home");
      assert.strictEqual(c.pagesChecked, 4);
      assert.deepStrictEqual(c.unread, [{ name: "Gone", url: site + "/gone/" }]);
    });
    await t("the comment lists each item with its page, words and Action; working links are a count", () => {
      const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "clickable");
      const job = { payload: { liveUrl: site }, draftId: "x", clickableCheck: c, prTasks: [{ label: "Clickable contact", status: "fail", detail: "" }],
        prFindings: [{ task: "clickable-contact", page: site + "/refund/", fix: "proposed", message: "x" }] };
      const { text, verdict } = S.checklistItemReport(job, item);
      const NL = String.fromCharCode(10);
      assert.strictEqual(verdict, "Needs attention");
      assert.ok(text.startsWith("Clickable Contact: Needs attention"), text);
      assert.ok(text.includes("3 call links and 0 email links work."), text);
      assert.ok(text.includes(["Phone number not clickable: (984) 833-2893", "Where | Text", `Refund Policy (${site}/refund/) | "Questions? Call (984) 222-0026 or text (984) 833-2893 today. Write to"`, "Fix: Make (984) 833-2893 a call link (tel:+19848332893)."].join(NL)), text);
      assert.ok(text.includes("Call link goes to a different number: shows (984) 222-0026, dials (984) 833-2893"), text);
      assert.ok(text.includes(["Email link does not work: mailto: hello@beautycoraleigh.com", "Where | Text", 'Footer (every page) | "hello@beautycoraleigh.com"', "Fix: Set the link to mailto:hello@beautycoraleigh.com (remove the space)."].join(NL)), text);
      assert.ok(text.includes(["Could not be opened (1)", "Page", `Gone (${site}/gone/)`].join(NL)), text);
      assert.ok(!/What happens next|Changes:|tappable/.test(text));
      assert.match(item.fix, /^Nothing is changed automatically\./);
      assert.deepStrictEqual(S.checklistReuse(item, new Map([["Pre-Release: Clickable Contact", "84980"]])),
        { id: "84980", title: "Pre-Release: Clickable Contact - Phone & Email Links Check", rename: true });
    });
  }
  console.log("\nSpelling & content: report only, every word");
  {
    const site = "https://prodteam.gogroth.com";
    const shell = (body, title) => `<html><head><title>${title}</title></head><body><header class="elementor elementor-47 elementor-location-header"><a href="/">Home</a></header>${body}<footer class="elementor elementor-430 elementor-location-footer"><p>Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p></footer></body></html>`;
    const long = Array.from({ length: 400 }, (_, i) => `Line ${i} about Botox care.`).join("<br>");
    const pages = {
      "/": shell("<h1>Welcome to Beauty Co</h1><p>Our team — led by Kelly — is here. Kelley answers the the phone. We recieve guests in Raleigh.</p><p>" + "Real words here. ".repeat(10) + "</p>", "Home | Beauty Co"),
      "/botox/": shell("<h1>Botox</h1><p>" + long + "</p><p>FAQ: How long do dermal fillers last? Fillers last a year.</p>", "Botox | Beauty Co"),
      "/empty/": shell("<p>Coming</p>", "Empty | Beauty Co"),
      "/cart/": shell("<p>Your cart is empty.</p>", "Cart | Beauty Co"),
      "/summer-sale-on-treeatments/": shell("<p>" + "Summer is here and so is our sale on treatments. ".repeat(6) + "Spa Luxe in Georgetown, Texas welcomes you.</p>", "Summer Sale | Beauty Co"),
    };
    const docs = [{ kind: "page", name: "Home", path: "/" }, { kind: "service", name: "Botox", path: "/botox/" }, { kind: "page", name: "Empty", path: "/empty/" },
      { kind: "page", name: "Cart", path: "/cart/" }, { kind: "blog", name: "Summer Sale", path: "/summer-sale-on-treeatments/" }];
    const seenText = [];
    const aiPass = async (chunk) => {
      seenText.push(...chunk.map((p) => p.text));
      const out = [];
      for (const p of chunk) {
        if (/recieve/.test(p.text)) out.push({ page: p.id, type: "spelling", quote: "We recieve guests in Raleigh.", fix: "We receive guests in Raleigh." });
        if (/dermal fillers last/.test(p.text)) out.push({ page: p.id, type: "wrong-content", quote: "How long do dermal fillers last?", fix: "Remove", note: "a fillers FAQ on the Botox page" });
        if (/Spa Luxe/.test(p.text)) out.push({ page: p.id, type: "other-business", quote: "Spa Luxe in Georgetown, Texas welcomes you.", fix: "Remove", note: "another clinic" });
        out.push({ page: p.id, type: "grammar", quote: "words the page never had", fix: "x" });
        // Respelling only the business name is check #4's, not this one's.
        if (/Welcome to Beauty Co/.test(p.text)) out.push({ page: p.id, type: "name", quote: "Welcome to Beauty Co", fix: "Welcome to BeautyCo." });
      }
      return out;
    };
    const titlePass = async (rows) => rows.filter((r) => /treeatments/.test(r.path)).map((r) => ({ page: r.id, where: "address", quote: "treeatments", fix: "treatments" }));
    const namePass = async (pairs) => pairs.filter(([a, b]) => [a, b].sort().join() === "Kelley,Kelly");
    const c = await S.checkContent(docs, site, { name: "Beauty Co", places: ["Raleigh, NC"] }, {}, { getPage: async (u) => pages[new URL(u).pathname] ?? null, aiPass, titlePass, namePass, dictPass: async () => [] });
    const of = (type) => c.items.filter((x) => x.type === type);
    await t("every line of a long page reaches the AI - nothing is cut", () => {
      assert.ok(seenText.some((s) => s.includes("Line 399 about Botox care.")) && seenText.some((s) => s.includes("dermal fillers last")));
    });
    await t("placeholder text in the footer is found once, as the footer", () => {
      assert.deepStrictEqual(of("placeholder").map((x) => [x.label, x.siteWide]), [["Footer", true]], "one sentence, one item");
    });
    await t("an empty page is flagged; a cart page is not", () => {
      assert.deepStrictEqual(of("empty").map((x) => x.label), ["Empty"]);
    });
    await t("dashes, a word typed twice, a typo, wrong content and another business are found", () => {
      assert.strictEqual(of("dash")[0].count, 2);
      assert.ok(of("repeated")[0].fix.includes("answers the phone") && of("repeated")[0].quote.includes("the the"));
      assert.strictEqual(of("dash")[0].quotes.length, 1, "two dashes in one sentence are quoted once");
      assert.strictEqual(of("spelling")[0].fix, "We receive guests in Raleigh.");
      assert.strictEqual(of("wrong-content")[0].label, "Botox");
      assert.strictEqual(of("other-business")[0].label, "Summer Sale");
    });
    await t("a typo the AI called grammar is listed as spelling", async () => {
      const page = { "/": shell("<p>For services in Raleigh, contactl us today for a visit.</p><p>" + "Words here. ".repeat(20) + "</p>", "Home | Beauty Co") };
      const c2 = await S.checkContent([{ kind: "blog", name: "Post", path: "/" }], site, { name: "Beauty Co", places: [] }, {}, {
        getPage: async (u) => page[new URL(u).pathname] ?? null, passes: 1,
        aiPass: async (chunk) => chunk.filter((p) => /contactl/.test(p.text)).map((p) => ({ page: p.id, type: "grammar", quote: "contactl us today", fix: "contact us today" })),
        titlePass: async () => [], namePass: async () => [], dictPass: async () => [] });
      assert.deepStrictEqual(c2.items.filter((x) => /contactl/.test(x.quote || "")).map((x) => x.type), ["spelling"]);
    });
    await t("the dictionary finds what the reads missed; a repeated treatment term is not a candidate", async () => {
      const txt = "If blinking is incontrollable, see your doctor. " + "Keloid care and keloid scars and keloid treatment. ".repeat(1) + "Words here to fill the page out. ".repeat(10);
      const page = { "/": shell("<p>" + txt + "</p>", "Home | Beauty Co") };
      let asked = [];
      const c3 = await S.checkContent([{ kind: "blog", name: "Post", path: "/" }], site, { name: "Beauty Co", places: [] }, {}, {
        getPage: async (u) => page[new URL(u).pathname] ?? null, passes: 1, aiPass: async () => [], titlePass: async () => [], namePass: async () => [],
        dictPass: async (cands) => { asked = cands.map((c) => c.word.toLowerCase()); return cands.filter((c) => /incontrollable/i.test(c.word)).map((c) => ({ c, fix: "uncontrollable" })); } });
      assert.ok(asked.includes("incontrollable"), asked.join());
      assert.ok(!asked.includes("keloid"), "used three times on the site, so a real term");
      const it = c3.items.find((x) => /incontrollable/.test(x.quote || ""));
      assert.ok(it && it.type === "spelling" && /uncontrollable/.test(it.fix), JSON.stringify(c3.items));
    });
    await t("accent/capital-only and word-form fixes are minor; a non-word and dental->dermal stay listed", async () => {
      const txt = "Our Juvederm offer. B12 helps reduces symptoms. Ask about cosmetic dental filler treatment. Please contactl us today. " + "Words here to fill the page out. ".repeat(10);
      const page = { "/": shell("<p>" + txt + "</p>", "Home | Beauty Co") };
      const c4 = await S.checkContent([{ kind: "blog", name: "Post", path: "/" }], site, { name: "Beauty Co", places: [] }, {}, {
        getPage: async (u) => page[new URL(u).pathname] ?? null, passes: 1, titlePass: async () => [], namePass: async () => [], dictPass: async () => [],
        aiPass: async (chunk) => chunk.map((p) => p.id).flatMap((id) => [
          { page: id, type: "name", quote: "Our Juvederm offer.", fix: "Our Juvéderm offer." },
          { page: id, type: "spelling", quote: "B12 helps reduces symptoms.", fix: "B12 helps reduce symptoms." },
          { page: id, type: "name", quote: "cosmetic dental filler treatment", fix: "cosmetic dermal filler treatment" },
          { page: id, type: "grammar", quote: "Please contactl us today.", fix: "Please contact us today." }]) });
      const typeOf = (re) => (c4.items.find((x) => re.test(x.quote || "")) || {}).type;
      assert.strictEqual(typeOf(/Juvederm/), "capitalization");
      assert.strictEqual(typeOf(/reduces/), "grammar");
      assert.strictEqual(typeOf(/dental/), "name");
      assert.strictEqual(typeOf(/contactl/), "spelling");
    });
    await t("a quote the page does not contain is dropped as invented", () => {
      assert.strictEqual(of("grammar").length, 0);
    });
    await t("a fix that only respells the business name is left to the business-name check", () => {
      assert.strictEqual(of("name").length, 0, JSON.stringify(of("name")));
    });
    await t("a misspelt page address and one name spelled two ways are found", () => {
      assert.strictEqual(of("address")[0].fix, "treatments");
      assert.deepStrictEqual(of("two-spellings")[0].spellings.map((s) => s.word).sort(), ["Kelley", "Kelly"]);
    });
    await t("the comment groups items by kind with page links, quotes and Actions", () => {
      const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "content");
      const job = { payload: { liveUrl: site }, draftId: "x", contentCheck: { ...c, name: "Beauty Co" },
        prTasks: [{ label: "Spelling", status: "fail", detail: "" }, { label: "Page audit", status: "fail", detail: "" }],
        prFindings: [{ task: "spelling", page: site + "/", fix: "proposed", message: "x" }] };
      const { text, verdict } = S.checklistItemReport(job, item);
      const NL = String.fromCharCode(10);
      assert.strictEqual(verdict, "Needs attention");
      assert.ok(text.startsWith("Spelling & Content: Needs attention"), text);
      assert.ok(text.includes(['Placeholder text: "Lorem ipsum dolor sit amet, consectetur adipiscing elit." (1 page)', "Page", "Footer (every page)"].join(NL)), text);
      assert.ok(text.includes('"Kelly" / "Kelley"') || text.includes('"Kelley" / "Kelly"'), text);
      assert.ok(/Fix: If "Kell(e)?y" is right, correct "Kell(e)?y" in the places listed\./.test(text), text);
      // Each mistake is a row: page | what it says | what it should say.
      assert.ok(text.includes(`Spelling mistakes (1)${NL}Page | Found | Correct to${NL}Home (${site}/) | "We recieve guests in Raleigh." | "We receive guests in Raleigh."`), text);
      assert.ok(/\| Page address \| "treeatments" \| "treatments"/.test(text), text);
      // Three levels: must fix, should fix (both listed), minor polish (counted only).
      assert.ok(text.indexOf("MUST FIX BEFORE LAUNCH") < text.indexOf("SHOULD FIX") && text.indexOf("SHOULD FIX") < text.indexOf("MINOR POLISH (counts only)"), text);
      assert.ok(text.indexOf("Placeholder text:") < text.indexOf("SHOULD FIX") && text.indexOf("Spelling mistakes (1)") > text.indexOf("SHOULD FIX"), text);
      assert.ok(text.includes("Website pages (1 page) | 2 dashes, 1 word typed twice"), text);
      assert.ok(!text.includes("(word typed twice)") && !text.includes("Replace each dash"), "minor items are counted, not listed");
      assert.ok(!/What happens next|Changes:/.test(text));
      assert.match(item.fix, /^Nothing is changed automatically\./);
      assert.strictEqual(S.checklistReuse(item, new Map([["Pre-Release: Spelling & Content Review", "84981"]])).rename, true);
    });
  }
  console.log("\nImages: report only, the team's rules");
  {
    const site = "https://prodteam.gogroth.com";
    const U = site + "/app/uploads/";
    const shell = (body) => `<html><head><title>x</title><link rel="stylesheet" href="/app/uploads/elementor/css/post-47.css?ver=1"></head><body><header class="elementor elementor-47 elementor-location-header"><img src="${U}logo.svg" alt=""></header>${body}<footer class="elementor elementor-430 elementor-location-footer"></footer></body></html>`;
    const pages = {
      "/": shell(`<img src="${U}IMG_4545-4.webp"><img src="${U}hero-beautyco-in-raleigh-nc-1024x683.webp"><div style="background-image: url(&quot;${U}BOTOX-zo-skin-health.png&quot;)"></div>`),
      "/services/botox/": shell(`<img src="${U}botox-injection-beautyco-in-raleigh-nc.webp"><img src="${U}botox-beautyco.webp"><img src="https://btyco.com/wp-content/uploads/old.webp">`),
      "/a-post/": shell(`<img src="${U}02600A_UVActive_e603d988-1c8e-4434-808f.jpg"><img src="${U}lips-at-spaluxe-in-georgetown-tx.webp"><img src="${U}placeholder.png"><img src="${U}gone.webp">`),
      "/app/uploads/elementor/css/post-47.css": `.elementor-47 .x{background-image:url("${U}Kelly-At-BeautyCo-In-Raleigh-NC.webp")}`,
    };
    const docs = [{ kind: "page", name: "Home", path: "/" }, { kind: "service", name: "Botox", path: "/services/botox/" }, { kind: "blog", name: "A Post", path: "/a-post/" }];
    const probe = async (u) => /gone/.test(u) ? { ok: false, status: 404 } : /zo-skin/.test(u) ? { ok: true, bytes: 858 * 1024, w: 3000, h: 2000 } : { ok: true, bytes: 90 * 1024, w: 1200, h: 800 };
    const c = await S.checkImages(docs, site, { name: "Beauty Co", cities: ["Raleigh"], liveHost: "btyco.com" }, { getPage: async (u) => pages[new URL(u).pathname] ?? null, probe });
    const by = (f) => c.images.find((im) => im.file.startsWith(f));
    const rules = (f) => (by(f) || { problems: [] }).problems.map((p) => p.rule).sort();
    await t("img tags, inline backgrounds and backgrounds in Elementor's style files are all found", () => {
      assert.ok(by("BOTOX-zo-skin-health") && by("BOTOX-zo-skin-health").kind === "background");
      assert.ok(by("Kelly-At-BeautyCo") && by("Kelly-At-BeautyCo").kind === "background", c.images.map((i) => i.file).join(", "));
    });
    await t("size over 150 KB, over 2600 px and PNG are flagged; a logo may be .svg", () => {
      assert.deepStrictEqual(rules("BOTOX-zo-skin-health").filter((r) => ["size", "pixels", "format"].includes(r)), ["format", "pixels", "size"]);
      assert.deepStrictEqual(rules("logo"), []);
    });
    await t("camera names, a 1/2/3 ending, codes, broken, other-site, placeholder and another client's city are flagged", () => {
      assert.ok(rules("IMG_4545").includes("camera") && rules("IMG_4545").includes("suffix"), rules("IMG_4545").join());
      assert.ok(rules("02600A").includes("gibberish") && rules("02600A").includes("format"));
      assert.ok(rules("gone").includes("broken"));
      assert.ok(rules("old").includes("external") && /client's current website/.test(by("old").problems.find((p) => p.rule === "external").why));
      assert.ok(rules("placeholder").includes("placeholder"));
      assert.ok(rules("lips-at-spaluxe").includes("other-client"), rules("lips-at-spaluxe").join());
    });
    await t("another business named \"by\" in a file name is caught; a maker's name is not", () => {
      const ctx = { name: "Beauty Co", bizWords: ["beauty", "co"], bizFlat: "beautyco", cities: ["raleigh"] };
      const why = (f) => S.imageNameProblems(f, ctx).filter((p) => p.rule === "other-client").map((p) => p.why);
      assert.deepStrictEqual(why("Kybella-by-Midtown-Skin-DBA-Beauty-Co-in-Mercantile-Dr-Suite-100-Raleigh-NC.jpg"), ["names another business, \"Midtown Skin\", alongside Beauty Co"]);
      assert.deepStrictEqual(why("Botox-by-Glow-Spa-in-Raleigh-NC.webp"), ["names the business \"Glow Spa\" - not Beauty Co"]);
      assert.deepStrictEqual(why("RetaXome-by-Hydrinity-scaled-1.webp"), []);
      assert.deepStrictEqual(why("Hydrafacial-Treatment-by-Beauty-CO-in-Raleigh-NC.webp"), []);
    });
    await t("the SOP name format and name style are not checked; WordPress size copies are judged by their own name", () => {
      assert.deepStrictEqual(rules("botox-injection-beautyco-in-raleigh-nc"), []);
      assert.deepStrictEqual(rules("hero-beautyco-in-raleigh-nc"), [], "the -1024x683 size copy is WordPress's, not a 1/2/3 ending");
      assert.deepStrictEqual(rules("botox-beautyco"), [], "no location is fine now");
      assert.deepStrictEqual(rules("Kelly-At-BeautyCo"), [], "capitals are fine now");
    });
    await t("the comment lists must-fix and should-fix images with an Action", () => {
      const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "images");
      const job = { payload: { liveUrl: site }, draftId: "x", imageCheck: c, prTasks: [{ label: "Image naming", status: "fail", detail: "" }, { label: "Image format + weight", status: "fail", detail: "" }],
        prFindings: [{ task: "image-naming", page: site + "/", fix: "proposed", message: "x" }] };
      const { text, verdict } = S.checklistItemReport(job, item);
      assert.strictEqual(verdict, "Needs attention");
      assert.ok(text.startsWith("Image Optimization: Needs attention"), text.slice(0, 120));
      assert.ok(text.indexOf("MUST FIX BEFORE LAUNCH") < text.indexOf("gone.webp") && text.indexOf("gone.webp") < text.indexOf("SHOULD FIX"), text);
      // Should fix is one table: each image once, with everything wrong with it, and one Fix line.
      assert.ok(text.includes(`Image | Problem | Page\n`), text);
      assert.ok(text.includes(`BOTOX-zo-skin-health.png (background) | 858 KB; 3000 x 2000 px; .png | Home (${site}/)`), text);
      assert.ok(!/the SOP says|should be .webp/.test(text), "the rule is said once, in the Fix line, not on every row");
      assert.strictEqual(text.split("BOTOX-zo-skin-health.png").length - 1, 1, "each image is listed once");
      assert.ok(/Fix: Under 150 KB, \.webp/.test(text), text);
      assert.ok(!text.includes("MINOR POLISH") && !text.includes("SOP format"), text);
      assert.ok(!/What happens next|Changes:/.test(text));
      assert.match(item.fix, S.PRE_RELEASE_AUTOFIX ? /fixed automatically/ : /^Nothing is changed automatically\./);
      assert.strictEqual(S.checklistReuse(item, new Map([["Pre-Release: Image Optimization", "84982"]])).rename, true);
    });
  }
  console.log("\nAuto-fixes are off unless PRE_RELEASE_AUTOFIX=on (user, 2026-10-04)");
  await t("report only by default: images, favicon and sharing image all say nothing is changed", () => {
    if (String(process.env.PRE_RELEASE_AUTOFIX || "").toLowerCase() === "on") return;
    assert.strictEqual(S.PRE_RELEASE_AUTOFIX, false);
    for (const key of ["images", "favicon", "social"]) {
      assert.match(S.PRE_RELEASE_CHECKLIST.find((i) => i.key === key).fix, /^Nothing is changed automatically\./, key);
    }
  });
  console.log("\nImages: the SOP fix (150 KB, .webp, 2600 px, bad names) - kept for when auto-fixes return");
  {
    const sharp = require("sharp");
    const res = fs.mkdtempSync(path.join(os.tmpdir(), "g99-imgfix-")) + "/resources";
    const media = res + "/media";
    fs.mkdirSync(media, { recursive: true });
    fs.mkdirSync(res + "/pages/botox", { recursive: true });
    fs.mkdirSync(res + "/posts/juvederm-day", { recursive: true });
    const side = (ref, file, alt = "") => fs.writeFileSync(`${media}/${ref}.json`, JSON.stringify({ ref, file, alt, caption: "" }, null, 4).replace(/\n/g, "\r\n") + "\r\n");
    // A noisy 3000 x 2000 PNG (too big, too heavy, wrong format), a small .webp with a
    // camera name, a sound .webp, a logo .svg, and the favicon (site.json: left alone).
    const noise = (w, h) => { const b = Buffer.alloc(w * h * 3); for (let i = 0; i < b.length; i++) b[i] = (i * 7919 + (i >> 5) * 31) % 251; return sharp(b, { raw: { width: w, height: h, channels: 3 } }); };
    fs.writeFileSync(`${media}/Botox-Hero-scaled-1.png`, await noise(3000, 2000).png().toBuffer()); side("botox-hero", "Botox-Hero-scaled-1.png");
    fs.writeFileSync(`${media}/IMG_4545-4.webp`, await noise(400, 300).webp().toBuffer()); side("img-4545-4", "IMG_4545-4.webp", "Raleigh Botox injection room");
    fs.writeFileSync(`${media}/Juvederm-Day1.webp`, await noise(1024, 306).webp({ quality: 40 }).toBuffer()); side("juvederm-day", "Juvederm-Day1.webp");
    fs.writeFileSync(`${media}/Main-Logo.svg`, "<svg xmlns='http://www.w3.org/2000/svg'/>"); side("main-logo", "Main-Logo.svg");
    fs.writeFileSync(`${media}/favicon.png`, await noise(48, 48).png().toBuffer()); side("favicon", "favicon.png");
    const control = (ref, file) => ({ url: `{{SITE_URL}}/wp-content/uploads/2026/07/${file}`, id: `media:${ref}`, alt: "" });
    fs.writeFileSync(res + "/pages/botox/elementor.json", JSON.stringify({ content: [{ settings: { image: control("botox-hero", "Botox-Hero-scaled-1.png"), image2: control("img-4545-4", "IMG_4545-4.webp"), logo: control("main-logo", "Main-Logo.svg") } }] }, null, 4).replace(/\n/g, "\r\n"));
    fs.writeFileSync(res + "/posts/juvederm-day/resource.json", JSON.stringify({ content: '<p>Hi</p><img src="https://btyco.com/wp-content/uploads/2026/07/Juvederm-Day-1024x306.webp" alt="" class="wp-image-10536" srcset="https://btyco.com/a.webp 300w" sizes="100vw"/>' }, null, 4).replace(/\n/g, "\r\n"));
    fs.writeFileSync(res + "/site.json", JSON.stringify({ site_icon: "media:favicon" }, null, 4));
    const ext = await S.gitopsRepointExternal(res, "https://prodteam.gogroth.com", {
      lookup: async (ref) => ref === "juvederm-day" ? { url: "https://prodteam.gogroth.com/wp-content/uploads/2026/07/Juvederm-Day-scaled-1.webp", w: 2560, h: 765 } : null,
      probe: async () => ({ ok: true, w: 1024, h: 306, bytes: 50000 }),
    });
    const opt = await S.gitopsOptimiseImages(res, { name: "Beauty Co", city: "Raleigh", region: "NC" });
    const row = (from) => opt.rows.find((r) => r.from === from);
    await t("an outside image in post text is pointed at the site's own copy, srcset dropped", () => {
      const post = fs.readFileSync(res + "/posts/juvederm-day/resource.json", "utf8");
      assert.ok(post.includes('src=\\"{{SITE_URL}}/wp-content/uploads/2026/07/Juvederm-Day-scaled-1.webp\\"'), post);
      assert.ok(!post.includes("btyco.com") && !/srcset|sizes=/.test(post), post);
      assert.strictEqual(ext.rows.length, 1);
    });
    await t("a big PNG becomes a .webp at most 2560 px and under 150 KB, under a new ref", async () => {
      const r = row("Botox-Hero-scaled-1.png");
      assert.ok(r && r.to === "Botox-Hero.webp" && r.ref === "botox-hero-webp", JSON.stringify(r));
      const meta = await sharp(fs.readFileSync(`${media}/${r.to}`)).metadata();
      assert.ok(meta.format === "webp" && Math.max(meta.width, meta.height) <= 2560, JSON.stringify(meta));
      assert.ok(fs.statSync(`${media}/${r.to}`).size <= 150 * 1024 || r.over);
      assert.ok(!fs.existsSync(`${media}/Botox-Hero-scaled-1.png`) && !fs.existsSync(`${media}/botox-hero.json`), "old file and sidecar removed");
    });
    await t("a camera name is replaced with what the alt text says, the business and the place, once", () => {
      const r = row("IMG_4545-4.webp");
      assert.strictEqual(r.to, "botox-injection-room-beauty-co-in-raleigh-nc.webp");
    });
    await t("every page is repointed; logos, the Site Icon and sound images are left alone; CRLF kept", () => {
      const page = fs.readFileSync(res + "/pages/botox/elementor.json", "utf8");
      assert.ok(page.includes('"media:botox-hero-webp"') && !page.includes('"media:botox-hero"') && page.includes("/Botox-Hero.webp"), page);
      assert.ok(page.includes('"media:main-logo"') && /\r\n/.test(page));
      assert.ok(!row("Juvederm-Day1.webp") && !row("Main-Logo.svg") && !row("favicon.png"));
      assert.ok(opt.left.some((l) => l.file === "favicon.png" && /Site Icon/.test(l.why)), JSON.stringify(opt.left));
      assert.ok(/\r\n/.test(fs.readFileSync(`${media}/botox-hero-webp.json`, "utf8")));
    });
    await t("the comment lists what was fixed (or would be, on a test run) and drops it from the to-do lists", () => {
      const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "images");
      const img = (file, problems, src) => ({ src: src || `https://prodteam.gogroth.com/wp-content/uploads/2026/07/${file}`, file, kind: "image", uses: [{ label: "Botox", url: "https://prodteam.gogroth.com/services/botox/" }], problems });
      const imageCheck = { pagesChecked: 3, counts: { page: 1, service: 1 }, unread: [], images: [
        img("Botox-Hero-scaled-1.png", [{ rule: "size", why: "900 KB" }, { rule: "format", why: ".png" }]),
        img("Juvederm-Day-1024x306.webp", [{ rule: "external", why: "loads from btyco.com" }], "https://btyco.com/wp-content/uploads/2026/07/Juvederm-Day-1024x306.webp"),
        img("lips-at-spaluxe-in-georgetown-tx.webp", [{ rule: "other-client", why: "names Georgetown, TX" }]),
      ] };
      const mk = (dryRun) => ({ payload: { liveUrl: "https://prodteam.gogroth.com", dryRun }, draftId: "x", imageCheck: JSON.parse(JSON.stringify(imageCheck)),
        imageFix: { rows: opt.rows, left: opt.left, external: ext.rows, externalLeft: [] },
        prTasks: [{ label: "Image naming", status: "fixed" }, { label: "Image format + weight", status: "fail" }],
        prFindings: imageCheck.images.map((im) => ({ task: im.problems[0].rule === "other-client" ? "image-naming" : "image-weight", found: im.file, fix: "proposed", outcome: "pending" })) });
      const dry = mk(true);
      S.settleImageFindings(dry);
      assert.deepStrictEqual(dry.prFindings.map((f) => f.found), ["lips-at-spaluxe-in-georgetown-tx.webp"]);
      assert.strictEqual(dry.prTasks.find((x) => x.label === "Image format + weight").status, "fixed");
      const { text } = S.checklistItemReport(dry, item);
      assert.ok(text.includes("READY TO FIX - TEST RUN, NOTHING CHANGED") && text.includes("Botox-Hero-scaled-1.png (") && text.includes("| Botox-Hero.webp ("), text);
      assert.ok(text.includes("Switched to this site's own copy (1)") && text.includes("Juvederm-Day-scaled-1.webp"), text);
      assert.ok(!/SHOULD FIX[\s\S]*Botox-Hero/.test(text) && text.includes("lips-at-spaluxe"), text);
      const real = mk(false);
      S.settleImageFindings(real);
      real.imageFix.rows = real.imageFix.rows.map((r, i) => i === 0 ? { ...r, live: false, liveWhy: "WordPress has no image for it yet" } : r);
      const t2 = S.checklistItemReport(real, item).text;
      assert.ok(t2.includes("FIXED BY THIS RUN") && t2.includes("The old copies stay in the media library") && t2.includes("NOT seen on the page after the deploy"), t2);
    });
  }
  console.log("\nFavicon: the SOP's two steps, on every page");
  {
    const site = "https://prodteam.gogroth.com";
    const ICON = "https://prodteam.gogroth.com/wp-content/uploads/2026/08/favicon.png";
    const head = (extra) => `<html><head><title>x</title><link rel="icon" href="${ICON}" sizes="32x32" /><link rel="icon" href="${ICON}" sizes="192x192" />${extra}</head><body><p>Hi</p></body></html>`;
    const SC = `<link rel="shortcut icon" href="/wp-content/uploads/2026/08/favicon.png">`;
    const docs = [{ kind: "page", name: "Home", path: "/" }, { kind: "service", name: "Botox", path: "/botox/" }, { kind: "blog", name: "A Post", path: "/a-post/" }];
    const raw = async () => ({ status: 302, location: ICON });
    const probe = async () => ({ ok: true, w: 48, h: 48, bytes: 1200 });
    const run = (pages, pr) => S.checkFavicon(docs, site, { getPage: async (u) => pages[new URL(u).pathname] ?? null, probe: pr || probe, getRaw: raw });
    const done = await run({ "/": head(SC), "/botox/": head(SC), "/a-post/": head(SC) });
    const missing = await run({ "/": head(""), "/botox/": head(""), "/a-post/": head(SC) });
    const squashed = await run({ "/": head(""), "/botox/": head(""), "/a-post/": head("") }, async () => ({ ok: true, w: 40, h: 50 }));
    await t("a 48 x 48 Site Icon and the shortcut-icon line on every page pass", () => {
      assert.deepStrictEqual(done.siteIcon.problems, []);
      assert.strictEqual(done.siteIcon.path, "/wp-content/uploads/2026/08/favicon.png");
      assert.strictEqual(done.shortcut.on, 3);
      assert.deepStrictEqual(done.shortcut.missing, []);
      assert.ok(done.ico.ok);
    });
    await t("pages without the shortcut-icon line are listed; a non-square icon is a Site Icon problem", () => {
      assert.deepStrictEqual(missing.shortcut.missing.map((p) => p.name), ["Home", "Botox"]);
      assert.ok(/not square/.test(squashed.siteIcon.problems.join(" ")), squashed.siteIcon.problems.join(" "));
    });
    await t("the fix writes the snippet the way the tested one was built, and only once", () => {
      const os = require("os"), fs = require("fs"), path = require("path");
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "fav-"));
      const GP = require("./gitops-prerelease");
      const code = S.faviconSnippetCode("/wp-content/uploads/2026/08/favicon.png");
      const r = GP.fixFaviconSnippet(root, code);
      assert.deepStrictEqual(r.changed, ["resources/cpt/elementor_snippet/favicon-code/cpt.json"]);
      const j = JSON.parse(fs.readFileSync(path.join(root, "resources/cpt/elementor_snippet/favicon-code/cpt.json"), "utf8"));
      assert.strictEqual(j.status, "publish");
      assert.deepStrictEqual(j.meta._elementor_conditions, ["include/general"]);
      assert.strictEqual(j.meta._elementor_location, "elementor_head");
      assert.strictEqual(j.meta._elementor_priority, "10");
      assert.strictEqual(j.meta._elementor_code, '<link rel="shortcut icon" href="/wp-content/uploads/2026/08/favicon.png">');
      assert.strictEqual(GP.fixFaviconSnippet(root, code).existing, true, "a second run changes nothing");
      fs.rmSync(root, { recursive: true, force: true });
    });
    const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "favicon");
    const report = (fc, extra) => S.checklistItemReport({ payload: { liveUrl: site }, draftId: "x", faviconCheck: fc, prFindings: [], ...extra }, item);
    await t("the comment: passed, fixed and confirmed, or the steps for a person", () => {
      const pass = report(done, { prTasks: [{ label: "Favicon", status: "pass", detail: "" }] });
      assert.strictEqual(pass.verdict, "Pass");
      assert.ok(pass.text.startsWith("Favicon: Passed"), pass.text);
      assert.ok(pass.text.includes(`On all 3 pages: ${SC}`), pass.text);
      const fixed = report(missing, { prTasks: [{ label: "Favicon", status: "fixed", detail: "" }], faviconFix: { code: SC, checked: 3, missing: [] } });
      assert.ok(fixed.text.includes('Added by this run: the "Favicon Code" snippet') && fixed.text.includes("Confirmed after the deploy: the line is on 3 pages checked"), fixed.text);
      // prodteam, 3 Oct: merged, then g99-control rolled the release back.
      const refused = report(missing, { prTasks: [{ label: "Favicon", status: "fixed", detail: "" }], faviconFix: { code: SC },
        deployRejected: "the control plugin rejected 0c75a76b: Verification failed (1 issue(s)); rolling back." });
      assert.strictEqual(refused.verdict, "Not live");
      assert.ok(refused.text.includes("but the site did not apply the update (Verification failed (1 issue(s)); rolling back.), so it is not live.") && !refused.text.includes("Confirmed after the deploy"), refused.text);
      const todo = report(squashed, { prTasks: [{ label: "Favicon", status: "fail", detail: "" }] });
      assert.ok(todo.text.includes("Not added automatically: fix the Site Icon first."), todo.text);
      assert.ok(todo.text.includes("Missing on every page (3)."), todo.text);
      assert.ok(todo.text.includes("Action: In WordPress > Elementor > Custom Code > Add New: Location <head>, Priority 10, paste"), todo.text);
      assert.strictEqual(S.checklistReuse(item, new Map([["Pre-Release: Favicon", "84983"]])).rename, true);
    });
  }
  console.log("\nSocial sharing image: the home page shares the logo");
  {
    const site = "https://prodteam.gogroth.com";
    const page = (og) => `<html><head><title>x</title>${og ? `<meta property="og:image" content="${og}" />` : ""}</head><body></body></html>`;
    const chk = (og, pr) => S.checkSocialImage(site, { getPage: async () => page(og), probe: async () => pr });
    const none = await chk("", null);
    const svg = await chk(site + "/wp-content/uploads/logo.svg", { ok: true, w: 300, h: 100 });
    const small = await chk(site + "/wp-content/uploads/hero.jpg", { ok: true, w: 400, h: 200 });
    const good = await chk(site + "/wp-content/uploads/beauty-co-logo-social-share.png", { ok: true, w: 1200, h: 630 });
    await t("no image, an SVG, or one under 600 x 315 is a problem; a 1200 x 630 logo card passes", () => {
      assert.ok(/no sharing image/.test(none.problems[0]));
      assert.ok(/SVG or GIF/.test(svg.problems[0]));
      assert.ok(/smaller than 600 x 315/.test(small.problems[0]));
      assert.deepStrictEqual(good.problems, []);
      assert.strictEqual(good.logo, true);
    });
    await t("the fix sets the card as the home page's Rank Math Facebook and Twitter image, not its featured image", () => {
      const os = require("os"), fs = require("fs"), path = require("path");
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "share-"));
      fs.mkdirSync(path.join(root, "resources/pages/home"), { recursive: true });
      fs.writeFileSync(path.join(root, "resources/pages/home/resource.json"), JSON.stringify({ git_id: "page-home-34", slug: "home" }, null, 4));
      fs.writeFileSync(path.join(root, "resources/pages/home/seo.json"), JSON.stringify({ schema_version: 1, provider: "rank_math", fields: { rank_math_title: "Home" } }, null, 4));
      const GP = require("./gitops-prerelease");
      const card = { buf: Buffer.from("PNGDATA"), ref: "beauty-co-logo-social-share", file: "beauty-co-logo-social-share.png", alt: "Beauty Co logo", logoRef: "main-logo" };
      const pages = [{ slug: "home", dir: "home", front: true }];
      const r = GP.fixHomeShareImage(root, pages, card);
      assert.ok(r.changed.includes("resources/pages/home/seo.json") && r.changed.includes("resources/media/beauty-co-logo-social-share.png"), r.changed.join());
      const seo = JSON.parse(fs.readFileSync(path.join(root, "resources/pages/home/seo.json"), "utf8"));
      assert.strictEqual(seo.fields.rank_math_facebook_image_id, "media:beauty-co-logo-social-share");
      assert.strictEqual(seo.fields.rank_math_twitter_image_id, "media:beauty-co-logo-social-share");
      assert.strictEqual(seo.fields.rank_math_title, "Home", "other SEO fields are kept");
      assert.ok(!JSON.parse(fs.readFileSync(path.join(root, "resources/pages/home/resource.json"), "utf8")).featured_image, "the featured image is not touched");
      assert.strictEqual(GP.fixHomeShareImage(root, pages, card).existing, true, "a second run changes nothing");
      fs.rmSync(root, { recursive: true, force: true });
    });
    await t("the comment: fixed and confirmed, or what a person should do", () => {
      const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "social");
      const fixed = S.checklistItemReport({ payload: { liveUrl: site }, draftId: "x", prFindings: [], socialCheck: none,
        socialFix: { ref: "beauty-co-logo-social-share", seen: site + "/wp-content/uploads/beauty-co-logo-social-share.png", confirmed: true },
        prTasks: [{ label: "Social sharing image", status: "fixed", detail: "" }] }, item);
      assert.ok(fixed.text.startsWith("Social Sharing Image: Fixed"), fixed.text);
      assert.ok(fixed.text.includes("Confirmed after the deploy: the home page shares beauty-co-logo-social-share.png"), fixed.text);
      const pass = S.checklistItemReport({ payload: { liveUrl: site }, draftId: "x", prFindings: [], socialCheck: good, prTasks: [{ label: "Social sharing image", status: "pass", detail: "" }] }, item);
      assert.ok(pass.text.includes("Correct: the site's logo is the sharing image."), pass.text);
      assert.strictEqual(S.checklistReuse(item, new Map([["Pre-Release: Social Sharing Image", "84984"]])).rename, true);
    });
    await t("report only: the Action does not repeat the problem in brackets (prodteam, 2026-10-04)", () => {
      const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "social");
      const why = none.problems[0];
      const r = S.checklistItemReport({ payload: { liveUrl: site }, draftId: "x", prFindings: [], socialCheck: none,
        prTasks: [{ label: "Social sharing image", status: "fail", detail: why }] }, item);
      assert.strictEqual(r.text.split(why).length - 1, 1, r.text);
      assert.ok(/Action: In WordPress, open the Home page > Rank Math > Social, and set the site's logo \(on a 1200 x 630 image\) as the Facebook image\.\n/.test(r.text), r.text);
    });
  }
  console.log("\nCustom 404: what wrong links show, report only");
  {
    const site = "https://prodteam.gogroth.com";
    const shell = (body, cls = "error404") => `<html><head><title>Page Not Found | Beauty Co</title></head><body class="${cls}"><header class="elementor elementor-47 elementor-location-header"><a href="${site}/">Logo</a></header><div data-elementor-type="wp-page" data-elementor-id="707">${body}</div><footer class="elementor elementor-430 elementor-location-footer">f</footer></body></html>`;
    const good = shell(`<h2>404 - Page Not Found</h2><a href="${site}">Home</a>`);
    const lorem = shell(`<h2>Oops</h2><p>Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p>`);
    const run = (fn) => S.checkNotFound(site, { tag: "t", get: async (u) => (u.endsWith("/custom-404/") ? { status: 404, location: "", html: good } : fn(u)) });
    const ok = await run(() => ({ status: 404, location: "", html: good }));
    const redirect = await run(() => ({ status: 301, location: site + "/", html: "" }));
    const soft = await run(() => ({ status: 200, location: "", html: good.replace("error404", "page") }));
    const bad = await run(() => ({ status: 404, location: "", html: lorem }));
    await t("three wrong addresses answering 404 with a branded page and a Home link pass", () => {
      assert.strictEqual(ok.rows.length, 3);
      assert.ok(ok.rows.every((r) => r.status === 404 && r.header && r.footer && r.home));
      assert.deepStrictEqual(S.notFoundProblems(ok), []);
      assert.strictEqual(ok.rows[0].how, "a page built in Elementor (served by a 404 plugin)");
      assert.ok(ok.sopPage.exists);
    });
    await t("a redirect to the home page or a 200 page is not a 404; no Home link and Lorem ipsum are flagged", () => {
      assert.ok(/redirect/.test(S.notFoundProblems(redirect)[0].why), JSON.stringify(S.notFoundProblems(redirect)));
      assert.ok(/answer 200/.test(S.notFoundProblems(soft)[0].why), JSON.stringify(S.notFoundProblems(soft)));
      const p = S.notFoundProblems(bad).map((x) => x.rule).sort();
      assert.deepStrictEqual(p, ["home", "placeholder"]);
      assert.strictEqual(bad.rows[0].placeholders.length, 1, "one Lorem ipsum sentence, quoted once");
    });
    await t("the comment says how the site answers, then the page, then what to do", () => {
      const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "notfound");
      const r = S.checklistItemReport({ payload: { liveUrl: site }, draftId: "x", notFoundCheck: bad, prFindings: [], prTasks: [{ label: "Custom 404", status: "fail", detail: "" }] }, item);
      assert.strictEqual(r.verdict, "Needs attention");
      assert.ok(r.text.startsWith("Custom 404 Page: Needs attention"), r.text);
      assert.ok(r.text.includes(`${site}/services/g99-missing-t/ | 404, shows the 404 page`), r.text);
      assert.ok(r.text.includes("Action: Add a \"Home\" button to the 404 page."), r.text);
      assert.match(item.fix, /^Nothing is changed automatically\./);
      assert.strictEqual(S.checklistReuse(item, new Map([["Pre-Release: Custom 404 Page", "84985"]])).rename, true);
    });
  }
  console.log("\nTheme conventions: Call Now, booking ID, blog link colour");
  {
    const site = "https://prodteam.gogroth.com";
    const mk = ({ cnb, blvd, kitLink, custom }) => {
      const css = `.elementor-kit-4{--e-global-color-primary:#2C2C2C;--e-global-color-secondary:#D0A990;--e-global-color-accent:#D0A990;}${kitLink ? `.elementor-kit-4 a{color:${kitLink};}` : ""}`;
      const head = `<head><title>x</title><link rel="stylesheet" href="/app/uploads/elementor/css/post-4.css?ver=1">${custom ? `<style id="wp-custom-css">.entry-content a{color:${custom}}</style>` : ""}</head>`;
      const home = `<html>${head}<body class="home elementor-kit-4"><header class="elementor elementor-47 elementor-location-header"><a href="tel:984-222-0026">(984) 222-0026</a></header>${cnb ? `<a aria-label="Call Now Button" href="tel:${cnb}" id="callnowbutton" class="call-now-button">Call</a>` : ""}<p><a href="tel:984-222-0026">Call</a> ${blvd ? `<a href="https://www.joinblvd.com/b/beautyco/widget" ${blvd === "ok" ? 'id="blvd_booking"' : ""} class="elementor-button">Book</a>` : `<a href="https://beautycoraleigh.myaestheticrecord.com/online-booking">Book</a>`}</p></body></html>`;
      const post = `<html>${head}<body class="single-post elementor-kit-4"><p>Read <a href="/x/">more</a></p></body></html>`;
      return async (u) => /post-4\.css/.test(u) ? css : /\/a-post\/$/.test(u) ? post : home;
    };
    const docs = [{ kind: "page", name: "Home", path: "/" }, { kind: "blog", name: "A Post", path: "/a-post/" }];
    const run = (o, cnb) => { const g = mk(o); return S.checkThemeConventions(docs, site, { getPage: g, getRendered: g, cnb }); };
    const good = await run({ cnb: "984-222-0026", blvd: null, kitLink: "var( --e-global-color-accent )" }, { active: true, number: "984-222-0026", display: "MOBILE_ONLY", colour: "#d0a990", iconColour: "#ffffff", position: "left" });
    const bad = await run({ cnb: "9848332893", blvd: "missing", kitLink: null });
    await t("Call Now dialling the site's number, no Boulevard, and accent-coloured blog links pass", () => {
      assert.ok(good.callNow.ok && good.callNow.dials === "(984) 222-0026");
      assert.deepStrictEqual(good.booking.providers.map((p) => p.name), ["Aesthetic Record"]);
      assert.strictEqual(good.blogLinks.colour, "#D0A990");
      assert.strictEqual(good.blogLinks.brandName, "Secondary");
      assert.deepStrictEqual(S.themeProblems(good), []);
    });
    await t("a wrong Call Now number, a Boulevard button without blvd_booking, and theme-default blog links are flagged", () => {
      assert.deepStrictEqual(S.themeProblems(bad).map((p) => p.part).sort(), ["bloglinks", "booking", "callnow"], JSON.stringify(S.themeProblems(bad)));
      assert.ok(/dials \(984\) 833-2893, but the site's phone number is \(984\) 222-0026/.test(S.themeProblems(bad).find((p) => p.part === "callnow").why));
      assert.strictEqual(bad.blogLinks.themeDefault, true);
      assert.ok(bad.booking.missingId.length >= 1);
    });
    await t("the comment: one block per SOP; no Boulevard says so in the SOP's words", () => {
      const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "theme");
      const r = S.checklistItemReport({ payload: { liveUrl: site }, draftId: "x", themeCheck: good, prFindings: [], prTasks: [{ label: "Call Now", status: "pass" }, { label: "BLVD button ID", status: "pass" }, { label: "Blog link colour", status: "pass" }] }, item);
      assert.strictEqual(r.verdict, "Pass");
      assert.ok(r.text.startsWith("Growth99 Theme Conventions: Passed"), r.text);
      assert.ok(r.text.includes("No Boulevard.") && r.text.includes("Correct: the Secondary brand colour."), r.text);
      assert.ok(r.text.includes("Plugin settings: active, number (984) 222-0026, shows on phones only, left corner, button colour #D0A990, icon colour #FFFFFF."), r.text);
      assert.deepStrictEqual(S.themeProblems({ ...good, callNow: { ...good.callNow, settings: { ...good.callNow.settings, active: false } } }).map((p) => p.part), ["callnow"]);
      // SOP: brand colours and the left corner.
      const off = S.themeProblems({ ...good, callNow: { ...good.callNow, settings: { ...good.callNow.settings, colour: "#00ff00", position: "right" } } }).map((p) => p.why).join(" ");
      assert.ok(/button colour is #00FF00, not a brand colour/.test(off) && /left corner/.test(off), off);
      assert.ok(!item.labels.includes("Blog sidebar widget"), "the blog sidebar is no longer checked");
      assert.strictEqual(S.checklistReuse(item, new Map([["Pre-Release: Growth99 Theme Conventions", "84986"]])).rename, true);
    });
  }
  console.log("\nPageSpeed: the SOP's audit, pass mark 70 phone / 90 everything else");
  {
    const audits = {
      "image-delivery-insight": { score: 1, details: { items: [] } },
      "third-parties-insight": { score: 1, details: { items: [{ entity: "Google Tag Manager", transferSize: 507 * 1024, mainThreadTime: 529 }, { entity: "Tiny", transferSize: 2000, mainThreadTime: 3 }] } },
      "render-blocking-insight": { score: 0, displayValue: "Est savings of 3,010 ms", details: { items: [{ url: "https://x.com/a.css", wastedMs: 2029 }, { url: "https://x.com/b.css", wastedMs: 1249 }] } },
      "unused-javascript": { score: 0.5, displayValue: "Est savings of 796 KiB", details: { items: [{ url: "https://g.com/r.js" }, { url: "https://g.com/r.js" }, { url: "https://g.com/t.js" }] } },
      "cache-insight": { score: 0, displayValue: "Est savings of 451 KiB", details: { items: new Array(69).fill({ url: "u" }) } },
    };
    const areas = S.psiAreas(audits);
    await t("the four SOP areas come out of Google's audits, heaviest first, with Google's own total", () => {
      assert.deepStrictEqual(areas.images, []);
      assert.deepStrictEqual(areas.third.map((x) => x.name), ["Google Tag Manager"], "a script with no real cost is left out");
      assert.strictEqual(areas.blocking[0].ms, 2029);
      assert.strictEqual(areas.blockingSaving, "Est savings of 3,010 ms");
      const ujs = areas.other.find((x) => x.what === "Unused JavaScript");
      assert.deepStrictEqual(ujs.top, ["https://g.com/r.js", "https://g.com/t.js"], "examples are not repeated");
      assert.ok(areas.other.some((x) => /no browser caching/.test(x.what) && /69 files/.test(x.detail)));
    });
    await t("pass mark: phone performance 70+, everything else 90+, SEO not judged", () => {
      const ok = { ok: true, strategy: "mobile", scores: { performance: 72, accessibility: 94, bestPractices: 92, seo: 66 }, areas };
      assert.deepStrictEqual(S.psiFailing(ok), []);
      const slowPhone = { ...ok, scores: { ...ok.scores, performance: 53 } };
      assert.deepStrictEqual(S.psiFailing(slowPhone).map((f) => f.key), ["performance"]);
      const desk = { ok: true, strategy: "desktop", scores: { performance: 72, accessibility: 94, bestPractices: 92, seo: 66 }, areas };
      assert.deepStrictEqual(S.psiFailing(desk).map((f) => [f.key, f.need]), [["performance", 90]]);
      assert.strictEqual(S.findingsPageSpeed([ok]).length, 0, "the review areas do not fail the check on their own");
    });
    await t("the comment: scores with links, then the four areas with Actions", () => {
      const item = S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "pagespeed");
      const runs = [{ ok: true, strategy: "mobile", reportUrl: "https://pagespeed.web.dev/report?url=x&form_factor=mobile", scores: { performance: 53, accessibility: 94, bestPractices: 92, seo: 66 }, areas },
        { ok: true, strategy: "desktop", reportUrl: "https://pagespeed.web.dev/report?url=x&form_factor=desktop", scores: { performance: 72, accessibility: 94, bestPractices: 92, seo: 66 }, areas }];
      const F = S.findingsPageSpeed(runs);
      const r = S.checklistItemReport({ payload: { liveUrl: "https://prodteam.gogroth.com" }, draftId: "x", pageSpeed: runs, prFindings: F, prTasks: [{ label: "PageSpeed", status: F.length ? "fail" : "pass" }] }, item);
      assert.strictEqual(r.verdict, "Needs attention");
      assert.ok(r.text.startsWith("PageSpeed: Needs attention"), r.text);
      assert.ok(r.text.includes("Phone | 53 (below 70) | 94 | 92 | 66 | Open (https://pagespeed.web.dev/report?url=x&form_factor=mobile)"), r.text);
      assert.ok(r.text.includes("Computer | 72 (below 90)"), r.text);
      assert.ok(r.text.includes("Device | Performance | Accessibility | Best practices | SEO | Report"), r.text);
      assert.ok(r.text.includes("Google estimates 3,010 ms could be saved."), r.text);
      assert.ok(r.text.includes("1. Large images\nNone flagged."), r.text);
      assert.strictEqual(S.checklistReuse(item, new Map([["Pre-Release: PageSpeed (Mobile & Desktop)", "84987"]])).rename, true);
    });
  }
  console.log("\nWooCommerce: store setup and order emails, shops only");
  {
    const os = require("os"), fs = require("fs"), path = require("path");
    const GP = require("./gitops-prerelease");
    const mkRoot = (options, plugins, products) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "woo-"));
      fs.mkdirSync(path.join(root, "resources"), { recursive: true });
      if (options) fs.writeFileSync(path.join(root, "resources/plugin-settings.json"), JSON.stringify({ plugins: { woocommerce: { options } } }));
      fs.writeFileSync(path.join(root, "resources/extensions.json"), JSON.stringify({ plugins }));
      for (let i = 0; i < products; i++) fs.mkdirSync(path.join(root, "resources/products", "p" + i), { recursive: true });
      return root;
    };
    const opts = { woocommerce_default_country: "US:NC", woocommerce_store_address: "", woocommerce_store_city: "", woocommerce_store_postcode: "",
      woocommerce_enable_signup_and_login_from_checkout: "no", woocommerce_registration_generate_password: "yes", woocommerce_enable_guest_checkout: "yes",
      woocommerce_calc_taxes: "no", woocommerce_allowed_countries: "all", woocommerce_ship_to_countries: "",
      woocommerce_email_from_address: "growth99infra@growth99.com", woocommerce_email_base_color: "#8526ff", woocommerce_email_background_color: "#ffffff",
      woocommerce_email_body_background_color: "#ffffff", woocommerce_email_text_color: "#1e1e1e" };
    const shop = mkRoot(opts, [{ slug: "woocommerce", name: "WooCommerce", status: "active" }, { slug: "woocommerce-square", name: "WooCommerce Square", status: "active" }], 3);
    const notShop = mkRoot(null, [{ slug: "elementor", name: "Elementor", status: "active" }], 0);
    const st = GP.wooState(shop);
    await t("a shop is recognised from the repository; a site without WooCommerce is not", () => {
      assert.strictEqual(st.isWoo, true);
      assert.strictEqual(st.products, 3);
      assert.deepStrictEqual(st.paymentPlugins, [{ name: "WooCommerce Square", status: "active" }]);
      assert.strictEqual(GP.wooState(notShop).isWoo, false);
      assert.ok(S.PRE_RELEASE_CHECKLIST.filter((i) => i.woo).map((i) => i.key).join() === "woo-store,woo-emails");
    });
    const site = "https://prodteam.gogroth.com";
    const home = `<html><head><title>x</title><link rel="stylesheet" href="/app/uploads/elementor/css/post-4.css"></head><body class="elementor-kit-4"><footer><p>1110 Mercantile Dr., Suite 100 Raleigh, NC 27609</p></footer></body></html>`;
    const getPage = async (u) => /post-4\.css/.test(u) ? ".elementor-kit-4{--e-global-color-primary:#2C2C2C;--e-global-color-secondary:#D0A990;--e-global-color-accent:#D0A990;}" : home;
    const noPay = async () => ({ ok: true, product: "Serum", price: "$78.00", total: "$78.00", tax: "$0.00", taxLines: [], needsShipping: false, shipping: [], payments: [], address: "Raleigh, NC 27609 US" });
    const ws = await S.checkWooStore(st, site, { getPage, cart: noPay });
    const we = await S.checkWooEmails({ ...st, siteName: "BeautyCo" }, site, { clientDomain: "btyco.com", businessName: "Beauty Co" }, { getPage });
    await t("store: an empty address, no accounts at checkout and no way to pay are flagged; taxes off is only reported", () => {
      assert.ok(ws.problems.some((p) => /address is incomplete/.test(p)));
      assert.ok(ws.problems.some((p) => /cannot create an account during checkout/.test(p)));
      assert.ok(ws.problems.some((p) => /no way to pay/.test(p)));
      assert.ok(!ws.problems.some((p) => /tax/i.test(p)), "taxes are the client's choice");
      assert.strictEqual(ws.site.postcode, "27609");
    });
    await t("emails: a Growth99 sender and WooCommerce's default purple are flagged", () => {
      assert.ok(we.problems.some((p) => /growth99infra@growth99\.com, a Growth99 address/.test(p) && /info@btyco\.com/.test(p)));
      assert.ok(we.problems.some((p) => /WooCommerce's default purple/.test(p)));
      assert.ok(we.problems.some((p) => /"New order" emails have no recipient set/.test(p)));
      assert.ok(!we.problems.some((p) => /sender name/.test(p)), "BeautyCo is a spelling of Beauty Co, which #4 owns");
    });
    await t("the two comments follow the SOPs, with Actions and the by-hand checks", () => {
      const job = { payload: { liveUrl: site }, draftId: "x", woo: st, wooStore: ws, wooEmails: we, contentName: "Beauty Co", prFindings: [],
        prTasks: [{ label: "WooCommerce store", status: "fail" }, { label: "WooCommerce emails", status: "fail" }] };
      const a = S.checklistItemReport(job, S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "woo-store"));
      assert.ok(a.text.startsWith("WooCommerce Store: Needs attention"), a.text);
      assert.ok(a.text.includes("enter the store address as the site shows it (1110 Mercantile Dr., Suite 100 Raleigh, NC 27609)"), a.text);
      assert.ok(a.text.includes("Taxes: off.") && a.text.includes("tax $0.00"), a.text);
      assert.ok(a.text.includes("No shipping zones or methods are set up (WooCommerce > Settings > Shipping)"), a.text);
      const b = S.checklistItemReport(job, S.PRE_RELEASE_CHECKLIST.find((i) => i.key === "woo-emails"));
      assert.ok(b.text.includes("New order: not set - goes to the WordPress admin email"), b.text);
      assert.ok(b.text.includes("\"From\" name: BeautyCo (not set, so WooCommerce uses the site title)."), b.text);
    });
    fs.rmSync(shop, { recursive: true, force: true }); fs.rmSync(notShop, { recursive: true, force: true });
  }
  await t("a sitemap's name says what it lists", () => {
    assert.strictEqual(S.sitemapKind("https://x.com/post-sitemap.xml"), "post");
    assert.strictEqual(S.sitemapKind("https://x.com/product_cat-sitemap.xml"), "product");
    assert.strictEqual(S.sitemapKind("https://x.com/wp-sitemap-posts-post-1.xml"), "post");
    assert.strictEqual(S.sitemapKind("https://x.com/category-sitemap.xml"), "archive");
    assert.strictEqual(S.sitemapKind("https://x.com/page-sitemap.xml"), "page");
    assert.strictEqual(S.sitemapKind("https://x.com/astra-portfolio-sitemap.xml"), "page");
    assert.strictEqual(S.sitemapKind("https://x.com/wp-sitemap-posts-page-1.xml"), "page");
    // Live sites on other platforms (Wix, Shopify) name theirs the same way.
    assert.strictEqual(S.sitemapKind("https://x.com/pages-sitemap.xml"), "page");
    assert.strictEqual(S.sitemapKind("https://x.com/blog-posts-sitemap.xml"), "post");
    assert.strictEqual(S.sitemapKind("https://x.com/store-products-sitemap.xml"), "product");
    assert.strictEqual(S.sitemapKind("https://x.com/sitemap_pages_1.xml?from=1&to=9"), "page");
    assert.strictEqual(S.sitemapKind("https://x.com/sitemap_blogs_1.xml"), "post");
    assert.strictEqual(S.sitemapKind("https://x.com/sitemap_collections_1.xml"), "archive");
  });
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
