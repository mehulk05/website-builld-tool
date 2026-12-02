"use strict";
// Build times for TED's Website tab, from page_builds (runs the build tool did) and the page_designs rows of pages
// built outside TED. Pure: the SQL lives in index.js.

const iso = (t) => (t ? new Date(t).toISOString() : null);
const secsOf = (r) => (r.started_at && r.finished_at ? Math.max(0, Math.round((new Date(r.finished_at) - new Date(r.started_at)) / 1000)) : null);

/**
 * @param builds  page_builds rows, any order
 * @param outside page_designs rows with source_job_id "outside-ted": {slug, shipped_at, outside_built_at}
 * @returns {{pages: Object<string, object>, summary: object}}
 *   pages[slug] = {source: "ted", builtAt, secs, kind, runId, prUrl, by, runPages, history: [...]} — latest first
 *              or {source: "outside", builtAt (when changed, may be null), syncedAt}
 *   summary = {totalSecs (each run once), runs, tedPages, outsidePages, firstAt, lastAt}
 */
function summarizeBuilds(builds = [], outside = []) {
  const bySlug = {};
  const sorted = [...builds].sort((a, b) => new Date(b.finished_at) - new Date(a.finished_at));
  for (const r of sorted) {
    const h = { builtAt: iso(r.finished_at), startedAt: iso(r.started_at), secs: secsOf(r), kind: r.kind || "", runId: r.source_job_id,
      prUrl: r.pr_url || "", by: r.started_by || "", runPages: Number(r.run_pages) || 1,
      // A page's own writing time inside a batch (null for runs before it was recorded, and for one-page runs it equals secs).
      pageSecs: r.page_secs == null ? null : Number(r.page_secs) };
    if (!bySlug[r.slug]) bySlug[r.slug] = { source: "ted", ...h, history: [] };
    bySlug[r.slug].history.push(h);
  }
  // A page built outside TED after its last TED build is "outside" now; page_designs says which one is current.
  for (const r of outside) bySlug[r.slug] = { source: "outside", builtAt: iso(r.outside_built_at), syncedAt: iso(r.shipped_at),
    history: (bySlug[r.slug] && bySlug[r.slug].history) || [] };
  // The site total counts each run once (a batch of 7 took its time once, not 7 times).
  const runs = new Map();
  for (const r of builds) { const s = secsOf(r); if (s != null && !runs.has(r.source_job_id)) runs.set(r.source_job_id, s); }
  const dates = [...builds.map((r) => r.finished_at), ...outside.map((r) => r.outside_built_at || r.shipped_at)].filter(Boolean).map((t) => new Date(t).getTime());
  const vals = Object.values(bySlug);
  return { pages: bySlug, summary: {
    totalSecs: [...runs.values()].reduce((a, b) => a + b, 0), runs: runs.size,
    tedPages: vals.filter((v) => v.source === "ted").length, outsidePages: vals.filter((v) => v.source === "outside").length,
    firstAt: dates.length ? new Date(Math.min(...dates)).toISOString() : null, lastAt: dates.length ? new Date(Math.max(...dates)).toISOString() : null } };
}

module.exports = { summarizeBuilds };
