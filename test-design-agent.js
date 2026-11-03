// The Design Agent's code, with Claude and the database stubbed: what it lays out for
// Claude, the text rule, the retry, what is stored as the preview, and build mode.
//
// The stub "Claude" does what the prompts ask by writing files into out/, so the job
// runs end to end in a second, and each test controls exactly what came back.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { createDesignAgent, wordsOf, textDifference, wordDiff, liveAsMarkdown, PER_CALL } = require("./lib/design-agent");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const page = (title, body, color = "#6b4f3a") => `<!doctype html><html><head><title>${title}</title>
<style>body{color:${color}}</style></head><body><header><nav>Home About</nav></header>
<main><h1>${title}</h1>${body}</main><footer>Call us</footer></body></html>`;

const STORED = [
  { slug: "home", version: 27, html: page("Welcome to Ruma", "<p>Botox &amp; fillers that look like you.</p>") },
  { slug: "about", version: 27, html: page("About us", "<p>Our team cares.</p>") },
  { slug: "botox", version: 26, html: page("Botox", "<p>Smooths lines in 15 minutes.</p>") },
];
const restyled = (html) => html.replace(/#6b4f3a/g, "#c0392b").replace("<main>", '<main class="red">');

function fakeDb() {
  // `pages`: the restyle's own version; `byEngine`: every version stored, by engine (restyle-candidate).
  const saved = { pages: {}, designs: [], generation: null, byEngine: {} };
  let n = 0, engineOf = {};
  return {
    saved,
    latestPages: async () => STORED.map((p) => ({ ...p })),
    clientIdOf: async () => 5,
    startGeneration: async ({ engine }) => {
      const g = { id: 77 + n, version: 28 + n }; n++;
      engineOf[g.id] = engine; saved.byEngine[engine] = { version: g.version, pages: {} };
      if (engine !== "restyle-candidate") saved.generation = g;
      return g;
    },
    savePage: async (gen, slug, html) => {
      saved.byEngine[engineOf[gen]].pages[slug] = html;
      if (engineOf[gen] !== "restyle-candidate") saved.pages[slug] = html;
    },
    finishGeneration: async () => {},
    saveDesign: async (d) => { saved.designs.push(d); return 1; },
    latestDesign: async () => null,
  };
}

// A "Claude" that follows the prompt: BRIEF writes DESIGN.md + home, RESTYLE/BUILD write the batch.
function fakeClaude({ breakText = [], breakTwice = [], skip = [], scope = null } = {}) {
  const calls = [];
  const seen = {};
  return {
    calls,
    fn: async (parts, opts) => {
      const text = parts[0].text;
      const work = opts.addDir;
      calls.push({ text, opts });
      const write = (slug, html) => fs.writeFileSync(path.join(work, "out", `${slug}.html`), html);
      if (/step 1: read the mockup/.test(text)) {
        fs.writeFileSync(path.join(work, "out", "DESIGN.md"), "# Design\n" + "Primary red #c0392b. ".repeat(20));
        // As BRIEF.md says: a scope only when there is no mockup.
        const sc = fs.readdirSync(path.join(work, "mockup")).length ? null : scope;
        if (sc) fs.writeFileSync(path.join(work, "out", "SCOPE.json"), JSON.stringify({ pages: sc }));
        if (!sc || sc === "all" || sc.includes("home")) write("home", restyled(fs.readFileSync(path.join(work, "site", "home.html"), "utf8")));
        return "done";
      }
      const batchFile = (text.match(/listed in (BATCH-\d+\.md)/) || [])[1];
      const lines = fs.readFileSync(path.join(work, batchFile), "utf8").trim().split("\n");
      for (const line of lines) {
        const slug = line.split("|")[0].trim();
        if (skip.includes(slug)) continue;
        if (/build pages the beta site does not have/.test(text)) {
          write(slug, page(slug, "<p>" + "Real content from the live page. ".repeat(120) + "</p>"));
          continue;
        }
        seen[slug] = (seen[slug] || 0) + 1;
        let html = restyled(fs.readFileSync(path.join(work, "site", `${slug}.html`), "utf8"));
        if (breakText.includes(slug) && (seen[slug] === 1 || breakTwice.includes(slug))) html = html.replace("cares", "really cares");
        write(slug, html);
      }
      return "done";
    },
  };
}

function agent(db, claude, reports) {
  return createDesignAgent({
    claude: claude.fn, db, jobStep: (job, i, st, detail) => { job.steps[i].status = st; job.steps[i].detail = detail || ""; },
    saveJobs: () => {}, unpack: () => { throw new Error("not used"); },
    fetchText: async () => "<html><h1>PRP</h1><p>PRP uses your own platelets.</p><img src='/prp.jpg'></html>",
    onReport: async (job, outcome) => reports.push(outcome),
  });
}

function mockupDir() {
  const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "mock-"));
  fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html><html><body style='color:#c0392b'>Mockup</body></html>");
  return dir;
}

(async () => {
  console.log("\nthe text rule");
  await t("markup, styles and scripts are not words", () => {
    assert.deepStrictEqual(wordsOf("<style>h1{}</style><h1>Hi <b>there</b></h1><script>x()</script>"), ["Hi", "there"]);
  });
  await t("typography is not a text change", () => {
    assert.strictEqual(textDifference("<p>It's a 5-minute visit&nbsp;&mdash; &quot;easy&quot;</p>",
      "<div>It’s a 5-minute visit — “easy”</div>"), "");
  });
  await t("a changed word is caught, and located", () => {
    const d = textDifference("<p>Our team cares.</p>", "<p>Our team really cares.</p>");
    assert.ok(/after word 2/.test(d) && /really/.test(d), d);
  });
  await t("punctuation added around a word is not a text change (Drip Docx: 18 → 18+, quotes on a review)", () => {
    assert.strictEqual(textDifference("<p>18 YEARS IN MEDICINE</p>", "<p>18+ YEARS IN MEDICINE</p>"), "");
    assert.strictEqual(textDifference("<p>In their words Lorem ipsum dolor sit amet, consectetur. Sed do</p>",
      "<p>In their words \"Lorem ipsum dolor sit amet, consectetur.\" \"Sed do</p>"), "");
    assert.ok(/really/.test(textDifference("<p>18 years</p>", "<p>18 really years</p>")), "an added word is still caught");
    assert.ok(textDifference("<p>18 years</p>", "<p>20 years</p>"), "a changed number is still caught");
  });
  await t("a dropped sentence is caught", () => {
    assert.ok(textDifference("<p>One. Two.</p>", "<p>One.</p>"));
  });

  console.log("\nrestyle");
  await t("every page restyled, text kept, preview stored, design saved", async () => {
    const db = fakeDb(), claude = fakeClaude(), reports = [];
    const a = agent(db, claude, reports);
    const job = a.newRestyleJob({ clientKey: "prodteam.gogroth.com", betaUrl: "https://prodteam.gogroth.com/", mockupDir: mockupDir(), source: "artifact" });
    await a.runRestyleJob(job);
    assert.strictEqual(job.status, "done", job.error);
    assert.deepStrictEqual(Object.keys(db.saved.pages).sort(), ["about", "botox", "home"]);
    assert.ok(Object.values(db.saved.pages).every((h) => /#c0392b/.test(h)), "all pages red");
    assert.strictEqual(job.restyle.previewUrl, "/preview/prodteam.gogroth.com/v28/");
    assert.strictEqual(db.saved.designs.length, 1);
    assert.strictEqual(reports[0].status, "preview");
  });
  await t("the first call writes the brief and home; the rest go in batches with the home's chrome", async () => {
    const db = fakeDb(), claude = fakeClaude();
    const a = agent(db, claude, []);
    await a.runRestyleJob(a.newRestyleJob({ clientKey: "k", mockupDir: mockupDir() }));
    assert.ok(/step 1: read the mockup/.test(claude.calls[0].text));
    assert.ok(claude.calls.slice(1).every((c) => /Copy its `<header>` and\s+`<footer>` exactly/.test(c.text)));
    assert.strictEqual(claude.calls[0].opts.tools, "Read,Glob,Grep,Write");
    assert.ok(claude.calls.every((c) => c.opts.addDir && c.text.startsWith("The working folder is ")));
  });
  await t("a page whose text changed is retried once with the difference spelled out", async () => {
    const db = fakeDb(), claude = fakeClaude({ breakText: ["about"] });
    const a = agent(db, claude, []);
    const job = a.newRestyleJob({ clientKey: "k", mockupDir: mockupDir() });
    await a.runRestyleJob(job);
    const retry = claude.calls.find((c) => /changed their text/.test(c.text));
    assert.ok(retry, "a retry call was made");
    assert.ok(job.restyle.pages.every((p) => p.ok), JSON.stringify(job.restyle.pages));
  });
  await t("a page that changes its text twice waits for a choice: both designs kept, the change shown", async () => {
    const db = fakeDb(), claude = fakeClaude({ breakText: ["about"], breakTwice: ["about"] });
    const a = agent(db, claude, []);
    const job = a.newRestyleJob({ clientKey: "k", mockupDir: mockupDir() });
    await a.runRestyleJob(job);
    assert.strictEqual(job.status, "done");
    const about = job.restyle.pages.find((p) => p.slug === "about");
    assert.strictEqual(about.ok, false, "not shipped until someone picks the new design");
    assert.strictEqual(about.needsApproval, true);
    assert.ok(/really/.test(about.reason));
    assert.ok(!/#c0392b/.test(db.saved.pages.about), "the preview (and the site's latest copy) keeps the old about page");
    const cand = db.saved.byEngine["restyle-candidate"];
    assert.ok(cand && /#c0392b/.test(cand.pages.about), "the rebuild is stored, not thrown away");
    assert.strictEqual(job.restyle.candidateVersion, cand.version);
    assert.ok(cand.version < job.restyle.version, "the candidate is older, so the site's latest pages stay the real ones");
    assert.strictEqual(about.oldUrl, `/preview/k/v${job.restyle.version}/about/`);
    assert.strictEqual(about.newUrl, `/preview/k/v${cand.version}/about/`);
    assert.ok(about.diff.some((d) => d.op === "+" && /really/.test(d.text)), JSON.stringify(about.diff));
    assert.ok(job.restyle.pages.find((p) => p.slug === "home").ok, "the other pages pass as before");
  });
  await t("word diff: added and removed words, context cut short, punctuation ignored", () => {
    const d = wordDiff("<p>Our team of nurses cares for you every single day and night. Book a visit today with Dr Smith.</p>",
      "<p>Our team of nurses really cares for you every single day and night. Book a visit now with Dr Smith.</p>", 3);
    assert.deepStrictEqual(d.filter((x) => x.op !== "=").map((x) => x.op + x.text), ["+really", "-today", "+now"]);
    assert.ok(d.some((x) => x.op === "=" && x.text.includes("…")), "a long unchanged run is shortened");
    assert.deepStrictEqual(wordDiff("<p>18 YEARS</p>", "<p>18+ YEARS</p>").filter((x) => x.op !== "="), []);
  });
  await t("no mockup and no words is refused before any Claude call", async () => {
    const db = fakeDb(), claude = fakeClaude();
    const a = agent(db, claude, []);
    const job = a.newRestyleJob({ clientKey: "k" });
    await a.runRestyleJob(job);
    assert.strictEqual(job.status, "error");
    assert.strictEqual(claude.calls.length, 0);
  });
  await t("a prompt alone (no zip) is enough", async () => {
    const db = fakeDb(), claude = fakeClaude();
    const a = agent(db, claude, []);
    const job = a.newRestyleJob({ clientKey: "k", instruction: "make it red" });
    await a.runRestyleJob(job);
    assert.strictEqual(job.status, "done", job.error);
  });
  await t(`batches hold at most ${PER_CALL} pages`, async () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ slug: `p${i}`, version: 1, html: page(`P${i}`, "<p>x</p>") }));
    const db = { ...fakeDb(), latestPages: async () => [STORED[0], ...many] };
    const claude = fakeClaude();
    const a = agent(db, claude, []);
    await a.runRestyleJob(a.newRestyleJob({ clientKey: "k", mockupDir: mockupDir() }));
    assert.strictEqual(claude.calls.length, 1 + Math.ceil(14 / PER_CALL));
  });

  console.log("\none page, from words");
  await t("a request naming one page changes that page only; the rest stay byte-for-byte", async () => {
    const db = fakeDb(), claude = fakeClaude({ scope: ["about"] }), reports = [];
    const a = agent(db, claude, reports);
    const job = a.newRestyleJob({ clientKey: "k", instruction: "on the About page, make the hero dark" });
    await a.runRestyleJob(job);
    assert.strictEqual(job.status, "done", job.error);
    assert.ok(/#c0392b/.test(db.saved.pages.about), "about restyled");
    assert.strictEqual(db.saved.pages.home, STORED[0].html, "home untouched");
    assert.strictEqual(db.saved.pages.botox, STORED[2].html, "botox untouched");
    assert.deepStrictEqual(job.restyle.pages.map((p) => [p.slug, p.ok, p.unchanged]),
      [["home", false, true], ["about", true, false], ["botox", false, true]]);
    assert.deepStrictEqual(job.restyle.scope, ["about"]);
    // The card says what is happening: no mockup was read, and only About was restyled.
    assert.deepStrictEqual(job.steps.map((s) => s.label).slice(0, 4),
      ["Read the request", "Read the beta site's pages", "Plan the change (Claude)", "Restyle about (Claude)"]);
  });
  await t("with a mockup the scope is ignored: a new design is for every page", async () => {
    const db = fakeDb(), claude = fakeClaude({ scope: ["about"] });
    const a = agent(db, claude, []);
    const job = a.newRestyleJob({ clientKey: "k", mockupDir: mockupDir() });
    await a.runRestyleJob(job);
    assert.strictEqual(job.status, "done", job.error);
    assert.ok(job.restyle.pages.every((p) => p.ok && !p.unchanged));
    assert.strictEqual(job.restyle.scope, "all");
    assert.deepStrictEqual(job.steps.map((s) => s.label).slice(0, 4),
      ["Read the mockup", "Read the beta site's pages", "Design brief + home page (Claude)", "Restyle the other pages (Claude)"]);
  });

  console.log("\nbuild missing pages");
  await t("new pages are written from the live page, checked, and only they are marked to ship", async () => {
    const db = fakeDb(), claude = fakeClaude({ skip: ["prf"] });
    const a = agent(db, claude, []);
    const job = a.newBuildJob({ clientKey: "prodteam.gogroth.com", pages: [
      { slug: "prp", title: "PRP", liveUrl: "https://ruma.com/prp/" },
      { slug: "prf", title: "PRF", liveUrl: "https://ruma.com/prf/" },
      { slug: "about", title: "About", liveUrl: "https://ruma.com/about/" },   // already on the beta: dropped
    ] });
    await a.runBuildJob(job);
    assert.strictEqual(job.status, "done", job.error);
    assert.deepStrictEqual(job.restyle.pages.map((p) => [p.slug, p.ok]), [["prp", true], ["prf", false]]);
    assert.ok(db.saved.pages.prp && db.saved.pages.home, "the preview holds the new page and the existing ones");
    assert.ok(/No design brief was written/.test(fs.readFileSync(path.join(job.restyle.workDir, "DESIGN.md"), "utf8")));
    assert.ok(/PRP uses your own platelets/.test(fs.readFileSync(path.join(job.restyle.workDir, "live", "prp.md"), "utf8")));
  });
  await t("the live page is handed over as headings, text, images and links", () => {
    const md = liveAsMarkdown("<header>Nav</header><h2>Why PRP</h2><p>Natural.</p><img src='/a.jpg'><a href='/book'>Book</a>", "https://ruma.com/prp/");
    assert.ok(/## Why PRP/.test(md) && /Natural\./.test(md) && /https:\/\/ruma.com\/a.jpg/.test(md) && /https:\/\/ruma.com\/book/.test(md));
    assert.ok(!/Nav/.test(md), "site chrome is left out");
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
