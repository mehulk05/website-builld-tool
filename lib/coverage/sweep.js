// The page-scan sweep: clients with a beta site and no finished scan get one, a couple per pass.
// Elevate (TED 2326) was built before scans existed (first scan 2026-10-01) and was never scanned;
// the after-build scan only covers builds that finish from now on. A client whose scan cannot start
// gets a "Not started: <why>" row, which TED and the scan page show, and is tried again a day later.

/**
 * @param {object} d
 * @param {(limit:number, hours:number) => Promise<{clientKey:string, tedClientId:number}[]>} d.due
 * @param {(tedClientId:number) => Promise<object|null>} d.clientInfo  TED /api/clients/{id}/info (liveSiteUrl incl. HubSpot)
 * @param {(o:object) => Promise<any>} d.notStarted                     HISTORY_DB.recordScanNotStarted
 * @param {(o:object) => Promise<any>} d.scan                           startCoverageScan
 * @param {number} [d.perPass]
 * @returns {Promise<{clientKey:string, outcome:'scanned'|'not-started', reason?:string}[]>}
 */
async function sweepOnce(d) {
  const out = [];
  for (const c of await d.due(d.perPass || 2, 24)) {
    let info = null;
    try { info = await d.clientInfo(c.tedClientId); } catch (e) { info = null; }
    const beta = (info && info.betaSiteUrl) || "";
    const raw = String((info && info.liveSiteUrl) || "").trim();
    const liveUrl = raw && (/^https?:\/\//i.test(raw) ? raw : "https://" + raw);
    const reason = !info ? `TED did not answer for client ${c.tedClientId}`
      : !liveUrl ? "no live site for this client in TED (website field) or on its HubSpot company — add it in TED, then scan"
        : null;
    if (reason) {
      await d.notStarted({ clientKey: c.clientKey, betaUrl: beta || null, reason });
      out.push({ clientKey: c.clientKey, outcome: "not-started", reason });
    } else {
      await d.scan({ liveUrl, betaUrl: beta || `https://${c.clientKey}/`, repo: info.githubRepo || null, business: info.name || "" });
      out.push({ clientKey: c.clientKey, outcome: "scanned" });
    }
  }
  return out;
}

module.exports = { sweepOnce };
