// Pending requests on the Run Automation page (/revision-tracker), from clients'
// TED Chat (PLAN-pending-requests.md).
//
// Fresh Faces RX (TED client 1507), its real chat and TED 92810 as read on 12 Nov:
// Jefferson hands the team work in the chat with links to TED comments; Sejal and
// Bishakha answer "This task is completed : <link>". Only his 9 Nov request
// (92810 comment 63927, add team member Emma Murphy) is still open.
//
// No network, no database, no model.

process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const P = require("./lib/ted/pending");
const { createPendingStore } = require("./lib/ted/pending-store");
const FX = require("./test-ted-pending.fixture.json");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);
const section = (name) => tests.push([name, null]);

const R = P.DEFAULT_REQUESTERS;
const msg = (id, at, name, email, html) => ({ id, createdAt: at, authorName: name, authorEmail: email, message: html });
const NINE_NOV = FX.chat.find((m) => m.id === "2965");

section("1. whose messages count, and which links");

t("the nine requesters start the list; the team is not on it", () => {
  assert.strictEqual(R.length, 9);
  assert.ok(P.requesterOf(NINE_NOV, R), "Jefferson");
  assert.strictEqual(P.requesterOf(FX.chat.find((m) => m.authorName === "Sejal Vernekar"), R), null);
});
t("a requester is matched by email first, so a renamed person still counts", () => {
  assert.ok(P.requesterOf({ authorName: "Jeff S. Miguel", authorEmail: "JEFFERSON.MIGUEL@growth99.com" }, R));
  assert.strictEqual(P.requesterOf({ authorName: "Jefferson San Miguel", authorEmail: "someone.else@growth99.com" }, R), null,
    "the same name with another email is someone else");
  assert.ok(P.requesterOf({ authorName: "jefferson  san miguel", authorEmail: "" }, [{ name: "Jefferson San Miguel", email: "" }]), "a name-only entry");
  assert.strictEqual(P.requesterOf(NINE_NOV, [{ ...R[6], active: false }]), null, "paused");
});
t("TED_REQUESTERS is read as Name <email> pairs", () => {
  assert.deepStrictEqual(P.parseRequesters("Jefferson San Miguel <Jefferson.Miguel@growth99.com>, rica.guzman@growth99.com; Belen Garrido"),
    [{ name: "Jefferson San Miguel", email: "jefferson.miguel@growth99.com" }, { name: "", email: "rica.guzman@growth99.com" }, { name: "Belen Garrido", email: "" }]);
});
t("links: &amp; decoded, both TED addresses, each link once, checklist rows skipped", () => {
  assert.deepStrictEqual(P.linksIn(NINE_NOV.message).map((l) => [l.taskId, l.commentId]), [["92810", "63927"]]);
  const html = '<p>see https://ted.growth99.com/v2/dashboard/tasks/92810 and https://ted.growth99.com/dashboard/tasks/87247?tab=details&amp;comment=13024).'
    + ' again https://ted.growth99.com/v2/dashboard/tasks/92810 and a row https://ted.growth99.com/dashboard/tasks/sub_1733 and https://3.basecamp.com/x</p>';
  assert.deepStrictEqual(P.linksIn(html).map((l) => [l.taskId, l.commentId]), [["92810", null], ["87247", "13024"]]);
});
t("only requesters' messages with a link, inside the window, are candidates", () => {
  const c = P.chatCandidates({ messages: FX.chat, requesters: R, since: "2026-11-01T00:00:00Z" });
  assert.deepStrictEqual(c.map((x) => x.link.taskId + ":" + x.link.commentId), ["92810:49608", "92810:63927"]);
  assert.strictEqual(P.chatCandidates({ messages: [msg("1", "2026-11-10", "Jefferson San Miguel", "jefferson.miguel@growth99.com", "<p>Waiting for the client</p>")], requesters: R }).length, 0);
});

section("2. which tasks are beta-site changes");

const sub = (key, parentKey) => [{ id: "1", parentId: parentKey === undefined ? null : "2", automation: key ? { templateKey: key } : null },
  parentKey === undefined ? null : { id: "2", automation: parentKey ? { templateKey: parentKey } : null }];
