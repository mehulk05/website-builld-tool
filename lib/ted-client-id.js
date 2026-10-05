// The TED client a job belongs to, from whatever the job carries.
//
// The Clients screen used to group jobs by the repository they ran in, so one shared repository
// (prodteam.gogroth.com: 77 jobs of 20 businesses, 2026-10-05) read as one client, and a client
// whose repository changed read as two. A TED client is the identity; its repository is a detail.
//
// Where the id lives: a build stores it on the payload (resolveBuildTarget), a paused build on
// job.paused, and jobs started from TED (edit, perform-pr) only inside siteId "ted-<id>".

/** The TED client id as a positive integer, or null. */
function tedClientIdOf(job) {
  if (!job) return null;
  const P = job.payload || {};
  const raw = P.tedClientId || job.tedClientId || (job.paused && job.paused.tedClientId) || null;
  const fromSite = /^ted-(\d+)$/.exec(String(P.siteId || job.siteId || ""));
  const n = Number(raw || (fromSite && fromSite[1]) || 0);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** The Clients screen key for a TED client. */
const tedKey = (id) => `ted:${id}`;

/** The TED client id in a Clients screen key, or null. */
function tedIdOfKey(key) {
  const m = /^ted:(\d+)$/.exec(String(key || ""));
  return m ? Number(m[1]) : null;
}

module.exports = { tedClientIdOf, tedKey, tedIdOfKey };
