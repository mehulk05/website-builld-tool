// Clients screen extras: job stats per category, newest run, and the TED current-site cache.
const assert = require("assert");
const { summarizeTypeStats, lastJobView, createSiteCache } = require("./lib/pool-extras");
const { categoryOf } = require("./lib/history/record");

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log("ok -", name); };

(async () => {
  await test("the pool still counts pre-release and Onboarding QA runs under Revisions", () => {
    const s = summarizeTypeStats([{ type: "perform-pr", n: 2, failed: 1 }, { type: "onboarding-qa", n: 1, failed: 0 }, { type: "edit", n: 3, failed: 0 }], categoryOf);
    assert.deepStrictEqual(s.map((x) => x.id), ["beta", "service-pages", "content", "revision", "redesign"]);
    assert.strictEqual(s.find((x) => x.id === "revision").runs, 6);
    assert.strictEqual(lastJobView({ lastType: "perform-pr", lastStatus: "done" }, categoryOf).label, "Revisions");
  });
  await test("a redesign and its ship count under Redesign, not Revisions (Embodied, 2026-10-19)", () => {
    const s = summarizeTypeStats([{ type: "restyle", n: 4, failed: 1 }, { type: "restyle-ship", n: 3, failed: 0 }, { type: "edit", n: 2, failed: 0 }], categoryOf);
    const by = Object.fromEntries(s.map((x) => [x.id, x]));
    assert.strictEqual(by.redesign.runs, 7); assert.strictEqual(by.redesign.failed, 1);
    assert.strictEqual(by.revision.runs, 2);
    assert.strictEqual(lastJobView({ lastType: "restyle", lastStatus: "running" }, categoryOf).label, "Redesign");
  });
  await test("stats group types into the four categories, content edits count as content", () => {
    const s = summarizeTypeStats([
      { type: "build", n: 10, failed: 1 },
      { type: "services", n: 3, failed: 1 }, { type: "enrich", n: 1, failed: 0 },
      { type: "content-plan", n: 4, failed: 0 },
      { type: "edit", source: "ted-content", n: 2, failed: 0 },
      { type: "edit", source: "ted", n: 5, failed: 2 },
      { type: "mystery", n: 9, failed: 9 },
    ], categoryOf);
    const by = Object.fromEntries(s.map((x) => [x.id, x]));
    assert.deepStrictEqual(s.map((x) => x.id), ["beta", "service-pages", "content", "revision", "redesign"]);
    assert.strictEqual(by.beta.runs, 10); assert.strictEqual(by.beta.failedPct, 10);
    assert.strictEqual(by["service-pages"].runs, 4); assert.strictEqual(by["service-pages"].failedPct, 25);
    assert.strictEqual(by.content.runs, 6);
    assert.strictEqual(by.revision.runs, 5); assert.strictEqual(by.revision.failed, 2);
    assert.strictEqual(by.redesign.runs, 0);
  });

  await test("a category with no runs reads 0%, not NaN", () => {
    const s = summarizeTypeStats([], categoryOf);
    assert.ok(s.every((x) => x.runs === 0 && x.failedPct === 0));
  });

  await test("newest run is labelled by category", () => {
    const v = lastJobView({ lastType: "services", lastStatus: "error", lastAt: "2026-10-06T10:00:00Z" }, categoryOf);
    assert.strictEqual(v.label, "Service pages"); assert.strictEqual(v.status, "error");
    assert.strictEqual(v.at, "2026-10-06T10:00:00.000Z");
    assert.strictEqual(lastJobView({ lastType: "edit", lastSource: "ted-content" }, categoryOf).category, "content");
    assert.strictEqual(lastJobView(null, categoryOf), null);
  });

  await test("site cache: caches answers including 'no site', retries when TED does not answer", async () => {
    let calls = 0;
    const answers = { 1: { liveSiteUrl: " old.com " }, 2: { liveSiteUrl: "" }, 3: null };
    const c = createSiteCache({ fetchInfo: async (id) => { calls++; return answers[id]; } });
    const a = await c.get([1, 2, 3, 3]);
    assert.strictEqual(a.get(1), "old.com");
    assert.strictEqual(a.get(2), "");          // TED answered: there is no current site
    assert.ok(!a.has(3));                      // TED did not answer: unknown, not "missing"
    assert.strictEqual(calls, 3);
    await c.get([1, 2, 3]);
    assert.strictEqual(calls, 4);              // only 3 is asked again
  });

  await test("site cache: a slow TED never holds the screen past its budget", async () => {
    const c = createSiteCache({ fetchInfo: () => new Promise((r) => setTimeout(() => r({ liveSiteUrl: "x.com" }), 300)) });
    const t0 = Date.now();
    const a = await c.get([7], 50);
    assert.ok(Date.now() - t0 < 250, "returned within budget");
    assert.ok(!a.has(7));
    await new Promise((r) => setTimeout(r, 320));
    assert.strictEqual((await c.get([7], 50)).get(7), "x.com");   // filled in for the next load
  });

  console.log(`\n${passed} passed, 0 failed`);
})().catch((e) => { console.error("FAIL:", e.message); console.log(`\n${passed} passed, 1 failed`); process.exit(1); });