t("inside the two beta parent tasks: a beta change", () => {
  assert.strictEqual(P.classifyTask(FX.task, FX.parent).kind, "beta");
  assert.strictEqual(P.classifyTask(...sub(null, "beta_site.develop")).kind, "beta");
  assert.strictEqual(P.classifyTask(...sub("beta_site.revision_cycle")).kind, "beta", "the parent task itself");
});
t("SEO, QA, mockup, release and approval tasks: not one", () => {
  for (const k of ["mockup.create", "release.pre_dev", "release.seo_pre", "seo.pre_release", "gbp.collect_info", "koc.call", "tracking.script", "beta_site.release_approval"]) {
    assert.strictEqual(P.classifyTask(...sub(null, k)).kind, "block", k);
  }
});
t("a task on its own, or under an unknown step: shown with a flag", () => {
  const own = P.classifyTask({ id: "89262", parentId: null, automation: null }, null);
  assert.strictEqual(own.kind, "flag");
  assert.match(own.why, /Not in a beta task/);
  assert.strictEqual(P.classifyTask(...sub(null, "beta_site.deliver")).kind, "flag");
  assert.strictEqual(P.classifyTask(...sub(null, null)).kind, "flag", "a parent with no template");
});

section("3. what a link asks for");

const link = (taskId, commentId) => ({ taskId, commentId });
t("a link to a comment: that comment", () => {
  const r = P.resolveRequest({ task: FX.task, comments: FX.comments, link: link("92810", "63927"), chatMessage: NINE_NOV });
  assert.strictEqual(r.commentId, "63927");
  assert.strictEqual(r.from, "comment");
  assert.match(P.plain(r.html), /Emma Murphy/);
});
t("a link to a comment the automation posted, or one that is gone: no request", () => {
  assert.match(P.resolveRequest({ task: FX.task, comments: FX.comments, link: link("92810", "51586"), chatMessage: NINE_NOV }).error, /automation/);
  assert.match(P.resolveRequest({ task: FX.task, comments: FX.comments, link: link("92810", "1"), chatMessage: NINE_NOV }).error, /not on task/);
});
t("a link to the task: the requester's latest comment up to the chat message", () => {
  const at = (iso) => ({ ...NINE_NOV, createdAt: iso });
  assert.strictEqual(P.resolveRequest({ task: FX.task, comments: FX.comments, link: link("92810"), chatMessage: at("2026-11-09T16:00:00Z") }).commentId, "63927");
  const r = P.resolveRequest({ task: FX.task, comments: FX.comments, link: link("92810"), chatMessage: at("2026-11-04T14:00:00Z") });
  assert.strictEqual(r.commentId, "49608", "not a comment written after the message");
  assert.strictEqual(r.from, "latest-comment");
});
t("someone else's latest comment, then the description, when the requester wrote none", () => {
  const other = { ...NINE_NOV, authorName: "Rica Guzman" };
  assert.strictEqual(P.resolveRequest({ task: FX.task, comments: FX.comments, link: link("92810"), chatMessage: other }).from, "latest-person-comment");
  const d = P.resolveRequest({ task: FX.task, comments: [], link: link("92810"), chatMessage: NINE_NOV });
  assert.strictEqual(d.from, "description");
  assert.strictEqual(d.commentId, null);
  assert.match(P.resolveRequest({ task: { ...FX.task, description: "" }, comments: [], link: link("92810"), chatMessage: NINE_NOV }).error, /no comments or description/);
});

section("4. answered in the chat, flags, the row");

