// Growth99 Website Studio — Revisions. Beta-site changes only, split by the
// channel the request came in on: email, a TED sub-task, Edit with AI, or a
// content-review link. Activity still lists everything; this is the same runs
// with the builds and enrichments taken out.
//
// Filtered on the server (/api/revisions), not here: the list is paged, and a
// filter over one page would only ever find the revisions already on it.
"use strict";

const { esc, avatarColor, initials, relTime, getJSON, ensureAuth,
        jobState, jobProgress, jobStepLabel, isActiveJob } = window.G99;

const $ = (id) => document.getElementById(id);

const CHANNELS = {
  email: { label: "Email", cls: "" },
  ted: { label: "TED", cls: "accent" },
  studio: { label: "Edit with AI", cls: "good" },
  review: { label: "Content review", cls: "warn" },
  undo: { label: "Undo", cls: "bad" },
};
const PAGE = 25;

// The tab lives in the URL so a view can be bookmarked or sent to someone.
let SRC = (() => {
  const v = new URLSearchParams(location.search).get("src");
  return ["email", "ted", "studio", "review"].includes(v) ? v : "all";
})();
let JOBS = [], COUNTS = null, QUERY = "", total = 0, loadedPages = 1, loadingMore = false, timer, seq = 0;

const needsYou = (j) => j.awaitingApproval && !j.approved && isActiveJob(j);
const P = (j) => j.payload || {};

// What changed, in the words the run used. A content-review prompt opens with
// "Content review by X on /path:" and then the pairs; the pairs are the change.
function title(j) {
  if (j.editSummary) return window.G99.plain(j.editSummary);
  if (j.type === "restore") return "Undo " + String(P(j).sha || "").slice(0, 7) + (P(j).versionLabel ? " — " + P(j).versionLabel : "");
  const lines = String(P(j).prompt || "").split("\n").map((s) => s.trim()).filter(Boolean);
  if (j.revisionSource === "review" && lines.length > 1) return lines.slice(1).join("  ");
  return lines[0] || (j.type === "feedback" ? "Design review" : "Website edit");
}

