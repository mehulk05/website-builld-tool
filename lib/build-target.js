// Which repository and beta site a beta-site build goes to — or why it has to wait.
//
// A build used to fall back to this deployment's own repository (WP_REPO, the prod team
// site) whenever the onboarding webhook carried no repo and TED had none either. Clients
// submit the onboarding form before anyone has created their repo and beta site, so that
// fallback fired for real clients: their sites were built into prodteam.gogroth.com.
//
// Now a build needs BOTH values, from the request or from TED, and otherwise it pauses
// until TED has them. The prod team repo is only ever used when a request names it.
//
// Pure: the caller asks TED and probes the repository; this only decides.

/**
 * @param {object} d
 * @param {{repo?: string, betaUrl?: string}} [d.given]  what the request itself carried
 * @param {{githubRepo?: string, betaSiteUrl?: string}|null} [d.ted]  what TED holds for the client
 * @param {boolean} [d.tedRepoUsable]  TED's repository has a site on its deploy branch
 * @returns {{repo: string, betaUrl: string, missing: string[]}}
 */
function decideBuildTarget({ given = {}, ted = null, tedRepoUsable = false } = {}) {
  const givenRepo = String(given.repo || "").trim();
  const givenUrl = String(given.betaUrl || "").trim();
  const tedRepo = ted ? String(ted.githubRepo || "").trim() : "";
  const tedUrl = ted ? String(ted.betaSiteUrl || "").trim() : "";
  // TED's repository wins when it resolves (it is the record people keep up to date), then
  // the request's own. A repository TED names that does not resolve yet — a brand-new, empty
  // client repo — is still that client's own, so it beats having none.
  const repo = (tedRepo && tedRepoUsable) ? tedRepo : (givenRepo || tedRepo);
  const betaUrl = tedUrl || givenUrl;
  const missing = [];
  if (!repo) missing.push("repo");
  if (!betaUrl) missing.push("betaUrl");
  return { repo, betaUrl, missing };
}

/** "GitHub repo and beta site URL" — the words the pause message and TED's alert use. */
function missingText(missing) {
  const names = { repo: "GitHub repo", betaUrl: "beta site URL" };
  const words = (missing || []).map((m) => names[m] || m);
  return words.length > 1 ? words.slice(0, -1).join(", ") + " and " + words[words.length - 1] : (words[0] || "");
}

module.exports = { decideBuildTarget, missingText };
