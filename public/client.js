// Growth99 Website Studio — one client, all of their runs.
//
// The screen the tool was missing. Until now a client's work was scattered:
// Clients showed only their newest run, Activity showed everyone's runs mixed
// together, and the per-site page keyed off the 3-row NocoDB table and matched
// runs on payload.siteId — present on 67 of 220 runs — so for a client who
// arrived by webhook it showed nothing at all.
//
// This page keys on the same thing the client pool does, the build target
// (repo, beta URL as the fallback), which 144 of those runs carry, and groups
// what it finds into the four kinds of work people actually name.
"use strict";

const { esc, avatarColor, initials, host, relTime, getJSON, ensureAuth, jobState, jobStepLabel, isActiveJob } = window.G99;
const $ = (id) => document.getElementById(id);

const KEY = new URLSearchParams(location.search).get("key") || "";

// The sections mirror Activity's chips. A run's category is decided once on the
// server (lib/history/record.js categoryOf) and carried on the run, so these two
// screens cannot drift apart; the types are listed only as the fallback for a run
// stored before that field existed. "other" catches anything unmapped rather than
// letting it vanish.
const CATEGORIES = [
  { id: "beta", label: "Beta site", what: "the site itself, generated and deployed", types: ["build"] },
  { id: "service-pages", label: "Service pages", what: "one page per treatment", types: ["services", "enrich"] },
  { id: "content", label: "Content", what: "copy written or revised", types: ["content-plan", "feedback"] },
  { id: "revision", label: "Revisions", what: "edits, restores and designer work", types: ["edit", "restore", "enhancement", "perform-pr", "pre-release", "seo", "mockup-capture", "wireframe-audit"] },
  { id: "other", label: "Other", what: "runs with no category yet", types: [] },
];

