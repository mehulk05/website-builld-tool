// Which beta-site revision channel a run came from.
//
// Activity lists every kind of run the tool makes — builds, enrichments,
// designer uploads, pre-release — and a revision is one row among all of them.
// The Revisions screen shows only revisions, split by where the request came
// from, so a person tracking one channel does not have to read past the others.
//
// The rule lives here twice, once as JavaScript for runs held in memory and
// once as SQL for runs stored in job_runs, because the list is paged in the
// database: filtering a page in the browser can only ever find rows that are
// already on screen. The two must agree, and test-revisions.js holds them to it.
//
//   email   — an edit requested by email            (payload.source "email")
//   ted     — an edit started from a TED sub-task   (payload.source "ted-subtask")
//   review  — a content-review correction, or a design-note run from the
//             review widget                        ("content-review" / type feedback)
//   studio  — an edit started from Edit with AI     (anything else: the Studio
//             chat sets no source, or "studio")
//   undo    — a revert of one of the above. Listed under "All" only: it belongs
//             to no channel of its own, and hiding it would hide that a change
//             was taken back.
//
// Anything else (a build, a snapshot restore, an enrichment) is not a revision.
"use strict";

const CHANNELS = ["email", "ted", "studio", "review"];

function revisionSource(job) {
  if (!job || typeof job !== "object") return null;
  const P = job.payload && typeof job.payload === "object" ? job.payload : {};
  if (job.type === "feedback") return "review";
  if (job.type === "restore") return P.undo === true ? "undo" : null;
  if (job.type !== "edit") return null;
  const s = String(P.source || "");
  if (s === "email") return "email";
  if (s === "ted-subtask") return "ted";
  if (s === "content-review") return "review";
  return "studio";
}

// The same rule over a job_runs row. `type` is a promoted column, but it is
// read out of the record as well in case an old row never had it filled.
const SOURCE_SQL = `(CASE
  WHEN COALESCE(NULLIF(type, ''), record->>'type') = 'feedback' THEN 'review'
  WHEN COALESCE(NULLIF(type, ''), record->>'type') = 'restore'
    THEN CASE WHEN record->'payload'->>'undo' = 'true' THEN 'undo' END
  WHEN COALESCE(NULLIF(type, ''), record->>'type') = 'edit' THEN
    CASE record->'payload'->>'source'
      WHEN 'email' THEN 'email'
      WHEN 'ted-subtask' THEN 'ted'
      WHEN 'content-review' THEN 'review'
      ELSE 'studio' END
END)`;

// "all" or one channel. Anything unrecognised is "all", so a hand-edited URL
// shows every revision rather than an error or, worse, an empty list.
function normaliseChannel(v) {
  const s = String(v || "").toLowerCase();
  return CHANNELS.includes(s) ? s : "all";
}

function matches(job, channel) {
  const src = revisionSource(job);
  if (!src) return false;
  return channel === "all" || src === channel;
}

// Counts per channel from a list of jobs — the in-memory fallback for when the
// database is not there to count them.
function countBy(jobs) {
  const out = { all: 0, email: 0, ted: 0, studio: 0, review: 0, undo: 0 };
  for (const j of jobs || []) {
    const s = revisionSource(j);
    if (!s) continue;
    out.all++;
    out[s]++;
  }
  return out;
}

module.exports = { CHANNELS, revisionSource, SOURCE_SQL, normaliseChannel, matches, countBy };