// Who asked: the email sender, the TED reporter, or the content reviewer.
const requester = (j) => P(j).requestedBy || P(j).reviewer || "";
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return String(u || "").replace(/^https?:\/\//, "").replace(/\/+$/, ""); } };

function chips(j) {
  const p = P(j);
  const ted = p.tedSubtaskId || p.tedTaskId;
  const pr = (String(j.prUrl || "").match(/\/pull\/(\d+)/) || [])[1];
  const bits = [
    j.liveUrl || p.liveUrl ? `<span class="cm" title="Beta site">${esc(hostOf(j.liveUrl || p.liveUrl))}</span>` : "",
    ted ? `<span class="cm" title="TED task this run reports to">TED #${esc(ted)}</span>` : "",
    p.reviewPath && p.reviewPath !== "/" ? `<span class="cm" title="Page reviewed">${esc(p.reviewPath)}</span>` : "",
    pr ? `<span class="cm" title="${esc(j.prUrl)}">PR #${esc(pr)}</span>` : "",
  ].filter(Boolean).join("");
  return bits ? `<div class="cmeta">${bits}</div>` : "";
}

function channelPill(j) {
  const c = CHANNELS[j.revisionSource];
  return c ? `<span class="pill chan ${c.cls}">${esc(c.label)}</span>` : "";
}

function subLine(j, tail) {
  const who = requester(j);
  return [j.businessName, who ? "by " + who : "", tail].filter(Boolean).map(esc).join(" · ");
}

function activeRow(j) {
  const st = jobState(j);
  const pct = jobProgress(j);
  return `<a class="run" href="/job?id=${encodeURIComponent(j.draftId)}">
    <div class="hd">
      <span class="ava" style="background:${avatarColor(j.businessName)}">${esc(initials(j.businessName))}</span>
      <div style="flex:1;min-width:0">
        <div class="nm trunc">${esc(title(j))}</div>
        <div class="sub trunc">${subLine(j, jobStepLabel(j))}</div>
        ${chips(j)}
      </div>
      ${needsYou(j) ? `<span class="btn warn sm">Review &amp; approve</span>` : ""}
      ${channelPill(j)}
      <span class="pill ${st.cls}">${esc(st.label)}</span>
    </div>
    <div class="mt">
      <div class="bar${needsYou(j) ? " still" : ""}"><i style="width:${pct}%;background:${st.bar}"></i></div>
      <span class="eta">${pct}%</span>
    </div>
  </a>`;
}

function doneRow(j) {
  const st = jobState(j);
  return `<a class="run compact" href="/job?id=${encodeURIComponent(j.draftId)}">
    <span class="ava" style="background:${avatarColor(j.businessName)}">${esc(initials(j.businessName))}</span>
    <div style="flex:1;min-width:0;margin-left:12px">
      <div class="nm trunc">${esc(title(j))}</div>
      <div class="sub trunc">${subLine(j, relTime(j.finishedAt || j.createdAt))}</div>
      ${chips(j)}
    </div>
    ${channelPill(j)}
    <span class="pill ${st.cls}">${esc(st.label)}</span>
  </a>`;
}

function renderTabs() {
  [...$("tabs").querySelectorAll("button[data-src]")].forEach((b) => {
    const on = b.dataset.src === SRC;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  });
  for (const n of $("tabs").querySelectorAll("[data-n]")) {
    n.textContent = COUNTS && COUNTS[n.dataset.n] != null ? String(COUNTS[n.dataset.n]) : "";
  }
}

function render() {
  renderTabs();
  const shown = QUERY
    ? JOBS.filter((j) => ((j.businessName || "") + " " + title(j) + " " + requester(j)).toLowerCase().includes(QUERY))
    : JOBS;
  const active = shown.filter((j) => isActiveJob(j) || needsYou(j));
  const done = shown.filter((j) => !isActiveJob(j) && !needsYou(j));
  const label = SRC === "all" ? "revisions" : CHANNELS[SRC].label + " revisions";

  $("activeCount").textContent = `${active.length} running`;
  $("doneCount").textContent = String(done.length);
  $("active").innerHTML = active.length ? active.map(activeRow).join("")
    : `<p class="empty">No ${esc(label)} in flight.</p>`;

  const more = total > JOBS.length;
  $("done").innerHTML = done.length || more
    ? done.map(doneRow).join("") +
      (more
        ? `<div style="padding:14px 0 4px;display:flex;align-items:center;gap:12px;border-top:1px solid var(--line-2)">
             <span style="font-size:12.5px;color:var(--muted)">Showing ${JOBS.length} of ${total}</span>
             <button class="btn sm" id="showMore" style="margin-left:auto"${loadingMore ? " disabled" : ""}>${loadingMore ? "Loading…" : `Load ${Math.min(PAGE, total - JOBS.length)} more`}</button>
           </div>`
        : "")
    : `<p class="empty">${JOBS.length ? "No completed revisions match this search." : `No ${esc(label)} yet.`}</p>`;
  const btn = $("showMore");
  if (btn) btn.onclick = loadMore;

  const live = JOBS.filter(isActiveJob).length;
  $("sub").textContent = live
    ? `${live} in flight · ${total} ${label}`
    : `${total} ${label} recorded · nothing running right now`;
}

function mergeIn(rows) {
  const byId = new Map(JOBS.map((j) => [j.draftId, j]));
  for (const j of rows || []) if (j && j.draftId) byId.set(j.draftId, j);
  JOBS = [...byId.values()].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
}

function showNote(d) {
  const n = $("note");
  if (d.durable === false) {
    n.hidden = false;
    n.className = "note";
    n.textContent = "The run history database is not connected, so this shows only the revisions this server is holding in memory.";
  } else n.hidden = true;
}

async function loadMore() {
  if (loadingMore) return;
  loadingMore = true; render();
  const mine = seq;
  try {
    const d = await getJSON(`/api/revisions?src=${SRC}&page=${loadedPages + 1}&per=${PAGE}`);
    if (mine !== seq) return;           // the tab changed while this was in flight
    loadedPages++;
    total = d.total; COUNTS = d.counts;
    mergeIn(d.jobs);
  } catch (e) { /* the button comes back on the next render */ }
  finally { loadingMore = false; if (mine === seq) render(); }
}

async function load() {
  const mine = seq;
  try {
    const d = await getJSON(`/api/revisions?src=${SRC}&page=1&per=${PAGE}`);
    if (mine !== seq) return;           // a stale answer for a tab no longer shown
    total = d.total; COUNTS = d.counts;
    mergeIn(d.jobs);
    showNote(d);
    render();
    clearInterval(timer);
    timer = setInterval(load, JOBS.some(isActiveJob) ? 4000 : 10000);
  } catch (e) {
    if (mine !== seq) return;
    $("active").innerHTML = `<p class="empty">Could not load revisions: ${esc(e.message)}</p>`;
    clearInterval(timer);
    timer = setInterval(load, 10000);
  }
}

$("tabs").onclick = (e) => {
  const b = e.target.closest("button[data-src]");
  if (!b || b.dataset.src === SRC) return;
  SRC = b.dataset.src;
  seq++;
  JOBS = []; total = 0; loadedPages = 1; loadingMore = false;
  const url = new URL(location.href);
  if (SRC === "all") url.searchParams.delete("src"); else url.searchParams.set("src", SRC);
  history.replaceState(null, "", url);
  renderTabs();
  $("active").innerHTML = `<p class="empty"><span class="spin"></span>Loading…</p>`;
  $("done").innerHTML = "";
  load();
};
$("search").oninput = (e) => { QUERY = e.target.value.toLowerCase().trim(); render(); };

ensureAuth().then((ok) => {
  if (!ok) { $("active").innerHTML = '<p class="empty">Unauthorized — reload and enter the admin password.</p>'; return; }
  renderTabs();
  load();
});
