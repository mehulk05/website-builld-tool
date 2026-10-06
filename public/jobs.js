// Growth99 Website Studio — Activity. Every build and edit run, split into
// what's in flight and what recently landed. Polls while anything is live.
"use strict";

const { esc, avatarColor, initials, relTime, getJSON, postJSON, toast, ensureAuth,
        jobState, jobProgress, jobCost, jobStepLabel, isActiveJob, emitHops,
        confirm: confirmAction } = window.G99;

const $ = (id) => document.getElementById(id);

let JOBS = [], FILTER = "all", SOURCE = "all", QUERY = "", timer;
// One SERVER page. The old "Show more" grew a slice of an already-fetched
// array, which cost nothing to click and nothing to load — the whole table
// had already crossed the wire. Now a page is a request.
const PAGE = 25;
let loadedPages = 1;      // how many server pages are in JOBS
let totalRuns = 0;        // what the server says exists, not what we hold
let loadingMore = false;

// isActiveJob guards against a stale awaitingApproval flag on a run that has
// already ended — a finished job can't be waiting for you.
// A build paused for a missing repo / beta URL (server.js pauseBuild) waits on a person too.
const needsYou = (j) => j.status === "paused" || (j.awaitingApproval && !j.approved && isActiveJob(j));
// Named by what the run does. Everything unnamed used to read "Build <client>",
// which made a restyle or a page build look like a second beta build.
const NAMED = { restyle: "Restyle from mockup", "restyle-ship": "Ship the new design", "build-pages": "Build missing pages", "blog-migrate": "Migrate blog posts",
  services: "Service pages", enhancement: "Designer upload" };
// A Content Agent run reads as what it is (request # and the plan's own summary), not a list of swaps.
const agentTitle = (j) => {
  const P = j.payload || {};
  if (j.type !== "content-plan" && P.source !== "ted-content") return "";
  const n = (P.contentAgent || {}).requestId || (P.work || {}).requestId;
  const sum = (P.workOrder && P.workOrder.summary) || "";
  return (j.type === "content-plan" ? "Content plan" : "Content change") + (n ? ` · request #${n}` : "") + (sum ? ` — ${window.G99.plain(sum)}` : "");
};
const title = (j) => agentTitle(j) || window.G99.plain(j.editSummary) || (j.payload && j.payload.prompt) || (j.type === "edit" ? "Website edit" : j.type === "seo" ? "SEO — " + j.businessName : j.type === "pre-release" ? "Pre-release — " + j.businessName
  : NAMED[j.type] ? NAMED[j.type] + " — " + j.businessName : "Build " + j.businessName);

