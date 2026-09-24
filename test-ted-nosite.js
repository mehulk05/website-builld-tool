// When a TED sub-task's client cannot be placed on a website, does the task
// hear about it — once — instead of sitting there with no reply?
//
// TED 74639 (Sage and Silence) was ticked "Assign to AI", under a revision
// cycle, and nothing happened: the site lookup failed and the only record was a
// server log line. Now the thread is told why and what to fix, the comment is
// keyed so TED keeps one per problem, and once the tool has spoken nothing is
// retried until a person comments.
//
// No network: global fetch is a stand-in TED that records what is posted.

process.env.TED_API_TOKEN = "test";
process.env.TED_SUBTASK_POLL_MS = "0";
delete process.env.NOCODB_API_TOKEN;
delete process.env.TED_REQUIRE_AI_ASSIGNED;

const assert = require("assert");
const S = require("./server.js");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};
const settle = () => new Promise((r) => setTimeout(r, 300));

function ted({ comments = [], assignee = null } = {}) {
  const posted = [];
  global.fetch = async (url, init = {}) => {
    const u = String(url);
    const reply = (body, status = 200) => ({ ok: status < 400, status, headers: { get: () => "application/json" }, json: async () => body, text: async () => JSON.stringify(body) });
    if (/\/comments\/ai$/.test(u) && init.method === "POST") { posted.push(JSON.parse(init.body)); return reply({ ok: true }); }
    if (/\/api\/tasks\/900\/comments$/.test(u)) return reply(comments);
    if (/\/api\/tasks\/900\/media$/.test(u)) return reply([]);
    if (/\/api\/tasks\/900$/.test(u)) return reply({ id: 900, title: "Add blog to menu", description: "<p>Add a blog link</p>", parentId: 500, clientName: "Nowhere Clinic", aiAssigned: true, assignedToName: assignee });
    if (/\/api\/tasks\/500$/.test(u)) return reply({ id: 500, clientName: "Nowhere Clinic", automation: { templateKey: "beta_site.revision_cycle" } });
    if (/\/api\/team-members\/mentions/.test(u)) return reply([{ id: "15", name: "Apurva Ghute", email: "a@g.net", departments: ["Onboarding Engineering"] }]);
    return reply([]);   // client lists, site lists: this client is in none of them
  };
  return posted;
}

(async () => {
  console.log("\na client the tool cannot place");

  await t("the task is told, and the run is refused as not startable", async () => {
    const posted = ted({ assignee: "Apurva Ghute" });
    await assert.rejects(S.tedResolveSubtaskRequest("900"), (e) => e.ignore === true && /said so on the task/.test(e.message));
    await settle();
    assert.strictEqual(posted.length, 1, "exactly one comment");
    assert.match(posted[0].text, /cannot start this task/);
    assert.match(posted[0].text, /Nowhere Clinic/);
    assert.match(posted[0].text, /GitHub site URL.*Beta site URL/);
    assert.match(posted[0].text, /data-member-id="15"/, "the assignee is tagged");
    assert.match(posted[0].eventKey, /^ted-nosite:900:[0-9a-f]{10}$/);
  });

  await t("the same problem gives the same key, so TED keeps one comment", async () => {
    const a = ted(); await S.tedResolveSubtaskRequest("900").catch(() => {}); await settle();
    const b = ted(); await S.tedResolveSubtaskRequest("900").catch(() => {}); await settle();
    assert.strictEqual(a[0].eventKey, b[0].eventKey);
  });

  await t("once the tool has spoken, the lookup is not even retried", async () => {
    const posted = ted({ comments: [{ text: "Growth99 Studio cannot start this task [automated: Growth99 Studio]", aiGenerated: true, createdAt: "2026-09-24T12:00:00Z" }] });
    await assert.rejects(S.tedResolveSubtaskRequest("900"), /posted by this tool/);
    await settle();
    assert.strictEqual(posted.length, 0);
  });

  await t("a person's comment after that starts it again", async () => {
    const posted = ted({ comments: [
      { text: "cannot start [automated: Growth99 Studio]", aiGenerated: true, createdAt: "2026-09-24T12:00:00Z" },
      { text: "Fixed the repo link, please retry", aiGenerated: false, createdAt: "2026-09-24T12:05:00Z" },
    ] });
    // Still unplaceable here, so it is told again — which proves the lookup ran.
    await assert.rejects(S.tedResolveSubtaskRequest("900"), /said so on the task/);
    await settle();
    assert.strictEqual(posted.length, 1);
  });

  await t("with no assignee the comment still goes up, untagged", async () => {
    const posted = ted({ assignee: null });
    await S.tedResolveSubtaskRequest("900").catch(() => {});
    await settle();
    assert.strictEqual(posted.length, 1);
    assert.doesNotMatch(posted[0].text, /data-member-id/);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
