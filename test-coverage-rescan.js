// TED step 10 "mark done → rescan": the webhook's rules, with TED, the history
// database and the job queue stubbed (lib/coverage/rescan.js takes them as deps).

const assert = require("assert");
const { checkSecret, rescan, scanStatus } = require("./lib/coverage/rescan");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const clientKey = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return ""; } };
const tedClientIdOf = (j) => Number((j.payload || {}).tedClientId) || null;

// One TED client (42) with a running restyle, a queued ship, a finished restyle,
// and another client's running restyle that must be left alone.
function deps(over = {}) {
  const cancelled = [], scans = [];
  const jobs = [
    { draftId: "restyle-1", type: "restyle", status: "running", payload: { clientKey: "acme.gogroth.com" } },
    { draftId: "restyle-ship-2", type: "restyle-ship", status: "queued", payload: { tedClientId: "42" } },
    { draftId: "restyle-3", type: "restyle", status: "done", payload: { clientKey: "acme.gogroth.com" } },
    { draftId: "restyle-9", type: "restyle", status: "running", payload: { clientKey: "other.gogroth.com" } },
    { draftId: "build-4", type: "build", status: "running", payload: { tedClientId: "42" } },
  ];
  const d = {
    cancelled, scans,
    getClientInfo: async (id) => (id === 42 ? { liveSiteUrl: "acme.com", betaSiteUrl: "https://acme.gogroth.com/", businessName: "Acme" } : null),
    betaUrlOfTed: async () => "",
    clientKey, tedClientIdOf,
    listJobs: () => jobs,
    cancelJob: async (id) => { cancelled.push(id); return { code: 200, body: { ok: true } }; },
    startScan: async (a) => { scans.push(a); return { id: 77 }; },
    ...over,
  };
  return d;
}

(async () => {
  await t("no secret configured refuses (401, like the other webhooks)", () => {
    const r = checkSecret({ "x-webhook-secret": "s" }, "");
    assert.strictEqual(r.code, 401);
  });
  await t("missing or wrong secret is 401", () => {
    assert.strictEqual(checkSecret({}, "s3cret").code, 401);
    assert.strictEqual(checkSecret({ "x-webhook-secret": "nope" }, "s3cret").code, 401);
  });
  await t("right secret passes, in either TED header", () => {
    assert.strictEqual(checkSecret({ "x-webhook-secret": "s3cret" }, "s3cret"), null);
    assert.strictEqual(checkSecret({ "x-ted-webhook-secret": "s3cret" }, "s3cret"), null);
  });

  await t("missing tedClientId is 400", async () => {
    const d = deps();
    assert.strictEqual((await rescan({}, d)).code, 400);
    assert.strictEqual((await rescan({ tedClientId: "abc" }, d)).code, 400);
    assert.deepStrictEqual(d.scans, []);
  });
  await t("no beta URL in TED or the clients table is 404, nothing cancelled", async () => {
    const d = deps({ getClientInfo: async () => ({ liveSiteUrl: "acme.com" }) });
    const r = await rescan({ tedClientId: 42 }, d);
    assert.strictEqual(r.code, 404);
    assert.deepStrictEqual(d.cancelled, []);
    assert.deepStrictEqual(d.scans, []);
  });
  await t("beta URL falls back to the clients table", async () => {
    const d = deps({ getClientInfo: async () => ({ liveSiteUrl: "acme.com" }), betaUrlOfTed: async () => "https://acme.gogroth.com/" });
    const r = await rescan({ tedClientId: 42 }, d);
    assert.strictEqual(r.code, 202);
    assert.strictEqual(r.body.betaUrl, "https://acme.gogroth.com/");
  });

  await t("happy path: 202, the client's active restyles cancelled, scan started", async () => {
    const d = deps();
    const r = await rescan({ tedClientId: 42 }, d);
    assert.strictEqual(r.code, 202);
    assert.deepStrictEqual(r.body, { scanId: 77, cancelledJobs: ["restyle-1", "restyle-ship-2"],
      betaUrl: "https://acme.gogroth.com/", liveUrl: "https://acme.com" });
    assert.deepStrictEqual(d.cancelled, ["restyle-1", "restyle-ship-2"]);   // not done, other client, or a build
    assert.deepStrictEqual(d.scans, [{ liveUrl: "https://acme.com", betaUrl: "https://acme.gogroth.com/", business: "Acme" }]);
  });
  await t("a job the cancel refused is not reported as cancelled", async () => {
    const d = deps({ cancelJob: async (id) => (id === "restyle-1" ? { code: 409, body: {} } : { code: 200, body: {} }) });
    const r = await rescan({ tedClientId: 42 }, d);
    assert.deepStrictEqual(r.body.cancelledJobs, ["restyle-ship-2"]);
  });
  await t("a scan already running is 409 with its scanId", async () => {
    const d = deps({ startScan: async () => ({ running: 55 }) });
    const r = await rescan({ tedClientId: 42 }, d);
    assert.strictEqual(r.code, 409);
    assert.strictEqual(r.body.scanId, 55);
  });

  const rows = {
    5: { id: 5, client_key: "acme.gogroth.com", status: "running", totals: null, error: null, created_at: "2026-11-09T10:00:00Z", finished_at: null },
    6: { id: 6, client_key: "acme.gogroth.com", status: "done", totals: { pages: 12, missing: 3 }, error: null, created_at: "2026-11-09T10:00:00Z", finished_at: "2026-11-09T10:02:00Z" },
  };
  const readScan = async (id) => rows[Number(id)] || null;
  await t("status: running", async () => {
    const r = await scanStatus("5", { readScan });
    assert.strictEqual(r.code, 200);
    assert.deepStrictEqual(r.body, { scanId: 5, status: "running", totals: null, error: null, startedAt: "2026-11-09T10:00:00Z", finishedAt: null });
  });
  await t("status: done carries totals and finishedAt", async () => {
    const r = await scanStatus("6", { readScan });
    assert.strictEqual(r.body.status, "done");
    assert.deepStrictEqual(r.body.totals, { pages: 12, missing: 3 });
    assert.strictEqual(r.body.finishedAt, "2026-11-09T10:02:00Z");
  });
  await t("status: unknown scan is 404", async () => {
    assert.strictEqual((await scanStatus("999", { readScan })).code, 404);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
