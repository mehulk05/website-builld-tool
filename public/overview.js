// Growth99 Website Studio — Overview. One read across sites, runs and cached
// CRO audits, rendered as the four KPIs plus the task / attention / health /
// activity panels. Polls while anything is still running.
"use strict";

const { esc, avatarColor, initials, host, croColor, croInk, deltaInk, relTime, svg, getJSON, ensureAuth,
        jobProgress, jobState, jobCost, jobStepLabel, isActiveJob } = window.G99;

const $ = (id) => document.getElementById(id);
const jobHref = (j) => "/job?id=" + encodeURIComponent(j.draftId);
const siteHref = (s) => "/site?id=" + encodeURIComponent(s.siteId);

let timer;

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

function kpiCard(k, v, sub, color) {
  return `<div class="kpi">
    <div class="k">${esc(k)}</div>
    <div class="v"${color ? ` style="color:${color}"` : ""}>${esc(String(v))}</div>
    <div class="s">${sub}</div>
  </div>`;
}

function renderKpis(sites, jobs, audits, summary) {
  // Prefer the database's counts. `jobs` here is one page, so counting it would
  // describe the page rather than the tool. The fallback keeps the screen
  // working when the summary call fails — wrong-but-labelled beats blank.
  const byStatus = (summary && summary.byStatus) || null;
  const running = jobs.filter(isActiveJob);
  const runningCount = summary ? (summary.running ? Math.max(1, running.length) : running.length) : running.length;
  const approvalCount = summary ? summary.awaiting : jobs.filter((j) => j.awaitingApproval && !j.approved).length;
  const failedCount = byStatus ? (byStatus.error || 0) : jobs.filter((j) => j.status === "error").length;
  const queuedCount = byStatus ? (byStatus.queued || 0) : jobs.filter((j) => j.status === "queued").length;
  const approvals = { length: approvalCount };
  const failed = { length: failedCount };
  const scored = sites.map((s) => (audits[s.siteId] || {}).overall).filter((n) => typeof n === "number");
  const avg = scored.length ? Math.round(scored.reduce((a, b) => a + b, 0) / scored.length) : null;
  const withRepo = sites.filter((s) => s.githubRepo).length;
  const live = sites.filter((s) => s.githubRepo && s.liveUrl).length;
  // One definition of "needs setup", shared with the attention card below: a
  // site missing EITHER its repo or its domain. The KPI used to count only the
  // missing repos, so it and the card disagreed by however many sites had a
  // repo but no domain.
  const needsSetup = sites.filter((s) => !s.githubRepo || !s.liveUrl).length;
  const attention = approvals.length + failed.length + needsSetup;

  $("kpis").innerHTML = [
    // Counts every registered website — "live" would be a different number.
    kpiCard("Sites registered", sites.length, `<span>${live} live · ${withRepo} wired to a repo</span>`),
    kpiCard("Running now", runningCount, approvals.length
      ? `<span class="dot attention"></span>${approvals.length} need${approvals.length === 1 ? "s" : ""} approval`
      : `<span>${queuedCount} queued</span>`, runningCount ? "var(--accent)" : ""),
    // Avg CRO only while something has actually been audited. /api/site-audits
    // has been returning {} in production, so this tile showed a permanent "—"
    // and took a quarter of the strip with it. With no scores, spend the slot on
    // the run counts, which are already loaded and always true.
    scored.length
      ? kpiCard("Avg CRO score", avg, `<span>${scored.length} of ${sites.length} audited</span>`, croColor(avg))   // 28px bold — display size
      : kpiCard("Runs recorded", summary ? summary.total : jobs.length, failed.length
        ? `<span>${failed.length} failed</span>`
        : `<span>None failed</span>`),
    kpiCard("Needs attention", attention, attention
      ? `<span>${approvals.length} approval · ${failed.length} failed</span>`
      : `<span>Everything looks healthy</span>`, attention ? "var(--warn)" : "var(--good)"),
  ].join("");

  $("greet").textContent = `${greeting()} — Website Studio`;
  $("subline").textContent = running.length
    ? `${plural(running.length, "task")} running · ${plural(sites.length, "site")} registered`
    : `${plural(sites.length, "site")} registered · nothing running right now`;
}

