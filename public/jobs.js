// Growth99 Website Studio — Activity. Every build and edit run: what is in flight, and every run
// before it. The list is paged on the server and so are its filters (category, status, search,
// revision channel): ?cat=&status=&q=&src= on /api/jobs. A filter applied in the browser could only
// ever find runs already loaded. Polls while anything is live.
"use strict";

const { esc, relTime, getJSON, postJSON, toast, ensureAuth, svg,
        jobState, jobProgress, jobCost, jobStepLabel, isActiveJob, emitHops,
        confirm: confirmAction } = window.G99;
const $ = (id) => document.getElementById(id);

const PER = 25;
// The filter state lives here; a refresh never resets it.
const state = { cat: "all", status: "", q: "", src: "all" };
let rows = [];            // the table: server pages 1..loaded under the current filters
let loaded = 0, total = 0, facets = null;
let seq = 0, loadingMore = false, openMenu = null, timer = null;

const CATS = [
  ["all", "All", "sites"], ["beta", "Beta site", "build"], ["service-pages", "Service pages", "pages"],
  ["content", "Content", "edit"], ["revision", "Revisions", "refresh"], ["redesign", "Redesign", "spark"],
  ["pre-release", "Pre-release", "check"], ["onboarding-qa", "Onboarding QA", "eye"], ["attention", "Needs you", "warn"],
];
const LOOK = {
  beta: { label: "Beta site", icon: "build", bg: "#eef0ff", fg: "#4338ca", tile: "t-indigo" },
  "service-pages": { label: "Service pages", icon: "pages", bg: "#f5f3ff", fg: "#6d28d9", tile: "t-violet" },
  content: { label: "Content", icon: "edit", bg: "#ecfdf3", fg: "#15803d", tile: "t-green" },
  revision: { label: "Revision", icon: "refresh", bg: "#fff7ed", fg: "#c2410c", tile: "t-orange" },
  redesign: { label: "Redesign", icon: "spark", bg: "#fdeef5", fg: "#be185d", tile: "t-violet" },
  "pre-release": { label: "Pre-release", icon: "check", bg: "#e8f4fd", fg: "#0369a1", tile: "t-indigo" },
  "onboarding-qa": { label: "Onboarding QA", icon: "eye", bg: "#e6f6f3", fg: "#0f766e", tile: "t-green" },
  other: { label: "Other", icon: "dots", bg: "#f4f4f5", fg: "#52525b", tile: "t-grey" },
};
const SOURCES = [["all", "Any source"], ["ted", "TED"], ["email", "Email"], ["studio", "Edit with AI"], ["review", "Content review"], ["undo", "Undo"]];
const STATUSES = [["", "Any result"], ["done", "Done"], ["failed", "Failed"], ["running", "Running or queued"], ["cancelled", "Cancelled"]];
const MONO = [["#eef0ff", "#4338ca"], ["#e6f6f3", "#0f766e"], ["#f3efff", "#6d28d9"], ["#fff3e8", "#c2410c"], ["#fdeef5", "#be185d"], ["#e8f4fd", "#0369a1"]];
const monoOf = (n) => { let h = 0; for (const c of String(n || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0; return MONO[h % MONO.length]; };
const initials = (n) => String(n || "?").replace(/[^\w\s]/g, " ").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";

// A build paused for a missing repo / beta URL waits on a person; so does an approval.
const needsYou = (j) => j.status === "paused" || (j.awaitingApproval && !j.approved && isActiveJob(j));
const NAMED = { restyle: "Restyle from mockup", "restyle-ship": "Ship the new design", "build-pages": "Build missing pages", "blog-migrate": "Migrate blog posts", "blog-page": "Build blog page", "product-migrate": "Migrate products",
  services: "Service pages", enhancement: "Designer upload" };
const agentTitle = (j) => {
  const P = j.payload || {};
  if (j.type !== "content-plan" && P.source !== "ted-content") return "";
  const n = (P.contentAgent || {}).requestId || (P.work || {}).requestId;
  const sum = (P.workOrder && P.workOrder.summary) || "";
  return (j.type === "content-plan" ? "Content plan" : "Content change") + (n ? ` · request #${n}` : "") + (sum ? ` — ${window.G99.plain(sum)}` : "");
};
const title = (j) => agentTitle(j) || window.G99.plain(j.editSummary) || (j.payload && j.payload.prompt) || (j.type === "edit" ? "Website edit" : j.type === "seo" ? "SEO — " + j.businessName : j.type === "pre-release" ? "Pre-release — " + j.businessName
  : NAMED[j.type] ? NAMED[j.type] + " — " + j.businessName : "Build " + j.businessName);
const outcome = (j) => j.type === "build" ? "Generated & deployed" : j.type === "enrich" ? "Service pages + brand guide" : j.type === "pre-release" ? "Mobile release check" : j.prUrl ? "Change shipped" : j.status === "error" ? "Run ended" : "Run ended";
const repoOf = (j) => j.repo || (j.payload && (j.payload.githubRepo || j.payload.betaSiteRepo)) || "";
function took(j) {
  const a = Date.parse(j.startedAt || j.createdAt || ""), b = Date.parse(j.finishedAt || "");
  if (!a || !b || b < a) return "";
  const m = Math.round((b - a) / 60000);
  return m < 1 ? "under a minute" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
// A build can finish and still fail to tell anyone; say so on the row.
const emitFailed = (j) => { const a = emitHops(j); return !!(a && a.failed); };

// ── Summary ──────────────────────────────────────────────────────────────────
function kpisHTML(f) {
  const card = (cat, tile, icon, label, v, sub, cls = "") => `<button class="kpi${state.cat === cat && cat !== "all" ? " on" : ""}" type="button" data-cat="${cat}">
    <div class="top"><span class="tile ${tile}">${svg(icon, 18)}</span><span class="lb">${label}</span></div>
    <div class="v num ${cls}">${v}</div><div class="s">${sub}</div></button>`;
  return card("all", "t-violet", "refresh", "Running now", f.running, "In progress")
    + card("attention", "t-amber", "warn", "Needs you", f.attention, "Failed or waiting for approval", f.attention ? "v-amber" : "")
    + card("all", "t-green", "check", "Done today", f.doneDay, `${f.doneWeek} this week`)
    + card("all", "t-red", "warn", "Failed today", f.failedDay, `${f.failedWeek} this week`, f.failedDay ? "v-red" : "")
    + card("all", "t-grey", "history", "Runs recorded", f.all, "All time");
}

function typesHTML(f) {
  const sev = (p) => (p > 20 ? "#b91c1c" : p >= 10 ? "#d97706" : "#a1a1aa");
  const boxes = ["beta", "service-pages", "content", "revision", "redesign", "pre-release", "onboarding-qa"].map((id) => {
    const c = f.categories[id] || { runs: 0, failed: 0, week: 0, weekFailed: 0 };
    const L = LOOK[id];
    const pct = c.runs ? Math.round((c.failed / c.runs) * 100) : 0;
    return `<button class="tbox${state.cat === id ? " on" : ""}" type="button" data-cat="${id}">
      <div class="trow"><span class="tile ${L.tile}">${svg(L.icon, 16)}</span><b>${L.label}</b><span class="n num">${c.runs}</span></div>
      <div class="bar"><i style="width:${pct}%;background:${sev(pct)}"></i></div>
      <div class="tfoot"><span>${c.failed} failed of ${c.runs} · ${c.week} this week</span><span class="num" style="color:${sev(pct)};font-weight:500">${pct}% failed</span></div>
    </button>`;
  }).join("");
  return `<h2>Runs by type <span>· all time, share that failed</span></h2><div class="tgrid">${boxes}</div>`;
}

// ── In progress ──────────────────────────────────────────────────────────────
function activeRow(j) {
  const st = jobState(j);
  const pct = jobProgress(j);
  const L = LOOK[j.category] || LOOK.other;
  // A queued run says why it waits (same repo, a job that must run alone, memory, the cap) —
  // set by the scheduler (lib/job-scheduler.js); "Queued" alone read as stuck on 15 Oct 2026.
  const step = j.status === "paused" ? "Paused: waiting for the GitHub repo and beta site URL in TED — nothing built"
    : j.status === "queued" && j.waitReason ? j.waitReason[0].toUpperCase() + j.waitReason.slice(1) : jobStepLabel(j);
  return `<a class="arow" href="/job?id=${encodeURIComponent(j.draftId)}">
    <span class="tile ${L.tile}" style="width:44px;height:44px">${svg(L.icon, 20)}</span>
    <div class="main"><div class="nm">${esc(title(j))}</div><div class="sub">${esc(j.businessName || "")} · ${esc(L.label)} · ${esc(step || "")}</div></div>
    <div class="prog"><div class="l"><span>${esc(st.label)}</span><span class="num" style="color:#18181b">${pct}%</span></div>
      <div class="bar"><i style="width:${pct}%;background:${needsYou(j) ? "#d97706" : "#7c3aed"}"></i></div></div>
    <span class="cost">${esc(jobCost(j))}</span>
    ${emitFailed(j) ? `<span class="badge b-bad">Event not delivered</span>` : ""}
    ${needsYou(j) && j.status !== "paused" ? `<span class="btn2 dark">${svg("check", 15)}Review &amp; approve</span>` : ""}
    ${(j.status === "running" || j.status === "queued") && !j.cancelRequested ? `<button class="btn2 stop" type="button" data-cancel="${esc(j.draftId)}" data-name="${esc(j.businessName || "")}">${svg("close", 14)}Stop</button>` : ""}
    ${j.cancelRequested && j.status === "running" ? `<span class="badge b-bad">Stopping…</span>` : ""}
  </a>`;
}

// ── Table ────────────────────────────────────────────────────────────────────
function rowHTML(j) {
  const st = jobState(j);
  const L = LOOK[j.category] || LOOK.other;
  const [bg, fg] = monoOf(j.businessName);
  const cls = st.key === "done" ? "s-good" : st.key === "error" ? "s-bad" : st.key === "running" ? "s-run" : st.key === "approval" ? "s-warn" : "s-mute";
  const ico = st.key === "done" ? "check" : st.key === "error" ? "warn" : st.key === "running" ? "refresh" : "clock";
  const t = took(j);
  const href = `/job?id=${encodeURIComponent(j.draftId)}`;
  return `<tr class="rowlink" data-href="${esc(href)}">
    <td><a class="rt" href="${esc(href)}" title="${esc(title(j))}">${esc(title(j))}</a>
      <div class="chips">${repoOf(j) ? `<span class="chip">${esc(repoOf(j))}</span>` : ""}${j.revisionSource ? `<span class="via">via ${esc((SOURCES.find(([v]) => v === j.revisionSource) || [, j.revisionSource])[1])}</span>` : ""}</div></td>
    <td><div class="cl"><span class="mono-av" style="background:${bg};color:${fg}">${esc(initials(j.businessName))}</span><span title="${esc(j.businessName || "")}">${esc(j.businessName || "—")}</span></div></td>
    <td><span class="tb" style="background:${L.bg};color:${L.fg}">${svg(L.icon, 14)}${L.label}</span></td>
    <td><span class="st ${cls}">${svg(ico, 15, 2.2)}${esc(st.label)}</span>
      <div class="chips"><span class="via">${esc(outcome(j))}</span>
        ${j.delta != null ? `<span class="badge ${j.delta >= 0 ? "b-good" : "b-bad"}">CRO ${j.delta >= 0 ? "+" : ""}${j.delta}</span>` : ""}
        ${emitFailed(j) ? `<span class="badge b-bad">Event not delivered</span>` : ""}</div></td>
    <td class="when">${esc(relTime(j.finishedAt || j.createdAt))}${t ? `<small><span class="took">${svg("clock", 13)}Took ${esc(t)}</span></small>` : ""}</td>
    <td><div class="acts">${j.prUrl ? `<a class="btn2" href="${esc(j.prUrl)}" target="_blank" rel="noopener">${svg("code", 14)}PR</a>` : ""}<a class="btn2" href="${esc(href)}">${svg("ext", 14)}Open</a></div></td>
  </tr>`;
}

function listHTML() {
  const f = facets || { all: 0, attention: 0, categories: {}, channels: {} };
  const cnt = (id) => id === "all" ? f.all : id === "attention" ? f.attention : ((f.categories[id] || {}).runs || 0);
  const stLabel = (STATUSES.find(([v]) => v === state.status) || STATUSES[0])[1];
  const done = rows.filter((j) => !isActiveJob(j) || state.status === "running");
  const more = total > rows.length;
  return `<div class="tabs" role="tablist" aria-label="Run type">${CATS.map(([id, l, ic]) =>
      `<button type="button" role="tab" aria-selected="${state.cat === id}" class="${state.cat === id ? "on" : ""}" data-cat="${id}">${svg(ic, 15)}${l}<span class="c">${facets ? cnt(id) : ""}</span></button>`).join("")}</div>
    <div class="tools">
      <label class="sbox">${svg("search", 16)}<input id="q" type="search" placeholder="Search by client, run or repo" autocomplete="off" aria-label="Search runs" value="${esc(state.q)}"></label>
      ${state.cat === "revision" ? `<div class="seg2" role="group" aria-label="Revision source">${SOURCES.map(([v, l]) =>
        `<button type="button" class="${state.src === v ? "on" : ""}" data-src="${v}">${l}${v !== "all" && f.channels[v] ? `<span class="c">${f.channels[v]}</span>` : ""}</button>`).join("")}</div>` : ""}
      <span style="position:relative"><button class="fbtn${state.status ? " set" : ""}" type="button" data-menu="dd-status">${svg("filter", 15)}${state.status ? "Result: " + esc(stLabel) : "Result"}</button>
        <div class="dd" id="dd-status">${STATUSES.map(([v, l]) => `<button type="button" data-status="${v}" class="${state.status === v ? "sel" : ""}">${esc(l)}</button>`).join("")}</div></span>
    </div>
    ${done.length ? `<div class="tablewrap"><table>
      <thead><tr><th>Run</th><th>Client</th><th>Type</th><th>Result</th><th>Finished</th><th></th></tr></thead>
      <tbody>${done.map(rowHTML).join("")}</tbody></table></div>`
      : `<p class="empty">${state.q || state.status || state.cat !== "all" ? "No runs match these filters." : "No runs yet."}</p>`}
    <div class="foot"><span>Showing ${done.length} of ${total} run${total === 1 ? "" : "s"}</span>
      ${more ? `<button class="btn2" type="button" id="showMore"${loadingMore ? " disabled" : ""}>${loadingMore ? `<span class="spin"></span>Loading…` : `Load ${Math.min(PER, total - rows.length)} more`}</button>` : total > PER ? "<span>All loaded</span>" : ""}</div>`;
}

function paintList() {
  const focused = document.activeElement && document.activeElement.id === "q";
  const caret = focused ? $("q").selectionStart : null;
  $("list").innerHTML = listHTML();
  $("list").classList.remove("busy");
  if (openMenu && $(openMenu)) $(openMenu).classList.add("open");
  if (focused) { const q = $("q"); q.focus(); try { q.setSelectionRange(caret, caret); } catch (_) {} }
}

function paintSummary() {
  if (!facets) return;
  $("kpis").innerHTML = kpisHTML(facets);
  $("types").innerHTML = typesHTML(facets);
  $("sub").textContent = facets.running
    ? `${facets.running} run${facets.running === 1 ? "" : "s"} in flight · ${facets.all} recorded`
    : `${facets.all} runs recorded · nothing running right now`;
}

// ── Data ─────────────────────────────────────────────────────────────────────
function query(page, extra = {}) {
  const p = new URLSearchParams({ page, per: PER, ...extra });
  if (state.cat !== "all") p.set("cat", state.cat);
  if (state.status) p.set("status", state.status);
  if (state.q) p.set("q", state.q);
  if (state.cat === "revision" && state.src !== "all") p.set("src", state.src);
  return `/api/jobs?${p}`;
}

/** Page one under the current filters, with the tab counts. Replaces the table. */
async function loadList() {
  const my = ++seq;
  try {
    const d = await getJSON(query(1, { facets: "1" }));
    if (my !== seq) return;
    rows = d.jobs || []; loaded = 1; total = d.total || 0;
    if (d.facets) facets = d.facets;
    paintSummary(); paintList();
  } catch (e) {
    if (my !== seq) return;
    $("list").classList.remove("busy");
    $("list").innerHTML = `<p class="empty">Could not load runs: ${esc(e.message)}</p>`;
  }
}

async function loadMore() {
  if (loadingMore) return;
  loadingMore = true; paintList();
  const my = seq;
  try {
    const d = await getJSON(query(loaded + 1));
    if (my === seq) {
      const have = new Set(rows.map((j) => j.draftId));
      rows = rows.concat((d.jobs || []).filter((j) => !have.has(j.draftId)));
      loaded++; total = d.total != null ? d.total : total;
    }
  } catch (e) { toast("Could not load more: " + e.message); }
  loadingMore = false; paintList();
}

/** What is running now, whatever the filters say — and a fresh count for the summary. */
async function loadActive() {
  try {
    const [run, wait] = await Promise.all([
      getJSON("/api/jobs?page=1&per=50&status=running"),
      getJSON("/api/jobs?page=1&per=50&cat=attention"),
    ]);
    const byId = new Map();
    for (const j of [...(run.jobs || []), ...(wait.jobs || [])]) if (isActiveJob(j) || needsYou(j)) byId.set(j.draftId, j);
    const active = [...byId.values()].sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    const paused = active.filter((j) => j.status === "paused").length;
    $("activeCount").textContent = `${active.length - paused} running` + (paused ? ` · ${paused} paused` : "");
    $("active").innerHTML = active.length ? active.map(activeRow).join("")
      : `<p class="empty">Nothing in flight. Start a build or an edit and it appears here live.</p>`;
    clearInterval(timer);
    timer = setInterval(tick, active.length ? 4000 : 10000);
  } catch (e) {
    $("active").innerHTML = `<p class="empty">Could not load runs: ${esc(e.message)}</p>`;
  }
}

// The poll refreshes what is running and the counts; it re-reads the table only when the reader is
// on page one and not mid-menu, so a page they loaded never jumps under them.
// One poll at a time: a slow /api/jobs used to be asked again every 4s while the last ask was still
// running, and the stacked requests ran the tool out of memory (2026-11-06).
let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    await loadActive();
    if (loaded <= 1 && !openMenu && !loadingMore) await loadList();
  } finally { ticking = false; }
}

function setState(patch) {
  Object.assign(state, patch);
  if (state.cat !== "revision") state.src = "all";
  openMenu = null;
  paintList();
  $("list").classList.add("busy");
  loadList();
}

// ── Events ───────────────────────────────────────────────────────────────────
document.addEventListener("click", async (e) => {
  const cancel = e.target.closest("[data-cancel]");
  if (cancel) {
    e.preventDefault(); e.stopPropagation();
    const ok = await confirmAction({
      title: "Stop this run?",
      body: "The run stops at the next step boundary. Work already pushed stays on its branch — nothing is rolled back.",
      details: { Site: cancel.dataset.name, Run: cancel.dataset.cancel },
      confirmLabel: "Stop run", tone: "danger",
    });
    if (!ok) return;
    cancel.disabled = true;
    try { await postJSON("/api/job-cancel", { id: cancel.dataset.cancel }); toast("Stopping — the run ends at the next step boundary."); loadActive(); }
    catch (err) { cancel.disabled = false; toast("Could not stop: " + err.message); }
    return;
  }
  const menu = e.target.closest("[data-menu]");
  if (menu) { e.stopPropagation(); const m = $(menu.dataset.menu); const open = !m.classList.contains("open"); document.querySelectorAll(".dd.open").forEach((x) => x.classList.remove("open")); m.classList.toggle("open", open); openMenu = open ? m.id : null; return; }
  const st = e.target.closest("[data-status]");
  if (st) return setState({ status: st.dataset.status });
  const cat = e.target.closest("[data-cat]");
  if (cat) return setState({ cat: cat.dataset.cat === state.cat && cat.classList.contains("tbox") ? "all" : cat.dataset.cat });
  const src = e.target.closest("[data-src]");
  if (src) return setState({ src: src.dataset.src });
  if (e.target.closest("#showMore")) return loadMore();
  if (!e.target.closest(".dd")) { document.querySelectorAll(".dd.open").forEach((x) => x.classList.remove("open")); openMenu = null; }
  if (e.target.closest("a, button, input, label")) return;
  const tr = e.target.closest("tr.rowlink");
  if (tr) location.href = tr.dataset.href;
});
let typing = null;
document.addEventListener("input", (e) => {
  if (e.target.id !== "q") return;
  state.q = e.target.value.trim();
  clearTimeout(typing);
  typing = setTimeout(() => { $("list").classList.add("busy"); loadList(); }, 250);
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { document.querySelectorAll(".dd.open").forEach((x) => x.classList.remove("open")); openMenu = null; } });

$("phIcon").innerHTML = svg("activity", 24);
ensureAuth().then((ok) => {
  if (!ok) { $("active").innerHTML = '<p class="empty">Unauthorized — reload and enter the admin password.</p>'; return; }
  $("list").innerHTML = `<p class="empty"><span class="spin"></span>Loading runs…</p>`;
  loadList();
  loadActive();
});
