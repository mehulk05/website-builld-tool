// The note a TED task gets when its run was cut off by a restart of the tool (a
// deploy) and nothing will finish it. Without one, the task just never hears
// back: SmileCraft's pre-release (2026-10-23) started 19 s before a deploy and
// sat at "Running 0%" for half an hour, and TED showed nothing at all.
//
// Only runs that TED started and that TED can start again get one, each with
// the move that starts it again. Test runs (dryRun) get none.
// Pure: no network, no disk.
"use strict";

const esc = (s) => String(s || "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

const AGAIN = {
  "perform-pr": { task: (P) => P.tedTaskId, what: "Pre-release checks",
    how: "move \"Obtain beta site release approval\" out of Completed and back to Completed" },
  "onboarding-qa": { task: (P) => P.tedTaskId, what: "Onboarding QA",
    how: "move this task to Not Started, then to In Progress again" },
  "pre-release-videos": { task: (P) => P.tedSubtaskId, what: "The phone-view videos",
    how: "move this sub-task out of Completed and back to Completed" },
};

/**
 * cutOffNote(job, at?) -> { taskId, html, key } | null
 * `at`: when the run was found cut off (defaults to now), shown in UTC.
 */
function cutOffNote(job, at = new Date()) {
  const rule = job && AGAIN[job.type];
  const P = (job && job.payload) || {};
  if (!rule || P.dryRun) return null;
  const taskId = String(rule.task(P) || "").trim();
  if (!/^\d+$/.test(taskId)) return null;
  const when = new Date(at).toISOString().slice(0, 16).replace("T", " ");
  const html = `<p><strong>${esc(rule.what)} did not finish:</strong> the build tool restarted (a new version was put live) while it was running, so it stopped part-way. Nothing more will happen on this run.</p>`
    + `<p>To run it again, ${esc(rule.how)}.</p>`
    + `<p>Run ${esc(job.draftId)}, found stopped ${when} UTC. [automated: Growth99 Studio]</p>`;
  return { taskId, html, key: `cut-off:${job.draftId}` };
}

module.exports = { cutOffNote };
