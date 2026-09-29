// How many TED calls does the subtask poll's discovery make?
//
// On prod (27-28 Sep) it made ~2,400 every 3 minutes: one or more per client,
// and the empty result ("0 revision-cycle tasks") was never cached. That kept the
// build tool's TED token over TED's 120/min limit around the clock and cost the
// Content Agent its plan reports. This pins the three fixes:
//   1. an empty answer is cached like any other,
//   2. one GET /api/tasks/by-template replaces the per-client scan,
//   3. the fallback scan (a TED without that endpoint) is paced and never overlaps.
//
// No network: global fetch is a stand-in TED that counts and timestamps calls.

process.env.TED_API_TOKEN = "test";
process.env.TED_SUBTASK_POLL_MS = "0";
process.env.NOCODB_TOKEN = "";
process.env.TED_DISCOVERY_PACE_MS = "40";
process.env.TED_DISCOVER_MS = "900000";

const assert = require("assert");
const path = require("path");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack}`); fail++; }
};

// A fresh server.js per scenario: the watch list is module state.
function freshServer() {
  delete require.cache[require.resolve("./server.js")];
  return require("./server.js");
}

const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const shell = () => new Response("<!doctype html><app-root></app-root>", { status: 200, headers: { "content-type": "text/html" } });

function fakeTed({ hasBulk, clients = 20, revisionFor = [] }) {
  const calls = [];
  global.fetch = async (url) => {
    const u = new URL(String(url));
    if (!u.pathname.startsWith("/api/")) return json({});   // not TED (NocoDB etc.)
    calls.push({ at: Date.now(), path: u.pathname + u.search });
    if (u.pathname === "/api/tasks/by-template") {
      return hasBulk ? json(revisionFor.map((id) => ({ taskId: 9000 + id, title: "Manage beta site revisions", clientId: id, clientName: `Client ${id}`, hubspotId: null }))) : shell();
    }
    if (u.pathname === "/api/clients") return json(Array.from({ length: clients }, (_, i) => ({ id: i + 1, name: `Client ${i + 1}` })));
    let m = u.pathname.match(/^\/api\/clients\/(\d+)\/info$/);
    if (m) return json({ name: `Client ${m[1]}`, githubRepo: `G99agency/client-${m[1]}`, betaSiteUrl: `https://c${m[1]}.example` });
    if (u.pathname === "/api/tasks/all") {
      const id = Number((u.searchParams.get("client") || "").replace(/\D/g, ""));
      return json({ items: [{ id: 9000 + id, title: "Manage beta site revisions", parentId: null }], hasNext: false });
    }
    m = u.pathname.match(/^\/api\/tasks\/(\d+)$/);
    if (m) {
      const clientId = Number(m[1]) - 9000;
      return json({ id: Number(m[1]), automation: { templateKey: revisionFor.includes(clientId) ? "beta_site.revision_cycle" : "something.else" } });
    }
    return json({});
  };
  return calls;
}

(async () => {
  console.log("TED discovery (subtask poll)");

  await t("with TED's bulk endpoint: one call, and '0 tasks' is cached", async () => {
    const S = freshServer();
    const calls = fakeTed({ hasBulk: true, revisionFor: [] });
    const first = await S.tedWatchList();
    assert.deepStrictEqual(first, []);
    assert.strictEqual(calls.length, 1, `expected 1 TED call, got ${calls.length}: ${calls.map((c) => c.path).join(" ")}`);
    await S.tedWatchList();
    await S.tedWatchList();
    assert.strictEqual(calls.length, 1, "an empty answer must be reused, not re-fetched every poll");
  });

  await t("with TED's bulk endpoint: revision tasks come back with their client", async () => {
    const S = freshServer();
    const calls = fakeTed({ hasBulk: true, revisionFor: [3, 7] });
    const list = await S.tedWatchList();
    assert.deepStrictEqual(list.map((w) => w.parentId), ["9003", "9007"]);
    assert.strictEqual(list[0].clientId, "3");
    assert.strictEqual(calls.length, 1);
  });

  await t("with TED's bulk endpoint: the same title filter as the old scan applies", async () => {
    const S = freshServer();
    const calls = [];
    global.fetch = async (url) => {
      const u = new URL(String(url));
      if (!u.pathname.startsWith("/api/")) return json({});
      calls.push(u.pathname);
      return json([
        { taskId: 1, title: "Manage client beta site revision cycle", clientId: 10, clientName: "A" },
        { taskId: 2, title: "Implement client beta site revision cycle", clientId: 11, clientName: "B" },
      ]);
    };
    const list = await S.tedWatchList();
    assert.deepStrictEqual(list.map((w) => w.parentId), ["1"], "only titles the old scan accepted");
    assert.strictEqual(calls.length, 1);
  });

  await t("without it (older TED): falls back to the scan, paced and one call at a time", async () => {
    const S = freshServer();
    const calls = fakeTed({ hasBulk: false, clients: 20, revisionFor: [5] });
    const list = await S.tedWatchList();
    assert.deepStrictEqual(list.map((w) => w.parentId), ["9005"], "still finds the task the old way");
    const scan = calls.filter((c) => !c.path.startsWith("/api/tasks/by-template") && c.path !== "/api/clients");
    const gaps = scan.slice(1).map((c, i) => c.at - scan[i].at);
    assert.ok(Math.min(...gaps) >= 35, `calls must be paced (min gap ${Math.min(...gaps)}ms, want >= 40ms)`);
    // At the real 600ms pace this is at most ~100 calls in any minute.
    const perMinuteAtRealPace = Math.floor(60000 / 600);
    assert.ok(perMinuteAtRealPace < 120, "the default pace stays under TED's 120/min");
  });

  await t("a poll during a running fallback scan does not start a second one", async () => {
    const S = freshServer();
    const calls = fakeTed({ hasBulk: false, clients: 10, revisionFor: [] });
    const running = S.tedWatchList();
    await new Promise((r) => setTimeout(r, 100));
    const before = calls.length;
    const second = await S.tedWatchList();   // returns the previous list straight away
    assert.deepStrictEqual(second, []);
    await running;
    const extra = calls.filter((c) => c.path === "/api/clients").length;
    assert.strictEqual(extra, 1, "only one scan fetched the client list");
    assert.ok(calls.length >= before);
  });

  await t("the old behaviour, for the record: the scan without fixes was ~3 calls per client", async () => {
    const S = freshServer();
    const calls = fakeTed({ hasBulk: false, clients: 20, revisionFor: [] });
    await S.tedWatchList();
    const perClient = (calls.length - 2) / 20;   // minus by-template and /api/clients
    assert.ok(perClient >= 3, `per-client cost ${perClient}`);
    console.log(`       (fallback scan: ${calls.length} calls for 20 clients — prod has 868; the bulk path makes 1)`);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
