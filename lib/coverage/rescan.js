// TED step 10 "mark done → rescan": TED tells us a client's pages are finished,
// so the page coverage list is rebuilt from the live and beta sites as they are now.
//
// Whatever restyle is still queued or running for that client is stopped first:
// it was started against the old page list, and shipping it after TED called the
// step done would overwrite the pages TED just signed off.
//
// Everything that touches the server (TED, the history database, the job queue)
// comes in as deps, so the rules here are tested without a server.

const RESTYLE_TYPES = new Set(["restyle", "restyle-ship"]);
const ACTIVE = new Set(["queued", "running"]);

/**
 * The shared-secret check every TED webhook makes. Unset refuses everyone (401, as the
 * other webhooks do): no secret means no caller is configured to authenticate yet.
 * @returns {null | {code: number, body: object}} null when the caller may go on
 */
function checkSecret(headers, secret) {
  if (!secret) return { code: 401, body: { error: "webhook not configured on this deployment (set TED_RESCAN_WEBHOOK_SECRET or WEBHOOK_SECRET)" } };
  const h = headers || {};
  const sent = String(h["x-webhook-secret"] || h["x-ted-webhook-secret"]
    || String(h["authorization"] || "").replace(/^Bearer\s+/i, "")).trim();
  return sent === secret ? null : { code: 401, body: { error: "bad webhook secret" } };
}

const withScheme = (x) => { const s = String(x || "").trim(); return !s ? "" : /^https?:\/\//i.test(s) ? s : "https://" + s; };

/** A restyle or restyle-ship job of this client that has not finished yet. */
function isClientRestyle(job, { tedId, key, clientKey, tedClientIdOf }) {
  if (!job || !RESTYLE_TYPES.has(job.type) || !ACTIVE.has(job.status)) return false;
  const P = job.payload || {};
  if (tedClientIdOf(job) === tedId) return true;
  return !!key && (String(P.clientKey || "") === key || clientKey(job.liveUrl || "") === key);
}

/**
 * Cancel the client's restyles and start a coverage scan.
 * deps: getClientInfo(tedId), betaUrlOfTed(tedId), clientKey(url), tedClientIdOf(job),
 *       listJobs() -> job[], cancelJob(id) -> {code, body}, startScan({liveUrl, betaUrl, business}) -> {id, running}
 * @returns {Promise<{code: number, body: object}>}
 */
async function rescan(body, deps) {
  const tedId = Number(body && body.tedClientId);
  if (!Number.isInteger(tedId) || tedId <= 0) return { code: 400, body: { error: "tedClientId (the TED client id) is required" } };
  const info = await deps.getClientInfo(tedId);
  const liveUrl = withScheme(info && info.liveSiteUrl);
  const betaUrl = withScheme((info && info.betaSiteUrl) || await deps.betaUrlOfTed(tedId));
  if (!betaUrl) return { code: 404, body: { error: `no beta site URL for TED client ${tedId} — set it on the client in TED`, tedClientId: tedId } };
  // The scan compares the live site with the beta one; without the live site it has nothing to read.
  if (!liveUrl) return { code: 404, body: { error: `no live site URL for TED client ${tedId} — set it on the client in TED`, tedClientId: tedId, betaUrl } };
  const key = deps.clientKey(betaUrl);

  // Stopped before the scan starts, so the scan reads the beta site without a ship landing mid-read.
  const cancelledJobs = [];
  for (const job of deps.listJobs()) {
    if (!isClientRestyle(job, { tedId, key, clientKey: deps.clientKey, tedClientIdOf: deps.tedClientIdOf })) continue;
    const r = await deps.cancelJob(job.draftId);
    if (r && r.code === 200) cancelledJobs.push(job.draftId);
  }

  const started = await deps.startScan({ liveUrl, betaUrl, business: (info && (info.businessName || info.name)) || "" });
  if (started.running) return { code: 409, body: { error: "a scan is already running for this client", scanId: started.running, cancelledJobs } };
  if (!started.id) return { code: 503, body: { error: "could not record the scan — the history database did not answer", cancelledJobs } };
  return { code: 202, body: { scanId: started.id, cancelledJobs, betaUrl, liveUrl } };
}

/** The status TED polls after a rescan. deps: readScan(id) -> site_scans row or null. */
async function scanStatus(id, deps) {
  const row = await deps.readScan(id);
  if (!row) return { code: 404, body: { error: "no such scan", scanId: String(id) } };
  return { code: 200, body: { scanId: row.id, status: row.status, totals: row.totals || null, error: row.error || null,
    startedAt: row.created_at || null, finishedAt: row.finished_at || null } };
}

module.exports = { checkSecret, rescan, scanStatus, isClientRestyle };
