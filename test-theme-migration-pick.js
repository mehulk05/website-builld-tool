// Theme migration page list and picking, with the history DB, the beta site and Postgres stubbed:
// status() counts the beta site's pages together with the stored ones, start() takes picked slugs,
// and a page only on the beta site is read from it and stored before it is rebuilt.
//
//   node test-theme-migration-pick.js
const assert = require("assert");
const { createThemeMigration } = require("./lib/theme-migration");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};

const KEY = "acme.gogroth.com";
const BETA = "https://acme.gogroth.com";
const page = (title) => `<!doctype html><html><head><title>${title}</title></head><body><header>Acme</header><main><h1>${title}</h1>${"<p>Words about the page.</p>".repeat(30)}</main></body></html>`;

/** A world: stored slugs, beta pages, pages in the new design; records what was saved and inserted. */
function world({ stored = ["home", "about", "botox", "contact"], beta, newDesign = ["home", "about"], betaOk = true, fetchFails = [] } = {}) {
  const w = { saved: [], gens: [], inserted: [], fetched: [], migrations: [] };
  beta = beta || ["/", "/about/", "/botox/", "/contact/", "/x-rays/", "/testimonials/", "/brand-guide/"].map((p) => ({ path: p, title: p === "/" ? "Home" : p.replace(/\//g, "") }));
  const query = async (text, params) => {
    if (/FROM client_designs/.test(text)) return { rows: [{ job_id: "design-1", brief: "teal", created_at: "2026-11-01" }] };
    if (/SELECT 1 FROM page_designs/.test(text)) return { rows: [{ "?column?": 1 }] };
    if (/SELECT slug FROM page_designs/.test(text)) return { rows: newDesign.map((slug) => ({ slug })) };
    if (/INSERT INTO theme_migrations/.test(text)) {
      const m = { id: 7, client_key: params[0], design_job_id: params[2], status: "running", phase: "theme" };
      w.migrations.push(m); return { rows: [m] };
    }
    if (/INSERT INTO theme_migration_pages/.test(text)) { w.inserted.push(params[1]); return { rows: [] }; }
    if (/FROM theme_migration_pages WHERE migration_id/.test(text)) return { rows: w.inserted.map((slug) => ({ slug, status: "pending", attempts: 0 })) };
    return { rows: [] };
  };
  const pool = { query, connect: async () => ({ query, release() {} }) };
  w.tm = createThemeMigration({
    pool: () => pool,
    db: {
      latestSlugs: async () => [...stored, "brand-guide"],
      latestScan: async () => ({ status: "done", beta_url: BETA, result: { rows: [] } }),
      clientIdOf: async () => 3,
      startGeneration: async (x) => { w.gens.push(x); return { id: 99, version: 12 }; },
      savePage: async (gen, slug, html) => { w.saved.push({ gen, slug, html }); },
      finishGeneration: async () => {},
    },
    readJobRun: async () => ({ repo: "acme-beta", liveUrl: BETA, businessName: "Acme" }),
    shipState: async () => null,
    betaPageList: async (url) => { assert.strictEqual(url, BETA); if (betaOk === "throw") throw new Error("timeout"); return betaOk ? { pages: beta, ok: true } : { pages: [], ok: false }; },
    fetchText: async (u) => { w.fetched.push(u); return fetchFails.some((f) => u.endsWith(f)) ? "" : page(u); },
  });
  return w;
}

(async () => {
  console.log("theme migration: page list and picking");

  await t("status counts the beta pages together with the stored ones, without the brand guide", async () => {
    const st = await world().tm.status(KEY);
    assert.deepStrictEqual(st.pages.map((p) => p.slug).sort(), ["about", "botox", "contact", "home", "testimonials", "x-rays"]);
    assert.strictEqual(st.betaCount, 6);
    assert.strictEqual(st.historyCount, 4);
    assert.deepStrictEqual(st.inTheme.sort(), ["about", "home"]);
    assert.deepStrictEqual(st.oldTheme.sort(), ["botox", "contact", "testimonials", "x-rays"]);
  });

  await t("source is tool for stored pages and beta for pages only on the beta site; design new/old", async () => {
    const st = await world().tm.status(KEY);
    const by = Object.fromEntries(st.pages.map((p) => [p.slug, p]));
    assert.strictEqual(by.home.source, "tool"); assert.strictEqual(by.home.design, "new"); assert.strictEqual(by.home.path, "/");
    assert.strictEqual(by["x-rays"].source, "beta"); assert.strictEqual(by["x-rays"].design, "old"); assert.strictEqual(by["x-rays"].path, "/x-rays/");
    assert.strictEqual(by.botox.source, "tool"); assert.strictEqual(by.botox.design, "old");
  });

  await t("mismatch is true when the beta has pages the history lacks, false when it does not", async () => {
    assert.strictEqual((await world().tm.status(KEY)).mismatch, true);
    const same = world({ beta: [{ path: "/", title: "Home" }, { path: "/about/", title: "About" }] });
    const st = await same.tm.status(KEY);
    assert.strictEqual(st.mismatch, false);
    // A stored page the beta does not list still counts (history is unioned in).
    assert.strictEqual(st.pages.length, 4);
  });

  await t("beta site unreadable: falls back to the stored pages and says why", async () => {
    for (const betaOk of [false, "throw"]) {
      const st = await world({ betaOk }).tm.status(KEY);
      assert.deepStrictEqual(st.pages.map((p) => p.slug).sort(), ["about", "botox", "contact", "home"]);
      assert.ok(st.betaError, "betaError set");
      assert.strictEqual(st.betaCount, null);
      assert.strictEqual(st.mismatch, false);
    }
  });

  await t("start without slugs migrates every old page (beta-only ones included)", async () => {
    const w = world();
    const r = await w.tm.start({ clientKey: KEY });
    assert.strictEqual(r.existing, false);
    assert.deepStrictEqual(w.inserted.sort(), ["botox", "contact", "testimonials", "x-rays"]);
    w.tm.stop();
  });

  await t("start with slugs migrates exactly those, new-design pages included (a redo)", async () => {
    const w = world();
    await w.tm.start({ clientKey: KEY, slugs: ["botox", "home", "botox"] });
    assert.deepStrictEqual(w.inserted.sort(), ["botox", "home"]);
    assert.strictEqual(w.saved.length, 0, "no beta page read: both have a stored copy");
  });

  await t("an unknown slug is refused with status 400 and nothing is started", async () => {
    const w = world();
    await assert.rejects(w.tm.start({ clientKey: KEY, slugs: ["botox", "nope"] }), (e) => e.status === 400 && /nope/.test(e.message));
    assert.strictEqual(w.migrations.length, 0);
  });

  await t("a beta-only page is read from the beta site and stored before the migration is queued", async () => {
    const w = world();
    await w.tm.start({ clientKey: KEY, slugs: ["x-rays", "botox"] });
    assert.deepStrictEqual(w.fetched, [BETA + "/x-rays/"]);
    assert.strictEqual(w.gens.length, 1); assert.strictEqual(w.gens[0].engine, "beta-import");
    assert.deepStrictEqual(w.saved.map((s) => s.slug), ["x-rays"]);
    assert.match(w.saved[0].html, /<h1>/);
    assert.deepStrictEqual(w.inserted.sort(), ["botox", "x-rays"]);
  });

  await t("a beta page that cannot be read stops the start, naming it", async () => {
    const w = world({ fetchFails: ["/testimonials/"] });
    await assert.rejects(w.tm.start({ clientKey: KEY, slugs: ["testimonials"] }), /testimonials/);
    assert.strictEqual(w.migrations.length, 0);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