// Client info the onboarding form brought with it: the build target from the
// HubSpot deal, plus when the submission actually arrived. Shown on every row so
// you can tell which client and which site a run belongs to without opening it.
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return String(u || "").replace(/^https?:\/\//, "").replace(/\/+$/, ""); } };
function clientMeta(j) {
  const repo = j.repo || (j.payload && (j.payload.githubRepo || j.payload.betaSiteRepo)) || null;
  const beta = j.liveUrl || (j.payload && j.payload.betaSiteUrl) || null;
  const when = j.receivedAt || j.createdAt;
  const bits = [
    beta ? `<span class="cm" title="Beta site">${esc(hostOf(beta))}</span>` : "",
    repo ? `<span class="cm" title="Repository">${esc(repo)}</span>` : "",
    when ? `<span class="cm" title="Form received ${esc(when)}">${esc(relTime(when))}</span>` : "",
  ].filter(Boolean).join("");
  return bits ? `<div class="cmeta">${bits}</div>` : "";
}
// The chips name the four kinds of work people talk about. Which category a run
// belongs to is decided once on the server (lib/history/record.js categoryOf) and
// carried on the run itself, so this screen and the client page cannot drift —
// which is how two chips ended up matching nothing that is ever run.
function match(j) {
  if (QUERY && !((j.businessName || "") + " " + title(j)).toLowerCase().includes(QUERY)) return false;
  if (FILTER === "all") return true;
  if (FILTER === "attention") return needsYou(j) || j.status === "error";
  // The run's own category, with the raw type as a fallback so an older bookmark
  // or a hand-typed ?f=build keeps working.
  if (j.category !== FILTER && j.type !== FILTER) return false;
  // Within Revisions, which channel the request came through. This is what the
  // Revisions screen used to be; it lives here now so the rail carries one entry
  // for runs instead of two.
  if (FILTER === "revision" && SOURCE !== "all") return j.revisionSource === SOURCE;
  return true;
}


// A build can finish perfectly and still fail to tell anyone. Surface that on the row —
// otherwise the only way to find it is to open all thirty runs one at a time.
function emitBadge(j) {
  const a = emitHops(j);
  if (!a || !a.failed) return "";
  return `<span class="pill bad" style="margin-right:8px" title="A status callback failed \u2014 open the run for the error">Event not delivered</span>`;
}

function activeRow(j) {
  const st = jobState(j);
  const pct = jobProgress(j);
  return `<a class="run" href="/job?id=${encodeURIComponent(j.draftId)}">
    <div class="hd">
      <span class="ava" style="background:${avatarColor(j.businessName)}">${esc(initials(j.businessName))}</span>
      <div style="flex:1;min-width:0">
        <div class="nm trunc">${esc(title(j))}</div>
        <div class="sub trunc">${esc(j.businessName)} · ${esc(j.status === "paused" ? "Paused: waiting for the GitHub repo and beta site URL in TED — nothing built" : jobStepLabel(j))}</div>
        ${clientMeta(j)}
      </div>
      ${needsYou(j) && j.status !== "paused" ? `<span class="btn warn sm">Review &amp; approve</span>` : ""}
      ${(j.status === "running" || j.status === "queued") && !j.cancelRequested ? `<button class="btn danger sm" data-cancel="${esc(j.draftId)}" data-name="${esc(j.businessName)}">Stop</button>` : ""}
      ${j.cancelRequested && j.status === "running" ? `<span class="pill bad">Stopping…</span>` : ""}
      ${emitBadge(j)}
      <span class="pill ${st.cls}">${esc(st.label)}</span>
    </div>
    <div class="mt">
      <div class="bar${needsYou(j) ? " still" : ""}"><i style="width:${pct}%;background:${st.bar}"></i></div>
      <span class="eta">${pct}%</span>
      <span class="cost">${esc(jobCost(j))}</span>
    </div>
  </a>`;
}

function doneRow(j) {
  const st = jobState(j);
  const sub = j.type === "build" ? "Generated & deployed" : j.type === "enrich" ? "Service pages + brand guide" : j.type === "pre-release" ? "Mobile release check" : j.prUrl ? "Change shipped" : "Run ended";
  return `<a class="run compact" href="/job?id=${encodeURIComponent(j.draftId)}">
    <span class="ava" style="background:${avatarColor(j.businessName)}">${esc(initials(j.businessName))}</span>
    <div style="flex:1;min-width:0;margin-left:12px">
      <div class="nm trunc">${esc(title(j))}</div>
      <div class="sub trunc">${esc(j.businessName)} · ${esc(sub)} · ${esc(relTime(j.finishedAt || j.createdAt))}</div>
      ${clientMeta(j)}
    </div>
    ${emitBadge(j)}
    ${j.delta != null ? `<span class="pill ${j.delta >= 0 ? "good" : "bad"}" style="margin-right:8px">CRO ${j.delta >= 0 ? "+" : ""}${j.delta}</span>` : ""}
    <span class="pill ${st.cls}">${esc(st.label)}</span>
  </a>`;
}

function render() {
  const shown = JOBS.filter(match);
  const active = shown.filter((j) => isActiveJob(j) || needsYou(j));
  const done = shown.filter((j) => !isActiveJob(j) && !needsYou(j));

  const waiting = active.filter((j) => j.status === "paused").length;
  $("activeCount").textContent = `${active.length - waiting} running` + (waiting ? ` · ${waiting} paused` : "");
  $("doneCount").textContent = String(done.length);
  $("active").innerHTML = active.length ? active.map(activeRow).join("")
    : `<p class="empty">Nothing in flight. Start a build or an edit and it appears here live.</p>`;

  // More to fetch is a fact about the server, not about this array — and a
  // filter must not hide the button, or a search that matches nothing on page
  // one would look like a search that matches nothing at all.
  const holding = loadedPages * PAGE;
  const serverHasMore = totalRuns > JOBS.length && JOBS.length >= holding - PAGE;
  $("done").innerHTML = done.length || serverHasMore
    ? done.map(doneRow).join("") +
      (serverHasMore
        ? `<div style="padding:14px 0 4px;display:flex;align-items:center;gap:12px;border-top:1px solid var(--line-2)">
             <span style="font-size:12.5px;color:var(--muted)">Showing ${JOBS.length} of ${totalRuns} run(s)</span>
             <button class="btn sm" id="showMore" style="margin-left:auto"${loadingMore ? " disabled" : ""}>${loadingMore ? "Loading…" : `Load ${Math.min(PAGE, totalRuns - JOBS.length)} more`}</button>
           </div>`
        : (totalRuns > PAGE ? `<div style="padding:14px 0 4px;font-size:12.5px;color:var(--muted);border-top:1px solid var(--line-2)">All ${totalRuns} loaded</div>` : ""))
    : `<p class="empty">${JOBS.length ? "No completed runs match this filter." : "No runs yet."}</p>`;
  const more = $("showMore");
  if (more) more.onclick = loadMore;

  const live = JOBS.filter(isActiveJob).length;
  $("sub").textContent = live
    ? `${live} run${live === 1 ? "" : "s"} in flight · ${totalRuns} total`
    : `${totalRuns} run${totalRuns === 1 ? "" : "s"} recorded · nothing running right now`;
}

/** Merge a page of runs into JOBS by draftId, newest first. */
function mergeIn(rows) {
  const byId = new Map(JOBS.map((j) => [j.draftId, j]));
  for (const j of rows || []) if (j && j.draftId) byId.set(j.draftId, j);
  JOBS = [...byId.values()].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
}

async function loadMore() {
  if (loadingMore) return;
  loadingMore = true;
  render();
  try {
    const d = await getJSON(`/api/jobs?page=${loadedPages + 1}&per=${PAGE}`);
    loadedPages++;
    totalRuns = d.total != null ? d.total : totalRuns;
    mergeIn(d.jobs);
  } catch (e) { /* the button comes back on the next render */ }
  loadingMore = false;
  render();
}

async function load() {
  try {
    // The poll refetches page ONE and merges. Replacing JOBS outright would
    // throw away every page the reader had loaded, four seconds after they
    // loaded it.
    const d = await getJSON(`/api/jobs?page=1&per=${PAGE}`);
    totalRuns = d.total != null ? d.total : (d.jobs || []).length;
    mergeIn(d.jobs);
    render();
    // Always keep polling — a run can START at any time (e.g. the enrichment that
    // auto-fires after a build), and the page must pick it up without a refresh.
    // Fast cadence while something is in flight, slower when idle.
    clearInterval(timer);
    timer = setInterval(load, JOBS.some(isActiveJob) ? 4000 : 10000);
  } catch (e) {
    $("active").innerHTML = `<p class="empty">Could not load runs: ${esc(e.message)}</p>`;
    clearInterval(timer);
    timer = setInterval(load, 10000);   // keep trying after a transient failure
  }
}

function press(group, b) {
  [...group.children].forEach((x) => {
    const on = x === b;
    x.classList.toggle("on", on);
    x.setAttribute("aria-pressed", String(on));
  });
}
$("filters").onclick = (e) => {
  const b = e.target.closest("button[data-f]");
  if (!b) return;
  FILTER = b.dataset.f;
  press($("filters"), b);
  // The source row is only an answer to a question Revisions asks. Leaving it on
  // screen under "Beta site" would invite a filter combination that means nothing.
  const sources = $("sources");
  const show = FILTER === "revision";
  sources.hidden = !show;
  if (!show && SOURCE !== "all") { SOURCE = "all"; press(sources, sources.firstElementChild); }
  render();
};
$("sources").onclick = (e) => {
  const b = e.target.closest("button[data-s]");
  if (!b) return;
  SOURCE = b.dataset.s;
  press($("sources"), b);
  render();
};
$("search").oninput = (e) => { QUERY = e.target.value.toLowerCase().trim(); render(); };

// Stop button on active rows (delegated — rows re-render on every poll). The row
// itself is a link, so swallow the navigation before cancelling.
$("active").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-cancel]");
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const ok = await confirmAction({
    title: "Stop this run?",
    body: "The run stops at the next step boundary. Work already pushed stays on its branch — nothing is rolled back.",
    details: { Site: b.dataset.name, Run: b.dataset.cancel },
    confirmLabel: "Stop run", tone: "danger",
  });
  if (!ok) return;
  b.disabled = true;
  try { await postJSON("/api/job-cancel", { id: b.dataset.cancel }); toast("Stopping — the run ends at the next step boundary."); load(); }
  catch (err) { b.disabled = false; toast("Could not stop: " + err.message); }
});

ensureAuth().then((ok) => {
  if (!ok) { $("active").innerHTML = '<p class="empty">Unauthorized — reload and enter the admin password.</p>'; return; }
  load();
});
