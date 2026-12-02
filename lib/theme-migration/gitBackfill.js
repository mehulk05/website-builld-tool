"use strict";
// Backfill page_builds for pages the build tool shipped before page_builds existed (onboarding builds, service
// pages, restyles, early batch runs). Git history says which pages each merged PR built; job_runs says when that
// run started and finished. Pure: the GitHub and SQL calls live in scripts/backfill-page-builds.js.

/**
 * The pages a build-tool PR built, from its title, e.g.
 *   "GitOps: AIVI Aesthetics generated pages (home, about, botox-dysport) (#1)"
 *   "GitOps: Aivi Aesthetics generated pages (botox-dysport, contact) - kept revised: about (#5)"
 *   "GitOps: Aivi Aesthetics batch service pages (medical-grade-skincare, regenerative-aesthetics) (#31)"
 * "kept revised" pages were not rebuilt, so they are left out. Anything else (admin syncs, fleet syncs) → null.
 * @returns {string[]|null}
 */
function pagesOfTitle(title) {
  const m = /^GitOps: .*?\bpages \(([^)]+)\)/.exec(String(title || "").trim());
  if (!m) return null;
  // Every item must be a slug: "(5, from x template)" only counts the pages, so it names none.
  const slugs = m[1].split(",").map((s) => s.trim().toLowerCase());
  return slugs.every((s) => /^[a-z0-9-]*[a-z][a-z0-9-]*$/.test(s)) ? [...new Set(slugs)] : null;
}

/** PR number from a GitHub PR url (…/pull/12) → 12, else null. */
const prNumber = (url) => { const m = /\/pull\/(\d+)\b/.exec(String(url || "")); return m ? Number(m[1]) : null; };

/**
 * page_builds rows to insert for one client.
 * @param clientKey
 * @param prs    merged PRs: {number, title, message (first line of the merge commit), merged_at, html_url}
 * @param jobs   job_runs rows for this repo: {draft_id, type, pr_url, started_at, finished_at}
 * @param have   Set of "slug|source_job_id" already in page_builds (skipped, so a re-run adds nothing)
 * @returns {object[]} rows {client_key, slug, source_job_id, kind, started_at, finished_at, pr_url, started_by, run_pages}
 */
function planBackfill(clientKey, prs = [], jobs = [], have = new Set()) {
  const jobOf = new Map();
  for (const j of jobs) { const n = prNumber(j.pr_url); if (n != null && !jobOf.has(n)) jobOf.set(n, j); }
  // A PR undone by a later "Revert … #N" PR built nothing that stayed.
  const reverted = new Set(prs.filter((p) => p.merged_at && /^revert\b/i.test(p.title || "")).map((p) => { const m = /#(\d+)/.exec(p.title); return m && Number(m[1]); }));
  const rows = [];
  for (const pr of prs) {
    if (!pr.merged_at || reverted.has(pr.number)) continue;
    // The merge commit lists the pages; the PR title often only counts them.
    const slugs = pagesOfTitle(pr.message) || pagesOfTitle(pr.title);
    if (!slugs) continue;
    const job = jobOf.get(pr.number);
    // No job record (built before job_runs kept it): the merge date, no start, so no time is claimed.
    const runId = job ? job.draft_id : `git-pr-${pr.number}`;
    for (const slug of slugs) {
      if (have.has(`${slug}|${runId}`)) continue;
      rows.push({ client_key: clientKey, slug, source_job_id: runId, kind: job ? job.type : "git-history",
        started_at: job ? job.started_at : null, finished_at: job ? job.finished_at || pr.merged_at : pr.merged_at,
        pr_url: pr.html_url || (job && job.pr_url) || "", started_by: "backfill: git history", run_pages: slugs.length });
    }
  }
  return rows;
}

/**
 * Pages now marked "built outside TED" whose latest build the backfill found: they were built by the build tool,
 * so their page_designs row should point at that run. Only rows still "outside-ted" are touched.
 * @param outside  page_designs rows {slug} with source_job_id "outside-ted"
 * @param rows     planBackfill output plus existing page_builds rows ({slug, source_job_id, finished_at})
 * @returns {{slug, source_job_id}[]}
 */
function outsideToTed(outside = [], rows = []) {
  const latest = {};
  for (const r of rows) if (!latest[r.slug] || new Date(r.finished_at) > new Date(latest[r.slug].finished_at)) latest[r.slug] = r;
  return outside.filter((o) => latest[o.slug]).map((o) => ({ slug: o.slug, source_job_id: latest[o.slug].source_job_id }));
}

module.exports = { pagesOfTitle, prNumber, planBackfill, outsideToTed };
