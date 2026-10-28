"use strict";
/**
 * "Estimated time: 15 mins" on the picked-up comment, from this tool's own history.
 *
 * A fixed "20 mins" was wrong both ways: a one-line wording change ships in a few
 * minutes, a ten-item request with a new page takes most of an hour, and a run
 * queued behind others starts late. So the number is read off the runs that have
 * already happened:
 *   - how long finished TED revision runs took, start to finish (startedAt ->
 *     finishedAt), the most recent first;
 *   - preferring runs of about the same size (number of changes), since each
 *     change adds its own edit, check and photo;
 *   - plus the wait when this run cannot start yet (jobs ahead of it, all slots busy).
 * With too little history it falls back to a default (TED_ESTIMATE_DEFAULT_MIN).
 *
 * countChanges(text) -> n           the changes a request lists (numbered or bulleted lines)
 * pastRuns(jobs) -> [{ minutes, changes }]
 * runMinutes(past, changes, fallback) -> minutes
 * waitMinutes(ahead, running, typical, slots, now) -> minutes
 * estimate({ jobs, job, changes, queue, running, slots, fallback, now }) -> minutes, rounded up to 5
 * words(minutes) -> "15 mins" | "1 hr 10 mins"
 */

const RECENT = 30;        // runs looked at
const MIN_SAMPLES = 3;    // fewer is an anecdote, not a typical time
const MAX_RUN_MIN = 180;  // a run longer than this was stuck, not typical

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const ms = (iso) => { const t = Date.parse(iso || ""); return Number.isFinite(t) ? t : null; };

// "1. Replace ... 2. Link ..." or "- ... / * ..." lines; a request in plain prose is one change.
function countChanges(text) {
  const lines = String(text || "").split(/\r?\n|<\/(?:li|p)>|<br\s*\/?>/i)
    .map((l) => l.replace(/<[^>]+>/g, " ").trim()).filter(Boolean);
  const listed = lines.filter((l) => /^(?:\d{1,2}[.)]|[-*•])\s+\S/.test(l)).length;
  const items = (String(text || "").match(/<li[\s>]/gi) || []).length;
  return Math.max(1, listed, items);
}

// Finished TED revision runs that changed something, newest first.
function pastRuns(jobs) {
  const out = [];
  for (const j of jobs || []) {
    if (!j || j.type !== "edit" || j.status !== "done" || j.noChange) continue;
    if (((j.payload || {}).source) !== "ted-subtask") continue;
    const a = ms(j.startedAt), b = ms(j.finishedAt);
    if (a == null || b == null || b <= a) continue;
    const minutes = (b - a) / 60000;
    if (minutes > MAX_RUN_MIN) continue;
    const items = ((j.tedChecklist || {}).items || []).filter((i) => i.action === "do").length;
    out.push({ minutes, changes: items || null, at: b });
  }
  return out.sort((x, y) => y.at - x.at).slice(0, RECENT).map(({ minutes, changes }) => ({ minutes, changes }));
}

// Typical run time for a request of this size: runs of about the same size
// (one change more or less), else every recent run, else the fallback.
function runMinutes(past, changes, fallback) {
  const n = Math.max(1, changes || 1);
  const near = past.filter((r) => r.changes && Math.abs(r.changes - n) <= Math.max(1, Math.round(n * 0.25)));
  if (near.length >= MIN_SAMPLES) return median(near.map((r) => r.minutes));
  if (past.length >= MIN_SAMPLES) return median(past.map((r) => r.minutes));
  return fallback;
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

function estimate({ jobs, job, changes, queue = [], running = [], slots = 1, fallback = 20, now = Date.now() }) {
  const past = pastRuns(jobs);
  let minutes = runMinutes(past, changes, fallback);
  // Only a run that has not started waits. Jobs of other types count with their
  // own typical time (the median of that type's finished runs), else this run's.
  if (job && job.status === "queued") {
    const byType = new Map();
    const typical = (j) => {
      if (!byType.has(j.type)) {
        const xs = (jobs || []).filter((x) => x && x.type === j.type && x.status === "done")
          .map((x) => ((ms(x.finishedAt) || 0) - (ms(x.startedAt) || 0)) / 60000).filter((m) => m > 0 && m <= MAX_RUN_MIN);
        byType.set(j.type, xs.length >= MIN_SAMPLES ? median(xs.slice(-RECENT)) : minutes);
      }
      return byType.get(j.type);
    };
    const mine = queue.indexOf(job);
    minutes += waitMinutes(mine > 0 ? queue.slice(0, mine) : [], running, typical, slots, now);
  }
  return Math.max(5, Math.ceil(minutes / 5) * 5);
}

function words(minutes) {
  const m = Math.max(1, Math.round(minutes));
  if (m < 60) return `${m} mins`;
  const h = Math.floor(m / 60), r = m % 60;
  return `${h} hr${h === 1 ? "" : "s"}${r ? ` ${r} mins` : ""}`;
}

module.exports = { countChanges, pastRuns, runMinutes, waitMinutes, estimate, words, median };
