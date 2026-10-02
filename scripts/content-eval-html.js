#!/usr/bin/env node
// Side-by-side HTML report for a content-eval run: every section's actual copy
// from the Writer and from Claude, with scores, made-up details and the claims
// the judges flagged.
//
//   node scripts/content-eval-html.js [content-eval/<run>]   (default: latest run)

const fs = require("fs");
const path = require("path");
const { sectionsFor, textsOf } = require("../lib/content/pack-schema.js");

const base = path.join(__dirname, "..", "content-eval");
const dir = process.argv[2] || path.join(base, fs.readdirSync(base).filter((d) => fs.existsSync(path.join(base, d, "results.json"))).sort().pop());
const results = JSON.parse(fs.readFileSync(path.join(dir, "results.json"), "utf8"));

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const cls = (n) => (n >= 85 ? "good" : n >= 65 ? "mid" : "bad");
const all = results.flatMap((r) => r.rows);
const avg = (who, k) => Math.round(all.reduce((s, r) => s + (r[who][k] ?? 0), 0) / all.length);

function mark(text, madeUp) {
  let h = esc(text);
  for (const d of madeUp || []) h = h.split(esc(d.value)).join(`<mark title="${esc(d.kind)} not in the facts">${esc(d.value)}</mark>`);
  return h;
}

function copyBlock(section, out) {
  if (out.error) return `<p class="err">Error: ${esc(out.error)}</p>`;
  return textsOf(section, out.content).map(([p, t, max]) => {
    const words = t.split(/\s+/).filter(Boolean).length;
    const over = words > max ? `<span class="over">${words}/${max} words</span>` : "";
    return `<div class="field"><div class="fname">${esc(p)} ${over}</div><div class="ftext">${t ? mark(t, out.madeUp) : '<em class="empty">(empty)</em>'}</div></div>`;
  }).join("");
}

function verdict(out) {
  const u = out.unsupported || [];
  return `<div class="scores">
    <span class="pill ${cls(out.total)}">Total ${out.total}</span>
    <span class="pill">Facts ${out.fact}</span><span class="pill">Format ${out.instructions}</span>
    <span class="pill">Coverage ${out.coverage}</span><span class="pill">Tone+quality ${out.toneQuality ?? "-"}</span>
    <span class="pill ${out.gatePass ? "good" : "bad"}">Gate ${out.gatePass ? "pass" : "fail"}</span>
  </div>
  ${u.length ? `<details><summary>${u.length} claim(s) the judges flagged</summary><ul>${[...new Set(u)].map((c) => `<li class="${c.startsWith("contradicted") ? "contra" : ""}">${esc(c)}</li>`).join("")}</ul></details>` : `<div class="clean">No unsupported claims flagged</div>`}`;
}

const body = results.map((r, bi) => {
  // Rebuild the section specs the run used, so fields render in the same order.
  const specs = sectionsFor({ services: r.services });
  const rows = r.rows.map((row) => {
    const spec = specs.find((s) => s.id === row.section) || { id: row.section, fields: Object.keys(row.claude.content || {}).filter((k) => typeof row.claude.content[k] === "string").map((name) => ({ name, maxWords: 999 })) };
    const pref = `Claude judge picked <b>${esc(row.preferred.claudeJudge || "-")}</b> · Gemini judge picked <b>${esc(row.preferred.geminiJudge || "-")}</b>`;
    return `<section class="sec"><h3>${esc(row.section)} <small>${pref}</small></h3>
      <div class="cols">
        <div class="col writer"><h4>Writer (our LLM)</h4>${verdict(row.writer)}${copyBlock(spec, row.writer)}</div>
        <div class="col claude"><h4>Claude</h4>${verdict(row.claude)}${copyBlock(spec, row.claude)}</div>
      </div></section>`;
  }).join("");
  const w = Math.round(r.rows.reduce((s, x) => s + x.writer.total, 0) / r.rows.length);
  const c = Math.round(r.rows.reduce((s, x) => s + x.claude.total, 0) / r.rows.length);
  return `<details class="biz" ${bi === 0 ? "open" : ""}><summary><h2>${esc(r.business)}</h2><span>${esc(r.site)} · ${r.services.length} services · Writer <b class="${cls(w)}">${w}</b> vs Claude <b class="${cls(c)}">${c}</b></span></summary>${rows}</details>`;
}).join("");

