"use strict";

const { parseTedHtml } = require("./intake");

const isHuman = (c, mark) => c && !c.aiGenerated && !String(c.text || "").includes(mark);

// Only a comment that tags "@TED Revision Agent" is a request for the tool (user, 15 Oct):
// people talk to each other on the same sub-task, and "can you make this bold?"
// to a developer must not start a run. TED's @ list offers "TED Revision Agent" under
// AGENTS (Mehul); its chip is saved as <span class="comment-mention"
// data-member-id="__revision_agent__">@TED Revision Agent</span>. The words typed by hand
// count too. The old plain-text "@AI Agent" tag is no longer a trigger.
const AGENT_TAG = /@\s*ted\s+revision\s+agent\b/i;
const AGENT_CHIP = /data-member-id=["']__revision_agent__["']/i;
const plain = (s) => String(s || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;|\uFEFF/g, " ");
const hasAgentTag = (s) => AGENT_CHIP.test(String(s || "")) || AGENT_TAG.test(plain(s));
// The request without the tag, so "@TED Revision Agent make it bold" reads "make it bold".
const withoutAgentTag = (s) => String(s || "").replace(/\uFEFF/g, "").replace(/@\s*ted\s+revision\s+agent\b[\s,:;-]*/gi, "");

function isTestClient(task, parent, clientId) {
  return String((parent || {}).clientId || "") === String(clientId)
    && (!(task || {}).clientId || String(task.clientId) === String(clientId));
}

// "2264, 1534" -> ["2264", "1534"]; "*" enables every client.
function clientList(raw) {
  return String(raw || "").split(",").map((s) => s.trim()).filter(Boolean);
}

function clientAllowed(task, parent, ids) {
  if ((ids || []).includes("*")) return true;
  return (ids || []).some((id) => isTestClient(task, parent, id));
}

function selectComment(comments, commentId, mark) {
  const comment = (comments || []).find((c) => String(c.id) === String(commentId));
  if (!comment) throw new Error(`TED comment ${commentId} was not returned by the task comments API`);
  return isHuman(comment, mark) ? comment : null;
}

function previousRun(runs, comment) {
  const before = (runs || []).filter((j) => j && j.payload
    && String(j.createdAt || "") < String(comment.createdAt || "")
    && ["done", "error"].includes(j.status) && j.tedChecklist);
  return before.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] || null;
}

// `run` is null for a first tagged request on a sub-task: only the description is context then.
function priorContext(task, run, comments, comment) {
  if (!run) return JSON.stringify({ originalDescription: parseTedHtml(String(task.description || "")).text.slice(0, 5000), previousItems: [] });
  const items = ((run.tedChecklist || {}).items || []).map((i) => ({
    title: i.title, instruction: i.instruction, pages: i.pages, result: i.result,
    newPageUrl: i.newPageUrl,
  }));
  const between = (comments || []).filter((c) => isHuman(c, "[automated: Growth99 Studio]")
    && String(c.createdAt) > String(run.createdAt) && String(c.createdAt) < String(comment.createdAt));
  return JSON.stringify({ originalDescription: parseTedHtml(String(task.description || "")).text.slice(0, 5000),
    previousJobId: run.draftId, previousStatus: run.status, previousError: run.error || "",
    previousItems: items, previousPr: run.prUrl || "",
    previousNewPages: items.filter((i) => i.newPageUrl).map((i) => i.newPageUrl),
    earlierHumanComments: between.map((c) => ({ text: c.text, createdAt: c.createdAt })).slice(-12) });
}

function decisionPrompt(comment, context, unresolved = "") {
  return `Decide whether this NEW TED comment requests a specific website revision. The comment tags @TED Revision Agent, so it is addressed to the tool, but a tag alone is not a request. The earlier task and run are reference only. A failed earlier run may still be followed by a request to repair what it missed. Do not treat earlier requests or results as a new request. If the new comment only thanks, asks for status, or discusses work, ignore it. If it requests a change but the target is ambiguous, ask one precise question. If the new comment answers the unresolved question below, set clarifies=true; otherwise false. Return ONLY JSON: {"action":"run|ignore|question","question":"","clarifies":false}.\nNEW COMMENT:\n${comment}\nEARLIER UNRESOLVED FOLLOW-UP (only if the new comment answers its clarification):\n${unresolved || "(none)"}\nREFERENCE ONLY:\n${context}`;
}

function parseDecision(raw) {
  const s = String(raw || "").replace(/^\s*```(?:json)?/i, "").replace(/```\s*$/, "").trim();
  const m = s.match(/\{[\s\S]*\}/);
  const d = m && JSON.parse(m[0]);
  if (!d || !["run", "ignore", "question"].includes(d.action)) throw new Error("invalid follow-up decision");
  if (d.action === "question" && !String(d.question || "").trim()) throw new Error("follow-up question is empty");
  return { action: d.action, question: String(d.question || "").trim().slice(0, 500), clarifies: d.clarifies === true };
}

module.exports = { hasAgentTag, withoutAgentTag, isTestClient, clientList, clientAllowed, selectComment, previousRun, priorContext, decisionPrompt, parseDecision };
