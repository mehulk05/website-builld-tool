// TED's revision webhook, now that it is the only way a request reaches the tool.
//
// The 3-minute subtask poll is gone. It existed because TED's subscription sent
// only SUBTASK_CREATED, so "Assign to AI" ticked later, or detail added in a
// comment, reached nothing else. TED now sends TASK_UPDATED and
// TASK_COMMENT_ADDED as well (Mehul, 29 Sep) — these are the payloads it sends.
//
// TASK_UPDATED fires on every field edit. Only "Assign to AI" or the request text
// changing can start a run, so everything else is answered without calling TED.

process.env.TED_API_TOKEN = "";
process.env.REVIEW_SECRET = process.env.REVIEW_SECRET || "test-review-secret";
// The in-process checks below narrow follow-ups to Beauty Co to test the list;
// the booted server runs with the default (every client).
process.env.TED_FOLLOWUP_CLIENT_IDS = "2264";

const assert = require("assert");
const { spawn } = require("child_process");
const path = require("path");
const S = require("./server.js");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const client = { clientId: "1534", clientName: "NUVO Aesthetics Clinic v2 (clone)" };
const commentAdded = {
  event: "TASK_COMMENT_ADDED", source: "TED_PLATFORM", timestamp: "2026-09-29T10:41:03Z",
  data: { id: "62111", parentTaskId: "11628", templateKey: "beta_site.revision_cycle", title: "Live site changes",
    status: "To Do", commentId: "6692", commentAuthor: "Priya OS", clientId: "1534", clientName: client.clientName },
  client, target: null, targetTemplateKey: "",
};
const beautyComment = { ...commentAdded,
  data: { ...commentAdded.data, id: "88350", parentTaskId: "62711", clientId: "2264", clientName: "Beauty Co" },
  client: { clientId: "2264", clientName: "Beauty Co" } };
const updated = (fields, aiAssigned = true) => ({
  event: "TASK_UPDATED",
  data: { id: "62111", templateKey: "beta_site.revision_cycle", aiAssigned, changedFields: fields, title: "Live site changes",
    status: "To Do", assignee: "AI_Agent", department: "Web", clientId: "1534", clientName: client.clientName },
  client, target: null,
});
const created = {
  event: "SUBTASK_CREATED",
  trigger: { subtaskId: "62112", parentTaskId: "11628", parentTemplateKey: "beta_site.revision_cycle", title: "Live site changes",
    status: "To Do", description: "change the hero copy", agent: "AI_Agent", owner: "Priya OS", clientId: "1534", clientName: client.clientName },
  client, target: null,
};

