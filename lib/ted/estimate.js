"use strict";
/**
 * "Estimated time: 10 to 25 mins" on the picked-up comment, from this tool's own history.
 *
 * A fixed "20 mins" was wrong both ways: a one-line wording change ships in a few
 * minutes, a ten-item request with a new page takes most of an hour, and a run
 * queued behind others starts late. A range, not one number (user, 28 Oct 2026):
 * a single number reads as a promise. So it is read off the runs that already
 * happened:
 *   - how long finished TED revision runs took, start to finish (startedAt ->
 *     finishedAt), the most recent first;
 *   - preferring runs of about the same size (number of changes), since each
 *     change adds its own edit, check and photo;
 *   - low end = what the quicker quarter took, high end = the slower quarter;
 *   - plus the wait when this run cannot start yet (jobs ahead of it, all slots busy).
 * With too little history it falls back to a default range (10 to 30 mins).
 *
 * Pure and in memory only: it runs before the picked-up comment goes out, which
 * must be immediate. The caller fetches any stored history beforehand.
 *
 * countChanges(text) -> n           the changes a request lists (numbered or bulleted lines)
 * pastRuns(jobs, kind) -> [{ minutes, changes }]   kind: "edit" (TED revisions, the default),
 *                                                  "perform-pr" (pre-release) or "onboarding-qa"
 * runRange(past, changes, fallback) -> { low, high } minutes
 * waitMinutes(ahead, running, typical, slots, now) -> minutes
 * estimate({ jobs, job, kind, changes, queue, running, slots, fallback, now }) -> { low, high }, on 5-minute steps
 * words(range) -> "10 to 25 mins" | "45 mins to 1 hr 10 mins"
 */

const RECENT = 30;        // runs looked at
const MIN_SAMPLES = 3;    // fewer is an anecdote, not a typical time
const MAX_RUN_MIN = 180;  // a run longer than this was stuck, not typical
const DEFAULT_RANGE = { low: 10, high: 30 };

// The value below which a share p of the samples fall (linear between neighbours).
function quantile(xs, p) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const at = (s.length - 1) * p, lo = Math.floor(at), hi = Math.ceil(at);
  return s[lo] + (s[hi] - s[lo]) * (at - lo);
}
const median = (xs) => quantile(xs, 0.5);
const ms = (iso) => { const t = Date.parse(iso || ""); return Number.isFinite(t) ? t : null; };

// "1. Replace ... 2. Link ..." or "- ... / * ..." lines; a request in plain prose is one change.
function countChanges(text) {
  const lines = String(text || "").split(/\r?\n|<\/(?:li|p)>|<br\s*\/?>/i)
    .map((l) => l.replace(/<[^>]+>/g, " ").trim()).filter(Boolean);
  const listed = lines.filter((l) => /^(?:\d{1,2}[.)]|[-*•])\s+\S/.test(l)).length;
  const items = (String(text || "").match(/<li[\s>]/gi) || []).length;
  return Math.max(1, listed, items);
}

// Is this a finished run that says how long a run of this kind takes? A TED
// revision that changed something; a full pre-release or QA run (not a test run,
// and not a re-run of a few checks, which is much quicker).
function counts(j, kind) {
  if (!j || j.status !== "done") return false;
  const P = j.payload || {};
  if (kind === "edit") return j.type === "edit" && !j.noChange && P.source === "ted-subtask";
  return j.type === kind && !P.dryRun && !(P.only || []).length && !(j.scopedTo || []).length;
}

// Finished runs of this kind, newest first.
function pastRuns(jobs, kind = "edit") {
  const out = [];
  for (const j of jobs || []) {
    if (!counts(j, kind)) continue;
    const a = ms(j.startedAt), b = ms(j.finishedAt);
    if (a == null || b == null || b <= a) continue;
    const minutes = (b - a) / 60000;
    if (minutes > MAX_RUN_MIN) continue;
    const items = ((j.tedChecklist || {}).items || []).filter((i) => i.action === "do").length;
    out.push({ minutes, changes: items || null, at: b });
  }
  return out.sort((x, y) => y.at - x.at).slice(0, RECENT).map(({ minutes, changes }) => ({ minutes, changes }));
}

// The usual spread for a request of this size: runs of about the same size
// (a quarter more or less, at least one change), else every recent run, else the fallback.
function runRange(past, changes, fallback = DEFAULT_RANGE) {
  const n = Math.max(1, changes || 1);
  const near = past.filter((r) => r.changes && Math.abs(r.changes - n) <= Math.max(1, Math.round(n * 0.25)));
  const use = near.length >= MIN_SAMPLES ? near : past.length >= MIN_SAMPLES ? past : null;
  if (!use) return { ...fallback };
  const xs = use.map((r) => r.minutes);
  return { low: quantile(xs, 0.25), high: quantile(xs, 0.75) };
}

// The wait before this run starts: the soonest a busy slot frees up, then the
// jobs queued ahead of it shared over the slots. typical(job) -> minutes.
function waitMinutes(ahead, running, typical, slots, now = Date.now()) {
  const n = Math.max(1, slots || 1);
  if ((running || []).length < n && !(ahead || []).length) return 0;
  const left = (running || []).map((j) => Math.max(0, typical(j) - (now - (ms(j.startedAt) || now)) / 60000));
  const first = left.length >= n ? Math.min(...left) : 0;
  const queued = (ahead || []).reduce((s, j) => s + typical(j), 0) / n;
  return first + queued;
}

function estimate({ jobs, job, kind = "edit", changes, queue = [], running = [], slots = 1, fallback = DEFAULT_RANGE, now = Date.now() }) {
  const past = pastRuns(jobs, kind);
  const range = runRange(past, changes, fallback);
  let wait = 0;
  // Only a run that has not started waits. Jobs of other types count with their
  // own typical time (the median of that type's finished runs), else this run's.
  if (job && job.status === "queued") {
    const mid = (range.low + range.high) / 2;
    const byType = new Map();
    const typical = (j) => {
      if (!byType.has(j.type)) {
        const xs = (jobs || []).filter((x) => x && x.type === j.type && x.status === "done")
          .map((x) => ((ms(x.finishedAt) || 0) - (ms(x.startedAt) || 0)) / 60000).filter((m) => m > 0 && m <= MAX_RUN_MIN);
        byType.set(j.type, xs.length >= MIN_SAMPLES ? median(xs.slice(-RECENT)) : mid);
      }
      return byType.get(j.type);
    };
    const mine = queue.indexOf(job);
    wait = waitMinutes(mine > 0 ? queue.slice(0, mine) : [], running, typical, slots, now);
  }
  // On 5-minute steps, the low end down and the high end up, never under 5,
  // and at least 5 minutes apart so it reads as the range it is.
  const low = Math.max(5, Math.floor((range.low + wait) / 5) * 5);
  const high = Math.max(low + 5, Math.ceil((range.high + wait) / 5) * 5);
  return { low, high };
}

function minutesWords(minutes) {
  const m = Math.max(1, Math.round(minutes));
  if (m < 60) return `${m} mins`;
  const h = Math.floor(m / 60), r = m % 60;
  return `${h} hr${h === 1 ? "" : "s"}${r ? ` ${r} mins` : ""}`;
}
// "10 to 25 mins"; once the high end passes the hour each end is said in full.
function words({ low, high }) {
  if (high < 60) return `${low} to ${high} mins`;
  return `${minutesWords(low)} to ${minutesWords(high)}`;
}

module.exports = { countChanges, pastRuns, runRange, waitMinutes, estimate, words, quantile, DEFAULT_RANGE };