t("the team's 'completed' message after a request answers it; only 9 Nov is still open", () => {
  const open = [];
  for (const c of P.chatCandidates({ messages: FX.chat, requesters: R, since: "2026-10-01T00:00:00Z" })) {
    const a = P.answeredInChat({ taskId: c.link.taskId, chatAt: c.message.createdAt }, FX.chat, R);
    if (!a) open.push(c.link.taskId + ":" + c.link.commentId);
    else assert.ok(["Sejal Vernekar", "Bishakha Gupta"].includes(a.author), a.author);
  }
  assert.deepStrictEqual(open, ["92810:63927"]);
});
t("a requester's own 'done' is not the team answering, nor is a message about another task", () => {
  const row = { taskId: "92810", chatAt: "2026-11-09T15:15:00Z" };
  const later = [msg("9", "2026-11-10T10:00:00Z", "Jefferson San Miguel", "jefferson.miguel@growth99.com", "<p>done https://ted.growth99.com/dashboard/tasks/92810</p>"),
    msg("10", "2026-11-10T11:00:00Z", "Sejal Vernekar", "sejal@growth99.com", "<p>This task is completed : https://ted.growth99.com/dashboard/tasks/87247</p>"),
    msg("11", "2026-11-10T12:00:00Z", "Sejal Vernekar", "sejal@growth99.com", "<p>We are working on it https://ted.growth99.com/dashboard/tasks/92810</p>")];
  assert.strictEqual(P.answeredInChat(row, later, R), null);
});
t("flags: outside a beta task, mentions the live site, points to Figma/Docs", () => {
  assert.deepStrictEqual(P.flagsFor("Please update the hero image", { kind: "beta" }), []);
  const f = P.flagsFor("Please take down this Specials on live website, see https://www.figma.com/proto/x", { kind: "flag", why: "Not in a beta task - a task on its own" });
  assert.strictEqual(f.length, 3);
});
t("the row carries the chat message, the request and how it was found", () => {
  const request = P.resolveRequest({ task: FX.task, comments: FX.comments, link: link("92810", "63927"), chatMessage: NINE_NOV });
  const row = P.buildRow({ client: FX.client, message: NINE_NOV, link: link("92810", "63927"), task: FX.task, parent: FX.parent, classification: P.classifyTask(FX.task, FX.parent), request });
  assert.strictEqual(row.id, "92810:63927");
  assert.strictEqual(row.clientName, "Fresh Faces RX");
  assert.strictEqual(row.clientId, "1507");
  assert.strictEqual(row.parentId, "12552");
  assert.strictEqual(row.threadTitle, "Changes today");
  assert.strictEqual(row.author, "Jefferson San Miguel");
  assert.strictEqual(row.chatMessageId, "2965");
  assert.match(row.chatText, /Please work on these changes/);
  assert.match(row.text, /Emma Murphy/);
  assert.ok(!/[﻿​]/.test(row.text));
  assert.strictEqual(row.template, "beta_site.revision_cycle");
  assert.deepStrictEqual(row.flags, []);
  assert.strictEqual(row.setup, null, "nothing missing in TED");
});
t("no beta site: the row is kept and says what to add in TED (Syracuse, 17 Nov)", () => {
  // TED client 2272: Live Site only - no Beta Site URL, no GitHub repo.
  assert.strictEqual(P.siteSetupNeeded({ githubRepo: null, betaSiteUrl: null, liveSiteUrl: "https://syracusemedicalaesthetics.com" }, 'no site matches "Syracuse Medical Aesthetics"'),
    "No beta site or GitHub repo in TED - add the Beta Site URL and the repo to the client in TED to run the automation");
  assert.match(P.siteSetupNeeded({ githubRepo: "G99agency/x", betaSiteUrl: "" }), /^No beta site in TED - add the Beta Site URL/);
  assert.match(P.siteSetupNeeded({ githubRepo: " ", betaSiteUrl: "https://x.gogroth.com" }), /^No GitHub repo in TED - add the repo/);
  assert.match(P.siteSetupNeeded(null), /^No beta site or GitHub repo/, "TED record unreadable");
  assert.match(P.siteSetupNeeded({ githubRepo: "G99agency/x", betaSiteUrl: "https://x.gogroth.com" }, "no site matches"), /G99agency\/x\) is not one the tool can open/);
  const request = P.resolveRequest({ task: FX.task, comments: FX.comments, link: link("92810", "63927"), chatMessage: NINE_NOV });
  const row = P.buildRow({ client: FX.client, message: NINE_NOV, link: link("92810", "63927"), task: FX.task, parent: FX.parent,
    classification: P.classifyTask(FX.task, FX.parent), request, setup: P.siteSetupNeeded({}) });
  assert.match(row.setup, /^No beta site or GitHub repo in TED/);
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  assert.ok(!/out\.skipped\.push\(`\$\{client\.name\}: no beta site`\)/.test(src) && !/\n\s*if \(!site\) continue;/.test(src), "no longer dropped");
  assert.ok(src.includes("setup = TED_PENDING.siteSetupNeeded(info, lookupError)"), "the sweep fills it in");
  const page = fs.readFileSync(path.join(__dirname, "public/rt-item.js"), "utf8");
  assert.ok(page.includes("Can't run yet: ${esc(x.setup)}") && page.includes("if (x.setup) {") && page.includes("Setup needed in TED"), "the request's page says it, in place of Run");
  assert.ok(fs.readFileSync(path.join(__dirname, "public/revision-tracker.js"), "utf8").includes("Can't run yet: setup needed in TED"), "and its row in the queue");
});
t("setup is stored, and cleared by the next sweep once TED has it", async () => {
  const s = createPendingStore();
  await s.upsert([{ ...rowOf(), setup: "No beta site in TED - add it" }]);
  assert.strictEqual((await s.get("92810:63927")).setup, "No beta site in TED - add it");
  await s.upsert([{ ...rowOf(), setup: null }]);
  assert.strictEqual((await s.get("92810:63927")).setup, null);
  const store = fs.readFileSync(path.join(__dirname, "lib/ted/pending-store.js"), "utf8");
  assert.ok(store.includes("setup = EXCLUDED.setup") && store.includes("setup: r.setup || null"), "the Postgres path too");
  assert.ok(fs.existsSync(path.join(__dirname, "migrations/024-ted-requests-setup.sql")));
});
t("links the page opens", () => {
  assert.strictEqual(P.tedLink("92810", "63927"), "https://ted.growth99.com/v2/dashboard/tasks/92810?comment=63927");
  assert.deepStrictEqual(require("./lib/ted/run-link").parseTedRunLink(P.tedLink("92810", "63927")), { taskId: "92810", commentId: "63927" });
  assert.strictEqual(P.chatLink("1507"), "https://ted.growth99.com/v2/dashboard/clients/1507?tab=chat");
});

