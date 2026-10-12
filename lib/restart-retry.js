// Whether a job cut off by a deploy starts again on the new task (server.js retryInterruptedBuild).
//
// Client builds and service-page runs: both start from their own payload, as the Retry button does (a
// services run restores the core pages from the history database when the deploy wiped the disk). Test runs are not
// retried, and no build is retried twice — one that keeps dying is a bug for a person to look at.

const RESTART_RETRY_LIMIT = 1;
const RETRIED_TYPES = new Set(["build", "services"]);

/** The payload to enqueue again, or null to leave the job interrupted. */
function retryPayload(job, { testRun = false, enabled = true } = {}) {
  if (!enabled || testRun || !job || !RETRIED_TYPES.has(job.type) || !job.payload) return null;
  const tries = Number(job.payload.restartRetries || 0);
  if (tries >= RESTART_RETRY_LIMIT) return null;
  return { ...job.payload, restartRetries: tries + 1 };
}

module.exports = { RESTART_RETRY_LIMIT, retryPayload };
