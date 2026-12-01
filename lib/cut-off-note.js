// The note a TED task gets when its run was cut off by a restart of the tool (a
// deploy, or the server restarting on its own) and nothing will finish it. Without one, the task just never hears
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
    // On the pre-release task (user, 2026-11-30) the task itself is not what starts QA.
    how: (P) => (P.afterPreRelease ? "move a QA subtask to In Progress to run that check again, or mark this task Completed to run pre-release and QA again" : "move a QA subtask to In Progress to run that check again") },
  "pre-release-videos": { task: (P) => P.tedSubtaskId, what: "The phone-view videos",
    how: "move this sub-task out of Completed and back to Completed" },
};

// A build is put live within minutes of being built. A run that started well after the
// running server's own build was made ran on that same version: no new version went live,
// the server restarted on its own. TED 22823 (2026-11-04) was told "a new version was put
// live" when build 275 had been live since the day before - the 3 GB server ran out of memory.
const DEPLOY_WINDOW_MS = 30 * 60000;
/**
 * restartCause(job, builtAt) -> "deploy" | "restart" | "unknown"
 * `builtAt`: when the server that found the run stopped was built (BUILD_INFO.builtAt).
 */
function restartCause(job, builtAt) {
  const started = Date.parse((job && job.startedAt) || "");
  const built = Date.parse(builtAt || "");
  if (!Number.isFinite(started) || !Number.isFinite(built)) return "unknown";
  if (built > started) return "deploy";
  if (started - built > DEPLOY_WINDOW_MS) return "restart";
  return "unknown";
}
const WHY = {
  deploy: "the build tool restarted (a new version was put live)",
  // Aivi Aesthetics svc-661 (2026-11-20): no deploy and no memory error - ECS replaced the task
  // because it stopped answering its health check while busy. The sweep cannot tell those two apart.
  restart: "the build tool's server was replaced while it was running (no new version was put live: it stopped answering its health check while busy, or ran out of memory)",
  unknown: "the build tool restarted",
};

/**
 * cutOffNote(job, at?, { builtAt }?) -> { taskId, html, key, cause } | null
 * `at`: when the run was found cut off (defaults to now), shown in UTC.
 */
function cutOffNote(job, at = new Date(), { builtAt } = {}) {
  const rule = job && AGAIN[job.type];
  const P = (job && job.payload) || {};
  if (!rule || P.dryRun) return null;
  const taskId = String(rule.task(P) || "").trim();
  if (!/^\d+$/.test(taskId)) return null;
  const when = new Date(at).toISOString().slice(0, 16).replace("T", " ");
  const cause = restartCause(job, builtAt);
  const html = `<p><strong>${esc(rule.what)} did not finish:</strong> ${WHY[cause]} while it was running, so it stopped part-way. Nothing more will happen on this run.</p>`
    + `<p>To run it again, ${esc(typeof rule.how === "function" ? rule.how(P) : rule.how)}.</p>`
    + `<p>Run ${esc(job.draftId)}, found stopped ${when} UTC.</p>`;
  return { taskId, html, key: `cut-off:${job.draftId}`, cause };
}

/**
 * cutOffError(job, builtAt, retriedAs?) -> the run's error text, as the build tool and TED show it.
 * Says what actually happened, and whether anyone has to do anything: a run that was started
 * again on its own says so and names the new run, instead of "start it again".
 */
function cutOffError(job, builtAt, retriedAs) {
  const why = {
    deploy: "a new version of the build tool went live while it was running",
    restart: WHY.restart,
    unknown: "the build tool restarted while it was running",
  }[restartCause(job, builtAt)];
  const next = retriedAs ? `It started again on its own as run ${retriedAs}; nothing to do.` : "Start it again.";
  return `Stopped part-way: ${why}. ${next}`;
}

module.exports = { cutOffNote, cutOffError, restartCause };
