"use strict";
// Run Automation page (/revision-tracker): which TED task, and which comment if
// any, a pasted link points at.
//
// Both TED UIs: https://ted.growth99.com/dashboard/tasks/86896?tab=details&comment=26746
// and https://ted.growth99.com/v2/dashboard/tasks/86896. A bare id ("86896") is
// a task. The comment id is never taken as the task id: the old "last number in
// the text" guess read the link above as task 26746.

function parseTedRunLink(input) {
  const raw = String(input || "").trim().replace(/&amp;/g, "&");
  if (!raw) return { error: "Paste a TED task link or a task id." };
  if (/^\d{3,}$/.test(raw)) return { taskId: raw, commentId: null };
  const task = raw.match(/\/tasks\/(\d+)/i);
  if (!task) {
    if (/\/tasks\/sub_/i.test(raw)) return { error: "That link is a checklist row, not a task. Link the task itself." };
    return { error: "That is not a TED task link. It should look like https://ted.growth99.com/dashboard/tasks/12345" };
  }
  const comment = raw.match(/[?&#]comment(?:Id)?=(\d+)/i);
  return { taskId: task[1], commentId: comment ? comment[1] : null };
}

module.exports = { parseTedRunLink };