const inCategory = (j, cat) => (j.category ? j.category === cat.id : cat.types.includes(j.type));
const normRepo = (r) => String(r || "").replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "").toLowerCase();
const urlKey = (u) => String(u || "").replace(/^https?:\/\//, "").replace(/\/+$/, "").toLowerCase();

// The build target of a run, mirroring poolTarget()/poolSiteKey() on the server.
// A run belongs to this client if either half matches — the repo is the strong
// signal, the beta host covers runs that carry a URL but no repo.
function runKeys(j) {
  const P = j.payload || {};
  return {
    repo: normRepo(j.repo || P.githubRepo || P.betaSiteRepo || P.repo),
    url: urlKey(j.liveUrl || P.betaSiteUrl || P.liveUrl),
  };
}

function belongsTo(j, client) {
  const k = runKeys(j);
  const repo = normRepo(client.repo);
  const url = urlKey(client.betaSite);
  if (repo && k.repo) return k.repo === repo;
  if (url && k.url) return k.url === url;
  return false;
}

function runTitle(j) {
  if (j.editSummary) return j.editSummary;
  if (j.payload && j.payload.prompt) return String(j.payload.prompt);
  const byType = {
    build: "Beta site build",
    services: "Service pages",
    enrich: "Service pages",
    "content-plan": "Content plan",
    feedback: "Content revision",
    edit: "Website edit",
    restore: "Restore a previous version",
    enhancement: "Designer artifact",
    "perform-pr": "Performance pass",
    "pre-release": "Pre-release check",
  };
  return byType[j.type] || ("Run · " + j.type);
}

function runRow(j) {
  const st = jobState(j);
  const when = j.finishedAt || j.startedAt || j.receivedAt || j.createdAt;
  return `<a class="run" href="/job?id=${encodeURIComponent(j.draftId)}">
    <span class="bar" style="background:${st.bar}"></span>
    <span class="mid">
      <span class="t">${esc(runTitle(j))}</span>
      <span class="s">${esc(jobStepLabel(j))}${j.error ? " · " + esc(String(j.error).slice(0, 90)) : ""}</span>
    </span>
    <span class="when">${esc(when ? relTime(when) : "")}</span>
    <span class="pill ${st.cls}">${esc(st.label)}</span>
  </a>`;
}

function strayRow(j) {
  const st = jobState(j);
  const k = runKeys(j);
  const where = k.repo || k.url || "no build target recorded";
  return `<a class="run" href="/job?id=${encodeURIComponent(j.draftId)}">
    <span class="bar" style="background:${st.bar}"></span>
    <span class="mid">
      <span class="t">${esc(runTitle(j))}</span>
      <span class="s">went to ${esc(where)}</span>
    </span>
    <span class="pill ${st.cls}">${esc(st.label)}</span>
  </a>`;
}

// The busiest client in the pool has 56 beta builds. Rendered flat that is a wall
// nobody reads and it buries the three categories below it, so each section opens
// at the newest few and keeps the rest one click away.
const SHOWN = 8;

function categorySection(cat, runs) {
  const mine = runs.filter((j) => inCategory(j, cat))
    .sort((a, b) => String(b.receivedAt || b.createdAt || "").localeCompare(String(a.receivedAt || a.createdAt || "")));
  const head = mine.slice(0, SHOWN);
  const rest = mine.slice(SHOWN);
  if (cat.id === "other" && !mine.length) return "";   // only worth a section when something lands in it
  return `<section class="cat">
    <h2>${esc(cat.label)}<span class="n">${mine.length}</span><span class="what">${esc(cat.what)}</span></h2>
    ${mine.length ? head.map(runRow).join("") : `<p class="none">No ${cat.label.toLowerCase()} runs for this client yet.</p>`}
    ${rest.length ? `<div class="more" hidden>${rest.map(runRow).join("")}</div>
      <button class="reveal" type="button" data-cat="${cat.id}">Show ${rest.length} older ${rest.length === 1 ? "run" : "runs"}</button>` : ""}
  </section>`;
}

function render(client, runs, strayed) {
  const color = avatarColor(client.client || KEY);
  const failed = runs.filter((j) => j.status === "error").length;
  const active = runs.filter(isActiveJob).length;
  const last = runs.map((j) => j.finishedAt || j.receivedAt || j.createdAt).filter(Boolean).sort().pop();
  const cov = client.coveragePct != null
    ? `${client.coveragePct}%`
    : (client.pagesBuilt != null ? String(client.pagesBuilt) : "—");
  const covSub = client.pagesBuilt != null && client.pagesPlanned != null
    ? `${client.pagesBuilt} of ${client.pagesPlanned} pages`
    : "no page plan recorded";

  const histHref = client.betaSite ? `/history?client=${encodeURIComponent(urlKey(client.betaSite))}` : "";
  const covHref = client.betaSite ? `/coverage?url=${encodeURIComponent(client.betaSite)}` : "";

  $("wrap").innerHTML = `
    <div class="head">
      <span class="ava" style="background:${color}">${esc(initials(client.client || "?"))}</span>
      <span class="who">
        <h1>${esc(client.client || KEY)}</h1>
        <span class="links">
          ${client.betaSite ? `<a href="${esc(client.betaSite)}" target="_blank" rel="noopener">${esc(host(client.betaSite))}</a>` : `<span>No beta site recorded</span>`}
          ${client.repo ? `<a href="https://github.com/${esc(client.repo)}" target="_blank" rel="noopener">${esc(client.repo)}</a>` : ""}
        </span>
      </span>
    </div>

    <div class="kpis">
      ${kpi("Runs", runs.length, active ? `${active} running now` : (last ? `last ${relTime(last)}` : "none yet"))}
      ${kpi("Failed", failed, failed ? `${Math.round((failed / Math.max(1, runs.length)) * 100)}% of runs` : "none")}
      ${kpi("Page coverage", cov, covSub)}
      ${kpi("Status", "", client.status ? esc(client.status) : "unknown", true)}
    </div>

    <div class="acts">
      ${covHref ? `<a href="${esc(covHref)}">Page coverage →</a>` : ""}
      <a href="/jobs">All activity</a>
      <a href="/clients">← All clients</a>
    </div>

    <div class="tabs" role="tablist">
      <button role="tab" data-tab="runs" class="on" aria-selected="true">Runs</button>
      <button role="tab" data-tab="versions" aria-selected="false">Versions</button>
    </div>

    <div id="tab-runs">
    ${CATEGORIES.map((c) => categorySection(c, runs)).join("")}
    ${strayed.length ? `<section class="cat">
      <h2>Filed elsewhere<span class="n">${strayed.length}</span><span class="what">ran under this client's name, against another target</span></h2>
      ${strayed.slice(0, SHOWN).map(strayRow).join("")}
      ${strayed.length > SHOWN ? `<div class="more" hidden>${strayed.slice(SHOWN).map(strayRow).join("")}</div>
        <button class="reveal" type="button">Show ${strayed.length - SHOWN} more</button>` : ""}
    </section>` : ""}
    </div>

    <div id="tab-versions" hidden>
      <p class="empty"><span class="spin"></span>Reading this client's versions…</p>
    </div>

    <p class="foot">Runs are matched to this client by their build target — the repository, or the beta site URL when a run carries no repository.${strayed.length ? " A run that carried the wrong target, or none, is listed separately above rather than hidden." : ""}</p>
  `;
  document.title = "Growth99 · " + (client.client || "Client");
  wireTabs(client);
  for (const b of document.querySelectorAll("button.reveal")) {
    b.addEventListener("click", () => {
      const box = b.previousElementSibling;
      if (box) box.hidden = false;
      b.remove();
    });
  }
}

// The stored generations for this client — what the Generation history screen
// showed, on the client it belongs to. Fetched on first open rather than with
// the page: most visits are about runs, and this is a second database round trip.
let VERSIONS = null;

function versionRow(v) {
  const when = v.finishedAt || v.createdAt;
  const cls = v.status === "done" ? "good" : v.status === "failed" ? "bad" : "";
  const open = v.previewable && v.previewUrl
    ? `<a class="btn sm" href="${esc(v.previewUrl)}">Preview</a>`
    : `<span class="when">not previewable</span>`;
  return `<div class="run">
    <span class="bar" style="background:var(--${v.status === "done" ? "good" : "bad"})"></span>
    <span class="mid">
      <span class="t">V${esc(v.version)} · ${esc(v.engine || "")}</span>
      <span class="s">${(v.pages || []).length} page(s)${v.job ? " · from " + esc(v.job) : ""}</span>
    </span>
    <span class="when">${esc(when ? relTime(when) : "")}</span>
    ${open}
    <span class="pill ${cls}">${esc(v.status || "")}</span>
  </div>`;
}

async function showVersions(client) {
  const box = $("tab-versions");
  if (VERSIONS) return;   // already drawn
  const key = urlKey(client.betaSite);
  if (!key) { box.innerHTML = `<p class="empty">This client has no beta site, so nothing has been stored against one.</p>`; VERSIONS = []; return; }
  try {
    const d = await getJSON(`/api/history/client/${encodeURIComponent(key)}?per=50`);
    VERSIONS = d.versions || [];
    // Capped like the run categories, and for the same reason: the busiest
    // client has forty stored versions and they are read newest-first.
    const head = VERSIONS.slice(0, SHOWN);
    const rest = VERSIONS.slice(SHOWN);
    box.innerHTML = VERSIONS.length
      ? `<section class="cat">
          <h2>Versions<span class="n">${d.total}</span><span class="what">every generation stored for this client</span></h2>
          ${head.map(versionRow).join("")}
          ${rest.length ? `<div class="more" hidden>${rest.map(versionRow).join("")}</div>
            <button class="reveal" type="button">Show ${rest.length} older version${rest.length === 1 ? "" : "s"}</button>` : ""}
        </section>`
      : `<p class="empty">No generations stored for this client yet.</p>`;
    // The reveal buttons drawn here were not on the page when render() wired them.
    for (const b of box.querySelectorAll("button.reveal")) {
      b.addEventListener("click", () => {
        const more = b.previousElementSibling;
        if (more) more.hidden = false;
        b.remove();
      });
    }
  } catch (e) {
    // Left unset on purpose, so opening the tab again retries rather than
    // leaving the reader with a stale failure.
    box.innerHTML = `<p class="empty">Could not read the versions: ${esc(e.message)}</p>`;
  }
}

function wireTabs(client) {
  const strip = document.querySelector(".tabs");
  if (!strip) return;
  strip.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-tab]");
    if (!b) return;
    for (const x of strip.children) {
      const on = x === b;
      x.classList.toggle("on", on);
      x.setAttribute("aria-selected", String(on));
    }
    const want = b.dataset.tab;
    $("tab-runs").hidden = want !== "runs";
    $("tab-versions").hidden = want !== "versions";
    if (want === "versions") showVersions(client);
  });
}

