// The page-scan sweep (lib/coverage/sweep.js): clients never scanned get a scan, and a client whose scan
// cannot start gets a stored reason instead of nothing (Elevate, TED 2326, 2026-10-14).
const assert = require("assert");
const { sweepOnce } = require("./lib/coverage/sweep");

let pass = 0, fail = 0;
const pending = [];
const t = (name, fn) => pending.push((async () => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
})());

const deps = (clients, infos) => {
  const calls = { scan: [], notStarted: [], dueArgs: null };
  return {
    calls,
    d: {
      due: async (limit, hours) => { calls.dueArgs = [limit, hours]; return clients.slice(0, limit); },
      clientInfo: async (id) => { if (infos[id] instanceof Error) throw infos[id]; return infos[id] || null; },
      notStarted: async (o) => { calls.notStarted.push(o); },
      scan: async (o) => { calls.scan.push(o); },
    },
  };
};

t("Elevate: live site only on HubSpot (a bare domain) is scanned with https://", async () => {
  const { d, calls } = deps([{ clientKey: "elevatefunctionalmedicine.gogroth.com", tedClientId: 2326 }],
    { 2326: { name: "Elevate Functional Medicine", liveSiteUrl: "elevatefunctionalmed.com", betaSiteUrl: "https://elevatefunctionalmedicine.gogroth.com/", githubRepo: "G99agency/elevatefunctionalmedicine" } });
  const r = await sweepOnce(d);
  assert.deepStrictEqual(r, [{ clientKey: "elevatefunctionalmedicine.gogroth.com", outcome: "scanned" }]);
  assert.deepStrictEqual(calls.scan[0], { liveUrl: "https://elevatefunctionalmed.com", betaUrl: "https://elevatefunctionalmedicine.gogroth.com/", repo: "G99agency/elevatefunctionalmedicine", business: "Elevate Functional Medicine" });
  assert.deepStrictEqual(calls.dueArgs, [2, 24], "two per pass, a day between attempts");
});

t("no live site anywhere: a not-started row with the reason, no scan", async () => {
  const { d, calls } = deps([{ clientKey: "acme.gogroth.com", tedClientId: 9 }], { 9: { name: "Acme", liveSiteUrl: "", betaSiteUrl: "https://acme.gogroth.com/" } });
  const r = await sweepOnce(d);
  assert.strictEqual(r[0].outcome, "not-started");
  assert.strictEqual(calls.scan.length, 0);
  assert.ok(/no live site/.test(calls.notStarted[0].reason));
  assert.strictEqual(calls.notStarted[0].betaUrl, "https://acme.gogroth.com/");
});

t("TED does not answer (null or throws): recorded, the pass goes on to the next client", async () => {
  const { d, calls } = deps([{ clientKey: "a.gogroth.com", tedClientId: 1 }, { clientKey: "b.gogroth.com", tedClientId: 2 }],
    { 1: new Error("ECONNRESET"), 2: { liveSiteUrl: "https://b.com" } });
  const r = await sweepOnce(d);
  assert.deepStrictEqual(r.map((x) => x.outcome), ["not-started", "scanned"]);
  assert.ok(/TED did not answer for client 1/.test(calls.notStarted[0].reason));
  assert.strictEqual(calls.scan[0].betaUrl, "https://b.gogroth.com/", "no beta in TED: the client key is the beta site");
});

t("nothing due: nothing done", async () => {
  const { d, calls } = deps([], {});
  assert.deepStrictEqual(await sweepOnce(d), []);
  assert.strictEqual(calls.scan.length + calls.notStarted.length, 0);
});

Promise.all(pending).then(() => {
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
