// Whether a job cut off by a deploy starts again on the new task (server.js retryInterruptedBuild).
//
// Client builds and service-page runs: both start from their own payload, as the Retry button does (a
// services run restores the core pages from the history database when the deploy wiped the disk). Test runs are not
// retried, and no build is retried twice — one that keeps dying is a bug for a person to look at.
//
// Onboarding QA (2026-11-05) carries on where it stopped: the checks the cut run already posted
// to TED are kept (`resume`), and only the rest run again. It may be cut twice (a deploy and a
// restart on the same day), because every retry starts past what is already done.

const RESTART_RETRY_LIMIT = 1;
const QA_RESTART_RETRY_LIMIT = 2;
const RETRIED_TYPES = new Set(["build", "services", "onboarding-qa"]);

// What an Onboarding QA run had finished: the checks whose report reached their TED
// sub-task, and the phone videos once attached.
function qaResume(job) {
  const qa = job.qa || {};
  const done = Object.keys(qa).filter((k) => k !== "intake" && k !== "pagePlan" && k !== "videos" && qa[k] && qa[k].posted);
  if (qa.videos && !qa.videos.error && Number(qa.videos.attached) > 0) done.push("videos");
  const keep = {};
  for (const k of done) if (qa[k]) keep[k] = qa[k];
  return { done, qa: keep, qaSubtasks: { ...(job.qaSubtasks || {}) } };
}

/** The payload to enqueue again, or null to leave the job interrupted. */
function retryPayload(job, { testRun = false, enabled = true } = {}) {
  if (!enabled || testRun || !job || !RETRIED_TYPES.has(job.type) || !job.payload) return null;
  const tries = Number(job.payload.restartRetries || 0);
  if (job.type === "onboarding-qa") {
    if (job.payload.dryRun || tries >= QA_RESTART_RETRY_LIMIT) return null;
    return { ...job.payload, jobId: `onboarding-qa-${Date.now()}`, restartRetries: tries + 1, resume: qaResume(job), resumedFrom: job.draftId };
  }
  if (tries >= RESTART_RETRY_LIMIT) return null;
  return { ...job.payload, restartRetries: tries + 1 };
}

module.exports = { RESTART_RETRY_LIMIT, QA_RESTART_RETRY_LIMIT, retryPayload, qaResume };