section("5. the list (memory store)");

const rowOf = (over = {}) => ({ id: "92810:63927", taskId: "92810", commentId: "63927", kind: "comment", clientName: "Fresh Faces RX",
  text: "Please add new team member Emma Murphy", chatMessageId: "2965", chatAuthor: "Jefferson San Miguel", chatAt: "2026-11-09T15:15:00Z", ...over });
t("added once; the same link posted again adds its chat message to the row", async () => {
  const s = createPendingStore();
  assert.strictEqual((await s.upsert([rowOf()])).added, 1);
  assert.strictEqual((await s.upsert([rowOf({ chatMessageId: "3000" })])).added, 0);
  const [r] = await s.list();
  assert.deepStrictEqual(r.chatMessageIds, ["2965", "3000"]);
  assert.deepStrictEqual(await s.counts(), { pending: 1, answered: 0, started: 0, dismissed: 0, manual: 0 });
});
t("answered in the chat later: moves to answered", async () => {
  const s = createPendingStore();
  await s.upsert([rowOf()]);
  await s.upsert([rowOf({ answeredBy: { id: "3001", author: "Sejal Vernekar", at: "2026-11-10" } })]);
  assert.strictEqual((await s.list({ status: "answered" }))[0].answeredBy.author, "Sejal Vernekar");
});
t("dismiss sticks across sweeps; restore puts it back", async () => {
  const s = createPendingStore();
  await s.upsert([rowOf()]);
  assert.strictEqual((await s.setStatus("92810:63927", "dismissed", "Harshit Saxena")).statusBy, "Harshit Saxena");
  await s.upsert([rowOf()]);
  assert.strictEqual((await s.list()).length, 0);
  await s.setStatus("92810:63927", "pending");
  assert.strictEqual((await s.list()).length, 1);
  assert.strictEqual(await s.setStatus("nope", "dismissed"), null);
  await assert.rejects(() => s.setStatus("92810:63927", "started"));
});
t("a run created for it takes it off pending for good; the same run seen again changes nothing", async () => {
  const s = createPendingStore();
  await s.upsert([rowOf()]);
  await s.markStarted({ taskId: "92810", commentId: "63927", jobId: "edit-1", by: "Harshit Saxena" });
  await s.markStarted({ taskId: "92810", commentId: "63927", jobId: "edit-1", by: "Someone else" });
  await s.upsert([rowOf()]);
  assert.strictEqual((await s.list()).length, 0);
  const [r] = await s.list({ status: "started" });
  assert.strictEqual(r.jobId, "edit-1");
  assert.strictEqual(r.statusBy, "Harshit Saxena");
});
t("a run the sweep had not seen (the webhook's) is kept as started when the sweep finds it", async () => {
  const s = createPendingStore();
  await s.markStarted({ taskId: "92810", commentId: "63927", jobId: "edit-2", text: "add Emma", clientName: "Fresh Faces RX" });
  await s.upsert([rowOf()]);
  assert.strictEqual((await s.list()).length, 0);
  assert.strictEqual((await s.list({ status: "started" }))[0].chatAuthor, "Jefferson San Miguel", "the sweep fills in the chat details");
});
t("gone (deleted in TED) leaves the lists, and comes back if it is seen again", async () => {
  const s = createPendingStore();
  await s.upsert([rowOf()]);
  await s.setStatus("92810:63927", "gone");
  assert.deepStrictEqual(await s.list({ status: "all" }), []);
  await s.upsert([rowOf()]);
  assert.strictEqual((await s.list()).length, 1);
});

