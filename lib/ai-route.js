"use strict";
// Which AI provider an edit run starts on, and what to say when one hands over to another.
//
// Edit runs used to pin themselves to "gemini", and aiCall treats "gemini" by name as "skip Claude".
// So every Content Agent, email and TED edit ran on metered Gemini keys and failed outright when
// they hit their quota (edit-cagent-36 on 2026-10-07: three models × every key → 429), with the
// Claude subscription sitting unused. The order is now:
//   - a model someone picked in the edit chat (an Ollama model, or "claude"), as before;
//   - a TED checklist run: TED_EDIT_MODEL ("claude" by default, or an Ollama model);
//   - Gemini first only when the run has screenshots and nothing above chose;
//   - otherwise nothing pinned, so aiCall goes Claude first, Gemini as the safety net.
// Whatever starts, a failure falls through to the other (see aiCall).

/**
 * @param {object} payload      the edit job's payload (aiModel, refImages)
 * @param {object} o
 * @param {(m: string) => boolean} o.isOllama
 * @param {string} [o.tedEditModel]   TED_EDIT_MODEL, used for a TED checklist run when it is an Ollama model or "claude"
 * @param {boolean} [o.tedChecklistRun]
 * @returns {string} "" (Claude first), "claude" (Claude pinned), "gemini" (Gemini first), or an Ollama model id
 */
function editModelFor(payload, o) {
  const P = payload || {};
  if (o.isOllama(P.aiModel) || P.aiModel === "claude") return P.aiModel;
  // Pinned rather than "" so screenshots do not send it to Gemini: Claude is sent them as image blocks.
  if (o.tedChecklistRun && o.tedEditModel === "claude") return "claude";
  if (o.tedChecklistRun && o.tedEditModel && o.isOllama(o.tedEditModel)) return o.tedEditModel;
  if (Array.isArray(P.refImages) && P.refImages.length) return "gemini";
  return "";
}

/** The line a job records when its first provider failed and another finished the work. */
function fallbackNote(from, why, to) {
  return `${from} failed (${String(why || "").slice(0, 120)}) — completed on ${to || "Gemini"}`;
}

module.exports = { editModelFor, fallbackNote };
