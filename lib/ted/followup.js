"use strict";

const { parseTedHtml } = require("./intake");

const isHuman = (c, mark) => c && !c.aiGenerated && !String(c.text || "").includes(mark);

function isTestClient(task, parent, clientId) {
  return String((parent || {}).clientId || "") === String(clientId)
    && (!(task || {}).clientId || String(task.clientId) === String(clientId));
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

function priorContext(task, run, comments, comment) {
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
  return `Decide whether this NEW TED comment requests a specific website revision. No @AI Agent tag is required. The earlier task and run are reference only. A failed earlier run may still be followed by a request to repair what it missed. Do not treat earlier requests or results as a new request. If the new comment only thanks, asks for status, or discusses work, ignore it. If it requests a change but the target is ambiguous, ask one precise question. If the new comment answers the unresolved question below, set clarifies=true; otherwise false. Return ONLY JSON: {"action":"run|ignore|question","question":"","clarifies":false}.\nNEW COMMENT:\n${comment}\nEARLIER UNRESOLVED FOLLOW-UP (only if the new comment answers its clarification):\n${unresolved || "(none)"}\nREFERENCE ONLY:\n${context}`;
}

function parseDecision(raw) {
  const s = String(raw || "").replace(/^\s*```(?:json)?/i, "").replace(/```\s*$/, "").trim();
  const m = s.match(/\{[\s\S]*\}/);
  const d = m && JSON.parse(m[0]);
  if (!d || !["run", "ignore", "question"].includes(d.action)) throw new Error("invalid follow-up decision");
  if (d.action === "question" && !String(d.question || "").trim()) throw new Error("follow-up question is empty");
  return { action: d.action, question: String(d.question || "").trim().slice(0, 500), clarifies: d.clarifies === true };
}

module.exports = { isTestClient, selectComment, previousRun, priorContext, decisionPrompt, parseDecision };