function renderActive(jobs) {
  const active = jobs.filter((j) => isActiveJob(j) || (j.awaitingApproval && !j.approved)).slice(0, 5);
  $("activeCount").textContent = `${active.length} running`;
  if (!active.length) {
    $("active").innerHTML = `<p class="empty">Nothing running. Start a build or an edit and it shows up here live.</p>`;
    return;
  }
  $("active").innerHTML = active.map((j) => {
    const st = jobState(j);
    const pct = jobProgress(j);
    const color = avatarColor(j.businessName);
    return `<a class="task" href="${jobHref(j)}" style="text-decoration:none;color:inherit">
      <div class="hd">
        <span class="ava" style="background:${color}">${esc(initials(j.businessName))}</span>
        <div style="flex:1;min-width:0">
          <div class="nm trunc">${esc(window.G99.plain(j.editSummary) || (j.payload && j.payload.prompt) || (j.type === "edit" ? "Website edit" : "Building " + j.businessName))}</div>
          <div class="sub trunc">${esc(j.businessName)} · ${esc(jobStepLabel(j))}</div>
        </div>
        <span class="pill ${st.cls}">${esc(st.label)}</span>
      </div>
      <div class="mt">
        <div class="bar${st.key === "approval" ? " still" : ""}"><i style="width:${pct}%;background:${st.bar}"></i></div>
        <span class="eta">${pct}%</span>
        <span class="cost">${esc(jobCost(j))}</span>
      </div>
      ${st.key === "approval" ? `<div class="approve">${svg("warn", 15)}<span>Ready to ship — waiting for your approval to merge.</span><span class="btn warn sm">Review &amp; approve</span></div>` : ""}
    </a>`;
  }).join("");
}

/**
 * The few things that need a person, and how many there are in total.
 *
 * The card has always shown a handful — four failures at most, six rows in all
 * — but its badge used to say how many rows it drew, which now sits next to a
 * KPI counting the whole database. "4" beside "29" reads as a contradiction, so
 * the badge counts what exists and the card shows what fits.
 */
function renderAttention(sites, jobs, summary) {
  const rows = [];
  jobs.filter((j) => j.awaitingApproval && !j.approved).forEach((j) => rows.push({
    dot: "var(--warn)", title: "Waiting for approval", site: j.businessName,
    detail: "The change is built and paused before merge", action: "Review", href: jobHref(j),
  }));
  jobs.filter((j) => j.status === "error").slice(0, 4).forEach((j) => rows.push({
    dot: "var(--bad)", title: j.type === "edit" ? "Edit run failed" : j.type === "enhancement" ? "Designer upload failed" : "Build run failed",
    site: j.businessName, detail: (j.error || "See the run log").slice(0, 90), action: "View", href: jobHref(j),
  }));
  sites.filter((s) => !s.githubRepo || !s.liveUrl).slice(0, 4).forEach((s) => rows.push({
    dot: "var(--warn)", title: !s.githubRepo ? "No repository set" : "No domain set",
    site: s.businessName, detail: "Set it in NocoDB so Studio can ship changes", action: "Open", href: siteHref(s),
  }));

  // The real total, from the same counts the KPI uses. Falls back to the rows
  // in hand when the summary call failed.
  const total = summary
    ? (summary.awaiting || 0) + ((summary.byStatus && summary.byStatus.error) || 0)
      + sites.filter((s) => !s.githubRepo || !s.liveUrl).length
    : rows.length;
  $("attCount").textContent = String(Math.max(total, rows.length));
  if (!rows.length) { $("attention").innerHTML = `<p class="empty">Nothing needs you right now.</p>`; return; }
  $("attention").innerHTML = rows.slice(0, 6).map((r) => `
    <div class="att">
      <span class="dot" style="width:9px;height:9px;background:${r.dot}"></span>
      <div style="flex:1;min-width:0">
        <div class="nm trunc">${esc(r.title)}</div>
        <div class="sub trunc">${esc(r.site)} · ${esc(r.detail)}</div>
      </div>
      <a class="btn sm" href="${r.href}">${esc(r.action)}</a>
    </div>`).join("");
}