function kpi(label, n, sub, textOnly) {
  return `<div class="kpi">
    <div class="l">${esc(label)}</div>
    ${textOnly ? "" : `<div class="n">${esc(String(n))}</div>`}
    <div class="s"${textOnly ? ' style="margin-top:6px;font-size:14px;font-weight:600;color:var(--ink)"' : ""}>${sub}</div>
  </div>`;
}

async function load() {
  if (!KEY) {
    $("wrap").innerHTML = '<p class="empty">No client given. <a href="/clients">← all clients</a></p>';
    return;
  }
  try {
    // The client first, because its beta site and name are what scope the runs.
    const poolRes = await getJSON("/api/pool?per=200");
    const rows = poolRes.rows || [];
    const client = rows.find((r) => String(r.siteKey) === KEY)
      || rows.find((r) => normRepo(r.repo) === normRepo(KEY))
      || rows.find((r) => urlKey(r.betaSite) === urlKey(KEY));
    if (!client) {
      $("wrap").innerHTML = `<p class="empty">No client in the pool for <b>${esc(KEY)}</b>.<br><a href="/clients">← all clients</a></p>`;
      return;
    }
    // Scoped in the database, not here. Asking for every run and sifting in the
    // browser meant 1.9MB and about three seconds before this screen drew
    // anything, and it grew with every client the tool took on. `name` is sent
    // as well as the site so runs that carried this client's name but went
    // somewhere else still arrive — they are listed under "Filed elsewhere".
    const scope = new URLSearchParams({ per: "all" });
    if (client.betaSite) scope.set("client", client.betaSite);
    if (client.client) scope.set("name", client.client);
    const jobsRes = await getJSON("/api/jobs?" + scope).catch(() => ({ jobs: [] }));
    const runs = (jobsRes.jobs || []).filter((j) => belongsTo(j, client));
    // Runs carrying this client's name but pointing somewhere else. Two real causes,
    // both fixed for new runs: a build with no betaSiteUrl used to inherit a shared
    // default site, and a services run used to carry no target at all. Showing them
    // beats a page that quietly omits work somebody remembers starting.
    const strayed = (jobsRes.jobs || []).filter((j) =>
      !runs.includes(j) && j.businessName && client.client && j.businessName === client.client);
    render(client, runs, strayed);
  } catch (e) {
    $("wrap").innerHTML = `<p class="empty">Could not load this client: ${esc(e.message)}</p>`;
  }
}

ensureAuth().then((ok) => {
  if (!ok) { $("wrap").innerHTML = '<p class="empty">Unauthorized — reload and enter the admin password.</p>'; return; }
  load();
});
