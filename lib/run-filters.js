"use strict";
// Server-side filters for the run lists (Activity and the client screen). Both lists are paged, and
// a filter applied in the browser could only ever find runs already loaded — with ninety-nine runs on
// one client and more every day, that is most of them. So the category, status, search and revision
// channel are turned into a database filter here, and the same rules are applied to runs still in
// memory (not yet stored) so the two halves of a page agree.

const CATEGORY_IDS = ["beta", "service-pages", "content", "revision", "redesign", "pre-release", "onboarding-qa", "other"];

/** Category id -> the filter the database understands ({ category, types } or { category: "other", knownTypes }). */
function categoryFilter(cat, CATEGORY_OF) {
  if (!cat || cat === "all" || cat === "attention") return {};
  const known = Object.keys(CATEGORY_OF);
  if (cat === "other") return { category: "other", knownTypes: known };
  const types = known.filter((t) => CATEGORY_OF[t] === cat);
  return types.length || cat === "content" ? { category: cat, types } : { category: cat, types: ["__none__"] };
}

/** Query string -> filters. Unknown values are ignored rather than matching nothing. */
function parseRunFilters(sp, CATEGORY_OF) {
  const cat = String(sp.get("cat") || "");
  const status = ["done", "failed", "running", "cancelled"].includes(sp.get("status")) ? sp.get("status") : "";
  const f = { ...(CATEGORY_IDS.includes(cat) ? categoryFilter(cat, CATEGORY_OF) : {}), status, q: String(sp.get("q") || "").trim().slice(0, 120) };
  if (cat === "attention") f.attention = true;
  const src = String(sp.get("src") || "");
  if (src && src !== "all" && cat === "revision") f.channel = src;
  return f;
}

const isFiltered = (f) => !!(f && (f.category || f.status || f.q || f.attention || f.channel));

/** The same filter, applied to a run still in memory (slimmed: it carries category and revisionSource). */
function matchesRun(j, f) {
  if (!j) return false;
  if (f.category && j.category !== f.category) return false;
  if (f.status === "done" && j.status !== "done") return false;
  if (f.status === "failed" && j.status !== "error") return false;
  if (f.status === "running" && !["running", "queued"].includes(j.status)) return false;
  if (f.status === "cancelled" && j.status !== "cancelled") return false;
  if (f.attention && !(j.status === "error" || j.awaitingApproval)) return false;
  if (f.channel && j.revisionSource !== f.channel) return false;
  if (f.q) {
    const P = j.payload || {};
    const hay = [j.businessName, j.editSummary, j.draftId, j.type, P.prompt, j.repo].filter(Boolean).join(" ").toLowerCase();
    if (!f.q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w))) return false;
  }
  return true;
}

/**
 * Facet rows (jobRunFacets) -> what the tabs and summary cards show: runs per category, how many
 * need someone, failures and completions in the last day / week, and runs per revision channel.
 */
function summarizeFacets(rows, categoryOf) {
  const cat = Object.fromEntries(CATEGORY_IDS.map((c) => [c, { runs: 0, failed: 0, week: 0, weekFailed: 0 }]));
  const out = { all: 0, attention: 0, running: 0, doneDay: 0, failedDay: 0, doneWeek: 0, failedWeek: 0, channels: {}, categories: cat };
  for (const r of rows || []) {
    const n = Number(r.n) || 0;
    const c = r.type === "edit" && r.source === "ted-content" ? "content" : categoryOf(r.type);
    const s = cat[c] || cat.other;
    s.runs += n; out.all += n;
    if (r.status === "error") { s.failed += n; s.weekFailed += Number(r.week) || 0; out.failedDay += Number(r.day) || 0; out.failedWeek += Number(r.week) || 0; }
    if (r.status === "done") { out.doneDay += Number(r.day) || 0; out.doneWeek += Number(r.week) || 0; }
    s.week += Number(r.week) || 0;
    if (r.status === "error" || r.awaiting) out.attention += n;
    if (r.status === "running" || r.status === "queued") out.running += n;
    if (r.channel) out.channels[r.channel] = (out.channels[r.channel] || 0) + n;
  }
  return out;
}

module.exports = { parseRunFilters, categoryFilter, matchesRun, summarizeFacets, isFiltered, CATEGORY_IDS };
