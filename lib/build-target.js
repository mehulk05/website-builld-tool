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

// TED almost never holds the beta URL (2026-10-05: 780 clients with a repo, 7 with a beta URL), and
// the beta site is always <repo name>.gogroth.com: G99agency/sweetgrassandsoul.ca →
// sweetgrassandsoul.gogroth.com, G99agency/elevatefunctionalmedicine → elevatefunctionalmedicine…
// So the repo names the URL; the caller checks that site is live before it counts (derivedBetaUrl).
function betaUrlFromRepo(repo) {
  const name = String(repo || "").trim().replace(/^https?:\/\/(www\.)?github\.com\//i, "").replace(/\.git$|\/+$/g, "").split("/").pop() || "";
  const label = name.toLowerCase().split(".")[0].replace(/[^a-z0-9-]/g, "");
  return label ? `https://${label}.gogroth.com/` : "";
}

/**
 * @param {object} d
 * @param {{repo?: string, betaUrl?: string}} [d.given]  what the request itself carried
 * @param {{githubRepo?: string, betaSiteUrl?: string}|null} [d.ted]  what TED holds for the client
 * @param {boolean} [d.tedRepoUsable]  TED's repository has a site on its deploy branch
 * @param {string} [d.derivedBetaUrl]  betaUrlFromRepo(repo), only when the caller found it live
 * @returns {{repo: string, betaUrl: string, betaUrlFrom: string, missing: string[]}}
 */
function decideBuildTarget({ given = {}, ted = null, tedRepoUsable = false, derivedBetaUrl = "" } = {}) {
  const givenRepo = String(given.repo || "").trim();
  const givenUrl = String(given.betaUrl || "").trim();
  const tedRepo = ted ? String(ted.githubRepo || "").trim() : "";
  const tedUrl = ted ? String(ted.betaSiteUrl || "").trim() : "";
  // TED's repository wins when it resolves (it is the record people keep up to date), then
  // the request's own. A repository TED names that does not resolve yet — a brand-new, empty
  // client repo — is still that client's own, so it beats having none.
  const repo = (tedRepo && tedRepoUsable) ? tedRepo : (givenRepo || tedRepo);
  // A URL someone wrote down beats one worked out from the repo name.
  const derived = repo && derivedBetaUrl && derivedBetaUrl === betaUrlFromRepo(repo) ? derivedBetaUrl : "";
  const betaUrl = tedUrl || givenUrl || derived;
  const betaUrlFrom = tedUrl ? "ted" : givenUrl ? "request" : derived ? "repo" : "";
  const missing = [];
  if (!repo) missing.push("repo");
  if (!betaUrl) missing.push("betaUrl");
  return { repo, betaUrl, betaUrlFrom, missing };
}

/** "GitHub repo and beta site URL" — the words the pause message and TED's alert use. */
function missingText(missing) {
  const names = { repo: "GitHub repo", betaUrl: "beta site URL" };
  const words = (missing || []).map((m) => names[m] || m);
  return words.length > 1 ? words.slice(0, -1).join(", ") + " and " + words[words.length - 1] : (words[0] || "");
}

module.exports = { decideBuildTarget, missingText, betaUrlFromRepo };