function renderHealth(sites, audits) {
  if (!sites.length) { $("health").innerHTML = `<p class="empty">No websites in NocoDB yet.</p>`; return; }
  // A list of dashes is worse than saying so. When nothing has been audited the
  // rows carried no score, no delta and no reason — six lines that looked broken.
  if (!sites.some((s) => typeof (audits[s.siteId] || {}).overall === "number")) {
    $("health").innerHTML = `<p class="empty">No CRO audits yet. Open a site and run one to see scores here.</p>`;
    return;
  }
  $("health").innerHTML = sites.slice(0, 6).map((s) => {
    const a = audits[s.siteId] || {};
    const cro = typeof a.overall === "number" ? a.overall : null;
    const delta = (cro != null && typeof a.before === "number") ? cro - a.before : null;
    const color = avatarColor(s.businessName);
    const wired = s.githubRepo && s.liveUrl;
    return `<a class="health" href="${siteHref(s)}">
      <span class="ava" style="background:${color}">${esc(initials(s.businessName))}</span>
      <div style="flex:1;min-width:0">
        <div class="nm trunc">${esc(s.businessName)}</div>
        <div class="st trunc"><span class="dot ${wired ? "live" : "attention"}"></span>${wired ? "Live" : "Needs setup"}</div>
      </div>
      <div style="text-align:right;flex:none">
        <div class="sc" style="color:${croInk(cro)}">${cro == null ? "—" : cro}</div>
        <div class="dl" style="color:${deltaInk(delta)}">${delta == null ? "no audit" : (delta >= 0 ? "+" : "") + delta}</div>
      </div>
    </a>`;
  }).join("");
}

function renderRecent(jobs) {
  const done = jobs.filter((j) => ["done", "error", "cancelled"].includes(j.status)).slice(0, 6);
  if (!done.length) { $("recent").innerHTML = `<p class="empty">No completed runs yet.</p>`; return; }
  $("recent").innerHTML = done.map((j) => {
    const st = jobState(j);
    const dot = j.status === "done" ? "var(--good)" : j.status === "error" ? "var(--bad)" : "var(--muted)";
    const delta = (j.delta != null) ? `<span class="pill ${j.delta >= 0 ? "good" : "bad"}" style="height:fit-content">CRO ${j.delta >= 0 ? "+" : ""}${j.delta}</span>` : "";
    return `<a class="act" href="${jobHref(j)}">
      <span class="dot" style="width:8px;height:8px;margin-top:5px;background:${dot}"></span>
      <div style="flex:1;min-width:0">
        <div class="nm trunc">${esc(window.G99.plain(j.editSummary) || (j.type === "edit" ? "Website edit" : "Site generated & deployed"))}</div>
        <div class="sub trunc">${esc(j.businessName)} · ${esc(relTime(j.finishedAt || j.createdAt))} · ${esc(st.label)}</div>
      </div>
      ${delta}
    </a>`;
  }).join("");
}

// One load at a time: setInterval kept asking every 4s while a slow load was still running, and the
// stacked /api/jobs requests ran the tool out of memory (2026-11-06).
let loading = false;
let lastJobs = [];
async function load() {
  if (loading) return;
  loading = true;
  try { await loadOnce(); } finally { loading = false; }
}

async function loadOnce() {
  // The figures come from a COUNT in the database; the rows are only the
  // handful this screen actually lists. Counting in the browser meant fetching
  // every job — 3mb and up to nine seconds — and it would have gone quietly
  // wrong the moment the list was paged: "3 failed" out of a page of 25 while
  // 29 had failed, with nothing on screen to say the number was partial.
  const [sitesRes, jobsRes, sumRes, auditRes] = await Promise.all([
    getJSON("/api/sites").catch((e) => ({ sites: [], _err: e.message })),
    // A failed or "busy" (503) ask keeps the last list: an empty one read as "nothing running" and stopped the poll.
    getJSON("/api/jobs?per=25").catch(() => ({ jobs: lastJobs, _stale: true })),
    getJSON("/api/jobs/summary").catch(() => null),
    getJSON("/api/site-audits").catch(() => ({ audits: {} })),
  ]);
  const sites = sitesRes.sites || [];
  const jobs = jobsRes.jobs || [];
  if (!jobsRes._stale) lastJobs = jobs;
  const audits = auditRes.audits || {};
  const summary = sumRes;

  if (sitesRes._err) $("subline").textContent = "Could not reach NocoDB: " + sitesRes._err;

  renderKpis(sites, jobs, audits, summary);
  renderActive(jobs);
  renderAttention(sites, jobs, summary);
  renderHealth(sites, audits);
  renderRecent(jobs);

  // Keep polling only while something is genuinely in flight.
  // A failed ask says nothing about what is running, so the poll carries on until a real answer.
  const live = jobsRes._stale || jobs.some((j) => isActiveJob(j));
  clearInterval(timer);
  if (live) timer = setInterval(load, 4000);
}

ensureAuth().then((ok) => {
  if (!ok) { $("subline").textContent = "Unauthorized — reload and enter the admin password."; return; }
  load();
});
