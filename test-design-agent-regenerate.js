// TED onboarding flow "Regenerate" through the Design Agent, with Claude and the database stubbed:
// the chosen pages only, the anchor page (the replica's page), a Figma export as the mockup,
// and runs of 10 pages that go one after another.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { createDesignAgent, anchorOf, runsOf, RUN_CAP } = require("./lib/design-agent");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const page = (title, body) => `<!doctype html><html><head><title>${title}</title><style>body{color:#6b4f3a}</style></head>
<body><header><nav>Home</nav></header><main><h1>${title}</h1>${body}</main><footer>Call us</footer></body></html>`;
const SLUGS = ["home", "about", "contact", ...Array.from({ length: 22 }, (_, i) => `service-${i + 1}`)];
const STORED = SLUGS.map((slug) => ({ slug, version: 3, html: page(slug, `<p>Words of ${slug}.</p>`) }));

function fakeDb() {
  const saved = { pages: {} };
  return {
    saved,
    latestPages: async () => STORED.map((p) => ({ ...p })),
    clientIdOf: async () => 5,
    startGeneration: async () => ({ id: 9, version: 4 }),
    savePage: async (gen, slug, html) => { saved.pages[slug] = html; },
    finishGeneration: async () => {},
    saveDesign: async () => 1,
  };
}

// Follows the prompts: the brief writes DESIGN.md and the anchor page named in REQUEST.md.
function fakeClaude(guide = "") {
  const calls = [];
  const fn = async (parts, opts) => {
    const text = parts[0].text, work = opts.addDir;
    const restyle = (slug) => fs.writeFileSync(path.join(work, "out", `${slug}.html`),
      fs.readFileSync(path.join(work, "site", `${slug}.html`), "utf8").replace("#6b4f3a", "#c0392b"));
    if (/step 1: read the mockup/.test(text)) {
      const req = fs.readFileSync(path.join(work, "REQUEST.md"), "utf8");
      calls.push({ kind: "brief", request: req, mockup: fs.readdirSync(path.join(work, "mockup")) });
      fs.writeFileSync(path.join(work, "out", "DESIGN.md"), "# Design\n" + "Primary #c0392b. ".repeat(30));
      restyle((req.match(/^Anchor page: (.+)$/m) || [, "home"])[1].trim());
      if (guide) fs.writeFileSync(path.join(work, "out", "brand-guide.html"), guide);
      return "done";
    }
    const batchFile = (text.match(/listed in (BATCH-\d+\.md)/) || [])[1];
    const slugs = fs.readFileSync(path.join(work, batchFile), "utf8").trim().split("\n");
    calls.push({ kind: "restyle", slugs });
    slugs.forEach(restyle);
    return "done";
  };
  return { calls, fn };
}

function agent(db, claude, reports) {
  return createDesignAgent({
    claude: claude.fn, db, jobStep: (job, i, st, detail) => { job.steps[i].status = st; job.steps[i].detail = detail || ""; },
    saveJobs: () => {}, unpack: () => { throw new Error("not used"); },
    onReport: async (job, outcome) => reports.push(outcome),
  });
}

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("base64");

(async () => {
  await t("runsOf: the anchor counts toward the first run of 10", () => {
    assert.deepStrictEqual(runsOf(Array.from({ length: 24 }, (_, i) => "p" + i), true).map((r) => r.length), [9, 10, 5]);
    assert.deepStrictEqual(runsOf(Array.from({ length: 9 }, (_, i) => "p" + i), true).map((r) => r.length), [9]);
    assert.deepStrictEqual(runsOf(Array.from({ length: 10 }, (_, i) => "p" + i), false).map((r) => r.length), [10]);
    assert.deepStrictEqual(runsOf([], true), []);
    assert.strictEqual(RUN_CAP, 10);
  });

  await t("anchorOf: the replica's page, else home, else the first selected page", () => {
    const pages = STORED;
    assert.strictEqual(anchorOf({ replicaOf: "about" }, ["about", "home"], pages), "about");
    assert.strictEqual(anchorOf({ replicaOf: "nope" }, ["about"], pages), "about");
    assert.strictEqual(anchorOf({}, ["contact", "home"], pages), "home");
    assert.strictEqual(anchorOf({}, ["contact"], pages), "contact");
    assert.strictEqual(anchorOf({}, null, pages), "home");
  });

  await t("replica from a Figma PNG: only the chosen pages change, the anchor is the mockup's page", async () => {
    const db = fakeDb(), claude = fakeClaude(), reports = [];
    const a = agent(db, claude, reports);
    const job = a.newRestyleJob({ clientKey: "w.gogroth.com", source: "ted", mode: "replica", replicaOf: "about",
      pages: ["about", "service-1", "service-2"], mockupFile: { name: "about-frame.png", base64: PNG } });
    await a.runRestyleJob(job);
    assert.strictEqual(job.status, "done", job.error);
    const brief = claude.calls.find((c) => c.kind === "brief");
    assert.ok(/Mode: replica/.test(brief.request) && /The mockup of the anchor page is mockup\/about-frame\.png/.test(brief.request) && /- about: mockup\/about-frame\.png/.test(brief.request), brief.request);
    assert.ok(/Pages to change: about, service-1, service-2/.test(brief.request));
    assert.deepStrictEqual(brief.mockup, ["about-frame.png"]);
    assert.strictEqual(job.steps[2].label, "Design brief + about page (Claude)", "the card names the anchor page");
    const restyled = claude.calls.filter((c) => c.kind === "restyle").flatMap((c) => c.slugs);
    assert.deepStrictEqual(restyled.sort(), ["service-1", "service-2"]);
    const r = reports[0];
    assert.strictEqual(r.status, "preview");
    assert.strictEqual(r.anchor, "about");
    const changed = r.pages.filter((p) => p.ok).map((p) => p.slug).sort();
    assert.deepStrictEqual(changed, ["about", "service-1", "service-2"]);
    assert.ok(r.pages.find((p) => p.slug === "home").unchanged, "home was not selected and must not change");
    assert.ok(db.saved.pages.home.includes("#6b4f3a"), "home is stored as it was");
  });

  await t("25 pages run as 3 batches of up to 10, one after another", async () => {
    const db = fakeDb(), claude = fakeClaude(), reports = [];
    const a = agent(db, claude, reports);
    const job = a.newRestyleJob({ clientKey: "w.gogroth.com", source: "ted", mode: "brand",
      pages: SLUGS, mockupFile: { name: "brand.pdf", base64: Buffer.from("%PDF-1.4").toString("base64") } });
    await a.runRestyleJob(job);
    assert.strictEqual(job.status, "done", job.error);
    assert.deepStrictEqual(job.batches, { total: 3, done: 3, size: 10 });
    assert.ok(/3 batches of up to 10/.test(job.steps[3].label), job.steps[3].label);
    assert.strictEqual(reports[0].pages.filter((p) => p.ok).length, 25);
    // No call mixes two batches: every restyle call's pages sit inside one run.
    const runs = runsOf(SLUGS.filter((s) => s !== "home"), true).map((r) => new Set(r));
    for (const c of claude.calls.filter((x) => x.kind === "restyle")) assert.ok(runs.some((r) => c.slugs.every((s) => r.has(s))), c.slugs.join(","));
  });

  await t("brand without home selected: the first selected page is the anchor", async () => {
    const db = fakeDb(), claude = fakeClaude(), reports = [];
    const a = agent(db, claude, reports);
    const job = a.newRestyleJob({ clientKey: "w", source: "ted", mode: "brand", pages: ["contact", "about"],
      mockupFile: { name: "brand.png", base64: PNG } });
    await a.runRestyleJob(job);
    assert.strictEqual(job.status, "done", job.error);
    assert.strictEqual(reports[0].anchor, "contact");
    assert.deepStrictEqual(reports[0].pages.filter((p) => p.ok).map((p) => p.slug).sort(), ["about", "contact"]);
  });

  await t("unknown pages only: fails with the page names, before any Claude call", async () => {
    const claude = fakeClaude();
    const a = agent(fakeDb(), claude, []);
    const job = a.newRestyleJob({ clientKey: "w", source: "ted", mode: "brand", pages: ["nope"], mockupFile: { name: "b.png", base64: PNG } });
    await a.runRestyleJob(job);
    assert.strictEqual(job.status, "error");
    assert.ok(/none of the selected pages are stored for w: nope/.test(job.error), job.error);
    assert.ok(!claude.calls.length, "no Claude call is spent on it");
  });

  await t("a file type the agent cannot read is refused", async () => {
    const a = agent(fakeDb(), fakeClaude(), []);
    const job = a.newRestyleJob({ clientKey: "w", source: "ted", mode: "brand", pages: ["home"], mockupFile: { name: "evil.exe", base64: PNG } });
    await a.runRestyleJob(job);
    assert.strictEqual(job.status, "error");
    assert.ok(/not a design the agent can read/.test(job.error), job.error);
  });

  await t("a path in the file name cannot escape the mockup folder", async () => {
    const claude = fakeClaude();
    const a = agent(fakeDb(), claude, []);
    const job = a.newRestyleJob({ clientKey: "w", source: "ted", mode: "brand", pages: ["home"], mockupFile: { name: "../../x.png", base64: PNG } });
    await a.runRestyleJob(job);
    assert.strictEqual(job.status, "done", job.error);
    assert.deepStrictEqual(claude.calls.find((c) => c.kind === "brief").mockup, ["x.png"]);
  });

  const GUIDE = `<!doctype html><html><head><title>Brand Guide | W</title><meta name="robots" content="noindex"></head>
