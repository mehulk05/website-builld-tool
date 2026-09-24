// Does the tool run ONLY the TED sub-tasks ticked "Assign to AI"?
//
// Every sub-task under a beta-site revision cycle fires the webhook, and the
// poller sees them all, so every one used to become a job — including the ones
// a person was meant to do. The rule now: TED's aiAssigned must be exactly true.
//
// No network: global fetch is replaced with a stand-in TED that answers the two
// reads the gate makes (the sub-task, then its parent).

process.env.TED_API_TOKEN = "test";
process.env.TED_SUBTASK_POLL_MS = "0";
delete process.env.TED_REQUIRE_AI_ASSIGNED;

const assert = require("assert");
const S = require("./server.js");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

// A stand-in TED. The parent is deliberately NOT a revision cycle: a sub-task
// that gets past the AI check is then refused for its parent, which proves it
// got past — without the test having to resolve a whole client site.
function tedWith(task) {
  const reads = [];
  global.fetch = async (url) => {
    reads.push(String(url));
    const body = /\/api\/tasks\/500$/.test(url) ? { id: 500, automation: { templateKey: "something.else" } } : task;
    return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => body, text: async () => JSON.stringify(body) };
  };
  return reads;
}
const sub = (extra) => ({ id: 900, title: "Change the hero title", parentId: 500, clientName: "Beauty Co", ...extra });

(async () => {
  console.log("\nassign to AI");

  await t("an unticked sub-task is refused as not the tool's", async () => {
    tedWith(sub({ aiAssigned: false }));
    await assert.rejects(S.tedResolveSubtaskRequest("900"), (e) => e.ignore === true && /not assigned to AI/.test(e.message));
  });

  await t("a sub-task TED sends without the field is refused too", async () => {
    tedWith(sub({}));
    await assert.rejects(S.tedResolveSubtaskRequest("900"), (e) => e.ignore === true && /not assigned to AI/.test(e.message));
  });

  await t("anything but exactly true is refused (\"true\", 1)", async () => {
    for (const v of ["true", 1, null]) {
      tedWith(sub({ aiAssigned: v }));
      await assert.rejects(S.tedResolveSubtaskRequest("900"), /not assigned to AI/);
    }
  });

  await t("a ticked sub-task gets past the check", async () => {
    tedWith(sub({ aiAssigned: true }));
    await assert.rejects(S.tedResolveSubtaskRequest("900"), (e) => !/not assigned to AI/.test(e.message) && /parent 500/.test(e.message));
  });

  await t("the refusal costs one read — the parent is never fetched", async () => {
    const reads = tedWith(sub({ aiAssigned: false }));
    await S.tedResolveSubtaskRequest("900").catch(() => {});
    assert.strictEqual(reads.filter((u) => /\/api\/tasks\/500/.test(u)).length, 0);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
