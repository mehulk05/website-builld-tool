// Generation history — the database half.
//
// Everything here is OPTIONAL at runtime. The tool ran for months with no
// database and every part of it still has to work that way: an unset
// BUILDTOOL_DATABASE_URL, an unreachable RDS, a dropped connection mid-build —
// none of these may cost a build. So every write is fire-and-caught, every
// read returns empty on failure, and the one place the caller can tell the
// difference is enabled().
//
// History is a record OF the build, never a participant IN it: nothing in the
// build path awaits a history write on its critical path or changes course on
// its result.
//
// The client key is the beta site URL, normalized. It is the only stable
// handle the product-service callback carries — there is no client id or name
// to key on — so two spellings of one URL must map to one client.
"use strict";
const fs = require("fs");
const { isPlaceholderHtml } = require("../placeholder");
const path = require("path");
const zlib = require("zlib");
const REV = require("./revisions");
const { createRegistry } = require("../content/registry");
const { tedClientIdOf } = require("../ted-client-id");

const URL_ENV = "BUILDTOOL_DATABASE_URL";
const MIGRATIONS_DIR = path.join(__dirname, "..", "..", "migrations");

let pool = null;
let disabledReason = process.env[URL_ENV] ? "" : URL_ENV + " not set";

function enabled() { return !disabledReason; }
function whyDisabled() { return disabledReason; }

/** The pool, created on first use so requiring this file costs nothing. */
function getPool() {
  if (disabledReason) return null;
  if (pool) return pool;
  try {
    const { Pool } = require("pg");
    pool = new Pool({
      connectionString: process.env[URL_ENV],
      // Always TLS. RDS refuses plaintext even through an SSH tunnel — its
      // pg_hba is hostssl — so "localhost means no ssl" was a guess that lost
      // to reality on the first connection. The cert is unverifiable from here
      // (no chain for the RDS CA); the tunnel/VPC is the transport trust, the
      // same stance as the rest of the fleet tooling. sslmode=disable in the
      // URL still wins for a genuinely local postgres.
      ssl: /sslmode=disable/.test(process.env[URL_ENV]) ? false : { rejectUnauthorized: false },
      max: 4,
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 30000,
    });
    // A dead pool must not take the process with it.
    pool.on("error", (e) => console.error("history db pool error:", e.message));
  } catch (e) {
    disabledReason = "pg driver unavailable: " + e.message;
    return null;
  }
  return pool;
}

/**
 * One query, never throwing.
 * @returns {Promise<{rows: any[]}|null>} null on any failure
 */
async function q(sql, params) {
  const p = getPool();
  if (!p) return null;
  try { return await p.query(sql, params); }
  catch (e) {
    console.error("history db:", e.message, "—", sql.slice(0, 60).replace(/\s+/g, " "));
    return null;
  }
}

/**
 * Can we talk to the database right now?
 *
 * Every read in this file answers a failure with an empty array, on purpose:
 * history is a record OF the build and must never break one. But a SCREEN
 * whose whole job is to show history cannot tell those two apart, and the
 * empty one is a lie — the generation history page said "No generations
 * recorded yet" to a client with fifteen versions, because an SSH tunnel had
 * dropped.
 *
 * So endpoints ask this when a read came back empty, and only then. It costs
 * one trivial query on the path where there is nothing to show anyway, and
 * unlike a remembered last-error it cannot be cleared by another request's
 * query landing in between.
 *
 * @returns {Promise<boolean>} false when configured-but-unreachable, and also
 *   when history is switched off entirely — callers want one question
 *   answered: can this screen trust an empty result?
 */
async function reachable() {
  if (!enabled()) return false;
  const r = await q("SELECT 1 AS ok");
  return !!(r && r.rows && r.rows.length);
}

// ---------------------------------------------------------------- migrate ---

/**
 * Apply pending migrations, oldest first, each recorded by filename.
 *
 * Runs once at boot when the DB is configured. Failure disables history for
 * the process rather than crashing it: a build tool that cannot migrate its
 * history schema is still a build tool.
 */
async function migrate() {
  const p = getPool();
  if (!p) return false;
  try {
    await p.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const done = new Set((await p.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
    const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => /\.sql$/.test(f)).sort();
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf8");
      const c = await p.connect();
      try {
        await c.query("BEGIN");
        await c.query(sql);
        await c.query("INSERT INTO schema_migrations (name) VALUES ($1)", [f]);
        await c.query("COMMIT");
        console.log("history db: applied", f);
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        throw e;
      } finally { c.release(); }
    }
    return true;
  } catch (e) {
    disabledReason = "migration failed: " + e.message;
    console.error("history db disabled —", disabledReason);
    return false;
  }
}

// ------------------------------------------------------------------- keys ---

/**
 * The client key for a beta site URL.
 *
 * Lowercased host without www, plus the path without its trailing slash.
 * "https://Foo.gogroth.com/" and "foo.gogroth.com" are the same client, and
 * on the day two clients share a host with different paths, the path keeps
 * them apart.
 */
function clientKey(betaUrl) {
  const raw = String(betaUrl || "").trim();
  if (!raw) return "";
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : "https://" + raw);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const p = u.pathname.replace(/\/+$/, "");
    return host + p;
  } catch (e) {
    return raw.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
  }
}

// ----------------------------------------------------------------- writes ---

/**
 * The client row for this callback, created or refreshed.
 * @returns {Promise<number|null>} client id, or null when history is off
 */
async function upsertClient({ betaSiteUrl, existingSite, onboarding, tedClientId }) {
  const key = clientKey(betaSiteUrl);
  if (!key) return null;
  // The TED client goes on the row with the build: TED reads a client's pages and coverage by it
  // (ted_content_pages_v). Without it a build's pages reached TED only after a Content Agent edit or a
  // sync from TED (infratest for TED client 2343, 2026-10-12: built, but TED showed no pages).
  // A beta site reused by another client takes the newest build's client; none given keeps the stored one.
  const ted = Number(tedClientId);
  const r = await q(
    `INSERT INTO clients (client_key, beta_site_url, existing_site, onboarding, ted_client_id)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (client_key) DO UPDATE SET
       beta_site_url = EXCLUDED.beta_site_url,
       existing_site = CASE WHEN EXCLUDED.existing_site <> '' THEN EXCLUDED.existing_site ELSE clients.existing_site END,
       onboarding    = EXCLUDED.onboarding,
       ted_client_id = COALESCE(EXCLUDED.ted_client_id, clients.ted_client_id),
       updated_at    = now()
     RETURNING id`,
    [key, String(betaSiteUrl || ""), String(existingSite || ""), JSON.stringify(onboarding || {}),
      Number.isInteger(ted) && ted > 0 ? ted : null]);
  return r && r.rows[0] ? r.rows[0].id : null;
}

/**
 * A new generation for a client, with its version allocated HERE.
 *
 * max+1 inside one statement, so two concurrent callbacks contend on the
 * unique index instead of both reading the same max. On conflict the insert
 * is retried once — versions are small integers, not a hot path.
 *
 * @returns {Promise<{id: number, version: number}|null>}
 */
async function startGeneration({ clientId, engine, jobDraftId }) {
  if (!clientId) return null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await q(
      `INSERT INTO generations (client_id, version, engine, status, job_draft_id)
       SELECT $1, COALESCE(MAX(version), 0) + 1, $2, 'running', $3
       FROM generations WHERE client_id = $1
       RETURNING id, version`,
      [clientId, String(engine || ""), String(jobDraftId || "")]);
    if (r && r.rows[0]) return r.rows[0];
  }
  return null;
}

/** Close a generation out, either way. */
async function finishGeneration(genId, { status, brand, error }) {
  if (!genId) return;
  await q(
    `UPDATE generations SET status=$2, brand=$3, error=$4, finished_at=now() WHERE id=$1`,
    [genId, status === "done" ? "done" : "failed", JSON.stringify(brand || {}), String(error || "").slice(0, 2000)]);
  // The job is done writing pages: tell TED what it added or changed, once.
  await registry.flush(genId).catch((e) => console.warn("content registry: event for generation", genId, "failed:", e.message));
}

/**
 * Store one page's HTML, gzipped.
 *
 * Upsert rather than insert: a retried step must not fail on the page it
 * already wrote.
 */
async function savePage(genId, slug, html) {
  if (!genId || !slug) return;
  const src = String(html || "");
  const gz = zlib.gzipSync(Buffer.from(src, "utf8"));
  await q(
    `INSERT INTO pages (generation_id, slug, html_gz, size_bytes, placeholder)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (generation_id, slug) DO UPDATE SET html_gz = EXCLUDED.html_gz, size_bytes = EXCLUDED.size_bytes, placeholder = EXCLUDED.placeholder`,
    [genId, String(slug), gz, Buffer.byteLength(src, "utf8"), isPlaceholderHtml(src)]);
  // Every stored page is a version of a registry page — whichever job stored it (build, service
  // pages, restyle, build-pages, designer upload), so TED's page list can never miss one. A
  // registry failure must not fail the job that stored the page.
  await registry.recordPage({ genId, slug: String(slug), html: src })
    .catch((e) => console.warn("content registry: could not record", slug, "for generation", genId, ":", e.message));
}

// --------------------------------------------------------------- job runs ---

/**
 * Store (or update) one job run.
 *
 * The whole job record goes in as jsonb and the columns beside it are copies
 * for filtering — see migrations/002-job-runs.sql for why. Upsert on draft_id,
 * because a run writes on every step change and those writes must be
 * idempotent.
 *
 * A job whose client is not known yet still gets a row: the runs that fail
 * before a beta URL is resolved are precisely the ones worth keeping.
 */
