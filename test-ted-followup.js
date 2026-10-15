"use strict";
const assert = require("assert");
const F = require("./lib/ted/followup");
const { buildPrompt } = require("./lib/ted/understand");

const mark = "[automated: Growth99 Studio]";
assert.strictEqual(F.isTestClient({ clientId: "2264" }, { clientId: "2264" }, "2264"), true);
assert.strictEqual(F.isTestClient({}, { clientId: "2264" }, "2264"), true);
assert.strictEqual(F.isTestClient({ clientId: "999" }, { clientId: "2264" }, "2264"), false);
assert.strictEqual(F.isTestClient({ clientId: "2264" }, { clientId: "999" }, "2264"), false);
const comments = [
  { id: "1", text: "Original note", html: "<p>Original note</p>", createdAt: "2026-10-01T10:00:00Z" },
  { id: "2", text: `Picked up ${mark}`, aiGenerated: true, createdAt: "2026-10-01T10:01:00Z" },
  { id: "3", text: "Can we make the heading bold?", html: "<p>Can we make the heading bold?</p>", createdAt: "2026-10-02T10:00:00Z" },
];
const old = { draftId: "edit-old", status: "done", createdAt: "2026-10-01T10:01:00Z", prUrl: "https://github.com/G99agency/site/pull/12",
  payload: { tedSubtaskId: "89578", prompt: "Create the page" }, tedChecklist: { items: [{ title: "Membership heading", pages: ["/membership/"], result: { status: "done" } }] } };
const newer = { ...old, draftId: "edit-newer", createdAt: "2026-10-03T10:00:00Z" };

assert.strictEqual(F.selectComment(comments, "3", mark).text, "Can we make the heading bold?");
assert.strictEqual(F.selectComment(comments, "2", mark), null);
assert.throws(() => F.selectComment(comments, "missing", mark), /not returned/);
assert.strictEqual(F.previousRun([newer, old], comments[2]).draftId, "edit-old");
const failed = { ...old, draftId: "edit-failed", status: "error", createdAt: "2026-10-02T08:00:00Z",
  error: "Live verification failed after PR merge" };
assert.strictEqual(F.previousRun([old, failed], comments[2]).draftId, "edit-failed",
  "a newer failed run with a checklist is valid context for a repair comment");
assert.strictEqual(F.previousRun([{ ...failed, status: "cancelled" }], comments[2]), null);
assert.match(F.priorContext({ description: "<p>Create the page</p>" }, failed, comments, comments[2]), /Live verification failed after PR merge/);
const context = F.priorContext({ description: "<p>Create the page</p>" }, old, comments, comments[2]);
assert.match(context, /Membership heading/);
assert.match(context, /\/membership\//);
assert.doesNotMatch(context, /Picked up/);
assert.deepStrictEqual(F.parseDecision('{"action":"question","question":"Which heading?"}'), { action: "question", question: "Which heading?", clarifies: false });
assert.deepStrictEqual(F.parseDecision('```json\n{"action":"ignore","question":""}\n```'), { action: "ignore", question: "", clarifies: false });
assert.strictEqual(F.parseDecision('{"action":"run","clarifies":true}').clarifies, true);
assert.throws(() => F.parseDecision('{"action":"question"}'), /empty/);
const prompt = buildPrompt({ title: "Follow-up revision", text: comments[2].text, imageCount: 0, inventory: "/membership/", referenceContext: context });
assert.match(prompt, /EARLIER TASK AND RUN \(reference only/);
assert.match(prompt, /Can we make the heading bold/);
assert.match(F.decisionPrompt(comments[2].text, context), /tags @TED Revision Agent, so it is addressed to the tool/);

// Only a comment that tags @TED Revision Agent is a follow-up (user, 15 Oct).
assert.strictEqual(F.hasAgentTag("Can we make the heading bold?"), false, "untagged: people talking to each other");
assert.strictEqual(F.hasAgentTag("@AI Agent can we make the heading bold?"), false, "the old plain-text tag no longer starts a run");
assert.strictEqual(F.hasAgentTag('<p><span class="mention">@Infra AI Agent</span>&nbsp;make it bold</p>'), false, "a person's account is not the agent");
assert.strictEqual(F.hasAgentTag("Make the heading bold @ted revision agent"), true, "typed by hand, any case, anywhere");
assert.strictEqual(F.hasAgentTag("email ted@revision.agent"), false);
// The chip exactly as TED's V2 editor saves it (15 Oct), zero-width marks and all.
const chip = '<p><span class="comment-mention" contenteditable="false" data-member-id="__revision_agent__" data-email="">\uFEFF<span contenteditable="false">@TED Revision Agent</span>\uFEFF</span>  make the heading bold</p>';
assert.strictEqual(F.hasAgentTag(chip), true);
assert.strictEqual(F.withoutAgentTag(chip).replace(/<[^>]+>/g, "").trim(), "make the heading bold");
// @TED Revision Agent: TED's name for the beta-site revision tag, plain text or the editor's chip.
assert.strictEqual(F.hasAgentTag("@ted revision agent make the FAQ title bold"), true);
assert.strictEqual(F.hasAgentTag('<p><span class="comment-mention" data-member-id="__revision_agent__">@TED Revision Agent</span>&nbsp;change the hero</p>'), true);
assert.strictEqual(F.hasAgentTag("@TED Content Agent rewrite About"), false);
assert.strictEqual(F.hasAgentTag("TED Revision Agent replied"), false, "naming it is not tagging it");
assert.strictEqual(F.withoutAgentTag("<p>@TED Revision Agent: make it bold</p>"), "<p>make it bold</p>");
// Client rollout list from TED_FOLLOWUP_CLIENT_IDS.
assert.deepStrictEqual(F.clientList(" 2264, 1534 ,"), ["2264", "1534"]);
assert.strictEqual(F.clientAllowed({ clientId: "1534" }, { clientId: "1534" }, ["2264", "1534"]), true);
assert.strictEqual(F.clientAllowed({ clientId: "999" }, { clientId: "999" }, ["2264", "1534"]), false);
assert.strictEqual(F.clientAllowed({ clientId: "999" }, { clientId: "999" }, ["*"]), true);
// A first tagged request (no earlier run) still gets the description as context.
assert.match(F.priorContext({ description: "<p>Fix the header</p>" }, null, comments, comments[2]), /Fix the header/);
console.log("TED follow-up tests passed");
