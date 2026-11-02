// When a job ran, for the job page. A restyle can sit for a night between its build and its ship (waiting
// for approval, or a retry the next morning): "started 18h ago · Time taken 18 h 21 min" then read as if the
// latest attempt were yesterday's and the work took all night (Elevate, restyle-1793195486625, 2026-10-29).
// So the page shows the latest activity first, with a named time zone, and splits working time from waiting.
// Works in the browser (window.JobTimes) and in Node (tests).
(function (root) {
  "use strict";

  /** "Oct 29, 1:42 PM GMT+5:30": the viewer's own zone, named, so a time is never read as another day. */
  function absTime(t) {
    const d = new Date(t);
    if (!t || Number.isNaN(d.getTime())) return "";
    return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  }

  function mins(m) {
    if (m == null || !Number.isFinite(m)) return "—";
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
  }

  const ms = (v) => (typeof v === "number" ? v : Date.parse(v || ""));

  /**
   * @param {object} j the job (startedAt/createdAt, finishedAt, status, log[{t}], steps[{startedAt, doneAt}])
   * @param {number} [now]
   * @returns {{start:number|null, last:number|null, working:number|null, since:number|null, idle:boolean}}
   *   working: minutes its steps actually ran (each step's own start→done); since: start → end (or now).
   *   idle: more than 10 minutes passed between the start and the latest activity, so lead with the latest.
   */
  function jobTimes(j, now = Date.now()) {
    const start = ms(j.startedAt || j.createdAt);
    const steps = j.steps || [];
    const seen = [...(j.log || []).map((l) => ms(l.t)), ...steps.map((s) => ms(s.doneAt || s.startedAt)), ms(j.finishedAt)]
      .filter((t) => Number.isFinite(t) && t > 0);
    const last = seen.length ? Math.max(...seen) : null;
    const ended = ["done", "error", "cancelled"].includes(j.status);
    const end = Number.isFinite(ms(j.finishedAt)) ? ms(j.finishedAt) : ended ? last : now;
    const since = Number.isFinite(start) && end ? Math.max(0, Math.round((end - start) / 60000)) : null;
    let work = 0, timed = 0;
    for (const s of steps) {
      const a = ms(s.startedAt), b = ms(s.doneAt);
      if (Number.isFinite(a) && Number.isFinite(b) && b >= a) { work += b - a; timed++; }
    }
    return {
      start: Number.isFinite(start) ? start : null,
      last,
      working: timed ? Math.max(1, Math.round(work / 60000)) : null,
      since,
      idle: Number.isFinite(start) && last != null && last - start > 10 * 60000,
    };
  }

  /** The header's time phrase: "last activity Oct 29, 1:42 PM GMT+5:30 (2h ago) · started Oct 28, 7:21 PM GMT+5:30". */
  function headerTime(j, rel, now = Date.now()) {
    const t = jobTimes(j, now);
    if (t.start == null) return "";
    if (!t.idle) return `started ${absTime(t.start)}${rel ? ` (${rel(new Date(t.start).toISOString())})` : ""}`;
    return `last activity ${absTime(t.last)}${rel ? ` (${rel(new Date(t.last).toISOString())})` : ""} · started ${absTime(t.start)}`;
  }

  /** The "Time taken" tile: working time when the steps record it, with the wall-clock span when they differ much. */
  function takenTile(j, now = Date.now()) {
    const t = jobTimes(j, now);
    if (t.working == null) return { value: mins(t.since), sub: "" };
    const waited = t.since != null && t.since - t.working >= 30;
    return { value: mins(t.working), sub: waited ? `working · ${mins(t.since)} since it started` : "working" };
  }

  const api = { absTime, mins, jobTimes, headerTime, takenTile };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.JobTimes = api;
})(typeof window !== "undefined" ? window : globalThis);
