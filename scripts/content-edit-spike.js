#!/usr/bin/env node
// Phase C spike (PLAN.md row 22): can Claude, as an EDITOR, bring the Writer's
// copy inside the rules without rewriting it?
//
// Reuses a finished content-eval run — the same Writer drafts and the same fresh
// Claude copy — so only the edit step is new. Per section:
//   Writer passed the gate → used as is
//   Writer empty / error   → fresh Claude (from the run)
//   Writer failed the gate → Claude edits it → gate again
//                            still failing → fresh Claude (decision b)
// Then the copy actually chosen is judged blind against fresh Claude copy, and
// preservation (how much of the edit is the Writer's wording) is recorded.
//
//   node scripts/content-edit-spike.js [content-eval/<run>] [--parallel 3]

const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
for (const line of (fs.existsSync(path.join(ROOT, ".env")) ? fs.readFileSync(path.join(ROOT, ".env"), "utf8") : "").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const { scrape } = require("../lib/designgen");
const { buildFacts } = require("../lib/content/facts.js");
const { sectionsFor, textsOf } = require("../lib/content/pack-schema.js");
const { gate, preservation } = require("../lib/content/gate.js");
const { claudeEdit } = require("../lib/content/claude-edit.js");
const { judgeBoth, score } = require("../lib/content/judge.js");

const args = process.argv.slice(2);
const base = path.join(ROOT, "content-eval");
const RUN = args.find((a) => !a.startsWith("--")) || path.join(base, fs.readdirSync(base).filter((d) => fs.existsSync(path.join(base, d, "results.json"))).sort().pop());
const PARALLEL = Number((args[args.indexOf("--parallel") + 1]) || 3) || 3;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out after ${ms / 1000}s`)), ms))]);

async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

const isEmpty = (section, c) => textsOf(section, c).every(([, t]) => !String(t || "").trim());

(async () => {
  const results = JSON.parse(fs.readFileSync(path.join(RUN, "results.json"), "utf8"));
  const jobs = Object.values(JSON.parse(fs.readFileSync(path.join(ROOT, "jobs.json"), "utf8")));
  log(`spike on ${path.basename(RUN)} · ${results.length} businesses`);
  const out = [];

  for (const r of results) {
    // Answers: from the run itself (newer evals store them), else the same job, else
    // the job for the same site with the most answers (the local jobs.json is capped
    // and drops old jobs).
    const sameSite = jobs.filter((j) => (j.payload || {}).existingWebsite === r.site && Object.keys((j.payload || {}).answers || {}).length)
      .sort((a, b) => Object.keys(b.payload.answers).length - Object.keys(a.payload.answers).length);
    const job = r.answers ? { payload: { answers: r.answers } } : (jobs.find((j) => j.draftId === r.draftId) || sameSite[0]);
    if (!job) { log(`  ${r.business}: no onboarding answers found — skipped`); continue; }
    let siteText = "";
    try { siteText = (await withTimeout(scrape(r.site, () => {}), 120000, "scrape")).text || ""; }
    catch (e) { log(`  ${r.business}: ${e.message} — continuing without site text`); }
    const facts = buildFacts(job.payload.answers, siteText);
    const specs = sectionsFor(facts);
    log(`[${r.business}] site text ${siteText.length} chars`);

    const rows = await pool(r.rows, PARALLEL, async (row) => {
      const s = specs.find((x) => x.id === row.section);
      if (!s) return null;
      const draft = row.writer.content || {};
      const fresh = row.claude.content || {};
      const wg = gate(s, { content: draft, parseOk: true }, facts);
      let path_, chosen, edited = null, eg = null, pres = null, editMs = null, editError = null;

      if (row.writer.error || isEmpty(s, draft)) { path_ = "fresh (writer empty)"; chosen = fresh; }
      else if (wg.pass) { path_ = "writer as is"; chosen = draft; }
      else {
        try {
          const e = await claudeEdit(s, facts, draft, wg);
          edited = e.content; editMs = e.ms;
          eg = gate(s, { content: edited, parseOk: true }, facts);
          pres = preservation(s, draft, edited);
          if (eg.pass) { path_ = "edited"; chosen = edited; } else { path_ = "fresh (edit still failed)"; chosen = fresh; }
        } catch (e) { editError = e.message; path_ = "fresh (edit error)"; chosen = fresh; }
      }

      // Judge the copy this flow would publish against fresh Claude copy.
      const j = await judgeBoth(s, facts, chosen, fresh);
      const cg = gate(s, { content: chosen, parseOk: true }, facts);
      const fg = gate(s, { content: fresh, parseOk: true }, facts);
      const res = {
        section: row.section, path: path_, writerGate: wg, editedGate: eg, preservation: pres, editMs, editError,
        draft, edited, fresh,
        chosenScore: score(cg, [j.claude?.writer, j.gemini?.writer]),
        freshScore: score(fg, [j.claude?.claude, j.gemini?.claude]),
        preferred: { claudeJudge: j.claude?.preferred === "writer" ? "flow" : j.claude?.preferred, geminiJudge: j.gemini?.preferred === "writer" ? "flow" : j.gemini?.preferred },
      };
      log(`  ${r.business} / ${row.section}: ${path_}${pres ? ` · kept ${pres.words}% words, ${pres.phrases}% phrases` : ""} · flow ${res.chosenScore.total} vs fresh ${res.freshScore.total}`);
      return res;
    });
    out.push({ business: r.business, site: r.site, rows: rows.filter(Boolean) });
  }

  const all = out.flatMap((b) => b.rows);
  const n = all.length;
  const count = (p) => all.filter((x) => x.path === p).length;
  const edits = all.filter((x) => x.preservation);
  const avg = (a, f) => { const v = a.map(f).filter((x) => x != null); return v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : "-"; };
  const md = [
    "# Phase C spike — Claude edits the Writer's copy (no rewrite)", "",
    `Source run ${path.basename(RUN)} · ${out.length} businesses · ${n} sections`, "",
    "## Which path each section took", "", "| Path | Sections |", "|---|---|",
    ...["writer as is", "edited", "fresh (edit still failed)", "fresh (edit error)", "fresh (writer empty)"].map((p) => `| ${p} | ${count(p)} |`), "",
    `**Writer content on the site (as is + edited): ${count("writer as is") + count("edited")} / ${n}**`, "",
    "## Edits", "",
    `- Edited copy passed the gate: ${edits.filter((x) => x.editedGate && x.editedGate.pass).length} / ${edits.length}`,
    `- Preservation (avg): words kept ${avg(edits, (x) => x.preservation.words)}% · phrases kept ${avg(edits, (x) => x.preservation.phrases)}%`,
    `- Low preservation (<30% phrases kept): ${edits.filter((x) => x.preservation.phrases != null && x.preservation.phrases < 30).length} / ${edits.length}`,
    `- Avg edit time: ${Math.round(avg(edits, (x) => x.editMs) / 1000)}s`, "",
    "## Quality vs fresh Claude (blind)", "", "| Score | This flow | Fresh Claude |", "|---|---|---|",
    ...[["Total", "total"], ["Fact accuracy", "fact"], ["Instructions", "instructions"], ["Coverage", "coverage"], ["Tone + quality", "toneQuality"]]
      .map(([l, k]) => `| ${l} | ${avg(all, (x) => x.chosenScore[k])} | ${avg(all, (x) => x.freshScore[k])} |`), "",
    `Judge preference — Claude judge: flow ${all.filter((x) => x.preferred.claudeJudge === "flow").length} · fresh ${all.filter((x) => x.preferred.claudeJudge === "claude").length} · tie ${all.filter((x) => x.preferred.claudeJudge === "tie").length}`
      + ` · Gemini judge: flow ${all.filter((x) => x.preferred.geminiJudge === "flow").length} · fresh ${all.filter((x) => x.preferred.geminiJudge === "claude").length} · tie ${all.filter((x) => x.preferred.geminiJudge === "tie").length}`, "",
    ...out.flatMap((b) => [`## ${b.business}`, "", "| Section | Path | Words / phrases kept | Flow | Fresh |", "|---|---|---|---|---|",
      ...b.rows.map((x) => `| ${x.section} | ${x.path} | ${x.preservation ? `${x.preservation.words}% / ${x.preservation.phrases}%` : "-"} | ${x.chosenScore.total} | ${x.freshScore.total} |`), ""]),
  ].join("\n");
  fs.writeFileSync(path.join(RUN, "spike-results.json"), JSON.stringify(out, null, 2));
  fs.writeFileSync(path.join(RUN, "spike-report.md"), md);
  console.log("\n" + md + `\n\nWritten to ${RUN}`);
})().catch((e) => { console.error(e); process.exit(1); });