<body><header><nav>Home</nav></header><main>${"<div class=sw>#c0392b Primary</div>".repeat(150)}</main><footer>Call us</footer></body></html>`;

  await t("brand guide: written with the brief, stored, shipped with the pages, named for TED", async () => {
    const db = fakeDb(), claude = fakeClaude(GUIDE), reports = [];
    const a = agent(db, claude, reports);
    const job = a.newRestyleJob({ clientKey: "w", source: "ted", mode: "replica", replicaOf: "about", pages: ["about"],
      mockupFile: { name: "about.png", base64: PNG } });
    await a.runRestyleJob(job);
    assert.strictEqual(job.status, "done", job.error);
    assert.strictEqual(db.saved.pages["brand-guide"], GUIDE, "stored in the preview version");
    const r = reports[0];
    assert.strictEqual(r.brandGuide, "brand-guide");
    assert.ok(r.pages.find((p) => p.slug === "brand-guide" && p.ok && p.brandGuide), "listed as a page to ship");
    assert.ok(/brand guide page written/.test(job.steps[2].detail), job.steps[2].detail);
    assert.ok(!claude.calls.some((c) => c.kind === "restyle" && c.slugs.includes("brand-guide")), "never restyled");
  });

  await t("brand guide missing or not a whole page: the restyle still stands, no link", async () => {
    for (const guide of ["", "<p>too short</p>"]) {
      const db = fakeDb(), reports = [];
      const a = agent(db, fakeClaude(guide), reports);
      const job = a.newRestyleJob({ clientKey: "w", source: "ted", mode: "brand", pages: ["about"], mockupFile: { name: "b.png", base64: PNG } });
      await a.runRestyleJob(job);
      assert.strictEqual(job.status, "done", job.error);
      assert.strictEqual(reports[0].brandGuide, null);
      assert.ok(!reports[0].pages.some((p) => p.slug === "brand-guide"));
      assert.ok(!("brand-guide" in db.saved.pages));
    }
  });

  await t("an earlier brand guide is not restyled by a whole-site request", async () => {
    const db = fakeDb(), claude = fakeClaude(), reports = [];
    db.latestPages = async () => [...STORED.slice(0, 3), { slug: "brand-guide", version: 3, html: GUIDE }];
    const a = agent(db, claude, reports);
    const job = a.newRestyleJob({ clientKey: "w", source: "ted", mockupFile: { name: "m.png", base64: PNG } });
    await a.runRestyleJob(job);
    assert.strictEqual(job.status, "done", job.error);
    assert.ok(!claude.calls.some((c) => c.kind === "restyle" && c.slugs.includes("brand-guide")));
    assert.ok(!reports[0].pages.some((p) => p.slug === "brand-guide"));
  });

  await t("the content registry skips the brand guide page", async () => {
    const { createRegistry } = require("./lib/content/registry");
    let queried = 0;
    const reg = createRegistry({ q: async () => { queried++; return { rows: [] }; } });
    assert.strictEqual(await reg.recordPage({ genId: 9, slug: "brand-guide", html: GUIDE }), null);
    assert.strictEqual(queried, 0);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
