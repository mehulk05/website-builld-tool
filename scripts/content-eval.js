#!/usr/bin/env node
// Writer vs Claude, scored on the same inputs. Phase A of the Writer content plan
// (PLAN.md): nothing here touches a build.
//
// For each past draft in jobs.json that has onboarding answers and an existing
// site: scrape the site, build the facts sheet, have BOTH models write every
// content-pack section, then score each output:
//   fact accuracy 40%  — code check for made-up details + judges' claim labels
//   instructions  20%  — code: all fields filled, word limits, answer format
//   coverage      20%  — code: services / required names actually mentioned
//   tone+quality  20%  — judges, 1-5 each
// Judges (Claude and Gemini) see the two outputs as "A"/"B" in random order.
//
//   node scripts/content-eval.js [--cases 4] [--parallel 3] [--no-gemini]
// Needs WRITER_API_KEY, a Claude CLI credential, GEMINI_KEYS (optional) — read from .env.

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
for (const line of (fs.existsSync(path.join(ROOT, ".env")) ? fs.readFileSync(path.join(ROOT, ".env"), "utf8") : "").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const { scrape } = require("../lib/designgen");
const { buildFacts, factsText } = require("../lib/content/facts.js");
const { sectionsFor, textsOf } = require("../lib/content/pack-schema.js");
const { writerSection } = require("../lib/content/writer-gen.js");
const { claudeSection } = require("../lib/content/claude-gen.js");
const { gate } = require("../lib/content/gate.js");
const { judgeBoth, score } = require("../lib/content/judge.js");

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const MAX_CASES = Number(opt("--cases", 4));
const PARALLEL = Number(opt("--parallel", 3));
const USE_GEMINI = !args.includes("--no-gemini") && !!(process.env.GEMINI_KEYS || process.env.GEMINI_API_KEY);

const OUT = path.join(ROOT, "content-eval", new Date().toISOString().replace(/[:.]/g, "-"));
fs.mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---------- cases ----------
function pickCases() {
  const jobs = Object.values(JSON.parse(fs.readFileSync(path.join(ROOT, "jobs.json"), "utf8")));
  const seen = new Set();
  const cases = [];
  for (const j of jobs) {
    const p = j.payload || {};
    const answers = p.answers || {};
    const site = p.existingWebsite;
    const n = Object.keys(answers).length;
    if (!site || !n || !answers.services_offered) continue;
    const key = site.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
    const prev = cases.find((c) => c.key === key);
    if (prev) { if (n > prev.nAnswers) Object.assign(prev, { draftId: j.draftId, answers, nAnswers: n }); continue; }
    if (seen.has(key)) continue;
    seen.add(key);
    cases.push({ key, draftId: j.draftId, business: j.businessName, site, answers, nAnswers: n });
  }
  return cases.slice(0, MAX_CASES);
}

// ---------- run ----------
async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}

async function runCase(c) {
  log(`[${c.business}] scraping ${c.site}`);
  let siteText = "";
  try { siteText = (await scrape(c.site, () => {})).text || ""; } catch (e) { log(`  scrape failed: ${e.message}`); }
  const facts = buildFacts(c.answers, siteText);
  const sections = sectionsFor(facts);
  log(`[${c.business}] ${sections.length} sections, ${facts.services.length} services, site text ${siteText.length} chars`);

  const rows = await pool(sections, PARALLEL, async (s) => {
    const [w, cl] = await Promise.all([
      writerSection(s, facts).catch((e) => ({ content: {}, parseOk: false, error: e.message })),
      claudeSection(s, facts).catch((e) => ({ content: {}, parseOk: false, error: e.message })),
    ]);
    const gw = gate(s, w, facts), gc = gate(s, cl, facts);
    const judges = await judgeBoth(s, facts, w.content, cl.content, { gemini: USE_GEMINI });
    const row = {
      section: s.id,
      writer: { ...score(gw, [judges.claude?.writer, judges.gemini?.writer]), ms: w.ms, error: w.error, content: w.content, raw: w.raw },
      claude: { ...score(gc, [judges.claude?.claude, judges.gemini?.claude]), ms: cl.ms, error: cl.error, content: cl.content },
      preferred: { claudeJudge: judges.claude?.preferred, geminiJudge: judges.gemini?.preferred },
      judgeErrors: judges.errors,
    };
    log(`  ${c.business} / ${s.id}: writer ${row.writer.total} (gate ${gw.pass ? "pass" : "FAIL"}) vs claude ${row.claude.total}`);
    return row;
  });
  return { ...c, siteTextChars: siteText.length, services: facts.services, rows };
}

function report(results) {
  const all = results.flatMap((r) => r.rows);
  const avg = (who, k) => { const v = all.map((r) => r[who][k]).filter((x) => x != null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : "-"; };
  const pct = (who, f) => Math.round(100 * all.filter(f).length / all.length);
  const prefs = (j) => ["writer", "claude", "tie"].map((p) => `${p} ${all.filter((r) => r.preferred[j] === p).length}`).join(" · ");
  const L = [];
  L.push(`# Writer vs Claude — content eval`, "", `Run ${path.basename(OUT)} · ${results.length} businesses · ${all.length} sections · judges: Claude${USE_GEMINI ? " + Gemini" : ""} (blind A/B)`, "");
  L.push("| Score (0-100) | Writer | Claude |", "|---|---|---|");
  for (const [k, label] of [["total", "**Total**"], ["fact", "Fact accuracy (40%)"], ["instructions", "Instruction following (20%)"], ["coverage", "Coverage (20%)"], ["toneQuality", "Tone + quality (20%)"]]) L.push(`| ${label} | ${avg("writer", k)} | ${avg("claude", k)} |`);
  L.push(`| Sections passing the code gate | ${pct("w", (r) => r.writer.gatePass)}% | ${pct("c", (r) => r.claude.gatePass)}% |`);
  L.push(`| Sections with a made-up detail (code) | ${pct("w", (r) => r.writer.madeUp.length)}% | ${pct("c", (r) => r.claude.madeUp.length)}% |`);
  L.push(`| Avg time per section | ${Math.round(avg("writer", "ms") / 1000)}s | ${Math.round(avg("claude", "ms") / 1000)}s |`, "");
  L.push(`Judge preference — Claude judge: ${prefs("claudeJudge")}${USE_GEMINI ? ` · Gemini judge: ${prefs("geminiJudge")}` : ""}`, "");
  for (const r of results) {
    L.push(`## ${r.business} (${r.site}) — ${r.services.length} services, site text ${r.siteTextChars} chars`, "", "| Section | Writer | Claude | Writer gate / made-up |", "|---|---|---|---|");
    for (const row of r.rows) L.push(`| ${row.section} | ${row.writer.total} | ${row.claude.total} | ${row.writer.gatePass ? "pass" : "fail"}${row.writer.madeUp.length ? " · " + row.writer.madeUp.map((d) => `${d.kind} "${d.value}"`).join(", ") : ""}${row.writer.error ? " · " + row.writer.error : ""} |`);
    L.push("");
  }
  return L.join("\n");
}

(async () => {
  const cases = pickCases();
  log(`cases: ${cases.map((c) => c.business).join(" | ")} · gemini judge: ${USE_GEMINI}`);
  const results = [];
  for (const c of cases) results.push(await runCase(c));
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
  const md = report(results);
  fs.writeFileSync(path.join(OUT, "report.md"), md);
  console.log("\n" + md + `\n\nWritten to ${OUT}`);
})().catch((e) => { console.error(e); process.exit(1); });