section("6. one decision per request: run it, done by hand, or ignore");

t("done manually: off the queue, counted, sticks across sweeps, and can go back", async () => {
  const s = createPendingStore();
  await s.upsert([rowOf()]);
  const r = await s.setStatus("92810:63927", "manual", "Harshit Saxena");
  assert.strictEqual(r.status, "manual");
  assert.strictEqual(r.statusBy, "Harshit Saxena");
  await s.upsert([rowOf({ answeredBy: { id: "1", author: "Sejal Vernekar", at: "2026-11-10" } })]);
  assert.strictEqual((await s.get("92810:63927")).status, "manual", "a later 'done' in the chat does not change it");
  assert.deepStrictEqual(await s.counts(), { pending: 0, answered: 0, started: 0, dismissed: 0, manual: 1 });
  await s.setStatus("92810:63927", "pending");
  assert.strictEqual((await s.list()).length, 1);
});
t("'Done manually' lists both: marked here, and said done in the chat", async () => {
  const s = createPendingStore();
  await s.upsert([rowOf(), rowOf({ id: "92810:49608", commentId: "49608", answeredBy: { id: "2", author: "Sejal Vernekar", at: "2026-11-05" } })]);
  await s.setStatus("92810:63927", "manual", "Harshit Saxena");
  assert.deepStrictEqual((await s.list({ status: "manual,answered" })).map((r) => r.status).sort(), ["answered", "manual"]);
  assert.deepStrictEqual(await s.list({ status: "nonsense" }), []);
  assert.strictEqual(await s.get("nope"), null);
});
t("the requester list is in the code (or TED_REQUESTERS), not edited on the page", () => {
  const fs = require("fs"), path = require("path");
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  assert.match(src, /const TED_REQUESTERS = /);
  assert.ok(!src.includes('p === "/api/revision-tracker/requesters"'));
  assert.ok(!/createRequesterStore/.test(fs.readFileSync(path.join(__dirname, "lib/ted/pending-store.js"), "utf8")));
  assert.ok(!/pPeople|requesters"/.test(fs.readFileSync(path.join(__dirname, "public/revision-tracker.js"), "utf8")), "no editor on the page");
});

section("7. the server's wiring");

t("every run created for a TED task marks its request started; chat events and the page's routes exist", () => {
  const src = require("fs").readFileSync(require("path").join(__dirname, "server.js"), "utf8");
  assert.match(src, /function createEditJob\(payload, status\) \{[\s\S]{0,300}tedPendingMarkStarted\(job\)/, "at creation, before ask-first's questions");
  assert.match(src, /CAMPFIRE_MESSAGE_[\s\S]{0,400}tedPendingOnChatEvent\(body\)/, "chat events go to the pending list");
  for (const r of ["/api/revision-tracker/pending", "/api/revision-tracker/pending/status", "/api/revision-tracker/pending/refresh"]) {
    assert.ok(src.includes(`p === "${r}"`), r);
  }
  assert.match(src, /tedFollowupContext: followup \|\| undefined/, "a run from the page carries the earlier context");
  assert.ok(src.includes('tedRunFrom: from ? "queue" : "link", tedQueue: from || undefined'), "where the run came from");
  assert.ok(src.includes("P.tedAnsweredBy = [...(P.tedAnsweredBy || []), by]"), "who answered");
  assert.match(src, /runFrom: P\.tedRunFrom[\s\S]{0,120}answeredBy: P\.tedAnsweredBy/, "both shown in the Runs list");
  assert.ok(src.includes('["pending", "manual", "dismissed"].includes(b.status)'), "done manually from the page");
});

section("8. each request and each run on its own page (user, 30 Nov 2026)");

t("the pages, and the one-item reads behind them", () => {
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "latin1");
  assert.ok(src.includes("/^[/]revision-tracker[/](request|run)[/][^/]+[/]?$/.test(p)"), "both addresses serve rt-item.html");
  assert.ok(fs.existsSync(path.join(__dirname, "public/rt-item.html")));
  for (const r of ["/api/revision-tracker/runs/one", "/api/revision-tracker/pending/one"]) assert.ok(src.includes(`p === "${r}"`), r);
  assert.ok(src.includes("tedRunsFor((j) => (j.payload.tedQueue && j.payload.tedQueue.requestId === row.id) || j.draftId === row.jobId"), "a request's runs: started from it");
  assert.ok(src.includes("prev = brief(todo[i - 1]); next = brief(todo[i + 1])"), "Previous and Next in the to-do list");
  assert.ok(src.includes(".map((j) => tedRunView(j, pool))"), "the list and the page show a run the same way");
  assert.ok(src.includes("asJson ? json(res, ok ? 202 : 200, { ok, title, message: body })"), "Undo from the page reads its answer as JSON");
});
t("Run automation from a request's page: answered at once, never handed back mid-start (TED 96321, 30 Nov 2026)", () => {
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "latin1");
  const item = fs.readFileSync(path.join(__dirname, "public/rt-item.js"), "utf8");
  // The server starts in the background and remembers it, so a second click is not a second run.
  assert.ok(src.includes("const TED_RUN_STARTING = new Map()") && src.includes("if (b.background) {"), "the start runs in the background");
  assert.ok(src.includes("if (was && !was.error) return json(res, 202, { starting: true"), "a start in progress is not started twice");
  assert.ok(src.includes("starting: starting ? { ...starting } : null"), "the request's page sees it");
  assert.ok(src.includes("tedReadLoomCached(link, {"), "a Loom read is shared by the grader and the run");
  // The page: Yes stays "Working…" through its own refreshes, and Run waits for re-grading and answers.
  assert.ok(item.includes("background: true") && item.includes('working ? "Working…"'), "the page asks in the background and keeps Working…");
  for (const said of ["Re-grading in progress", "Re-grading completed.", "Complete the remaining questions first.", "Starting the automation", "Automation completed", "Automation failed"]) {
    assert.ok(item.includes(said), said);
  }
  assert.ok(item.includes("canRun = !x.setup && !starting && !x.grading && !qs"), "Run unlocks only when nothing is pending");
});
t("the lists only show what is there; everything else is on the task's page, with no pop-ups", () => {
  const list = fs.readFileSync(path.join(__dirname, "public/revision-tracker.js"), "utf8");
  const item = fs.readFileSync(path.join(__dirname, "public/rt-item.js"), "utf8");
  const shared = fs.readFileSync(path.join(__dirname, "public/rt-shared.js"), "utf8");
  for (const gone of ["window.confirm", "g99scrim", "openAskPanel", "data-prun", "data-pset", "/api/revision-tracker/pending/status", "/api/revision-tracker/answer"]) {
    assert.ok(!list.includes(gone), "not on the list: " + gone);
  }
  assert.ok(list.includes("location.href = tr.dataset.href") && list.includes("location.href = runUrl(out.jobId)"), "a row, or a pasted link, opens its page");
  assert.ok(!item.includes("window.confirm") && !item.includes("g99scrim") && !shared.includes("g99scrim"), "confirmed on the page");
  for (const call of ["/api/revision-tracker/run", "/api/revision-tracker/pending/status", "/api/revision-tracker/pending/answers", "/api/revision-tracker/answer", "/api/undo", "/api/revision-tracker/pending/grade"]) {
    assert.ok(item.includes(`"${call}"`), "on the task's page: " + call);
  }
  assert.ok(shared.includes("function answerForm(") && shared.includes("function bindAnswers("), "one answer form for both");
  assert.ok(list.includes('sessionStorage.setItem("g99RtBack"') && item.includes('sessionStorage.getItem("g99RtBack")'), "Back returns to the list as it was");
});

(async () => {
  for (const [name, fn] of tests) {
    if (!fn) { console.log((pass + fail ? "\n" : "") + name); continue; }
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
