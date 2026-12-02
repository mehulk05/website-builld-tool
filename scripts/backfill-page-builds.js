// One-off: fill page_builds from git history for pages built before page_builds existed (onboarding builds, service
// pages, restyles, early batch runs), so TED's Website tab stops calling them "Built outside TED".
//   node scripts/backfill-page-builds.js                       dry run, every client in page_designs
//   node scripts/backfill-page-builds.js aiviaesthetics.gogroth.com   dry run, one client
//   node scripts/backfill-page-builds.js [client] --apply      write (one transaction per client)
// Needs BUILDTOOL_DATABASE_URL and the GitHub App env the server uses (GH_APP_ID, GH_APP_INSTALLATION_ID,
// GH_APP_PRIVATE_KEY or GH_APP_PRIVATE_KEY_FILE). Re-running adds nothing already there.
"use strict";
const fs = require("fs"), crypto = require("crypto");
const { Pool } = require("pg");
const { planBackfill, outsideToTed } = require("../lib/theme-migration/gitBackfill");

const args = process.argv.slice(2), APPLY = args.includes("--apply"), ONLY = args.find((a) => !a.startsWith("--"));
const URL = process.env.BUILDTOOL_DATABASE_URL;
if (!URL) throw new Error("BUILDTOOL_DATABASE_URL not set");
const pool = new Pool({ connectionString: URL, ssl: /sslmode=disable/.test(URL) ? false : { rejectUnauthorized: false }, max: 2 });

async function ghToken() {
  const key = process.env.GH_APP_PRIVATE_KEY_FILE ? fs.readFileSync(process.env.GH_APP_PRIVATE_KEY_FILE, "utf8") : String(process.env.GH_APP_PRIVATE_KEY || "").replace(/\\n/g, "\n");
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url"), now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: "RS256", typ: "JWT" }), body = b64({ iat: now - 60, exp: now + 540, iss: process.env.GH_APP_ID });
  const jwt = `${head}.${body}.${crypto.sign("RSA-SHA256", Buffer.from(head + "." + body), key).toString("base64url")}`;
  const r = await fetch(`https://api.github.com/app/installations/${process.env.GH_APP_INSTALLATION_ID}/access_tokens`,
    { method: "POST", headers: { Authorization: "Bearer " + jwt, Accept: "application/vnd.github+json", "User-Agent": "g99-website-build-tool" } });
  if (!r.ok) throw new Error(`GitHub App token failed (${r.status})`);
  return (await r.json()).token;
}

async function mergedPrs(repo, token) {
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const r = await fetch(`https://api.github.com/repos/${repo}/pulls?state=closed&per_page=100&page=${page}`,
      { headers: { Authorization: "token " + token, Accept: "application/vnd.github+json", "User-Agent": "g99-website-build-tool" } });
    if (!r.ok) throw new Error(`${repo} pulls ${r.status}`);
    const list = await r.json();
    out.push(...list.map((p) => ({ number: p.number, title: p.title, merged_at: p.merged_at, html_url: p.html_url, sha: p.merge_commit_sha })));
    if (list.length < 100) break;
  }
  // The merge commit's first line lists the pages ("GitOps: … pages (a, b) (#12)"); the PR title often doesn't.
  for (const p of out) {
    if (!p.merged_at || !p.sha) continue;
    const r = await fetch(`https://api.github.com/repos/${repo}/commits/${p.sha}`,
      { headers: { Authorization: "token " + token, Accept: "application/vnd.github+json", "User-Agent": "g99-website-build-tool" } });
    if (r.ok) p.message = String(((await r.json()).commit || {}).message || "").split("\n")[0];
  }
  return out;
}

(async () => {
  const token = await ghToken();
  const q = (s, p) => pool.query(s, p);
  const clients = ONLY ? [ONLY] : (await q("SELECT DISTINCT client_key FROM page_designs ORDER BY 1")).rows.map((r) => r.client_key);
  let total = 0, moved = 0;
  for (const key of clients) {
    const jobs = (await q(`SELECT draft_id, type, repo, pr_url, started_at, finished_at FROM job_runs
      WHERE client_key = $1 AND COALESCE(repo,'') <> '' ORDER BY created_at DESC`, [key])).rows;
    const repo = jobs[0] && jobs[0].repo;
    if (!repo) { console.log(`${key}: no repo in job_runs, skipped`); continue; }
    const prs = await mergedPrs(repo, token);
    const existing = (await q("SELECT slug, source_job_id, finished_at FROM page_builds WHERE client_key = $1", [key])).rows;
    const rows = planBackfill(key, prs, jobs.filter((j) => j.repo === repo), new Set(existing.map((r) => `${r.slug}|${r.source_job_id}`)));
    const outside = (await q("SELECT slug FROM page_designs WHERE client_key = $1 AND source_job_id = 'outside-ted'", [key])).rows;
    const flips = outsideToTed(outside, [...existing, ...rows]);
    const runs = new Set(rows.map((r) => r.source_job_id));
    console.log(`${key} (${repo}): ${rows.length} build rows from ${runs.size} PRs; ${flips.length} of ${outside.length} "outside" pages → built in TED`);
    for (const r of rows) console.log(`   + ${r.slug.padEnd(34)} ${r.source_job_id.padEnd(36)} ${r.started_at ? new Date(r.started_at).toISOString() : "(no start)".padEnd(24)} → ${new Date(r.finished_at).toISOString()}`);
    for (const f of flips) console.log(`   ~ ${f.slug.padEnd(34)} outside-ted → ${f.source_job_id}`);
    total += rows.length; moved += flips.length;
    if (!APPLY || (!rows.length && !flips.length)) continue;
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      for (const r of rows) await c.query(`INSERT INTO page_builds (client_key, slug, source_job_id, kind, started_at, finished_at, pr_url, started_by, run_pages)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [r.client_key, r.slug, r.source_job_id, r.kind, r.started_at, r.finished_at, r.pr_url, r.started_by, r.run_pages]);
      // Guarded: only rows still "outside-ted", so a page shipped since is left alone.
      for (const f of flips) await c.query(`UPDATE page_designs SET source_job_id = $3, outside_built_at = NULL
        WHERE client_key = $1 AND slug = $2 AND source_job_id = 'outside-ted'`, [key, f.slug, f.source_job_id]);
      await c.query("COMMIT");
    } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
  }
  console.log(`${APPLY ? "WROTE" : "DRY RUN (add --apply to write)"}: ${total} build rows, ${moved} pages moved to built in TED`);
  await pool.end();
})().catch((e) => { console.error("FAILED", e.message); process.exit(1); });
