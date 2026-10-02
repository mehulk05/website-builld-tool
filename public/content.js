// Growth99 Website Studio — Writer vs Claude copy for one build.
//
// Reads /api/job-content?id=<draftId>: one row per content-pack section (stored by
// the build in shadow or writer-first mode, see lib/content/pack.js). "Score" asks
// the server to judge every section blind (Claude + Gemini) and polls until the
// scores land. "Re-run" starts a new build of the same job with another mode.
"use strict";

const { esc, getJSON, postJSON, ensureAuth, toast } = window.G99;
const $ = (id) => document.getElementById(id);
const ID = new URLSearchParams(location.search).get("id") || "";

let DATA = null, FILTER = "all", VIEW = "side", POLL = null;

const tone = (n) => (n == null ? "" : n >= 85 ? "good" : n >= 65 ? "warn" : "bad");
const pretty = (id) => id.replace(/^service:/, "Service · ").replace(/[_-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const words = (t) => String(t || "").split(/\s+/).filter(Boolean).length;
const MODE_LABEL = { shadow: "Shadow", "writer-first": "Writer first", claude: "Claude" };

// Same weights as lib/content/judge.js score(): facts 40, format 20, coverage 20, tone+quality 20.
function scoreOf(gate, views) {
  if (!gate) return null;
  views = views.filter(Boolean);
  const factJudge = views.length ? views.reduce((s, v) => {
    const c = v.claims || [];
    if (!c.length) return s + 100;
    return s + Math.max(0, 100 * (c.filter((x) => x.label === "supported").length - c.filter((x) => x.label === "contradicted").length) / c.length);
  }, 0) / views.length : null;
  const fact = Math.max(0, (factJudge ?? 100) - 20 * (gate.madeUp || []).length);
  const tq = views.length ? views.reduce((s, v) => s + ((v.tone + v.quality) / 10) * 100, 0) / views.length : null;
  return {
    total: tq == null ? null : Math.round(0.4 * fact + 0.2 * gate.instructionScore + 0.2 * gate.coverageScore + 0.2 * tq),
    fact: factJudge == null ? null : Math.round(fact), fmt: gate.instructionScore, cov: gate.coverageScore,
    tq: tq == null ? null : Math.round(tq),
    flags: [...new Set(views.flatMap((v) => (v.claims || []).filter((c) => c.label !== "supported").map((c) => `${c.label}: ${c.claim}`)))],
  };
}

/** [path, text, maxWords] for every field, in the order the build used. */
function fieldsOf(sectionId, content) {
  const limits = (DATA.limits || {})[sectionId];
  const get = (path) => {
    const m = path.match(/^([a-z_]+?)(\d+)\.(\w+)$/);
    if (m) return ((content || {})[m[1] + "s"] || [])[m[2] - 1]?.[m[3]] || "";
    return (content || {})[path] || "";
  };
  if (limits) return limits.map(([p, max]) => [p, get(p), max]);
  // No stored facts (older run): walk the content as it is.
  const out = [];
  for (const [k, v] of Object.entries(content || {})) {
    if (Array.isArray(v)) v.forEach((it, i) => Object.entries(it || {}).forEach(([f, t]) => out.push([`${k.replace(/s$/, "")}${i + 1}.${f}`, t, null])));
    else out.push([k, v, null]);
  }
  return out;
}

function enrich(r) {
  const sc = r.scores || {};
  return {
    ...r,
    w: scoreOf(r.writer_gate, [sc.claude?.writer, sc.gemini?.writer]),
    c: scoreOf(r.claude_gate, [sc.claude?.claude, sc.gemini?.claude]),
    pass: !!(r.writer_gate && r.writer_gate.pass && !r.writer_error),
    madeUp: (r.writer_gate && r.writer_gate.madeUp) || [],
  };
}

function reasons(r) {
  if (r.fallback_reason) return r.fallback_reason;
  if (r.writer_error) return "Writer error: " + r.writer_error;
  const g = r.writer_gate; if (!g || g.pass) return "";
  const out = [];
  if (g.madeUp.length) out.push("made up " + g.madeUp.map((d) => `${d.kind} “${d.value}”`).join(", "));
  if (g.overLimit.length) out.push("over the word limit in " + g.overLimit.join(", "));
  if (g.fieldsFilled < g.fieldsTotal) out.push(`${g.fieldsTotal - g.fieldsFilled} empty field(s)`);
  if (g.missingMentions.length) out.push("did not mention " + g.missingMentions.join(", "));
  return out.join("; ");
}

function mark(t, madeUp) {
  let h = esc(t);
  for (const d of madeUp || []) h = h.split(esc(d.value)).join(`<mark title="${esc(d.kind)} not in the facts">${esc(d.value)}</mark>`);
  return h;
}

function col(r, who) {
  const isW = who === "writer";
  const content = isW ? r.writer_content : r.claude_content;
  const err = isW ? r.writer_error : r.claude_error;
  const s = isW ? r.w : r.c;
  const ms = isW ? r.writer_ms : r.claude_ms;
  const head = `<div class="col-h"><span class="who"><span class="sw" style="background:var(--${isW ? "writer" : "claude"})"></span>${isW ? "Writer (our LLM)" : "Claude"}</span>
    ${r.used_source === who ? `<span class="used">● On the site</span>` : ""}</div>`;
  if (!content) return `<div class="col">${head}<p class="na">${isW ? "Not run." : "Not needed — the Writer's copy passed, so Claude was not asked."}</p></div>`;
  if (err) return `<div class="col">${head}<p class="na" style="color:var(--bad)">Error: ${esc(err)}</p></div>`;
  const madeUp = ((isW ? r.writer_gate : r.claude_gate) || {}).madeUp || [];
  const fields = fieldsOf(r.section_id, content).map(([p, t, max]) => {
    const n = words(t);
    return `<div class="field"><div class="fn">${esc(p)}${max ? `<span class="${n > max ? "over" : ""}">${n}/${max} words</span>` : ""}</div>
      <div class="ft ${t ? "" : "empty"}">${t ? mark(t, madeUp) : "(empty)"}</div></div>`;
  }).join("");
  const scorebar = s ? `<div class="scorebar">
      ${s.total != null ? `<span class="pill ${tone(s.total)}">${s.total}</span>` : `<span class="pill">not scored</span>`}
      ${s.fact != null ? `<span class="sb">Facts <b>${s.fact}</b></span>` : ""}
      <span class="sb">Format <b>${s.fmt}</b></span><span class="sb">Coverage <b>${s.cov}</b></span>
      ${s.tq != null ? `<span class="sb">Tone <b>${s.tq}</b></span>` : ""}
      ${ms ? `<span class="sb">${Math.round(ms / 1000)}s</span>` : ""}</div>` : "";
  const flags = !r.scores ? "" : s && s.flags.length
    ? `<details class="flags"><summary>${s.flags.length} flagged claim${s.flags.length > 1 ? "s" : ""}</summary><ul>${s.flags.map((f) => `<li class="${f.startsWith("contradicted") ? "contra" : ""}">${esc(f)}</li>`).join("")}</ul></details>`
    : `<div class="ok">✓ No flagged claims</div>`;
  return `<div class="col">${head}${scorebar}${fields}${flags}</div>`;
}

/** Words of the edit that are not in the Writer's draft field, marked — so "aligned, not rewritten" can be checked by eye. */
function diffMark(draftText, editedText) {
  const norm = (w) => w.toLowerCase().replace(/[^a-z0-9$%+'-]/g, "");
  const have = new Set(String(draftText || "").split(/\s+/).map(norm).filter(Boolean));
  return String(editedText || "").split(/(\s+)/).map((w) => (/^\s+$/.test(w) || !norm(w) || have.has(norm(w)) ? esc(w) : `<ins>${esc(w)}</ins>`)).join("");
}

/** Claude's aligned version of the Writer's draft (writer-first, gate failed). */
function colEdited(r) {
  const p = r.preservation || {};
  const g = r.edited_gate || {};
  const draft = Object.fromEntries(fieldsOf(r.section_id, r.writer_content).map(([path, t]) => [path, t]));
  const fields = fieldsOf(r.section_id, r.edited_content).map(([path, t, max]) => {
    const n = words(t);
    return `<div class="field"><div class="fn">${esc(path)}${max ? `<span class="${n > max ? "over" : ""}">${n}/${max} words</span>` : ""}</div>
      <div class="ft ${t ? "" : "empty"}">${t ? diffMark(draft[path], t) : "(empty)"}</div></div>`;
  }).join("");
  return `<div class="col edited">
    <div class="col-h"><span class="who"><span class="sw" style="background:var(--accent)"></span>Writer, aligned by Claude</span>
      ${r.used_source === "edited" ? `<span class="used">● On the site</span>` : ""}</div>
    <div class="scorebar">
      <span class="pill ${g.pass ? "good" : "bad"}">Gate ${g.pass ? "pass" : "fail"}</span>
      ${p.words != null ? `<span class="sb">Kept <b>${p.words}%</b> words · <b>${p.phrases ?? "–"}%</b> phrases</span>` : ""}
      ${r.edit_ms ? `<span class="sb">${Math.round(r.edit_ms / 1000)}s</span>` : ""}</div>
    ${fields}
    <div class="ok" style="color:var(--muted)"><ins>highlighted</ins> = words Claude added that are not in the draft</div></div>`;
}

const FILTERS = [
  ["all", "All", () => true],
  ["wfail", "Writer failed", (r) => !r.pass],
  ["wpass", "Writer passed", (r) => r.pass],
  ["aligned", "Aligned by Claude", (r) => r.used_source === "edited"],
  ["madeup", "Made-up details", (r) => r.madeUp.length > 0],
];

function avg(rows, who, k) {
  const v = rows.map((r) => r[who] && r[who][k]).filter((x) => x != null);
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
}

function render() {
  const { job, rows: raw } = DATA;
  const rows = raw.map(enrich);
  const mode = (raw[0] && raw[0].mode) || (job.contentMode && job.contentMode.mode) || "claude";
  const scored = rows.some((r) => r.scores);
  const used = rows.some((r) => r.used_source === "writer" || r.used_source === "edited") ? "Writer (Claude aligns, fresh only if empty)" : mode === "shadow" ? "Claude (agent's own copy)" : "Claude";
  const kpi = (k, v, s) => `<div class="kpi"><div class="kk">${k}</div>${v}<div class="ks">${s}</div></div>`;
  const vs = (w, c) => `<div class="kv vs"><span class="w">${w ?? "–"}</span><small>vs</small><span class="c">${c ?? "–"}</span></div>`;
  const wPass = rows.filter((r) => r.pass).length;
  const aligned = rows.filter((r) => r.used_source === "edited").length;
  const onSite = rows.filter((r) => r.used_source === "writer" || r.used_source === "edited").length;
  const kept = rows.map((r) => r.preservation && r.preservation.words).filter((x) => x != null);
  const keptAvg = kept.length ? Math.round(kept.reduce((a, b) => a + b, 0) / kept.length) : null;
  const madeUp = rows.reduce((s, r) => s + r.madeUp.length, 0);
  const cMadeUp = rows.reduce((s, r) => s + ((r.claude_gate && r.claude_gate.madeUp) || []).length, 0);

  const filter = FILTERS.find((f) => f[0] === FILTER)[2];
  const shown = rows.filter(filter);
  let lastPage = "";
  const nav = rows.map((r) => {
    const pg = r.page && r.page.length > 14 ? "service" : r.page || "";
    const head = pg !== lastPage ? `<div class="page">${esc(pg)}</div>` : "";
    lastPage = pg;
    return `${head}<a href="#s-${esc(r.section_id)}"><span>${esc(pretty(r.section_id).replace("Service · ", ""))}</span>
      <span class="dot" style="background:var(--${r.pass ? "good" : r.madeUp.length ? "bad" : "warn"})" title="Writer ${r.pass ? "passed" : "failed"}"></span></a>`;
  }).join("");

  const cards = shown.map((r) => {
    const why = reasons(r);
    const sc = r.scores || {};
    const prefs = [sc.claude?.preferred && `Claude judge → ${sc.claude.preferred}`, sc.gemini?.preferred && `Gemini judge → ${sc.gemini.preferred}`].filter(Boolean).join(" · ");
    // Side by side: the draft, Claude's alignment of it (if any), fresh Claude (if any).
    const parts = VIEW === "side"
      ? [col(r, "writer"), r.edited_content ? colEdited(r) : "", (r.claude_content || !r.edited_content) ? col(r, "claude") : ""].filter(Boolean)
      : [VIEW === "claude" && r.edited_content && !r.claude_content ? colEdited(r) : col(r, VIEW)];
    const cols = parts.join("");
    return `<section class="sec" id="s-${esc(r.section_id)}">
      <div class="sec-h"><h3>${esc(pretty(r.section_id))}</h3><div class="meta">
        <span class="pill ${r.pass ? "good" : "bad"}">Writer gate: ${r.pass ? "pass" : "fail"}</span>
        ${r.used_source ? `<span class="pill ${r.used_source === "writer" ? "w" : "c"}">Used: ${r.used_source}</span>` : ""}
        ${prefs ? `<span class="pill">${esc(prefs)}</span>` : ""}</div></div>
      ${why ? `<div class="why">${r.used_source === "edited" ? "Claude aligned the Writer's copy because it " : r.used_source === "claude" ? "Claude wrote this section fresh because the Writer's copy " : "The Writer's copy failed the gate: "}${esc(why)}</div>` : ""}
      <div class="cols ${parts.length === 3 ? "three" : parts.length === 1 ? "one" : ""}">${cols}</div></section>`;
  }).join("") || `<p class="na">No sections match.</p>`;

  $("wrap").innerHTML = `
    <div class="crumbs"><a href="/jobs">Runs</a> › <a href="/job?id=${encodeURIComponent(job.draftId)}">${esc(job.draftId)}</a> › Content</div>
    <div class="head">
      <div><h1>Content: Writer vs Claude</h1>
        <div class="sub">${esc(job.businessName || "")}${job.existingWebsite ? ` · <a href="${esc(job.existingWebsite)}" target="_blank" rel="noopener">${esc(job.existingWebsite)}</a>` : ""} · ${rows.length} sections · ${scored ? "scored blind by Claude + Gemini" : "not scored yet"}</div></div>
      <div class="actions">
        <span class="pill mode">Mode: ${esc(MODE_LABEL[mode] || mode)}</span>
        <span class="pill c">Live site uses: ${esc(used)}</span>
        <button class="cbtn" id="score" ${job.canScore ? "" : 'disabled title="This run has no stored facts to score against"'}>${scored ? "Re-score" : "Score"}</button>
        <select class="cbtn" id="rerunMode" aria-label="Mode for the re-run">
          <option value="writer-first">Re-run: Writer first</option>
          <option value="shadow">Re-run: Shadow</option>
          <option value="claude">Re-run: Claude only</option>
        </select>
        <button class="cbtn primary" id="rerun">Re-run</button>
      </div>
    </div>
    <div class="kpis">
      ${kpi("Overall score", vs(avg(rows, "w", "total"), avg(rows, "c", "total")), scored ? "Writer vs Claude, out of 100" : "press Score to judge")}
      ${kpi("Fact accuracy", vs(avg(rows, "w", "fact"), avg(rows, "c", "fact")), "40% of the score")}
      ${kpi("Writer content on site", `<div class="kv" style="color:var(--${tone(rows.length ? 100 * onSite / rows.length : null)})">${onSite} / ${rows.length}</div>`, `${wPass} as is · ${aligned} aligned by Claude${keptAvg != null ? ` · kept ${keptAvg}% words` : ""}`)}
      ${kpi("Made-up details", `<div class="kv" style="color:var(--${madeUp ? "bad" : "good"})">${madeUp}</div>`, `from the Writer · ${cMadeUp} from Claude`)}
      ${kpi("Flagged claims", vs(scored ? rows.reduce((s, r) => s + (r.w ? r.w.flags.length : 0), 0) : null, scored ? rows.reduce((s, r) => s + (r.c ? r.c.flags.length : 0), 0) : null), "not in the facts / contradicted")}
    </div>
    <div class="toolbar">
      <div class="tabs">${FILTERS.map(([k, l, fn]) => `<button class="tab ${k === FILTER ? "on" : ""}" data-f="${k}">${l}<span class="n">${rows.filter(fn).length}</span></button>`).join("")}</div>
      <div class="seg">${[["side", "Side by side"], ["writer", "Writer only"], ["claude", "Claude only"]].map(([v, l]) => `<button data-v="${v}" class="${VIEW === v ? "on" : ""}">${l}</button>`).join("")}</div>
    </div>
    <div class="layout"><nav class="snav">${nav}</nav><div>${cards}</div></div>`;
}

function renderEmpty() {
  const j = DATA.job || {};
  const m = j.contentMode;
  const msg = !m || m.mode === "claude"
    ? `This run used <b>Claude only</b>${m && m.reason ? ` (${esc(m.reason)})` : ""}, so there is no Writer copy to compare. Re-run it in Shadow or Writer-first mode.`
    : `This run is in <b>${esc(MODE_LABEL[m.mode] || m.mode)}</b> mode but no section has been stored yet. Shadow copy is written in the background while the site builds — check back in a few minutes.`;
  $("wrap").innerHTML = `<div class="crumbs"><a href="/jobs">Runs</a> › <a href="/job?id=${encodeURIComponent(ID)}">${esc(ID)}</a> › Content</div>
    <div class="head"><div><h1>Content: Writer vs Claude</h1><div class="sub">${esc(j.businessName || "")}</div></div>
    <div class="actions"><select class="cbtn" id="rerunMode"><option value="shadow">Re-run: Shadow</option><option value="writer-first">Re-run: Writer first</option></select><button class="cbtn primary" id="rerun">Re-run</button></div></div>
    <div class="empty-state">${msg}</div>`;
}

async function load() {
  try { DATA = await getJSON("/api/job-content?id=" + encodeURIComponent(ID)); }
  catch (e) { $("wrap").innerHTML = `<div class="empty-state">Could not load this run's copy: ${esc(e.message)}</div>`; return; }
  if (!DATA.rows.length) renderEmpty(); else render();
  // While a score is running, keep refreshing until every section has one.
  const waiting = POLL && DATA.rows.some((r) => r.writer_content && r.claude_content && !r.scores);
  if (POLL && !waiting) { clearInterval(POLL); POLL = null; toast("Scores are in"); }
}

document.addEventListener("click", async (e) => {
  const f = e.target.closest("[data-f]"); if (f) { FILTER = f.dataset.f; return render(); }
  const v = e.target.closest("[data-v]"); if (v) { VIEW = v.dataset.v; return render(); }
  if (e.target.id === "score") {
    try {
      const r = await postJSON("/api/job-content-score", { id: ID });
      toast(`Scoring ${r.sections} sections — about a minute`);
      e.target.disabled = true; e.target.textContent = "Scoring…";
      if (!POLL) POLL = setInterval(load, 8000);
    } catch (err) { toast(err.message); }
  }
  if (e.target.id === "rerun") {
    const mode = $("rerunMode").value;
    try {
      const r = await postJSON("/api/job-retry", { id: ID, contentSource: mode });
      location.href = "/job?id=" + encodeURIComponent(r.jobId);
    } catch (err) { toast(err.message); }
  }
});

(async () => {
  await ensureAuth();
  if (!ID) { $("wrap").innerHTML = `<div class="empty-state">Open this page from a run (needs ?id=).</div>`; return; }
  load();
})();
