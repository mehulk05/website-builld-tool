// Whether a job cut off by a deploy starts again on the new task (server.js retryInterruptedBuild).
//
// Only client builds: they start from their own payload, as the Retry button does. A services job
// reads the core pages from the old container's disk, which the deploy wiped. Test runs are not
// retried, and no build is retried twice — one that keeps dying is a bug for a person to look at.

const RESTART_RETRY_LIMIT = 1;

/** The payload to enqueue again, or null to leave the job interrupted. */
function retryPayload(job, { testRun = false, enabled = true } = {}) {
  if (!enabled || testRun || !job || job.type !== "build" || !job.payload) return null;
  const tries = Number(job.payload.restartRetries || 0);
  if (tries >= RESTART_RETRY_LIMIT) return null;
  return { ...job.payload, restartRetries: tries + 1 };
}

module.exports = { RESTART_RETRY_LIMIT, retryPayload };
