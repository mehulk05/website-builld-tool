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
  { id: "content", label: "Content", what: "copy written, revised or migrated", types: ["content-plan", "feedback", "blog-migrate"] },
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

// The TED client a run belongs to, mirroring lib/ted-client-id.js on the server.
function tedIdOf(j) {
  const P = (j && j.payload) || {};
  const site = /^ted-(\d+)$/.exec(String(P.siteId || j.siteId || ""));
  const n = Number(P.tedClientId || j.tedClientId || (j.paused && j.paused.tedClientId) || (site && site[1]) || 0);
  return n > 0 ? n : null;
}

function belongsTo(j, client) {
  // A TED client's runs are its own whatever repository they used; a run of another TED client never is.
  if (client.tedClientId) {
    const t = tedIdOf(j);
    if (t) return t === Number(client.tedClientId);
  }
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
    "blog-migrate": "Migrate blog posts",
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

// ── Layout (design: Downloads/client-overview.html) ─────────────────────────
// One header, one stats card, the site's alerts as callouts, then the runs as a
// tab strip over group cards. The data and every action are the ones this page
// always had; only how they are laid out changed.

const GROUP_STYLE = {
  beta: { name: "Core", desc: "Beta site generated and deployed", dot: "#3B39C4" },
  "service-pages": { name: "Services", desc: "One page per treatment", dot: "#0F766E" },
  content: { name: "Content", desc: "Copy written or revised", dot: "#C2410C" },
  revision: { name: "Revision", desc: "Edits, restores and designer work", dot: "#57534E" },
  other: { name: "Other", desc: "Runs with no category yet", dot: "#A8A29E" },
  uploads: { name: "Designer uploads", desc: "Zips a designer handed back", dot: "#7C3AED" },
  elsewhere: { name: "Filed elsewhere", desc: "Ran under this client's name, against another target", dot: "#A8A29E" },
};

const I = {
  done: '<svg class="c-st" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#16A34A" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.5 2.5L16 9.5"/></svg>',
  error: '<svg class="c-st" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#DC2626" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/></svg>',
  cancelled: '<svg class="c-st" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#A8A29E" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12h8"/></svg>',
  queued: '<svg class="c-st" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#A8A29E" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  approval: '<svg class="c-st" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#B45309" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.5"/></svg>',
  running: '<span class="c-st c-spin" aria-hidden="true"></span>',
  arrow: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6B6862" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-label="changed to" style="flex-shrink:0"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  warn: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.5"/></svg>',
  zip: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  upload: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20V9M7 14l5-5 5 5M5 4h14"/></svg>',
  ext: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8"/></svg>',
  eye: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  more: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>',
  globe: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
  branch: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 8.5v7M18 10.5c0 4-6 3-11 6"/></svg>',
  x: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  filter: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>',
};

const STATUS_FILTERS = [
  { id: "any", label: "Any status" },
  { id: "done", label: "Done" },
  { id: "failed", label: "Failed" },
  { id: "running", label: "Running or queued" },
  { id: "cancelled", label: "Cancelled" },
];
const PAGE = 8;          // rows per category tab before "Load more"
const PREVIEW_ROWS = 3;  // rows per group on "All jobs"

const S = { tab: "all", view: "runs", status: "any", limit: {} };
let DATA = null;         // { client, runs, strayed, arts, alerts }

const newest = (a, b) => String(b.receivedAt || b.createdAt || "").localeCompare(String(a.receivedAt || a.createdAt || ""));

function matchesStatus(j) {
  switch (S.status) {
    case "done": return j.status === "done";
    case "failed": return j.status === "error";
    case "running": return j.status === "running" || j.status === "queued";
    case "cancelled": return j.status === "cancelled";
    default: return true;
  }
}

function statusIcon(key) { return I[key] || I.queued; }
function statusText(st) {
  const cls = st.key === "done" ? "ok" : st.key === "error" ? "bad" : st.key === "running" ? "run" : st.key === "approval" ? "warn" : "";
  return `<span class="c-status ${cls}">${esc(st.label)}</span>`;
}

// A Content Agent edit's summary reads '"old" → "new" in file; "old" → "new" in file'.
// The first pair is the row's title, the rest are counted.
function editPairs(j) {
  const s = String(j.editSummary || "");
  const re = /"((?:[^"\\]|\\.)+)"\s*→\s*"((?:[^"\\]|\\.)+)"/g;
  const out = [];
  let m;
  while ((m = re.exec(s))) out.push({ before: plain(m[1]), after: plain(m[2]) });
  return out;
}

// Agents sometimes quote the HTML they edit (a table row); a row reads as its cells, joined.
function plain(s) {
  const v = String(s || "").replace(/\\"/g, '"');
  if (!/<[a-z][^>]*>/i.test(v)) return v;
  // By pattern, never parsed as HTML: this is agent output (an <img onerror> would run).
  return window.G99.plain(v);
}

function runRow(j) {
  const client = DATA.client;
  const st = jobState(j);
  const when = j.finishedAt || j.startedAt || j.receivedAt || j.createdAt;
  const ver = j._histVersion;
  const pages = Array.isArray(j.pages) ? j.pages.length : 0;
  const pairs = editPairs(j);
  const href = `/job?id=${encodeURIComponent(j.draftId)}`;
  const title = pairs.length
    ? `<a class="c-rtitle c-diff" href="${href}"><span class="c-before" title="${esc(pairs[0].before)}">${esc(pairs[0].before)}</span>${I.arrow}<span class="c-after" title="${esc(pairs[0].after)}">${esc(pairs[0].after)}</span></a>`
    : `<div class="c-rtitle"><a href="${href}">${esc(runTitle(j))}</a>${ver ? `<span class="c-ver">V${esc(ver)}</span>` : ""}</div>`;
  const warns = [...(j.agentWarnings || []), ...(j.serviceWarnings || [])].map(String);
  const meta = [
    when ? `<span>${esc(stamp(when))}</span>` : "",
    took(j) ? `<span>${esc(took(j))}</span>` : "",
    pages ? `<span>${pages} page${pages === 1 ? "" : "s"}</span>` : "",
    j.engine ? `<span>by ${esc(j.engine)}</span>` : "",
    pairs.length > 1 ? `<span>+${pairs.length - 1} more change${pairs.length === 2 ? "" : "s"}</span>` : "",
    !when && !took(j) ? `<span>${esc(jobStepLabel(j) || "")}</span>` : "",
  ].filter(Boolean).join('<span class="c-sep">·</span>');
  const warnBox = warns.length ? `<details class="c-warns"><summary class="c-warn">${I.warn}${warns.length} warning${warns.length === 1 ? "" : "s"}</summary>
    <ul>${warns.slice(0, 20).map((w) => `<li>${esc(w)}</li>`).join("")}${warns.length > 20 ? `<li>…and ${warns.length - 20} more on the run page</li>` : ""}</ul></details>` : "";
  // A service-pages run said only "Done". Which pages it made is the answer to
  // "what did that run do", and each links to the page on the beta site.
  const made = j.type === "services" || j.type === "enrich" ? (j.newPageSlugs || []) : [];
  const base = String(client.betaSite || "").replace(/\/+$/, "");
  const madeBox = made.length ? `<div class="c-made">${made.map((pg) => base
    ? `<a href="${esc(base + "/" + encodeURIComponent(pg.slug) + "/")}" target="_blank" rel="noopener">${esc(pg.label || pg.slug)}</a>`
    : `<span>${esc(pg.label || pg.slug)}</span>`).join("")}</div>` : "";
  // The version lives under the beta site the run went to (this client's for every row here).
  const site = urlKey(runKeys(j).url || client.betaSite);
  const acts = [
    ver && site ? `<a class="c-btn c-sm" href="/preview/${encodeURIComponent(site)}/v${encodeURIComponent(ver)}/" target="_blank" rel="noopener">Preview</a>` : "",
    // Served from Postgres when the container's copy is gone.
    j.zipUrl ? `<a class="c-btn c-sm c-icon" href="${esc(j.zipUrl)}" aria-label="Download zip" title="Download zip">${I.zip}</a>` : "",
    j.type === "build" && j.status === "done"
      ? `<a class="c-btn c-sm c-icon" href="/artifact?draftId=${encodeURIComponent(j.draftId)}" aria-label="Upload design" title="Upload design">${I.upload}</a>` : "",
    // Only when the file is still there: reports live on the container disk.
    j.reportUrl && j.reportReady ? `<a class="c-btn c-sm" href="${esc(j.reportUrl)}" target="_blank" rel="noopener">Report</a>` : "",
    j.prUrl ? `<a class="c-pr" href="${esc(j.prUrl)}" target="_blank" rel="noopener">PR${I.ext}</a>` : "",
  ].filter(Boolean).join("");
  return `<div class="c-row">
    ${statusIcon(st.key)}
    <div class="c-rmain">
      ${title}
      <div class="c-rmeta">${meta}${warnBox}</div>
      ${madeBox}
      ${j.error ? `<div class="c-err">${esc(String(j.error).slice(0, 200))}</div>` : ""}
    </div>
    ${acts ? `<div class="c-racts">${acts}</div>` : ""}
    ${statusText(st)}
  </div>`;
}

// Designer uploads for this client. Approving ships to the beta site, so it stays
// on the artifact screen that already does it — this lists them and links there.
const ART_STATUS = {
  validated: ["approval", "To approve", "warn"],
  shipped: ["done", "Shipped", "ok"],
  rejected: ["error", "Rejected", "bad"],
  replaced: ["cancelled", "Replaced", ""],
};

// The same rule the clients-list badge uses (clientsAwaitingDesigner): an upload is
// only waiting if it is the newest for its run and newer than the last ship.
function markReplaced(arts) {
  const lastShip = arts.filter((a) => a.status === "shipped" && a.shippedAt).map((a) => a.shippedAt).sort().pop() || "";
  const latest = new Map();
  for (const a of arts) {
    const cur = latest.get(a.draftId);
    if (!cur || String(a.createdAt) > String(cur.createdAt)) latest.set(a.draftId, a);
  }
  return arts.map((a) => (a.status === "validated" && (latest.get(a.draftId) !== a || (lastShip && String(a.createdAt) < lastShip))
    ? { ...a, status: "replaced" } : a));
}

function artifactRow(a) {
  const [icon, label, cls] = ART_STATUS[a.status] || ["queued", a.status || "unknown", ""];
  const firstPage = (a.pages || [])[0];
  const errs = ((a.report || {}).errors || []).join("; ");
  const meta = [
    a.createdAt ? stamp(a.createdAt) : "",
    a.uploadedBy || "",
    (a.pages || []).length ? `${a.pages.length} page(s)` : "",
    a.status === "validated" && !a.onDisk ? "files gone after a redeploy — upload the zip again" : "",
    a.shippedAt ? `shipped ${stamp(a.shippedAt)}${a.version ? " as V" + a.version : ""}` : "",
  ].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('<span class="c-sep">·</span>');
  const waiting = a.status === "validated" && a.onDisk;
  const acts = [
    firstPage && a.status !== "rejected" && a.onDisk ? `<a class="c-btn c-sm" href="${esc(firstPage.previewUrl)}" target="_blank" rel="noopener">Preview</a>` : "",
    `<a class="c-btn c-sm${waiting ? " c-primary" : ""}" href="/artifact?draftId=${encodeURIComponent(a.draftId)}">${waiting ? "Review & approve" : "Open"}</a>`,
  ].join("");
  return `<div class="c-row">
    ${statusIcon(icon)}
    <div class="c-rmain">
      <div class="c-rtitle"><span>${esc(a.fileName || "Designer upload #" + a.id)}</span></div>
      <div class="c-rmeta">${meta}</div>
      ${a.status === "rejected" && errs ? `<div class="c-err">${esc(errs.slice(0, 200))}</div>` : ""}
    </div>
    <div class="c-racts">${acts}</div>
    <span class="c-status ${cls}">${esc(label)}</span>
  </div>`;
}

function strayRow(j) {
  const st = jobState(j);
  const k = runKeys(j);
  const when = j.finishedAt || j.createdAt;
  return `<div class="c-row">
    ${statusIcon(st.key)}
    <div class="c-rmain">
      <div class="c-rtitle"><a href="/job?id=${encodeURIComponent(j.draftId)}">${esc(runTitle(j))}</a></div>
      <div class="c-rmeta">${when ? `<span>${esc(stamp(when))}</span><span class="c-sep">·</span>` : ""}<span>went to ${esc(k.repo || k.url || "no build target recorded")}</span></div>
    </div>
    ${statusText(st)}
  </div>`;
}

// The groups behind the tabs, each with everything it holds (before the status filter).
function groups() {
  const { runs, strayed, arts } = DATA;
  const out = [];
  for (const c of CATEGORIES) {
    const items = runs.filter((j) => inCategory(j, c)).sort(newest);
    if (c.id === "other" && !items.length) continue;   // only worth a group when something lands in it
    out.push({ id: c.id, kind: "run", items });
  }
  if (arts.length) out.push({ id: "uploads", kind: "art", items: markReplaced(arts) });
  if (strayed.length) out.push({ id: "elsewhere", kind: "stray", items: [...strayed].sort(newest) });
  return out;
}

function filtered(g) {
  if (g.kind === "art") return S.status === "any" ? g.items : [];
  return g.items.filter(matchesStatus);
}

function rowOf(g, x) { return g.kind === "art" ? artifactRow(x) : g.kind === "stray" ? strayRow(x) : runRow(x); }

function groupCard(g, all) {
  const st = GROUP_STYLE[g.id] || { name: g.id, desc: "", dot: "#A8A29E" };
  const items = filtered(g);
  const shown = all ? items.slice(0, PREVIEW_ROWS) : items.slice(0, S.limit[g.id] || PAGE);
  const viewAll = all && items.length > shown.length
    ? `<button type="button" class="c-link" data-open="${esc(g.id)}">View all ${items.length}</button>` : "";
  const foot = !all && items.length > shown.length
    ? `<div class="c-gfoot"><span>Showing ${shown.length} of ${items.length}</span><button type="button" class="c-btn c-sm" data-more="${esc(g.id)}">Load more</button></div>` : "";
  const empty = !items.length
    ? `<p class="c-none">${S.status === "any" ? `No ${st.name.toLowerCase()} runs for this client yet.` : "No runs with this status."}</p>` : "";
  return `<section class="c-group">
    <div class="c-ghead"><span class="c-dot" style="background:${st.dot}"></span><h2>${esc(st.name)}</h2><span class="c-n">${items.length}</span><span class="c-desc">${esc(st.desc)}</span><span class="c-grow"></span>${viewAll}</div>
    ${shown.map((x) => rowOf(g, x)).join("")}${empty}${foot}
  </section>`;
}

function tabsHTML() {
  const gs = groups();
  const tabs = [{ id: "all", label: "All jobs", count: DATA.runs.length }]
    .concat(gs.map((g) => ({ id: g.id, label: (GROUP_STYLE[g.id] || {}).name || g.id, count: g.items.length })));
  return tabs.map((t) => `<button type="button" class="c-tab" role="tab" data-tab="${esc(t.id)}" aria-selected="${t.id === S.tab}">${esc(t.label)}<span class="c-count">${t.count}</span></button>`).join("");
}

function listHTML() {
  const gs = groups();
  if (S.tab === "all") {
    // On "All jobs" a group with nothing under the current filter is left out.
    const cards = gs.filter((g) => S.status === "any" ? g.id !== "elsewhere" || g.items.length : filtered(g).length).map((g) => groupCard(g, true));
    return cards.length ? cards.join("") : `<p class="c-emptylist">No runs with this status.</p>`;
  }
  const g = gs.find((x) => x.id === S.tab);
  return g ? groupCard(g, false) : `<p class="c-emptylist">Nothing here.</p>`;
}

// ── Versions ────────────────────────────────────────────────────────────────
// The stored generations for this client. Fetched on first open: most visits are
// about runs, and this is a second database round trip.
let VERSIONS = null;
let VERSIONS_TOTAL = 0;

function versionRow(v, live) {
  const when = v.finishedAt || v.createdAt;
  const built = took({ startedAt: v.createdAt, finishedAt: v.finishedAt });
  const meta = [
    when ? stamp(when) : "",
    built ? `built in ${built}` : "",
    `${(v.pages || []).length} page(s)`,
    v.engine || "",
    v.job ? `from ${v.job}` : "",
  ].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('<span class="c-sep">·</span>');
  const st = v.status === "done" ? "done" : v.status === "failed" ? "error" : "queued";
  return `<div class="c-row">
    <span class="c-vid">V${esc(v.version)}</span>
    <div class="c-rmain"><div class="c-rtitle"><span>Beta site build</span></div><div class="c-rmeta">${meta}</div></div>
    ${live ? `<span class="c-live">Live on beta</span>` : ""}
    <div class="c-racts">${v.previewable && v.previewUrl ? `<a class="c-btn c-sm" href="${esc(v.previewUrl)}">Preview V${esc(v.version)}</a>` : `<span class="c-muted">not previewable</span>`}</div>
    ${statusText(jobState({ status: st }))}
  </div>`;
}

function versionsHTML() {
  if (VERSIONS === null) return `<p class="c-emptylist"><span class="spin"></span>Reading this client's versions…</p>`;
  if (!VERSIONS.length) return `<p class="c-emptylist">No generations stored for this client yet.</p>`;
  const limit = S.limit.__versions || PAGE;
  const liveIdx = VERSIONS.findIndex((v) => v.status === "done");
  return `<section class="c-group">
    <div class="c-ghead"><span class="c-dot" style="background:#3B39C4"></span><h2>Versions</h2><span class="c-n">${VERSIONS_TOTAL}</span><span class="c-desc">Every generation stored for this client</span></div>
    ${VERSIONS.slice(0, limit).map((v, i) => versionRow(v, i === liveIdx)).join("")}
    ${VERSIONS.length > limit ? `<div class="c-gfoot"><span>Showing ${limit} of ${VERSIONS.length}</span><button type="button" class="c-btn c-sm" data-more="__versions">Load more</button></div>` : ""}
  </section>`;
}

async function loadVersions() {
  if (VERSIONS !== null) return;
  const key = urlKey(DATA.client.betaSite);
  if (!key) { VERSIONS = []; VERSIONS_TOTAL = 0; return; }
  try {
    const d = await getJSON(`/api/history/client/${encodeURIComponent(key)}?per=50`);
    VERSIONS = d.versions || [];
    VERSIONS_TOTAL = d.total || VERSIONS.length;
  } catch (e) {
    // Left unset, so opening the view again retries.
    $("c-list").innerHTML = `<p class="c-emptylist">Could not read the versions: ${esc(e.message)}</p>`;
    throw e;
  }
}

// ── Alerts ──────────────────────────────────────────────────────────────────
// What this site needs from a person: the bell's reminders, for this site only.
// One main action per alert, the rest quiet.
function alertActions(a) {
  const link = (label, cls, ext) => a.link ? `<a class="c-btn${cls}" href="${esc(a.link)}"${ext ? ' target="_blank" rel="noopener"' : ""}>${label}</a>` : "";
  const n = window.G99.buildCount(a);
  if (a.kind === "pages_pending") return (n ? `<button type="button" class="c-btn c-primary" data-build="${a.id}">Build next ${n} page${n === 1 ? "" : "s"}</button>` : "") + link("View scan", n ? "" : " c-primary");
  if (a.kind === "restyle_ready") return (a.meta && a.meta.jobId ? `<button type="button" class="c-btn c-primary" data-ship="${esc(a.meta.jobId)}">Ship to beta site</button>` : "") + link("Preview ↗", "", true);
  if (a.kind === "upload_to_approve") return link("Review upload", " c-primary");
  if (a.kind === "scan_failed" || a.kind === "scan_incomplete") return link("Open the scan", " c-primary");
  return link("Open the run", "");
}

// The services the onboarding names that the beta site has no page for yet: one run builds the next
// few, straight onto the beta site, and links them from the menu and the services page.
function servicesLeft(client) {
  const slot = document.getElementById("svcleft");
  if (!slot || !client.betaSite) return;
  getJSON("/api/services-remaining?client=" + encodeURIComponent(client.betaSite)).then((d) => {
    const n = (d.remaining || []).length;
    if (!n) return;
    const next = (d.nextRun || []).length;
    slot.innerHTML = `<button type="button" class="c-btn c-primary" id="svcbuild" title="${esc((d.nextRun || []).map((x) => x.name).join(", "))}">Build ${next} more service page${next === 1 ? "" : "s"} · ${n} left</button>`;
    document.getElementById("svcbuild").addEventListener("click", async (e) => {
      const b = e.currentTarget; b.disabled = true; b.textContent = "Starting…";
      try { const r = await postJSON("/api/services-remaining", { client: client.betaSite }); location.href = r.jobUrl; }
      catch (err) { b.disabled = false; b.textContent = `Build ${next} more service page${next === 1 ? "" : "s"} · ${n} left`; toast(err.message || "could not start", true); }
    });
  }).catch(() => {});
}

function alertsHTML(alerts) {
  if (!alerts || !alerts.length) return "";
  const icon = (k) => (window.G99.kindIcon ? window.G99.kindIcon(k) : "");
  return `<div class="c-alerts" id="alerts">${alerts.map((a) => {
    const m = a.meta || {};
    const pct = a.kind === "pages_pending" && m.total ? Math.round((m.built || 0) / m.total * 100) : null;
    return `<section class="c-callout ${esc(a.kind)}" data-id="${a.id}">
      <div class="c-cicon" aria-hidden="true">${icon(a.kind)}</div>
      <div class="c-cbody">
        <div><strong>${esc(a.title)}</strong>${a.updatedAt ? `<span class="c-when">Flagged ${esc(relTime(a.updatedAt))}</span>` : ""}</div>
        ${a.message ? `<p>${esc(a.message)}</p>` : ""}
        ${pct !== null ? `<div class="c-cprog" title="${m.built || 0} of ${m.total} pages built"><span class="c-bar"><span style="width:${Math.max(pct, 2)}%"></span></span><span>${m.built || 0} of ${m.total} built</span></div>` : ""}
      </div>
      <div class="c-cacts">${alertActions(a)}
        <button type="button" class="c-btn c-icon c-ghost" data-dismiss="${a.id}" title="Dismiss" aria-label="Dismiss this alert">${I.x}</button>
      </div>
    </section>`;
  }).join("")}</div>`;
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
      try { await postJSON("/api/reminders/dismiss", { id: Number(b.dataset.dismiss) }); b.closest(".c-callout").remove(); }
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

// ── Page ────────────────────────────────────────────────────────────────────
function render(client, runs, strayed, arts, alerts) {
  DATA = { client, runs, strayed, arts, alerts };
  const color = avatarColor(client.client || KEY);
  const failed = runs.filter((j) => j.status === "error").length;
  const active = runs.filter(isActiveJob).length;
  const last = runs.map((j) => j.finishedAt || j.receivedAt || j.createdAt).filter(Boolean).sort().pop();
  const covPct = client.coveragePct != null ? client.coveragePct : null;
  const cov = covPct != null ? `${covPct}%` : (client.pagesBuilt != null ? String(client.pagesBuilt) : "—");
  const covSub = client.pagesBuilt != null && client.pagesPlanned != null ? `${client.pagesBuilt} of ${client.pagesPlanned} pages` : "not scanned yet";

  // Of six "Done" builds, which one is the beta site now? The newest finished build
  // with a stored version. "Latest build", not "live": a later edit or designer
  // upload can change the site without a new build.
  const newestFirst = [...runs].sort((a, b) => String(b.finishedAt || b.createdAt || "").localeCompare(String(a.finishedAt || a.createdAt || "")));
  const latest = newestFirst.find((j) => j.type === "build" && j.status === "done" && j._histVersion);
  const latestSite = latest ? urlKey(runKeys(latest).url || client.betaSite) : "";
  const latestHref = latest && latestSite ? `/preview/${encodeURIComponent(latestSite)}/v${encodeURIComponent(latest._histVersion)}/` : "";
  // TED's record of the client first: a run carries whatever site it was started with, and
  // test runs started with another site (NUVO's clone showed ruma.com) would otherwise win.
  const oldSite = client.tedLive
    || (newestFirst.map((j) => j.existingWebsite || (j.payload || {}).existingWebsite).find(Boolean)) || "";
  // The stored scan, not the old live crawl (that one read the beta as the client's own site).
  const covHref = client.betaSite
    ? "/scan?" + new URLSearchParams({ client: client.betaSite, live: oldSite, name: client.client || "", repo: client.repo || "", ted: client.tedClientId || "" })
    : "";
  const status = active
    ? { icon: I.running, label: "Running", sub: `${active} run${active === 1 ? "" : "s"} in progress` }
    : client.status && client.status !== "done"
      ? { icon: I.queued, label: client.status.charAt(0).toUpperCase() + client.status.slice(1), sub: "No runs in progress" }
      : { icon: I.done, label: "Idle — all done", sub: "No runs in progress" };

  $("wrap").innerHTML = `
    <section class="c-head">
      <div class="c-logo" style="background:${color}">${esc(initials(client.client || "?"))}</div>
      <div class="c-info">
        <div class="c-titlerow">
          <h1>${esc(client.client || KEY)}</h1>
          ${latest && client.betaSite ? `<span class="c-pill-live"><i></i>Beta live · V${esc(latest._histVersion)}</span>` : ""}
        </div>
        <div class="c-metalinks">
          ${client.betaSite ? `<a href="${esc(client.betaSite)}" target="_blank" rel="noopener">${I.globe}${esc(host(client.betaSite))}</a>` : `<span>No beta site recorded</span>`}
          ${client.repo ? `<a href="https://github.com/${esc(client.repo)}" target="_blank" rel="noopener">${I.branch}${esc(client.repo)}</a>` : ""}
          ${oldSite ? `<span title="The client's own website, which the beta site was built from">Current site <a href="${esc(oldSite)}" target="_blank" rel="noopener">${esc(host(oldSite))}</a></span>` : ""}
          ${latest ? `<span>Latest build <b>V${esc(latest._histVersion)}</b> · ${esc(stamp(latest.finishedAt || latest.startedAt || latest.createdAt))}</span>` : ""}
        </div>
      </div>
      <div class="c-actions">
        ${latestHref ? `<a class="c-btn" href="${latestHref}" target="_blank" rel="noopener">${I.eye}Preview V${esc(latest._histVersion)}</a>` : ""}
        <span id="svcleft"></span>
        <a class="c-btn" href="/jobs">All activity</a>
        <div class="c-menu">
          <button type="button" class="c-btn c-icon" data-menu="more" aria-label="More actions" aria-expanded="false">${I.more}</button>
          <div class="c-menu-list" data-menu-list="more" hidden>
            ${covHref ? `<a href="${esc(covHref)}">Page coverage →</a>` : ""}
            <a href="/clients">← All clients</a>
          </div>
        </div>
      </div>
    </section>

    <section class="c-stats" aria-label="Summary">
      <div class="c-stat"><span class="c-label">Total runs</span><span class="c-value">${runs.length}</span><span class="c-sub">${active ? `${active} running now` : last ? `Last run ${esc(relTime(last))}` : "No runs yet"}</span></div>
      <div class="c-stat"><span class="c-label">Failed</span><span class="c-value">${failed}</span><span class="c-sub ${failed ? "bad" : runs.length ? "ok" : ""}">${failed ? `${Math.round((failed / Math.max(1, runs.length)) * 100)}% of runs` : runs.length ? "All runs succeeded" : "Nothing run yet"}</span></div>
      <div class="c-stat">
        <span class="c-label">Page coverage</span>
        <div class="c-covrow"><span class="c-value">${esc(cov)}</span><span class="c-sub">${esc(covSub)}</span></div>
        ${covPct != null ? `<div class="c-bar"><span style="width:${Math.min(100, Math.max(0, covPct))}%"></span></div>` : ""}
      </div>
      <div class="c-stat"><span class="c-label">Status</span><span class="c-statusval">${status.icon}${esc(status.label)}</span><span class="c-sub">${esc(status.sub)}</span></div>
    </section>

    ${alertsHTML(alerts)}

    <section class="c-jobs">
      <div class="c-jobsbar">
        <div class="c-tabs" role="tablist" aria-label="Job type" id="c-tabs">${tabsHTML()}</div>
        <div class="c-barright">
          <div class="c-seg">
            <button type="button" data-view="runs" aria-pressed="${S.view === "runs"}">Runs</button>
            <button type="button" data-view="versions" aria-pressed="${S.view === "versions"}">Versions</button>
          </div>
          <div class="c-menu">
            <button type="button" class="c-btn c-sm" data-menu="status" aria-expanded="false" id="c-statusbtn">${I.filter}${esc(STATUS_FILTERS.find((f) => f.id === S.status).label)}</button>
            <div class="c-menu-list c-right" data-menu-list="status" hidden>
              ${STATUS_FILTERS.map((f) => `<button type="button" data-status="${f.id}" aria-pressed="${f.id === S.status}">${esc(f.label)}</button>`).join("")}
            </div>
          </div>
        </div>
      </div>
      <div id="c-list">${listHTML()}</div>
    </section>

    <p class="c-foot">${client.tedClientId
      ? `Runs are matched to this client by its TED client (${esc(String(client.tedClientId))}), whatever repository or beta site they used.`
      : "Runs are matched to this client by their build target — the repository, or the beta site URL when a run carries no repository."}${strayed.length ? " A run that carried the wrong target, or none, is listed under Filed elsewhere rather than hidden." : ""}</p>
  `;
  document.title = "Growth99 · " + (client.client || "Client");
  wirePage();
}

function redrawJobs() {
  $("c-tabs").innerHTML = tabsHTML();
  for (const b of document.querySelectorAll("[data-view]")) b.setAttribute("aria-pressed", String(b.dataset.view === S.view));
  $("c-tabs").classList.toggle("c-dim", S.view === "versions");
  const sb = $("c-statusbtn");
  sb.innerHTML = I.filter + esc(STATUS_FILTERS.find((f) => f.id === S.status).label);
  sb.disabled = S.view === "versions";
  for (const b of document.querySelectorAll("[data-status]")) b.setAttribute("aria-pressed", String(b.dataset.status === S.status));
  $("c-list").innerHTML = S.view === "versions" ? versionsHTML() : listHTML();
}

function closeMenus(except) {
  for (const m of document.querySelectorAll("[data-menu-list]")) if (m.dataset.menuList !== except) m.hidden = true;
  for (const b of document.querySelectorAll("[data-menu]")) if (b.dataset.menu !== except) b.setAttribute("aria-expanded", "false");
}

let pageWired = false;
function wirePage() {
  if (pageWired) return;
  pageWired = true;
  document.addEventListener("click", async (e) => {
    const menuBtn = e.target.closest("[data-menu]");
    if (menuBtn) {
      const list = document.querySelector(`[data-menu-list="${menuBtn.dataset.menu}"]`);
      const open = list.hidden;
      closeMenus(menuBtn.dataset.menu);
      list.hidden = !open;
      menuBtn.setAttribute("aria-expanded", String(open));
      return;
    }
    if (!e.target.closest("[data-menu-list]")) closeMenus();
    const tab = e.target.closest("[data-tab]");
    const open = e.target.closest("[data-open]");
    const view = e.target.closest("[data-view]");
    const more = e.target.closest("[data-more]");
    const status = e.target.closest("[data-status]");
    if (tab) { S.tab = tab.dataset.tab; S.view = "runs"; redrawJobs(); }
    else if (open) { S.tab = open.dataset.open; S.view = "runs"; redrawJobs(); $("c-tabs").scrollIntoView({ block: "nearest" }); }
    else if (more) { S.limit[more.dataset.more] = (S.limit[more.dataset.more] || PAGE) + PAGE; redrawJobs(); }
    else if (status) { S.status = status.dataset.status; closeMenus(); redrawJobs(); }
    else if (view) {
      S.view = view.dataset.view;
      redrawJobs();
      if (S.view === "versions") { try { await loadVersions(); redrawJobs(); } catch { /* message already drawn */ } }
    }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenus(); });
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
    if (client.tedClientId) scope.set("ted", String(client.tedClientId));
    if (client.betaSite) scope.set("client", client.betaSite);
    if (client.client) scope.set("name", client.client);
    // Asked for alongside the runs, not after them. A failure here costs the
    // uploads section and nothing else.
    const arts = client.betaSite
      ? getJSON("/api/artifact/list?client=" + encodeURIComponent(urlKey(client.betaSite)))
        .then((d) => d.artifacts || []).catch(() => [])
      : Promise.resolve([]);
    const tedLive = client.tedClientId
      ? getJSON("/api/coverage/live-site?ted=" + encodeURIComponent(client.tedClientId)).then((d) => d.liveUrl || "").catch(() => "")
      : Promise.resolve("");
    const jobsRes = await getJSON("/api/jobs?" + scope).catch(() => ({ jobs: [] }));
    client.tedLive = await tedLive;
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
    servicesLeft(client);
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