const PORT = 59431;
function boot() {
  const child = spawn(process.execPath, [path.join(__dirname, "server.js")], {
    env: {
      ...process.env, PORT: String(PORT),
      TED_API_TOKEN: "test-token",
      TED_BASE: "http://127.0.0.1:59432",   // unreachable: a 502 means the event reached TED lookup
      REAUDIT_HOURS: "0", ADMIN_PASSWORD: "", NOCODB_TOKEN: "",
      WEBHOOK_SECRET: "", TED_SUBTASK_WEBHOOK_SECRET: "s3cret", PRE_RELEASE_WEBHOOK_SECRET: "",
      TED_FOLLOWUP_CLIENT_IDS: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const out = [];
  child.stdout.on("data", (d) => out.push(String(d)));
  child.stderr.on("data", (d) => out.push(String(d)));
  return { child, log: () => out.join("") };
}
const post = async (body) => {
  const r = await fetch(`http://127.0.0.1:${PORT}/api/webhook/ted-subtask`, {
    method: "POST", headers: { "content-type": "application/json", "x-webhook-secret": "s3cret" }, body: JSON.stringify(body),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

(async () => {
  console.log("reading TED's payloads");
  await t("TASK_COMMENT_ADDED: the subtask is data.id", () => assert.strictEqual(S.tedSubtaskIdFromPayload(commentAdded).taskId, "62111"));
  await t("TASK_UPDATED: the subtask is data.id", () => assert.strictEqual(S.tedSubtaskIdFromPayload(updated(["aiAssigned"])).taskId, "62111"));
  await t("SUBTASK_CREATED: the subtask is trigger.subtaskId", () => assert.strictEqual(S.tedSubtaskIdFromPayload(created).taskId, "62112"));

  console.log("which events are worth a look");
  await t("\"Assign to AI\" ticked is", () => assert.strictEqual(S.tedWebhookSkip(updated(["aiAssigned"])), ""));
  await t("the request text changing is", () => assert.strictEqual(S.tedWebhookSkip(updated(["description"])), ""));
  await t("a title or status edit is not", () => assert.match(S.tedWebhookSkip(updated(["title", "status"])), /only title, status changed/));
  // Mehul's TASK_COMMENT_ADDED sample (2 Oct): the author is named in data.commentAuthor.
  const commented = (author) => ({ event: "TASK_COMMENT_ADDED", source: "TED_PLATFORM",
    data: { id: "88350", parentTaskId: "62711", templateKey: "beta_site.revision_cycle", commentId: "6692", commentAuthor: author, clientId: "2264" },
    client: { clientId: "2264" }, target: null, targetTemplateKey: "" });
  await t("the tool's own comment (AI Agent) is answered without reading TED", () => assert.match(S.tedWebhookSkip(commented("AI Agent")), /the tool itself posted/));
  await t("TED's Revision Agent replies are answered without reading TED", () => assert.match(S.tedWebhookSkip(commented("TED Revision Agent")), /the tool itself posted/));
  await t("a person's untagged follow-up comment is checked", () => assert.strictEqual(S.tedWebhookSkip(commented("Priya OS")), ""));
  await t("a comment with no author named is checked against TED", () => assert.strictEqual(S.tedWebhookSkip(commented("")), ""));
  await t("when the event carries the comment's words, an untagged one is turned away without reading TED", () => {
    const said = (text) => { const b = commented("Priya OS"); b.data.commentText = text; return b; };
    assert.match(S.tedWebhookSkip(said("Dev team, can you make this bold?")), /does not tag @TED Revision Agent/);
    assert.match(S.tedWebhookSkip(said("@AI Agent make the heading bold")), /does not tag @TED Revision Agent/, "the old tag is turned away");
    assert.strictEqual(S.tedWebhookSkip(said("@TED Revision Agent make the heading bold")), "");
  });
  await t("Assign to AI ticked later still starts the work", () => assert.strictEqual(S.tedWebhookSkip(updated(["aiAssigned"])), ""));
  // Production TED stores "Subtask updated" as SUBTASK_UPDATED (2 Oct); its
  // fields may sit under `trigger` like SUBTASK_CREATED's, or under `data`.
  const subUpdated = (where, fields, ai) => ({ event: "SUBTASK_UPDATED",
    [where]: { subtaskId: "74044", parentTaskId: "13540", parentTemplateKey: "beta_site.revision_cycle",
      ...(fields ? { changedFields: fields } : {}), ...(ai === undefined ? {} : { aiAssigned: ai }) } });
  await t("SUBTASK_UPDATED: a title or date edit is answered for free", () => {
    assert.match(S.tedWebhookSkip(subUpdated("trigger", ["title", "dueDate"])), /only title, dueDate changed/);
    assert.match(S.tedWebhookSkip(subUpdated("data", ["status"])), /only status changed/);
  });
  await t("SUBTASK_UPDATED: Assign to AI ticked goes on", () => {
    assert.strictEqual(S.tedWebhookSkip(subUpdated("trigger", ["aiAssigned"], true)), "");
    assert.strictEqual(S.tedWebhookSkip(subUpdated("data", ["description"])), "");
  });
  await t("SUBTASK_UPDATED: AI switched off is not acted on", () => assert.match(S.tedWebhookSkip(subUpdated("trigger", null, false)), /not assigned to AI/));
  await t("SUBTASK_UPDATED with no field list goes on (the run's own guards decide)", () => assert.strictEqual(S.tedWebhookSkip(subUpdated("trigger", null)), ""));
  await t("SUBTASK_UPDATED: the sub-task id is read from trigger.subtaskId", () => assert.strictEqual(S.tedSubtaskIdFromPayload(subUpdated("trigger", ["title"])).taskId, "74044"));
  await t("the sub-task id in a comment event is data.id", () => assert.strictEqual(S.tedSubtaskIdFromPayload(commented("Priya OS")).taskId, "88350"));
  await t("\"Assign to AI\" unticked is not", () => assert.match(S.tedWebhookSkip(updated(["aiAssigned"], false)), /not assigned/));
  await t("an update that does not say what changed is looked at", () => {
    const b = updated([]); delete b.data.changedFields;
    assert.strictEqual(S.tedWebhookSkip(b), "");
  });
  await t("with TED_FOLLOWUP_CLIENT_IDS=2264, only Beauty Co human follow-up comments are looked at", () => {
    assert.strictEqual(S.tedWebhookSkip(beautyComment), "");
    assert.match(S.tedWebhookSkip(commentAdded), /not enabled for this TED client/);
    assert.strictEqual(S.tedWebhookSkip(created), "");
  });

  console.log("the poll is gone");
  await t("nothing polls TED", () => {
    assert.strictEqual(S.pollTedSubtasks, undefined);
    assert.strictEqual(S.tedWatchList, undefined);
  });

  console.log("through the real endpoint");
  const srv = boot();
  try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) {
      try { await fetch(`http://127.0.0.1:${PORT}/`); up = true; } catch (e) { await new Promise((r) => setTimeout(r, 200)); }
    }
    assert.ok(up, "server did not start");
    await t("a title edit is answered 200 without asking TED", async () => {
      const r = await post(updated(["title"]));
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      assert.strictEqual(r.body.ignored, true);
    });
    await t("\"Assign to AI\" goes on to TED (unreachable here, so 502)", async () => {
      const r = await post(updated(["aiAssigned"]));
      assert.strictEqual(r.status, 502, JSON.stringify(r.body));
    });
    await t("Beauty Co's human comment goes to TED lookup", async () => {
      const r = await post(beautyComment);
      assert.strictEqual(r.status, 502, JSON.stringify(r.body));
    });
    await t("by default every client's comment goes to TED lookup (user, 16 Oct)", async () => {
      const r = await post(commentAdded);
      assert.strictEqual(r.status, 502, JSON.stringify(r.body));
    });
    await t("a new subtask goes on to TED", async () => assert.strictEqual((await post(created)).status, 502));
    await t("the boot log mentions no poll", () => assert.ok(!/subtask poll/i.test(srv.log()), srv.log().slice(-400)));
  } finally { srv.child.kill(); }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