// Coercions for the promoted columns. A job record is JSON that has been
// written by many hands over a long time: a field can be absent, null, an empty
// string where a number is meant, or a number where a string is. Postgres
// rejects '' for a timestamp or an integer, and one such value would fail the
// whole upsert — losing the record of a run rather than one field of it. So
// every promoted value goes through one of these first, and anything
// unrecognisable becomes NULL.
const asText = (v) => (v === undefined || v === null ? null : String(v));
const asNum = (v) => (v === undefined || v === null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const asInt = (v) => { const n = asNum(v); return n === null ? null : Math.trunc(n); };
const asBool = (v) => (v === undefined || v === null ? null : !!v);
/** ISO strings only; '' and anything unparseable become NULL rather than an error. */
const asTime = (v) => {
  if (v === undefined || v === null || v === "") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/**
 * Replace a run's steps with the ones it now has.
 *
 * In one transaction, so a reader mid-save never finds a run with no steps.
 *
 * The obvious-looking version of this is wrong, and it failed loudly enough to
 * be worth recording: a single
 *
 *     WITH del AS (DELETE FROM job_steps WHERE draft_id = $1) INSERT ...
 *
 * raises "duplicate key value violates unique constraint job_steps_pkey" on the
 * second save. Every sub-statement of a data-modifying CTE runs against the
 * SAME snapshot, so the INSERT cannot see the DELETE and collides with the rows
 * it thinks are still there. Two statements in an explicit transaction is both
 * correct and clearer about the intent.
 *
 * WITH ORDINALITY keeps the order the pipeline defines the steps in, which is
 * the order the job page draws them.
 */
async function saveJobSteps(draftId, steps) {
  const p = getPool();
  if (!p) return;
  const list = Array.isArray(steps) ? steps : [];
  let c;
  try {
    c = await p.connect();
    await c.query("BEGIN");
    await c.query("DELETE FROM job_steps WHERE draft_id = $1", [draftId]);
    if (list.length) {
      await c.query(
        // key falls back to label, because only some job types have one. A
        // build's steps carry a stable key (compose_prompt, wp_theme_pr…);
        // feedback and edit runs describe themselves in prose and have label
        // only — 168 of 492 stored steps. Without the fallback a third of the
        // rows land with an empty key and "which step fails most often", the
        // question this table exists to answer, silently excludes them.
        `INSERT INTO job_steps (draft_id, position, key, label, status, detail)
         SELECT $1, (i - 1)::int,
                COALESCE(NULLIF(s->>'key', ''), s->>'label', ''),
                COALESCE(s->>'label', ''),
                COALESCE(s->>'status', ''), COALESCE(s->>'detail', '')
         FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS t(s, i)`,
        [draftId, JSON.stringify(list)]);
    }
    await c.query("COMMIT");
  } catch (e) {
    if (c) await c.query("ROLLBACK").catch(() => {});
    console.error("history db: job steps:", e.message);
  } finally {
    if (c) c.release();
  }
}

async function saveJobRun(job) {
  const id = String((job && job.draftId) || "").trim();
  if (!id) return false;
  // Same precedence as record.js onJobStart, or the two disagree and one client
  // ends up with its job runs under one key and its versions under another:
  // the resolved job.liveUrl wins over whatever the webhook guessed.
  const key = clientKey(job.liveUrl || job.betaSiteUrl || (job.payload && job.payload.betaSiteUrl) || "");
  // Look the client up rather than creating one: a job must never invent a
  // client row, or a typo'd URL becomes a permanent entry on the clients screen.
  let clientId = null;
  if (key) {
    const c = await q("SELECT id FROM clients WHERE client_key = $1", [key]);
    if (c && c.rows[0]) clientId = c.rows[0].id;
  }
  const P = job.payload || {};
  // engine lives on the payload, not the job — which is why "count the
  // designgen runs" could not be a plain WHERE before these columns existed.
  const engine = asText(P.engine || job.engine || "") || "";

  const cols = {
    client_id: clientId,
    client_key: key,
    business_name: String(job.businessName || ""),
    type: String(job.type || ""),
    status: String(job.status || ""),
    current_step: asInt(job.currentStep),
    pr_url: String(job.prUrl || ""),
    error: String(job.error || "").slice(0, 4000),
    engine,
    business_id: asInt(job.businessId),
    branch: asText(job.branch),
    site_url: asText(job.siteUrl),
    report_url: asText(job.reportUrl),
    zip_url: asText(job.zipUrl),
    repo: asText(job.repo),
    live_url: asText(job.liveUrl),
    source: asText(job.source),
    theme_slug: asText(job.themeSlug),
    batch_id: asText(job.batchId),
    reference_website: asText(job.referenceWebsite || P.referenceWebsite),
    existing_website: asText(job.existingWebsite || P.existingWebsite),
    home_content: asText(job.homeContent),
    local_rehearsal: asText(job.localRehearsal),
    edit_summary: asText(job.editSummary),
    edit_summary_email: asText(job.editSummaryEmail),
    ai_model: asText(job.aiModel),
    verification: asText(job.verification),
    awaiting_approval: asBool(job.awaitingApproval),
    cancel_requested: asBool(job.cancelRequested),
    retried: asBool(job.retried),
    delta: asNum(job.delta),
    started_at: asTime(job.startedAt),
    received_at: asTime(job.receivedAt || P.receivedAt),
    service_pages_created_at: asTime(job.servicePagesCreatedAt),
    hist_gen_id: asInt(job._histGenId),
    hist_version: asInt(job._histVersion),
    created_at: asTime(job.createdAt),
    finished_at: asTime(job.finishedAt),
    // The TED client this run belongs to (lib/ted-client-id.js) — what the Clients screen groups by.
    ted_client_id: asInt(tedClientIdOf(job)),
    record: JSON.stringify(job),
  };

  // Built from the map above so adding a promoted column means adding one line
  // there and nothing here — the mistake this whole table exists to avoid is a
  // field that quietly stops being written.
  const names = Object.keys(cols);
  const params = [id, ...names.map((n) => cols[n])];
  const placeholders = names.map((_, i) => `$${i + 2}`).join(", ");
  // Two fields keep the value they already had when the new one is empty: a
  // later save that has not learned the client or the PR yet must not erase
  // what an earlier one knew. created_at is the first value seen, never
  // overwritten — it is when the run started, not when it was last touched.
  const keepIfEmpty = new Set(["client_id", "client_key", "pr_url", "created_at"]);
  const updates = names.map((n) => {
    if (n === "client_id" || n === "created_at") return `${n} = COALESCE(job_runs.${n}, EXCLUDED.${n})`;
    // A save that has not learned the TED client yet keeps the one an earlier save (or the backfill) found.
    if (n === "ted_client_id") return `${n} = COALESCE(EXCLUDED.${n}, job_runs.${n})`;
    if (keepIfEmpty.has(n)) return `${n} = CASE WHEN EXCLUDED.${n} <> '' THEN EXCLUDED.${n} ELSE job_runs.${n} END`;
    return `${n} = EXCLUDED.${n}`;
  }).join(",\n       ");

  const r = await q(
    `INSERT INTO job_runs (draft_id, ${names.join(", ")}, updated_at)
     VALUES ($1, ${placeholders}, now())
     ON CONFLICT (draft_id) DO UPDATE SET
       ${updates},
       updated_at = now()`,
    params);
  if (!r) return false;
  // Steps only after the run row exists — job_steps references it.
  await saveJobSteps(id, job.steps);
  return true;
}

/**
 * Store many job runs in one round trip.
 *
 * Used by the boot backfill, where jobs.json can hold sixty records and sixty
 * separate statements would make startup wait on the network sixty times.
 */
async function saveJobRuns(jobs) {
  let n = 0;
  for (const j of jobs || []) { if (await saveJobRun(j)) n++; }
  return n;
}

// The job fields a LIST never renders, and which carry almost all the weight.
//
// Measured across 62 stored runs: the response was 3,012kb and `mockups` alone
// was 2,306kb of it — 77%. With before, after, emit and composed that is
// 2,764kb of 3,012kb. The Activity screen reads none of the five (grepped:
// zero hits for mockups, emit and composed in public/jobs.js, and overview.js
// touches no heavy field at all); they are read on the job DETAIL page, which
// fetches one record by id.
//
// A deny-list, deliberately, not an allow-list of wanted fields. An allow-list
// breaks silently the day a screen reads something nobody put on it — the field
// is simply absent and the UI renders a blank. This way the only thing that can
// break is a list screen asking for one of these five, which has been measured
// not to happen.
// What a job row carries that no LIST screen reads. Measured, not guessed:
// these eight fields were 83% of the Activity payload, and every one of them is
// only ever rendered by the job detail page, which fetches its job by id.
//
// `steps` is the surprising one — it looks like list data because a row shows a
// step name, but that comes from the `step` string; the array behind it is the
// timeline, and only the detail page draws a timeline.
// Kept off Activity / Sites / client rows but not off the Clients pool rows below, which predate this.
const LIST_ONLY_OMIT = ["tedChecklist", "log", "qa", "serviceTemplate", "verification", "restyle"];
const LIST_OMIT = ["mockups", "before", "after", "emit", "composed",
  "steps", "homeContent", "answers", "_lastReportedSig", "feedbackItems",
  // claudeCalls (2026-09-25) carries each call's prompt preview — only the job
  // page shows it; list rows get claudeCallCount from slimJob instead.
  "claudeCalls",
  // A pre-release run (perform-pr) keeps every check's full results on the job: 230-530KB per row in the
  // list, up to 6.4MB stored. Only its job page reads them. Listed, they made /api/jobs page 1 2.3MB and
  // 11s, and polls stacked up until the tool ran out of memory (2026-11-06 04:41 UTC: 43 stuck requests).
  "imageCheck", "prFindings", "linkCheck", "contentCheck", "themeCheck", "faviconCheck", "woo",
  "pageRows", "ctaCheck", "pageSpeed", "clickableCheck", "urlCheck",
  // The Responsive check (screenshots per width): 41MB of the 52MB ?per=all list on 2026-11-06.
  "responsiveCheck",
  // Read only by the job page, which fetches the full record: ~12KB a row between them, so Activity's
  // first load was ~1.5MB over four /api/jobs calls (2026-11-09).
  ...LIST_ONLY_OMIT];

// The same idea one level down. `payload` has to survive — the list reads
// prompt, githubRepo, betaSiteRepo and betaSiteUrl out of it — but the raw
// onboarding answers and the free-text notes inside it were 70% of its weight
// and are read by nobody outside the detail page.
const PAYLOAD_OMIT = ["notes", "answers"];

/**
 * Stored job runs, newest first.
 *
 * @param {object} opts
 * @param {number} [opts.limit]   page size
 * @param {number} [opts.offset]  rows to skip
 * @param {string} [opts.clientKey]  one client only
 * @param {boolean} [opts.slim]   drop the heavy nested fields (see LIST_OMIT)
 * @param {string} [opts.revision] "all" for every beta-site revision, or one
 *   channel (email | ted | studio | review) — see lib/history/revisions.js.
 *   Omitted, every run is listed, which is what Activity relies on.
 *
 * `slim` strips them IN POSTGRES with the jsonb minus operator rather than in
 * JavaScript afterwards. That matters more than it looks: this database is
 * reached through an SSH tunnel, so the cost is what crosses the wire, and
 * filtering after the fact would have already paid it.
 */
// A run is content work when the Content Agent applied it as an edit (see record.js categoryOfJob).
const CONTENT_EDIT_SQL = `(type = 'edit' AND COALESCE(record->'payload'->>'source', '') = 'ted-content')`;

/**
 * WHERE conditions for the Activity / client-screen filters, pushed onto `params`.
 * `f.types` is the category's job types (the server maps category -> types, because this module
 * cannot require record.js); `f.category` adds the content-edit exception; `f.knownTypes` with
 * `f.category === "other"` selects every type outside the known ones.
 */
function runFilterConds(params, f = {}) {
  const c = [];
  if (f.category === "other" && Array.isArray(f.knownTypes)) {
    c.push(`NOT (type = ANY($${params.push(f.knownTypes)}::text[]))`);
  } else if (Array.isArray(f.types) && f.types.length) {
    const t = `type = ANY($${params.push(f.types)}::text[])`;
    c.push(f.category === "content" ? `(${t} OR ${CONTENT_EDIT_SQL})`
      : f.category === "revision" ? `(${t} AND NOT ${CONTENT_EDIT_SQL})` : t);
  }
  if (f.status === "done") c.push("status = 'done'");
  else if (f.status === "failed") c.push("status = 'error'");
  else if (f.status === "running") c.push("status IN ('running', 'queued')");
  else if (f.status === "cancelled") c.push("status = 'cancelled'");
  if (f.attention) c.push("(status = 'error' OR awaiting_approval)");
  const words = String(f.q || "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  for (const w of words) {
    const p = params.push(`%${w.replace(/[\\%_]/g, (m) => "\\" + m)}%`);
    c.push(`(business_name ILIKE $${p} OR edit_summary ILIKE $${p} OR draft_id ILIKE $${p} OR type ILIKE $${p}
            OR COALESCE(record->'payload'->>'prompt', '') ILIKE $${p} OR COALESCE(repo, '') ILIKE $${p})`);
  }
  return c;
}

/**
 * Scope conditions shared by the run list, its count and its facets: one client, or everything.
 * `part` splits one client's scope the way its screen does: "own" is the client's runs (by TED client,
 * else by beta site), "elsewhere" the runs that carry its name but went to another target.
 */
function runScopeConds(params, { key = "", businessName = "", tedClientId = null, part = "" } = {}) {
  const tedId = Number(tedClientId) > 0 ? Number(tedClientId) : null;
  if (part === "own") {
    if (tedId) return [`ted_client_id = $${params.push(tedId)}`];
    if (key) return [`client_key = $${params.push(clientKey(key))}`];
  }
  if (part === "elsewhere" && businessName) {
    const b = params.push(String(businessName));
    if (tedId) return [`business_name = $${b}`, `(ted_client_id IS NULL OR ted_client_id <> $${params.push(tedId)})`];
    if (key) return [`business_name = $${b}`, `client_key <> $${params.push(clientKey(key))}`];
    return [`business_name = $${b}`];
  }
  if (part === "elsewhere") return ["false"];
  if (tedId) {
    const t = params.push(tedId);
    return [businessName ? `(ted_client_id = $${t} OR business_name = $${params.push(String(businessName))})` : `ted_client_id = $${t}`];
  }
  if (key && businessName) return [`(client_key = $${params.push(clientKey(key))} OR business_name = $${params.push(String(businessName))})`];
  if (key) return [`client_key = $${params.push(clientKey(key))}`];
  if (businessName) return [`business_name = $${params.push(String(businessName))}`];
  return [];
}

/** One page of a client's own (or filed-elsewhere) runs, newest first, under the filters. */
async function listJobRunsScoped({ limit = 25, offset = 0, slim = true, filters = null, scope = {} }) {
  const params = slim ? [LIST_OMIT, PAYLOAD_OMIT] : [];
  const col = slim
    ? `CASE WHEN jsonb_typeof(record->'payload') = 'object'
            THEN (record - $1::text[]) || jsonb_build_object('payload', (record->'payload') - $2::text[])
            ELSE record - $1::text[] END AS record`
    : "record";
  const conds = [...runScopeConds(params, scope), ...(filters ? runFilterConds(params, filters) : [])];
  if (filters && filters.channel) conds.push(`${REV.SOURCE_SQL} = $${params.push(REV.normaliseChannel(filters.channel))}`);
  const lim = Math.max(1, Math.min(500, Number(limit) || 25));
  const r = await q(`SELECT ${col} FROM job_runs ${conds.length ? "WHERE " + conds.join(" AND ") : ""}
                      ORDER BY created_at DESC NULLS LAST LIMIT $${params.push(lim)} OFFSET $${params.push(Math.max(0, Number(offset) || 0))}`, params);
  return r ? r.rows.map((x) => x.record).filter(Boolean) : [];
}

/** Count of runs matching a scope and filters (the pager's total). */
async function countFilteredRuns(scope = {}, filters = {}) {
  const params = [];
  const conds = [...runScopeConds(params, scope), ...runFilterConds(params, filters)];
  if (filters.channel) conds.push(`${REV.SOURCE_SQL} = $${params.push(REV.normaliseChannel(filters.channel))}`);
  const r = await q(`SELECT count(*)::int AS n FROM job_runs ${conds.length ? "WHERE " + conds.join(" AND ") : ""}`, params);
  return r && r.rows[0] ? r.rows[0].n : 0;
}

/**
 * Counts behind the tabs and summary cards, over the scope and search but not the tab itself:
 * one row per (type, payload source, status, awaiting approval, revision channel).
 */
async function jobRunFacets(scope = {}, q_ = "") {
  const params = [];
  const conds = [...runScopeConds(params, scope), ...runFilterConds(params, { q: q_ })];
  const r = await q(
    `SELECT type, COALESCE(record->'payload'->>'source', '') AS source, status,
            COALESCE(awaiting_approval, false) AS awaiting, ${REV.SOURCE_SQL} AS channel, count(*)::int AS n,
            count(*) FILTER (WHERE created_at > now() - interval '1 day')::int AS day,
            count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS week
       FROM job_runs ${conds.length ? "WHERE " + conds.join(" AND ") : ""} GROUP BY 1, 2, 3, 4, 5`, params);
  return r ? r.rows : [];
}

async function listJobRuns({ limit = 200, offset = 0, clientKey: key = "", businessName = "", tedClientId = null, slim = false, revision = "", filters = null, part = "" } = {}) {
  if (part) return listJobRunsScoped({ limit, offset, slim, filters, scope: { key, businessName, tedClientId, part } });
  // The CASE is not defensive noise. `record->'payload'` is SQL NULL on a run
  // that never had a payload, NULL minus an array is NULL, and
  // jsonb_build_object would then hand the browser `payload: null` — inventing
  // a key that was never there. Only rewrite payload when there is one.
  const col = slim
    ? `CASE WHEN jsonb_typeof(record->'payload') = 'object'
            THEN (record - $1::text[]) || jsonb_build_object('payload', (record->'payload') - $2::text[])
            ELSE record - $1::text[] END AS record`
    : "record";
  const lim = Math.max(1, Math.min(500, Number(limit) || 200));
  const off = Math.max(0, Number(offset) || 0);
  const params = slim ? [LIST_OMIT, PAYLOAD_OMIT] : [];
  const conds = [];
  // A client's own runs, plus any that carry its name but went somewhere else.
  // The client screen shows the second group separately ("Filed elsewhere"), so
  // asking for both here is what lets it stop downloading every run in the tool
  // and filtering in the browser — that was 1.9MB and three seconds per open.
  // A TED client's runs are its own whatever repository they ran in.
  const tedId = Number(tedClientId) > 0 ? Number(tedClientId) : null;
  if (tedId) {
    const t = params.push(tedId);
    conds.push(businessName ? `(ted_client_id = $${t} OR business_name = $${params.push(String(businessName))})` : `ted_client_id = $${t}`);
  } else if (key && businessName) {
    const k = params.push(clientKey(key));
    const b = params.push(String(businessName));
    conds.push(`(client_key = $${k} OR business_name = $${b})`);
  } else if (key) {
    conds.push(`client_key = $${params.push(clientKey(key))}`);
  } else if (businessName) {
    conds.push(`business_name = $${params.push(String(businessName))}`);
  }
  if (revision === "all") conds.push(`${REV.SOURCE_SQL} IS NOT NULL`);
  else if (revision) conds.push(`${REV.SOURCE_SQL} = $${params.push(REV.normaliseChannel(revision))}`);
  if (filters) {
    conds.push(...runFilterConds(params, filters));
    if (filters.channel) conds.push(`${REV.SOURCE_SQL} = $${params.push(REV.normaliseChannel(filters.channel))}`);
  }
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
  const sql = `SELECT ${col} FROM job_runs ${where}
               ORDER BY created_at DESC NULLS LAST
               LIMIT $${params.push(lim)} OFFSET $${params.push(off)}`;
  const r = await q(sql, params);
  return r ? r.rows.map((x) => x.record).filter(Boolean) : [];
}

/**
 * Counts by status and type, computed in the database.
 *
 * The overview screen used to derive its figures by fetching every job and
 * counting in the browser, which is why it needed the whole table. Counting
 * where the rows are is both faster and correct: a paged list would have made
 * it say "3 failed" when there were 29, and nothing on the screen would have
 * hinted that the number was only about the first page.
 */
async function jobRunStats() {
  const r = await q(
    `SELECT COALESCE(NULLIF(status, ''), '(none)') AS status,
            COALESCE(NULLIF(type, ''), '(none)')   AS type,
            COALESCE(NULLIF(engine, ''), '(none)') AS engine,
            count(*)::int                          AS n,
            count(*) FILTER (WHERE awaiting_approval)::int AS awaiting
       FROM job_runs
      GROUP BY 1, 2, 3`);
  return r ? r.rows : [];
}

/**
 * Stored revisions per channel, for the Revisions tabs. Null — not zeroes —
 * when the database did not answer, so the screen can say it is showing only
 * what this server holds in memory rather than claiming there are none.
 */
async function revisionCounts() {
  const r = await q(
    `SELECT ${REV.SOURCE_SQL} AS src, count(*)::int AS n
       FROM job_runs WHERE ${REV.SOURCE_SQL} IS NOT NULL GROUP BY 1`);
  if (!r) return null;
  const out = { all: 0, email: 0, ted: 0, studio: 0, review: 0, undo: 0 };
  for (const row of r.rows) {
    if (row.src in out) out[row.src] = row.n;
    out.all += row.n;
  }
  return out;
}

/** How many stored runs there are, for a pager that shows a total. */
async function countJobRuns(key = "", businessName = "", tedClientId = null) {
  let r;
  const tedId = Number(tedClientId) > 0 ? Number(tedClientId) : null;
  if (tedId) {
    r = businessName
      ? await q("SELECT count(*)::int AS n FROM job_runs WHERE ted_client_id = $1 OR business_name = $2", [tedId, String(businessName)])
      : await q("SELECT count(*)::int AS n FROM job_runs WHERE ted_client_id = $1", [tedId]);
  } else if (key && businessName) {
    r = await q("SELECT count(*)::int AS n FROM job_runs WHERE client_key = $1 OR business_name = $2",
      [clientKey(key), String(businessName)]);
  } else if (key) {
    r = await q("SELECT count(*)::int AS n FROM job_runs WHERE client_key = $1", [clientKey(key)]);
  } else if (businessName) {
    r = await q("SELECT count(*)::int AS n FROM job_runs WHERE business_name = $1", [String(businessName)]);
  } else {
    r = await q("SELECT count(*)::int AS n FROM job_runs");
  }
  return r && r.rows[0] ? r.rows[0].n : 0;
}

/** One stored job run, or null. */
/**
 * Runs the database still calls running or queued that no live process owns: their process died
 * (a redeploy — this task has no persistent disk, so the new process starts with an empty
 * jobs.json and loadJobs() never sees them). Marked as interrupted, in the row AND in the record
 * the screens read, so they stop showing "Running" with a Stop button that cannot find them.
 *
 * Only rows not written since `before`: during a rolling deploy the old task keeps running for a
 * while and keeps updating its rows, and those must be left alone.
 * @returns {Promise<object[]>} the healed records
 */
/**
 * Stop a stored run that no server here has in memory: one cut off by a deploy, still
 * "running" in the table. Only when it has been quiet for `quietMinutes` — during a rolling
 * deploy two tasks serve requests, and a run that saved a minute ago is alive on the other one.
 * Returns the closed record, or null when there was nothing to close.
 */
async function cancelOrphanRun(draftId, quietMinutes = 10, reason = "stopped — no server was running it any more (cut off by a deploy or restart)") {
  const r = await q(
    `UPDATE job_runs
        SET status = 'cancelled', error = $3, finished_at = COALESCE(finished_at, now()), updated_at = now(),
            record = record || jsonb_build_object('status', 'cancelled', 'error', $3::text, 'awaitingApproval', false,
                     'cancelRequested', false,
                     'finishedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      WHERE draft_id = $1 AND status IN ('running', 'queued')
        AND updated_at < now() - make_interval(mins => $2)
      RETURNING record`,
    [String(draftId || ""), Math.max(1, Number(quietMinutes) || 10), reason]);
  return r && r.rows[0] ? r.rows[0].record : null;
}

async function interruptStaleRuns(liveIds, before, reason = "interrupted by a server restart") {
  const r = await q(
    `UPDATE job_runs
        SET status = 'error', error = $3, finished_at = COALESCE(finished_at, now()), updated_at = now(),
            record = record || jsonb_build_object('status', 'error', 'error', $3::text, 'awaitingApproval', false,
                     'finishedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      WHERE status IN ('running', 'queued') AND NOT (draft_id = ANY($1)) AND updated_at < $2
      RETURNING record`,
    [[...(liveIds || [])].map(String), before, reason]);
  return r ? r.rows.map((x) => x.record) : [];
}

/**
 * Builds waiting for their client's repo / beta URL (status 'paused'). They are reloaded on boot:
 * jobs.json lives on the container's disk and a deploy loses it, while a paused build has to wait
 * as long as it takes someone to fill in TED.
 * @returns {Promise<object[]>} job records, oldest first
 */
async function listPausedRuns() {
  const r = await q("SELECT record FROM job_runs WHERE status IN ('paused', 'resuming') AND type = 'build' ORDER BY created_at");
  // A run cut off mid-resume is still waiting.
  return r ? r.rows.map((x) => (x.record && x.record.status === "resuming" ? { ...x.record, status: "paused" } : x.record)) : [];
}

async function readJobRun(draftId) {
  const r = await q("SELECT record FROM job_runs WHERE draft_id = $1", [String(draftId || "")]);
  return r && r.rows[0] ? r.rows[0].record : null;
}

async function tedSubtaskRuns(taskId, limit = 25) {
  const r = await q(`SELECT record FROM job_runs WHERE type = 'edit'
    AND record #>> '{payload,tedSubtaskId}' = $1
    ORDER BY created_at DESC LIMIT $2`, [String(taskId), Math.max(1, Math.min(100, limit))]);
  return r ? r.rows.map((x) => x.record).filter(Boolean) : [];
}

/**
 * What the Run Automation page (/revision-tracker) lists, from the stored runs:
 * the newest edit runs started from that page (payload.tedManual), and the
 * undo runs of edit runs. Webhook / sub-task runs are not the page's: they
 * live on Activity and Revisions (user, 6 Nov 2026).
 * The in-memory job list starts empty after a deploy; this does not.
 * @returns {Promise<object[]>} job records, newest first
 */
async function tedAutomationRecords(limit = 60) {
  const n = Math.max(1, Math.min(200, Number(limit) || 60));
  const [edits, undos] = await Promise.all([
    q(`SELECT record FROM job_runs WHERE type = 'edit'
        AND COALESCE(record #>> '{payload,tedSubtaskId}', '') <> ''
        AND record #>> '{payload,tedManual}' = 'true'
        ORDER BY created_at DESC LIMIT $1`, [n]),
    q(`SELECT record FROM job_runs WHERE type = 'restore'
        AND COALESCE(record #>> '{payload,undoOfJob}', '') <> ''
        ORDER BY created_at DESC LIMIT $1`, [n]),
  ]);
  return [...(edits ? edits.rows : []), ...(undos ? undos.rows : [])].map((x) => x.record).filter(Boolean);
}

/**
 * The newest finished TED revision runs, just what the time estimate needs
 * (lib/ted/estimate.js): start, finish, and how many changes each had to do.
 * The in-memory job list starts empty after a deploy; this does not.
 */
async function recentTedRunTimes(limit = 30) {
  const r = await q(`SELECT jsonb_build_object(
      'draftId', record->>'draftId', 'type', 'edit', 'status', status,
      'noChange', record->'noChange', 'startedAt', record->>'startedAt', 'finishedAt', record->>'finishedAt',
      'payload', jsonb_build_object('source', record #>> '{payload,source}'),
      'tedChecklist', jsonb_build_object('items', COALESCE((SELECT jsonb_agg(jsonb_build_object('action', e->>'action'))
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(record #> '{tedChecklist,items}') = 'array' THEN record #> '{tedChecklist,items}' ELSE '[]'::jsonb END) e), '[]'::jsonb))
    ) AS run FROM job_runs WHERE type = 'edit' AND status = 'done'
    AND record #>> '{payload,source}' = 'ted-subtask'
    ORDER BY finished_at DESC NULLS LAST LIMIT $1`, [Math.max(1, Math.min(100, limit))]);
  return r ? r.rows.map((x) => x.run).filter(Boolean) : [];
}

/**
 * The same, for pre-release ("perform-pr") and onboarding QA runs: just what
 * lib/ted/estimate.js reads, so a test run or a re-run of a few checks can be told apart.
 */
async function recentRunTimes(type, limit = 30) {
  const r = await q(`SELECT jsonb_build_object(
      'draftId', record->>'draftId', 'type', type, 'status', status,
      'startedAt', record->>'startedAt', 'finishedAt', record->>'finishedAt',
      'scopedTo', COALESCE(record->'scopedTo', '[]'::jsonb),
      'payload', jsonb_build_object('dryRun', record #> '{payload,dryRun}', 'only', COALESCE(record #> '{payload,only}', '[]'::jsonb))
    ) AS run FROM job_runs WHERE type = $1 AND status = 'done'
    ORDER BY finished_at DESC NULLS LAST LIMIT $2`, [String(type), Math.max(1, Math.min(100, limit))]);
  return r ? r.rows.map((x) => x.run).filter(Boolean) : [];
}

/**
 * Which of these draft ids have a stored run.
 *
 * The history screen offers a link to a job only when that job can actually be
 * opened; before this it asked the in-memory map, so every link disappeared on
 * a restart even though the run was recorded here.
 */
async function jobRunsExist(draftIds) {
  const ids = [...new Set((draftIds || []).map((s) => String(s || "")).filter(Boolean))];
  if (!ids.length) return new Set();
  const r = await q("SELECT draft_id FROM job_runs WHERE draft_id = ANY($1)", [ids]);
  return new Set(r ? r.rows.map((x) => x.draft_id) : []);
}

/**
 * What these runs actually ended as, keyed by draft id.
 *
 * The client pool is only ever written by a job that is live in memory. A job
 * that dies with the process, or whose last write does not land, leaves its
 * client reading "Building" for good — every one of the six rows claiming it on
 * 30 September belonged to a run that had finished or no longer existed. This is
 * what lets the pool answer with the truth instead.
 */
async function jobRunStatuses(draftIds) {
  const ids = [...new Set((draftIds || []).map((x) => String(x || "")).filter(Boolean))];
  if (!ids.length) return new Map();
  const r = await q(
    "SELECT draft_id, COALESCE(NULLIF(status, ''), record->>'status') AS status," +
    " COALESCE(record->>'finishedAt', '') AS finished_at" +
    " FROM job_runs WHERE draft_id = ANY($1)", [ids]);
  const out = new Map();
  for (const row of (r ? r.rows : [])) out.set(row.draft_id, { status: row.status || "", finishedAt: row.finished_at || "" });
  return out;
}

/**
 * How many runs belong to each client, counted where the runs are.
 *
 * The pool kept its own tally, incremented on every flush that wrote a different
 * draft id than the one before. A build and its services job write alternately,
 * so each swap looked like a new run: Elevate read 254 against eight stored runs.
 * A run that never reached a flush was never counted at all, which is the same
 * mistake from the other side — Contour read three against four.
 *
 * A run is attributed by its REPOSITORY, which is what a pool row is, and only by
 * beta site when it names no repository. Counting purely by site would hand the
 * same runs to two rows wherever a clone and its original share a beta site: both
 * NUVO rows read 66, though all 66 name one repo and the other is a test repo
 * that does not exist. Of 278 stored runs, 171 name a repo and exactly one names
 * a site without one.
 *
 * @returns {{byRepo: Map<string, number>, bySite: Map<string, number>}} repo keys
 *   are lowercased; site keys are clientKey() form.
 */
// ------------------------------------------------------ TED client grouping ---
//
// The Clients screen groups by TED client (lib/ted-client-id.js). These are the reads it needs:
// the newest run of each TED client, which stored rows' runs belong to a TED client, and — for a
// repository whose newest run turned out to be some TED client's — the newest run left in it that
// belongs to nobody (a test run on the team site, say).

const SLIM_RECORD = `CASE WHEN jsonb_typeof(record->'payload') = 'object'
            THEN (record - $1::text[]) || jsonb_build_object('payload', (record->'payload') - $2::text[])
            ELSE record - $1::text[] END`;
// The pool rows show "step 3/9", so these keep steps (LIST_OMIT drops it for the Activity list).
const POOL_OMIT = LIST_OMIT.filter((f) => f !== "steps" && !LIST_ONLY_OMIT.includes(f));
const REPO_SQL = `lower(COALESCE(NULLIF(repo,''), NULLIF(record->'payload'->>'betaSiteRepo',''), NULLIF(record->'payload'->>'githubRepo','')))`;

/** Newest run (slim record) and run count of every TED client — every job type unless `types` says otherwise. */
async function tedPoolGroups(types = null) {
  const byType = Array.isArray(types) && types.length;
  const r = await q(
    `SELECT DISTINCT ON (ted_client_id) ted_client_id::text AS ted_id, ${SLIM_RECORD} AS record,
            count(*) OVER (PARTITION BY ted_client_id)::int AS n
       FROM job_runs WHERE ted_client_id IS NOT NULL ${byType ? "AND type = ANY($3::text[])" : ""}
      ORDER BY ted_client_id, created_at DESC NULLS LAST`,
    byType ? [POOL_OMIT, PAYLOAD_OMIT, types] : [POOL_OMIT, PAYLOAD_OMIT]);
  return r ? r.rows.map((x) => ({ tedClientId: Number(x.ted_id), record: x.record, runs: x.n })) : [];
}

/** TED client id -> every beta-site key its runs used (a client can have built on more than one). */
async function tedClientKeys() {
  const r = await q(
    `SELECT ted_client_id::text AS ted_id, array_agg(DISTINCT client_key) AS keys
       FROM job_runs WHERE ted_client_id IS NOT NULL AND client_key <> '' GROUP BY 1`);
  return new Map((r ? r.rows : []).map((x) => [Number(x.ted_id), x.keys || []]));
}

/** draftId -> TED client id, for the runs that have one. */
async function tedIdsForDrafts(draftIds) {
  const ids = [...new Set((draftIds || []).map(String).filter(Boolean))];
  if (!ids.length) return new Map();
  const r = await q("SELECT draft_id, ted_client_id::text AS ted_id FROM job_runs WHERE draft_id = ANY($1) AND ted_client_id IS NOT NULL", [ids]);
  return new Map((r ? r.rows : []).map((x) => [x.draft_id, Number(x.ted_id)]));
}

/** For each repository key: its newest run that belongs to no TED client, and how many such runs. */
async function unlinkedNewestByRepo(repos, types) {
  const keys = [...new Set((repos || []).map((x) => String(x || "").toLowerCase()).filter(Boolean))];
  if (!keys.length) return new Map();
  const r = await q(
    `SELECT DISTINCT ON (k) k, ${SLIM_RECORD} AS record, count(*) OVER (PARTITION BY k)::int AS n
       FROM (SELECT ${REPO_SQL} AS k, record, created_at FROM job_runs
              WHERE ted_client_id IS NULL AND type = ANY($4::text[])) runs
      WHERE k = ANY($3::text[])
      ORDER BY k, created_at DESC NULLS LAST`,
    [POOL_OMIT, PAYLOAD_OMIT, keys, types]);
  return new Map((r ? r.rows : []).map((x) => [x.k, { record: x.record, runs: x.n }]));
}

/** Runs with no TED client yet, oldest first, with what a lookup needs. */
async function runsMissingTedClient(limit = 500) {
  const r = await q(
    `SELECT draft_id, type, business_name, ${REPO_SQL} AS repo, record->'payload' AS payload, record->'paused' AS paused, record->>'siteId' AS site_id
       FROM job_runs WHERE ted_client_id IS NULL ORDER BY created_at NULLS FIRST LIMIT $1`,
    [Math.max(1, Math.min(5000, Number(limit) || 500))]);
  return r ? r.rows : [];
}

/** Links a run to its TED client, in the column and in the record; never replaces an existing link. */
async function setRunTedClient(draftId, tedClientId) {
  const id = Number(tedClientId);
  if (!draftId || !(id > 0)) return false;
  // $2 and $3 are the same id: one parameter cannot be both bigint and text in one statement.
  const r = await q(
    `UPDATE job_runs SET ted_client_id = $2::bigint,
            record = CASE WHEN jsonb_typeof(record->'payload') = 'object'
                          THEN jsonb_set(record, '{payload,tedClientId}', to_jsonb($3::text)) ELSE record END
      WHERE draft_id = $1 AND ted_client_id IS NULL`,
    [String(draftId), id, String(id)]);
  return !!(r && r.rowCount);
}

/**
 * Per TED client, what the Clients screen shows beside the pool row: when its beta site was first
 * built (the client "arrived" then, not at its latest run), and its newest run of any type.
 */
async function poolClientExtras() {
  const r = await q(
    `SELECT ted_client_id::text AS ted_id,
            min(created_at) FILTER (WHERE type = 'build' AND status = 'done') AS first_build_at,
            (array_agg(type ORDER BY created_at DESC NULLS LAST))[1] AS last_type,
            (array_agg(record->'payload'->>'source' ORDER BY created_at DESC NULLS LAST))[1] AS last_source,
            (array_agg(status ORDER BY created_at DESC NULLS LAST))[1] AS last_status,
            max(created_at) AS last_at
       FROM job_runs WHERE ted_client_id IS NOT NULL GROUP BY 1`);
  return new Map((r ? r.rows : []).map((x) => [Number(x.ted_id), {
    firstBuildAt: x.first_build_at, lastType: x.last_type, lastSource: x.last_source,
    lastStatus: x.last_status, lastAt: x.last_at,
  }]));
}

/** Runs and failures per type (and payload source, which decides a content edit) over the last `days`. */
async function jobTypeStats(days = 30) {
  const r = await q(
    `SELECT type, record->'payload'->>'source' AS source, count(*)::int AS n,
            count(*) FILTER (WHERE status = 'error')::int AS failed
       FROM job_runs WHERE created_at > now() - ($1::int * interval '1 day') GROUP BY 1, 2`,
    [Math.max(1, Math.min(365, Number(days) || 30))]);
  return r ? r.rows : [];
}

async function runCountsByClient() {
  const r = await q(
    "SELECT lower(COALESCE(NULLIF(record->>'repo',''), NULLIF(record->'payload'->>'betaSiteRepo',''))) AS repo," +
    "       client_key, count(*)::int AS n" +
    "  FROM job_runs GROUP BY 1, 2");
  const byRepo = new Map(), bySite = new Map();
  for (const row of (r ? r.rows : [])) {
    const add = (m, k) => { if (k) m.set(k, (m.get(k) || 0) + row.n); };
    if (row.repo) add(byRepo, row.repo);
    else add(bySite, row.client_key);   // only runs with no repo of their own
  }
  return { byRepo, bySite };
}

// ------------------------------------------------------ designer artifacts ---

/**
 * Record an uploaded artifact.
 *
 * One row per upload attempt, not per job: a designer whose zip fails
 * validation uploads again, and both rows stay. A rejected artifact is the
 * evidence behind its rejection, so it is written even when it is unusable.
 *
 * @returns {Promise<object|null>} the row, or null when history is off
 */
async function createArtifact({ draftId, clientKey: key, uploadedBy, fileName, sizeBytes, status, report, unpackDir }) {
  const r = await q(
    `INSERT INTO designer_artifacts
       (draft_id, client_key, uploaded_by, file_name, size_bytes, status, report, unpack_dir)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING id, draft_id, client_key, status, created_at`,
    [String(draftId || ""), clientKey(key || ""), String(uploadedBy || ""), String(fileName || ""),
      Number(sizeBytes) || 0, String(status || "uploaded"), JSON.stringify(report || {}), String(unpackDir || "")]);
  return r && r.rows[0] ? r.rows[0] : null;
}

/** Move an artifact along: validated, rejected, or shipped. */
async function setArtifactStatus(id, status, extra = {}) {
  const shipped = status === "shipped";
  const r = await q(
    `UPDATE designer_artifacts
        SET status = $2,
            report = COALESCE($3, report),
            version = COALESCE($4, version),
            shipped_at = CASE WHEN $5 THEN now() ELSE shipped_at END
      WHERE id = $1
      RETURNING id, status, version`,
    [Number(id), String(status),
      extra.report ? JSON.stringify(extra.report) : null,
      Number.isFinite(extra.version) ? extra.version : null,
      shipped]);
  return r && r.rows[0] ? r.rows[0] : null;
}

/** One artifact by id, or null. */
async function readArtifact(id) {
  const r = await q("SELECT * FROM designer_artifacts WHERE id = $1", [Number(id) || 0]);
  return r && r.rows[0] ? r.rows[0] : null;
}

/** Every artifact for one client (beta host), newest first. */
async function listArtifactsByClient(clientKey) {
  const r = await q(
    "SELECT * FROM designer_artifacts WHERE client_key = $1 ORDER BY created_at DESC LIMIT 200",
    [String(clientKey || "").toLowerCase()]);
  return r ? r.rows : [];
}

/** Every artifact for one run, newest first. */
async function listArtifacts(draftId) {
  const r = await q(
    "SELECT * FROM designer_artifacts WHERE draft_id = $1 ORDER BY created_at DESC",
    [String(draftId || "")]);
  return r ? r.rows : [];
}

/**
 * Clients with an artifact that has not shipped.
 *
 * The clients list shows a badge from this — "waiting on a designer" is a state
 * somebody has to be able to see without opening every job.
 */
async function clientsAwaitingDesigner() {
  // Only an upload somebody can still approve counts. "Not shipped" also took in
  // rejected zips, which can never ship, and uploads a later one replaced:
  // Elevate read "2 pending" for two uploads of the same run, NUVO "10" for
  // rejects and uploads older than five later ships. So: validated, the newest
  // per run, and newer than anything already shipped for that client.
  const r = await q(
    `WITH latest AS (
       SELECT DISTINCT ON (draft_id) id, draft_id, client_key, status, created_at
         FROM designer_artifacts
        WHERE client_key <> ''
        ORDER BY draft_id, created_at DESC
     ), last_ship AS (
       SELECT client_key, max(shipped_at) AS at
         FROM designer_artifacts WHERE status = 'shipped' GROUP BY client_key
     )
     SELECT l.client_key, count(*) AS pending, max(l.created_at) AS latest
       FROM latest l LEFT JOIN last_ship s ON s.client_key = l.client_key
      WHERE l.status = 'validated' AND (s.at IS NULL OR l.created_at > s.at)
      GROUP BY l.client_key`);
  return r ? r.rows : [];
}

// ------------------------------------------------------------------ reads ---

/**
 * Every client we have ever recorded a generation for, busiest-recent first.
 *
 * The landing data for the history browser: one row per client with enough to
 * decide whether to open it, and never the pages themselves — a client with
 * forty versions must not drag forty megabytes of HTML into a list screen.
 */
async function listClients({ limit = 500, offset = 0, q: search = "" } = {}) {
  const like = String(search || "").trim();
  const r = await q(
    `SELECT c.client_key, c.beta_site_url, c.existing_site,
            COUNT(g.id)                                  AS versions,
            COUNT(g.id) FILTER (WHERE g.status = 'done')  AS done_versions,
            MAX(g.version)                               AS latest_version,
            MAX(g.created_at)                            AS last_run_at
     FROM clients c
     JOIN generations g ON g.client_id = c.id
     WHERE ($1 = '' OR c.client_key ILIKE '%' || $1 || '%')
     GROUP BY c.id
     ORDER BY MAX(g.created_at) DESC NULLS LAST
     LIMIT $2 OFFSET $3`,
    [like, Math.max(1, Math.min(500, Number(limit) || 500)), Math.max(0, Number(offset) || 0)]);
  if (!r) return [];
  return r.rows.map((x) => ({
    clientKey: x.client_key,
    betaSiteUrl: x.beta_site_url,
    existingSite: x.existing_site,
    versions: Number(x.versions) || 0,
    doneVersions: Number(x.done_versions) || 0,
    latestVersion: Number(x.latest_version) || 0,
    lastRunAt: x.last_run_at,
  }));
}

/**
 * How many clients we hold history for, matching the same optional search.
 *
 * Counted in the database rather than by measuring the list, because the list
 * is a page: "12 clients" has to mean twelve clients, not twelve rows sent.
 */
async function countClients(search = "") {
  const r = await q(
    `SELECT count(*)::int AS n FROM (
       SELECT c.id FROM clients c
       JOIN generations g ON g.client_id = c.id
       WHERE ($1 = '' OR c.client_key ILIKE '%' || $1 || '%')
       GROUP BY c.id) t`,
    [String(search || "").trim()]);
  return r && r.rows[0] ? r.rows[0].n : 0;
}

/** How many generations one client has. */
async function countVersions(betaOrKey) {
  const r = await q(
    `SELECT count(*)::int AS n FROM generations g
     JOIN clients c ON c.id = g.client_id WHERE c.client_key = $1`,
    [clientKey(betaOrKey)]);
  return r && r.rows[0] ? r.rows[0].n : 0;
}

/**
 * A client's versions, newest first, with page slugs.
 *
 * Default limit is high enough that the callers written before paging existed
 * keep their old behaviour; the history screen passes a real page size.
 */
async function listVersions(betaOrKey, { limit = 500, offset = 0 } = {}) {
  const key = clientKey(betaOrKey);
  const r = await q(
    `SELECT g.version, g.engine, g.status, g.job_draft_id, g.created_at, g.finished_at,
            c.beta_site_url, c.existing_site,
            COALESCE(json_agg(json_build_object('slug', p.slug, 'size', p.size_bytes)
                              ORDER BY p.slug) FILTER (WHERE p.id IS NOT NULL), '[]') AS pages
     FROM clients c
     JOIN generations g ON g.client_id = c.id
     LEFT JOIN pages p ON p.generation_id = g.id
     WHERE c.client_key = $1
     GROUP BY g.id, c.id
     ORDER BY g.version DESC
     LIMIT $2 OFFSET $3`,
    [key, Math.max(1, Math.min(500, Number(limit) || 500)), Math.max(0, Number(offset) || 0)]);
  return r ? r.rows : [];
}

/** One stored page's HTML, or null. */
async function readPage(betaOrKey, version, slug) {
  const key = clientKey(betaOrKey);
  const r = await q(
    `SELECT p.html_gz FROM pages p
     JOIN generations g ON g.id = p.generation_id
     JOIN clients c ON c.id = g.client_id
     WHERE c.client_key = $1 AND g.version = $2 AND p.slug = $3`,
    [key, Number(version) || 0, String(slug)]);
  if (!r || !r.rows[0]) return null;
  try { return zlib.gunzipSync(r.rows[0].html_gz).toString("utf8"); }
  catch (e) { return null; }
}

/**
 * The client + version a job wrote, by its draft id — for the paths that hold a
 * job id and need the stored pages. A container redeploy wipes generated/, so a
 * disk path is not enough to find a build's output; this is.
 */
async function findGenerationByJob(draftId) {
  const r = await q(
    `SELECT c.client_key, g.version, g.id AS gen_id,
            COALESCE(json_agg(p.slug ORDER BY p.slug) FILTER (WHERE p.id IS NOT NULL), '[]') AS slugs
     FROM generations g
     JOIN clients c ON c.id = g.client_id
     LEFT JOIN pages p ON p.generation_id = g.id
     WHERE g.job_draft_id = $1
     GROUP BY c.id, g.id
     ORDER BY g.version DESC
     LIMIT 1`,
    [String(draftId || "")]);
  return r && r.rows[0] ? r.rows[0] : null;
}

// ------------------------------------------------------------ page scans ---

/** Open a scan row before the slow part, so the screen can show it running. */
async function startScan({ clientKey: key, repo, liveUrl, betaUrl }) {
  const r = await q(
    "INSERT INTO site_scans (client_key, repo, live_url, beta_url, status) VALUES ($1, $2, $3, $4, 'running') RETURNING id",
    [String(key || ""), repo || null, String(liveUrl || ""), betaUrl || null]);
  return r && r.rows[0] ? r.rows[0].id : null;
}

async function finishScan(id, { status, totals = null, result = null, error = null }) {
  await q(
    "UPDATE site_scans SET status = $2, totals = $3, result = $4, error = $5, finished_at = now() WHERE id = $1",
    [Number(id), status, totals ? JSON.stringify(totals) : null, result ? JSON.stringify(result) : null, error]);
}

/**
 * Scans a dead process left "running" (the same redeploy that strands job runs). A scan takes a
 * minute or two, so one started before this process and still running at the end of the grace
 * period belonged to a task that is gone. Left alone, the client's latest scan reads "running"
 * and a new one is refused for 15 minutes.
 * @returns {Promise<{id: string, client_key: string}[]>}
 */
async function interruptStaleScans(before, reason = "interrupted by a server restart") {
  const r = await q(
    "UPDATE site_scans SET status = 'error', error = $2, finished_at = now() WHERE status = 'running' AND created_at < $1 RETURNING id, client_key, live_url, beta_url",
    [before, reason]);
  return r ? r.rows : [];
}

/**
 * A scan that could not start (no live site, a test run, a refused request) stored as an error row, so
 * the client's latest scan says why rather than nothing: Elevate (2026-10-14) had no scan row at all,
 * and the screens could only offer "Scan" without saying a scan had ever been asked for.
 */
async function recordScanNotStarted({ clientKey: key, repo = null, liveUrl = "", betaUrl = null, reason }) {
  if (!key) return null;
  const r = await q(
    "INSERT INTO site_scans (client_key, repo, live_url, beta_url, status, error, finished_at) VALUES ($1, $2, $3, $4, 'error', $5, now()) RETURNING id",
    [String(key), repo || null, String(liveUrl || ""), betaUrl || null, "Not started: " + String(reason || "unknown reason")]);
  return r && r.rows[0] ? r.rows[0].id : null;
}

/**
 * Clients (with a TED id) that have never had a finished scan and no attempt in the last `hours`:
 * the scan sweep's queue, oldest client first. A client whose last attempt failed is tried again
 * after `hours`, so a live site added in TED later still gets scanned.
 */
async function clientsNeedingScan(limit = 2, hours = 24) {
  const r = await q(
    `SELECT c.client_key, c.ted_client_id::text AS ted_id FROM clients c
      WHERE c.ted_client_id IS NOT NULL AND c.client_key <> ''
        AND NOT EXISTS (SELECT 1 FROM site_scans s WHERE s.client_key = c.client_key AND s.status = 'done')
        AND NOT EXISTS (SELECT 1 FROM site_scans s WHERE s.client_key = c.client_key AND s.created_at > now() - make_interval(hours => $2))
      ORDER BY c.client_key LIMIT $1`, [Number(limit), Number(hours)]);
  return r ? r.rows.map((x) => ({ clientKey: x.client_key, tedClientId: Number(x.ted_id) })) : [];
}

/** The newest scan for one client, whatever its state, or null. */
async function latestScan(key) {
  const r = await q(
    "SELECT * FROM site_scans WHERE client_key = $1 ORDER BY created_at DESC LIMIT 1", [String(key || "")]);
  return r && r.rows[0] ? r.rows[0] : null;
}

/** One scan by id, or null: the TED rescan webhook's status read. */
async function readScan(id) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return null;
  const r = await q("SELECT id, client_key, status, totals, error, created_at, finished_at FROM site_scans WHERE id = $1", [n]);
  return r && r.rows[0] ? r.rows[0] : null;
}

/** The beta site URL stored for a TED client, or "": the fallback when TED's record has none. */
async function betaUrlOfTed(tedId) {
  const r = await q("SELECT beta_site_url FROM clients WHERE ted_client_id = $1 AND COALESCE(beta_site_url, '') <> '' ORDER BY client_key LIMIT 1", [Number(tedId)]);
  return r && r.rows[0] ? String(r.rows[0].beta_site_url) : "";
}

/** Totals of each client's newest finished scan, for the clients list: Map client_key -> totals. */
async function latestScanTotals() {
  const r = await q(
    "SELECT DISTINCT ON (client_key) client_key, totals, finished_at FROM site_scans" +
    " WHERE status = 'done' ORDER BY client_key, created_at DESC");
  return new Map((r ? r.rows : []).map((x) => [x.client_key, { ...x.totals, scannedAt: x.finished_at }]));
}

// ------------------------------------------------------------ designs ---

async function saveDesign({ clientKey: key, source, artifactId = null, tedRequestId = null, jobId, brief, kind = "theme" }) {
  const r = await q(
    "INSERT INTO client_designs (client_key, source, artifact_id, ted_request_id, job_id, brief, kind) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
    [String(key || ""), source, artifactId, tedRequestId, String(jobId || ""), String(brief || ""), kind === "tweak" ? "tweak" : "theme"]);
  return r && r.rows[0] ? r.rows[0].id : null;
}

/** The client's current design brief, or null when no mockup was ever applied. */
async function latestDesign(key, { theme = false } = {}) {
  // theme: the newest design for the whole site, skipping tweaks described in words (migration 014).
  const r = await q(`SELECT * FROM client_designs WHERE client_key = $1${theme ? " AND COALESCE(kind, 'theme') = 'theme'" : ""} ORDER BY created_at DESC LIMIT 1`, [String(key || "")]);
  return r && r.rows[0] ? r.rows[0] : null;
}

/**
 * A client row id, read only. upsertClient() would also overwrite the stored
 * onboarding answers with whatever it is handed — {} from a caller that has none.
 */
/** The client's existing (live) website as the build tool recorded it from the onboarding run, or null. */
async function existingSiteOf(key) {
  const r = await q("SELECT existing_site FROM clients WHERE client_key = $1", [clientKey(key)]);
  const v = r && r.rows[0] ? String(r.rows[0].existing_site || "").trim() : "";
  return v || null;
}

async function clientIdOf(key) {
  const r = await q("SELECT id FROM clients WHERE client_key = $1", [clientKey(key)]);
  return r && r.rows[0] ? r.rows[0].id : null;
}

/** The engine of the client's first stored version ("beta-import" = a beta the build tool did not build), or null. */
async function firstEngineOf(key) {
  const r = await q(
    `SELECT g.engine FROM generations g JOIN clients c ON c.id = g.client_id
      WHERE c.client_key = $1 ORDER BY g.version ASC LIMIT 1`, [clientKey(key)]);
  return r && r.rows[0] ? r.rows[0].engine : null;
}

/** The TED client id stored for this client, or null. */
async function tedIdOfClient(key) {
  const r = await q("SELECT ted_client_id FROM clients WHERE client_key = $1", [clientKey(key)]);
  return r && r.rows[0] && r.rows[0].ted_client_id ? Number(r.rows[0].ted_client_id) : null;
}

/**
 * The slugs of every page this client has stored: latestPages() without reading (and unzipping) every page.
 * built: only pages with a real stored copy, leaving out slugs stored only as an empty placeholder stub
 * (lib/placeholder.js) — those are still to build.
 */
async function latestSlugs(key, { built = false } = {}) {
  const r = await q(
    `SELECT DISTINCT p.slug FROM pages p JOIN generations g ON g.id = p.generation_id JOIN clients c ON c.id = g.client_id
      WHERE c.client_key = $1 ${built ? "AND p.placeholder IS NOT TRUE" : ""} ORDER BY p.slug`, [clientKey(key)]);
  return (r ? r.rows : []).map((x) => x.slug);
}

/** Slugs whose newest stored copy is an empty placeholder stub: shown as "Page is empty", built from the live page. */
async function placeholderSlugs(key) {
  const r = await q(
    `SELECT slug FROM (SELECT DISTINCT ON (p.slug) p.slug, p.placeholder
       FROM pages p JOIN generations g ON g.id = p.generation_id JOIN clients c ON c.id = g.client_id
      WHERE c.client_key = $1 ORDER BY p.slug, g.version DESC) x WHERE x.placeholder IS TRUE ORDER BY slug`, [clientKey(key)]);
  return (r ? r.rows : []).map((x) => x.slug);
}

/**
 * Fill pages.placeholder for rows stored before migration 021, a batch at a time (the HTML is gzipped, so SQL
 * cannot tell). Runs once at boot, in the background; a failure only leaves rows NULL (= not a stub).
 */
async function backfillPlaceholders({ batch = 200 } = {}) {
  let n = 0, stubs = 0;
  for (;;) {
    const r = await q("SELECT id, html_gz FROM pages WHERE placeholder IS NULL ORDER BY id LIMIT $1", [batch]);
    const rows = r ? r.rows : [];
    if (!rows.length) break;
    const yes = [], no = [];
    for (const x of rows) {
      let stub = false;
      try { stub = isPlaceholderHtml(zlib.gunzipSync(x.html_gz).toString("utf8")); } catch (e) { /* unreadable = not a stub */ }
      (stub ? yes : no).push(x.id);
    }
    if (yes.length) await q("UPDATE pages SET placeholder = true WHERE id = ANY($1)", [yes]);
    if (no.length) await q("UPDATE pages SET placeholder = false WHERE id = ANY($1)", [no]);
    n += rows.length; stubs += yes.length;
  }
  if (n) console.log(`history db: placeholder backfill checked ${n} stored page(s), ${stubs} empty placeholder(s)`);
  return { checked: n, placeholders: stubs };
}

/** The newest stored copy of every page this client has, whichever version it is in. */
async function latestPages(key) {
  const r = await q(
    `SELECT DISTINCT ON (p.slug) p.slug, p.html_gz, g.version
       FROM pages p JOIN generations g ON g.id = p.generation_id JOIN clients c ON c.id = g.client_id
      WHERE c.client_key = $1 ORDER BY p.slug, g.version DESC`, [clientKey(key)]);
  return (r ? r.rows : []).map((x) => ({ slug: x.slug, version: x.version, html: zlib.gunzipSync(x.html_gz).toString("utf8") }));
}

// ---------------------------------------------------------- reminders ---

/**
 * Raise a reminder, or refresh the open one of the same kind about the same
 * thing. Never stacks: a site shows one "pages still to build", not one per build.
 */
async function raiseReminder({ clientKey: key, kind, ref = "", title, message = "", link = "", meta = {} }) {
  const r = await q(
    `INSERT INTO client_reminders (client_key, kind, ref, title, message, link, meta)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (client_key, kind, ref) WHERE status = 'open'
     DO UPDATE SET title = EXCLUDED.title, message = EXCLUDED.message, link = EXCLUDED.link,
                   meta = EXCLUDED.meta, updated_at = now(), read_at = NULL
     RETURNING id`,
    [String(key || ""), kind, String(ref || ""), title, message, link, JSON.stringify(meta || {})]);
  return r && r.rows[0] ? r.rows[0].id : null;
}

/** Close open reminders: by id, or every open one of a kind for a site (and ref). */
async function closeReminders({ id = null, clientKey: key = null, kind = null, ref = null, status = "done" }) {
  if (id) {
    await q("UPDATE client_reminders SET status = $2, closed_at = now(), updated_at = now() WHERE id = $1 AND status = 'open'", [Number(id), status]);
    return;
  }
  await q(
    `UPDATE client_reminders SET status = $4, closed_at = now(), updated_at = now()
      WHERE status = 'open' AND client_key = $1 AND kind = $2 AND ($3::text IS NULL OR ref = $3)`,
    [String(key || ""), kind, ref, status]);
}

/** Mark reminders read: these ids, or every open one. A refreshed reminder (raised again) reads as new. */
async function markRemindersRead(ids = null) {
  if (Array.isArray(ids) && ids.length) {
    await q("UPDATE client_reminders SET read_at = now() WHERE id = ANY($1::bigint[]) AND read_at IS NULL", [ids.map(Number)]);
  } else {
    await q("UPDATE client_reminders SET read_at = now() WHERE status = 'open' AND read_at IS NULL");
  }
}

/** Open reminders, newest first — every site's, or one site's. */
async function listReminders({ clientKey: key = null, status = "open", limit = 200, offset = 0 } = {}) {
  const r = await q(
    `SELECT * FROM client_reminders
      WHERE ($1::text IS NULL OR client_key = $1) AND ($2::text IS NULL OR status = $2)
      ORDER BY updated_at DESC, id DESC LIMIT $3 OFFSET $4`,
    [key, status, Math.max(1, Math.min(500, Number(limit) || 200)), Math.max(0, Number(offset) || 0)]);
  return r ? r.rows : [];
}

/** How many open reminders there are, and how many of them nobody has read — the bell's badge. */
async function countReminders({ clientKey: key = null } = {}) {
  const r = await q(
    `SELECT count(*)::int AS open, count(*) FILTER (WHERE read_at IS NULL)::int AS unread
       FROM client_reminders WHERE status = 'open' AND ($1::text IS NULL OR client_key = $1)`, [key]);
  return r && r.rows[0] ? r.rows[0] : { open: 0, unread: 0 };
}

// ------------------------------------------------------ content sections ---
// Writer vs Claude copy per section per build (migrations/007). Never throws:
// like the rest of history, a failed write must not fail a build.

const J = (v) => (v == null ? null : JSON.stringify(v));

async function saveContentSection(r) {
  const res = await q(
    `INSERT INTO content_sections (job_draft_id, client_key, section_id, page, mode, used_source,
       writer_content, claude_content, writer_gate, claude_gate, writer_error, claude_error,
       fallback_reason, writer_ms, claude_ms, path, edited_content, edited_gate, preservation, edit_ms, edit_error)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
     ON CONFLICT (job_draft_id, section_id) DO UPDATE SET
       mode = EXCLUDED.mode, used_source = EXCLUDED.used_source,
       writer_content = EXCLUDED.writer_content, claude_content = EXCLUDED.claude_content,
       writer_gate = EXCLUDED.writer_gate, claude_gate = EXCLUDED.claude_gate,
       writer_error = EXCLUDED.writer_error, claude_error = EXCLUDED.claude_error,
       fallback_reason = EXCLUDED.fallback_reason, writer_ms = EXCLUDED.writer_ms,
       claude_ms = EXCLUDED.claude_ms, path = EXCLUDED.path, edited_content = EXCLUDED.edited_content,
       edited_gate = EXCLUDED.edited_gate, preservation = EXCLUDED.preservation, edit_ms = EXCLUDED.edit_ms,
       edit_error = EXCLUDED.edit_error, scores = NULL, scored_at = NULL
     RETURNING id`,
    [r.draftId, r.clientKey || null, r.sectionId, r.page || null, r.mode, r.usedSource || null,
      J(r.writerContent), J(r.claudeContent), J(r.writerGate), J(r.claudeGate),
      r.writerError || null, r.claudeError || null, r.fallbackReason || null,
      r.writerMs == null ? null : Math.round(r.writerMs), r.claudeMs == null ? null : Math.round(r.claudeMs),
      r.path || null, J(r.editedContent), J(r.editedGate), J(r.preservation),
      r.editMs == null ? null : Math.round(r.editMs), r.editError || null]);
  return res ? res.rows[0].id : null;
}

async function listContentSections(draftId) {
  const res = await q("SELECT * FROM content_sections WHERE job_draft_id = $1 ORDER BY id", [draftId]);
  return res ? res.rows : [];
}

async function saveContentScores(id, scores) {
  await q("UPDATE content_sections SET scores = $2, scored_at = now() WHERE id = $1", [id, J(scores)]);
}

// Created here so it shares this module's pool; server.js sets where its events go (TED).
const registry = createRegistry({ q: (sql, params) => q(sql, params) });


/**
 * One row per check of a ship-gate run (lib/qa/ship-gate.js). Never throws: the gate's verdict
 * still decides the job when the database is down; only the record is lost.
 */
async function saveShipGate({ jobId, jobType, repo, siteUrl, round = 0, gate }) {
  if (!gate || !Array.isArray(gate.checks)) return 0;
  let n = 0;
  for (const c of gate.checks) {
    const r = await q("INSERT INTO ship_gate_results (job_id, job_type, repo, site_url, round, verdict, check_id, result, mode, detail, evidence) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)", [String(jobId), jobType || null, repo || null, siteUrl || null, round, gate.verdict, c.id, c.result, c.mode,
      String(c.detail || '').slice(0, 2000), JSON.stringify(c.evidence || {}).slice(0, 20000)]);
    if (r) n++;
  }
  return n;
}
/** A person's answer on one gate check: was it a real issue or a false alarm? */
async function setShipGateFeedback(id, feedback) {
  if (!['real', 'false_alarm'].includes(feedback)) return false;
  return !!(await q('UPDATE ship_gate_results SET feedback = $2 WHERE id = $1', [Number(id), feedback]));
}
/** The rows of one job's gate runs, oldest first. */
async function shipGateRows(jobId) {
  const r = await q('SELECT * FROM ship_gate_results WHERE job_id = $1 ORDER BY round, id', [String(jobId)]);
  return r ? r.rows : [];
}

module.exports = {
  saveShipGate, setShipGateFeedback, shipGateRows,
  registry,
  existingSiteOf,
  jobRunStatuses,
  runCountsByClient, poolClientExtras, jobTypeStats, countFilteredRuns, jobRunFacets, runFilterConds,
  enabled, whyDisabled, reachable, migrate, clientKey,
  upsertClient, startGeneration, finishGeneration, savePage,
  listClients, countClients, listVersions, countVersions, readPage, findGenerationByJob,
  saveJobRun, saveJobRuns, listJobRuns, countJobRuns, jobRunStats, readJobRun, tedSubtaskRuns, tedAutomationRecords, recentTedRunTimes, recentRunTimes, jobRunsExist, interruptStaleRuns, cancelOrphanRun, listPausedRuns, LIST_OMIT, PAYLOAD_OMIT,
  tedPoolGroups, tedClientKeys, tedIdsForDrafts, unlinkedNewestByRepo, runsMissingTedClient, setRunTedClient,
  revisionCounts,
  createArtifact, setArtifactStatus, readArtifact, listArtifacts, listArtifactsByClient, clientsAwaitingDesigner,
  startScan, finishScan, latestScan, latestScanTotals, interruptStaleScans, recordScanNotStarted, clientsNeedingScan, readScan, betaUrlOfTed,
  saveDesign, latestDesign, latestPages, latestSlugs, placeholderSlugs, backfillPlaceholders, clientIdOf, firstEngineOf, tedIdOfClient, raiseReminder, closeReminders, listReminders, countReminders, markRemindersRead,
  saveContentSection, listContentSections, saveContentScores,
  _internals: { q, getPool },
};