const summaryRows = [["Total", "total"], ["Fact accuracy (40%)", "fact"], ["Format / word limits (20%)", "instructions"], ["Coverage (20%)", "coverage"], ["Tone + quality (20%)", "toneQuality"]]
  .map(([l, k]) => `<tr><td>${l}</td><td class="${cls(avg("writer", k))}">${avg("writer", k)}</td><td class="${cls(avg("claude", k))}">${avg("claude", k)}</td></tr>`).join("");
const gw = all.filter((r) => r.writer.gatePass).length, gc = all.filter((r) => r.claude.gatePass).length;

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Writer vs Claude</title><style>
:root{--bg:#f7f7f5;--card:#fff;--ink:#1d1d1b;--mute:#6b6b66;--line:#e4e3de;--good:#1f7a4d;--mid:#a86b00;--bad:#b3261e;--mark:#ffd8d4;--w:#eef3ff;--c:#f3efe8}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#161615;--card:#1f1f1d;--ink:#ecebe6;--mute:#a09f98;--line:#33322e;--good:#5fd39a;--mid:#f0b54a;--bad:#ff8a80;--mark:#5a1f1a;--w:#1c2433;--c:#2a2620}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;padding:24px 16px}
.wrap{max-width:1200px;margin:auto}h1{margin:0 0 4px}p.sub{color:var(--mute);margin:0 0 20px}
table{border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:8px;overflow:hidden;margin-bottom:8px}td,th{padding:8px 16px;border-bottom:1px solid var(--line);text-align:left}th{font-size:13px;color:var(--mute)}
.good{color:var(--good);font-weight:600}.mid{color:var(--mid);font-weight:600}.bad{color:var(--bad);font-weight:600}
.legend{color:var(--mute);font-size:13px;margin:8px 0 24px}mark{background:var(--mark);color:inherit;padding:0 2px;border-radius:3px}
.biz{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:16px 0;padding:0 16px}.biz>summary{cursor:pointer;padding:14px 0;list-style:none}.biz>summary h2{display:inline;font-size:18px;margin-right:12px}.biz>summary span{color:var(--mute)}
.sec{border-top:1px solid var(--line);padding:14px 0}.sec h3{margin:0 0 10px;font-size:15px}.sec h3 small{font-weight:400;color:var(--mute);margin-left:8px}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:12px}@media(max-width:760px){.cols{grid-template-columns:1fr}}
.col{border-radius:8px;padding:12px;min-width:0}.writer{background:var(--w)}.claude{background:var(--c)}.col h4{margin:0 0 6px}
.scores{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px}.pill{font-size:12px;border:1px solid var(--line);background:var(--card);border-radius:99px;padding:1px 8px}
.field{margin-top:8px}.fname{font-size:12px;color:var(--mute);font-family:ui-monospace,monospace}.ftext{white-space:pre-wrap;overflow-wrap:anywhere}
.over{color:var(--bad);font-weight:600;margin-left:6px}.empty{color:var(--bad)}.err{color:var(--bad)}
details ul{margin:4px 0;padding-left:18px;font-size:13px}li.contra{color:var(--bad)}.clean{font-size:13px;color:var(--good)}details summary{cursor:pointer;font-size:13px}
</style></head><body><div class="wrap">
<h1>Writer (our LLM) vs Claude — content comparison</h1>
<p class="sub">Run ${esc(path.basename(dir))} · ${results.length} businesses · ${all.length} sections · same onboarding answers + scraped site text given to both · judged blind by Claude and Gemini</p>
<table><tr><th>Score (0-100)</th><th>Writer</th><th>Claude</th></tr>${summaryRows}
<tr><td>Sections usable as-is (passed the gate)</td><td class="${cls(100 * gw / all.length)}">${gw}/${all.length}</td><td class="${cls(100 * gc / all.length)}">${gc}/${all.length}</td></tr></table>
<p class="legend"><mark>highlighted</mark> = a detail (phone, address, price, year, "N years", Dr. name) that is not in the facts · red word count = over the limit · flagged claims: <b>unsupported</b> = not in the facts, <span class="bad">contradicted</span> = facts say otherwise</p>
${body}</div></body></html>`;

const out = path.join(dir, "comparison.html");
fs.writeFileSync(out, html);
console.log(out);
