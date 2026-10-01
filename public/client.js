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

const { esc, avatarColor, initials, host, relTime, getJSON, postJSON, toast, ensureAuth, jobState, jobStepLabel, isActiveJob } = window.G99;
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
    restyle: "Restyle from mockup",
    "restyle-ship": "Ship the new design",
    "build-pages": "Build missing pages",
    "perform-pr": "Performance pass",
    "pre-release": "Pre-release check",
  };
  return byType[j.type] || ("Run · " + j.type);
}

// "28 Sep, 2:09 pm" — six identical "Beta site build · Done" rows told nobody
// which one they were looking at, and a relative "2d ago" does not either.
const stamp = (t) => {
  const d = new Date(t);
  if (isNaN(d)) return "";
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" }) + ", "
    + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
};

function took(j) {
  const a = Date.parse(j.startedAt || j.createdAt || ""), b = Date.parse(j.finishedAt || "");
  if (!a || !b || b < a) return "";
  const m = Math.round((b - a) / 60000);
  return m < 1 ? "under a minute" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

// A row is a div, not a link, because it now carries its own buttons and a
// button inside an <a> is invalid and clicks through to the wrong place.
function runRow(j, client) {
  const st = jobState(j);
  const when = j.finishedAt || j.startedAt || j.receivedAt || j.createdAt;
  const ver = j._histVersion;
  const pages = Array.isArray(j.pages) ? j.pages.length : 0;
  const meta = [
    when ? stamp(when) : "",
    took(j),
    pages ? `${pages} page${pages === 1 ? "" : "s"}` : "",
    j.engine || "",
  ].filter(Boolean).join(" · ");
  // The version lives under the beta site the run went to, which is this
  // client's for every run shown here (strays are drawn by strayRow instead).
  const site = urlKey(runKeys(j).url || client.betaSite);
  const acts = [
    ver && site ? `<a class="btn sm" href="/preview/${encodeURIComponent(site)}/v${encodeURIComponent(ver)}/" target="_blank" rel="noopener">Preview V${esc(ver)}</a>` : "",
    // Served from Postgres when the container's copy is gone, so this still
    // works for a run from before the last deploy.
    j.zipUrl ? `<a class="btn sm" href="${esc(j.zipUrl)}">Download zip</a>` : "",
    j.type === "build" && j.status === "done"
      ? `<a class="btn sm" href="/artifact?draftId=${encodeURIComponent(j.draftId)}">Upload design</a>` : "",
    j.prUrl ? `<a class="btn sm" href="${esc(j.prUrl)}" target="_blank" rel="noopener">PR ↗</a>` : "",
    // Only when the file is still there: reports live on the container disk.
    j.reportUrl && j.reportReady ? `<a class="btn sm" href="${esc(j.reportUrl)}" target="_blank" rel="noopener">Report</a>` : "",
  ].filter(Boolean).join("");
  const warns = [...(j.agentWarnings || []), ...(j.serviceWarnings || [])].map(String);
  // A service-pages run said only "Done". Which pages it made is the answer
  // to "what did that run do", and each links to the page on the beta site.
  const made = j.type === "services" || j.type === "enrich" ? (j.newPageSlugs || []) : [];
  const base = String(client.betaSite || "").replace(/\/+$/, "");
  return `<div class="run">
    <span class="bar" style="background:${st.bar}"></span>
    <span class="mid">
      <a class="t" href="/job?id=${encodeURIComponent(j.draftId)}">${esc(runTitle(j))}${ver ? ` · V${esc(ver)}` : ""}</a>
      <span class="s">${esc(meta || jobStepLabel(j))}</span>
      ${j.error ? `<span class="s err">${esc(String(j.error).slice(0, 140))}</span>` : ""}
      ${made.length ? `<span class="made">${made.map((pg) => base
    ? `<a href="${esc(base + "/" + encodeURIComponent(pg.slug) + "/")}" target="_blank" rel="noopener">${esc(pg.label || pg.slug)}</a>`
    : `<span>${esc(pg.label || pg.slug)}</span>`).join("")}</span>` : ""}
      ${warns.length ? `<details class="warns"><summary>⚠ ${warns.length} warning${warns.length === 1 ? "" : "s"}</summary>
        <ul>${warns.slice(0, 20).map((w) => `<li>${esc(w)}</li>`).join("")}${warns.length > 20 ? `<li>…and ${warns.length - 20} more on the run page</li>` : ""}</ul></details>` : ""}
      ${acts ? `<span class="rowacts">${acts}</span>` : ""}
    </span>
    <span class="pill ${st.cls}">${esc(st.label)}</span>
  </div>`;
}

// Designer uploads for this client, newest first. Approving ships to the beta
// site, so it stays on the artifact screen that already does it — this lists
// what exists and where it stands, and links there.
const ART_STATUS = {
  validated: ["accent", "To approve"],
  shipped: ["good", "Shipped"],
  rejected: ["bad", "Rejected"],
  replaced: ["", "Replaced"],
};

// The same rule the clients-list badge uses (clientsAwaitingDesigner): an
// upload is only waiting if it is the newest for its run and newer than the
// last thing shipped for this client. Otherwise this section said "2 waiting"
// beside a badge saying 1.
function markReplaced(arts) {
  const lastShip = arts.filter((a) => a.status === "shipped" && a.shippedAt).map((a) => a.shippedAt).sort().pop() || "";
  const newest = new Map();
  for (const a of arts) {
    const cur = newest.get(a.draftId);
    if (!cur || String(a.createdAt) > String(cur.createdAt)) newest.set(a.draftId, a);
  }
  return arts.map((a) => (a.status === "validated" && (newest.get(a.draftId) !== a || (lastShip && String(a.createdAt) < lastShip))
    ? { ...a, status: "replaced" } : a));
}
function artifactRow(a) {
  const [cls, label] = ART_STATUS[a.status] || ["", a.status || "unknown"];
  const firstPage = (a.pages || [])[0];
  const errs = ((a.report || {}).errors || []).join("; ");
  const meta = [
    a.createdAt ? stamp(a.createdAt) : "",
    a.uploadedBy || "",
    (a.pages || []).length ? `${a.pages.length} page(s)` : "",
    a.status === "validated" && !a.onDisk ? "files gone after a redeploy — upload the zip again" : "",
    a.shippedAt ? `shipped ${stamp(a.shippedAt)}${a.version ? " as V" + a.version : ""}` : "",
  ].filter(Boolean).join(" · ");
  const acts = [
    firstPage && a.status !== "rejected" && a.onDisk ? `<a class="btn sm" href="${esc(firstPage.previewUrl)}" target="_blank" rel="noopener">Preview</a>` : "",
    `<a class="btn sm${a.status === "validated" && a.onDisk ? " primary" : ""}" href="/artifact?draftId=${encodeURIComponent(a.draftId)}">${a.status === "validated" && a.onDisk ? "Review & approve" : "Open"}</a>`,
  ].join("");
  return `<div class="run">
    <span class="bar" style="background:var(--${a.status === "shipped" ? "good" : a.status === "rejected" ? "bad" : "accent"})"></span>
    <span class="mid">
      <span class="t">${esc(a.fileName || "Designer upload #" + a.id)}</span>
      <span class="s">${esc(meta)}</span>
      ${a.status === "rejected" && errs ? `<span class="s err">${esc(errs.slice(0, 140))}</span>` : ""}
      <span class="rowacts">${acts}</span>
    </span>
    <span class="pill ${cls}">${esc(label)}</span>
  </div>`;
}

function uploadsSection(arts) {
  if (!arts || !arts.length) return "";
  arts = markReplaced(arts);
  const waiting = arts.filter((a) => a.status === "validated").length;
  return `<section class="cat">
    <h2>Designer uploads<span class="n">${arts.length}</span><span class="what">${waiting ? `${waiting} waiting to be approved` : "zips a designer handed back"}</span></h2>
    ${arts.slice(0, SHOWN).map(artifactRow).join("")}
    ${arts.length > SHOWN ? `<div class="more" hidden>${arts.slice(SHOWN).map(artifactRow).join("")}</div>
      <button class="reveal" type="button">Show ${arts.length - SHOWN} older</button>` : ""}
  </section>`;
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

function categorySection(cat, runs, client) {
  const mine = runs.filter((j) => inCategory(j, cat))
    .sort((a, b) => String(b.receivedAt || b.createdAt || "").localeCompare(String(a.receivedAt || a.createdAt || "")));
  const head = mine.slice(0, SHOWN);
  const rest = mine.slice(SHOWN);
  if (cat.id === "other" && !mine.length) return "";   // only worth a section when something lands in it
  return `<section class="cat">
    <h2>${esc(cat.label)}<span class="n">${mine.length}</span><span class="what">${esc(cat.what)}</span></h2>
    ${mine.length ? head.map((j) => runRow(j, client)).join("") : `<p class="none">No ${cat.label.toLowerCase()} runs for this client yet.</p>`}
    ${rest.length ? `<div class="more" hidden>${rest.map((j) => runRow(j, client)).join("")}</div>
      <button class="reveal" type="button" data-cat="${cat.id}">Show ${rest.length} older ${rest.length === 1 ? "run" : "runs"}</button>` : ""}
  </section>`;
}

// What this site needs from a person: the bell's reminders, for this site only.
// One main action per alert, the rest quiet: what a person would do next for that kind.
function alertActions(a) {
  const link = (label, cls, ext) => a.link ? `<a class="btn sm${cls}" href="${esc(a.link)}"${ext ? ' target="_blank" rel="noopener"' : ""}>${label}</a>` : "";
  const n = window.G99.buildCount(a);
  if (a.kind === "pages_pending") return (n ? `<button class="btn sm primary" data-build="${a.id}">Build ${n} now</button>` : "") + link("View scan", n ? "" : " primary");
  if (a.kind === "restyle_ready") return (a.meta && a.meta.jobId ? `<button class="btn sm primary" data-ship="${esc(a.meta.jobId)}">Ship to beta site</button>` : "") + link("Preview \u2197", "", true);
  if (a.kind === "upload_to_approve") return link("Review upload", " primary");
  return link("Open the run", "");
}
function alertsSection(alerts) {
  if (!alerts || !alerts.length) return "";
  const icon = (k) => (window.G99.kindIcon ? window.G99.kindIcon(k) : "");
  return `<section class="cat alerts" id="alerts">
    <h2>Alerts<span class="n">${alerts.length}</span><span class="what">things to act on for this site</span></h2>
    ${alerts.map((a) => {
      const m = a.meta || {};
      const pct = a.kind === "pages_pending" && m.total ? Math.round((m.built || 0) / m.total * 100) : null;
      return `<div class="alert ${esc(a.kind)}" data-id="${a.id}">
      <span class="aic" aria-hidden="true">${icon(a.kind)}</span>
      <div class="abody">
        <div class="ahead"><span class="at">${esc(a.title)}</span>${a.updatedAt ? `<span class="awhen">${esc(relTime(a.updatedAt))}</span>` : ""}</div>
        ${a.message ? `<div class="amsg">${esc(a.message)}</div>` : ""}
        ${pct !== null ? `<div class="aprog" title="${m.built || 0} of ${m.total} pages built"><span class="bar"><i style="width:${Math.max(pct, 2)}%"></i></span><span>${m.built || 0} of ${m.total} built</span></div>` : ""}
      </div>
      <div class="aacts">${alertActions(a)}
        <button class="adismiss" data-dismiss="${a.id}" title="Dismiss" aria-label="Dismiss this alert"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" d="M6 6l12 12M18 6L6 18"/></svg></button>
      </div>
    </div>`;
    }).join("")}
  </section>`;
}

function wireAlerts(alerts) {
  for (const b of document.querySelectorAll("[data-build]")) {
    b.addEventListener("click", () => {
      const a = (alerts || []).find((x) => String(x.id) === b.dataset.build);
      if (a) window.G99.buildPagesNow(a);
    });
  }
  for (const b of document.querySelectorAll("[data-dismiss]")) {
    b.addEventListener("click", async () => {
      try { await postJSON("/api/reminders/dismiss", { id: Number(b.dataset.dismiss) }); b.closest(".alert").remove(); }
      catch (e) { toast(e.message || "could not dismiss", true); }
    });
  }
  for (const b of document.querySelectorAll("[data-ship]")) {
    b.addEventListener("click", async () => {
      if (!window.confirm("Ship the restyled pages to the beta site? This opens a pull request and deploys it.")) return;
      b.disabled = true;
      try { const r = await postJSON("/api/restyle/ship", { jobId: b.dataset.ship }); location.href = r.jobUrl; }
      catch (e) { b.disabled = false; toast(e.message || "could not start the ship", true); }
    });
  }
}

function render(client, runs, strayed, arts, alerts) {
  const color = avatarColor(client.client || KEY);
  const failed = runs.filter((j) => j.status === "error").length;
  const active = runs.filter(isActiveJob).length;
  const last = runs.map((j) => j.finishedAt || j.receivedAt || j.createdAt).filter(Boolean).sort().pop();
  const cov = client.coveragePct != null
    ? `${client.coveragePct}%`
    : (client.pagesBuilt != null ? String(client.pagesBuilt) : "—");
  const covSub = client.pagesBuilt != null && client.pagesPlanned != null
    ? `${client.pagesBuilt} of ${client.pagesPlanned} pages`
    : "not scanned yet";

  // Of six "Done" builds, which one is the beta site now? The newest finished
  // build with a stored version. Called "latest build", not "live": a later
  // edit or designer upload can change the site without a new build.
  const newestFirst = [...runs].sort((a, b) => String(b.finishedAt || b.createdAt || "").localeCompare(String(a.finishedAt || a.createdAt || "")));
  const latest = newestFirst.find((j) => j.type === "build" && j.status === "done" && j._histVersion);
  const latestSite = latest ? urlKey(runKeys(latest).url || client.betaSite) : "";
  const oldSite = (newestFirst.map((j) => j.existingWebsite || (j.payload || {}).existingWebsite).find(Boolean)) || "";
  const histHref = client.betaSite ? `/history?client=${encodeURIComponent(urlKey(client.betaSite))}` : "";
  // The stored scan, not the old live crawl: that one took the beta URL as the
  // client's own site and read the beta as if it were the live one.
  const covHref = client.betaSite
    ? "/scan?" + new URLSearchParams({ client: client.betaSite, live: oldSite, name: client.client || "", repo: client.repo || "" })
    : "";

  $("wrap").innerHTML = `
    <div class="head">
      <span class="ava" style="background:${color}">${esc(initials(client.client || "?"))}</span>
      <span class="who">
        <h1>${esc(client.client || KEY)}</h1>
        <span class="links">
          ${client.betaSite ? `<a href="${esc(client.betaSite)}" target="_blank" rel="noopener">${esc(host(client.betaSite))}</a>` : `<span>No beta site recorded</span>`}
          ${client.repo ? `<a href="https://github.com/${esc(client.repo)}" target="_blank" rel="noopener">${esc(client.repo)}</a>` : ""}
          ${oldSite ? `<a href="${esc(oldSite)}" target="_blank" rel="noopener" title="The client's own website, which the beta site was built from">Current site: ${esc(host(oldSite))}</a>` : ""}
        </span>
        ${latest ? `<span class="latest">Latest build <b>V${esc(latest._histVersion)}</b> · ${esc(stamp(latest.finishedAt || latest.startedAt || latest.createdAt))}
          ${latestSite ? `<a href="/preview/${encodeURIComponent(latestSite)}/v${encodeURIComponent(latest._histVersion)}/" target="_blank" rel="noopener">preview</a>` : ""}</span>` : ""}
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

    ${alertsSection(alerts)}

    <div class="tabs" role="tablist">
      <button role="tab" data-tab="runs" class="on" aria-selected="true">Runs</button>
      <button role="tab" data-tab="versions" aria-selected="false">Versions</button>
    </div>

    <div id="tab-runs">
    ${uploadsSection(arts)}
    ${CATEGORIES.map((c) => categorySection(c, runs, client)).join("")}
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
    let client = rows.find((r) => String(r.siteKey) === KEY)
      || rows.find((r) => normRepo(r.repo) === normRepo(KEY))
      || rows.find((r) => urlKey(r.betaSite) === urlKey(KEY));
    // A site with no pool row (a shared test site such as prodteam) can still have
    // runs and alerts, and the bell links here. A key that looks like a host is
    // shown as that beta site rather than as a dead end.
    if (!client && /^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(urlKey(KEY))) {
      client = { client: urlKey(KEY), betaSite: `https://${urlKey(KEY).replace(/\/+$/, "")}/`, repo: "", siteKey: KEY, notInPool: true };
    }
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
    // Asked for alongside the runs, not after them. A failure here costs the
    // uploads section and nothing else.
    const arts = client.betaSite
      ? getJSON("/api/artifact/list?client=" + encodeURIComponent(urlKey(client.betaSite)))
        .then((d) => d.artifacts || []).catch(() => [])
      : Promise.resolve([]);
    const jobsRes = await getJSON("/api/jobs?" + scope).catch(() => ({ jobs: [] }));
    const runs = (jobsRes.jobs || []).filter((j) => belongsTo(j, client));
    // Runs carrying this client's name but pointing somewhere else. Two real causes,
    // both fixed for new runs: a build with no betaSiteUrl used to inherit a shared
    // default site, and a services run used to carry no target at all. Showing them
    // beats a page that quietly omits work somebody remembers starting.
    const strayed = (jobsRes.jobs || []).filter((j) =>
      !runs.includes(j) && j.businessName && client.client && j.businessName === client.client);
    const alerts = client.betaSite
      ? await getJSON("/api/reminders?limit=100&client=" + encodeURIComponent(urlKey(client.betaSite))).then((d) => d.reminders || []).catch(() => [])
      : [];
    render(client, runs, strayed, await arts, alerts);
    wireAlerts(alerts);
    // Seeing this site's alerts here is reading them.
    const unread = alerts.filter((a) => !a.read).map((a) => a.id);
    if (unread.length) postJSON("/api/reminders/read", { ids: unread }).then(() => window.G99.refreshBell && window.G99.refreshBell()).catch(() => {});
    if (location.hash === "#alerts" && document.getElementById("alerts")) document.getElementById("alerts").scrollIntoView();
  } catch (e) {
    $("wrap").innerHTML = `<p class="empty">Could not load this client: ${esc(e.message)}</p>`;
  }
}

ensureAuth().then((ok) => {
  if (!ok) { $("wrap").innerHTML = '<p class="empty">Unauthorized — reload and enter the admin password.</p>'; return; }
  load();
});
