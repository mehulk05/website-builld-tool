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
  { id: "content", label: "Content", what: "copy written, revised or migrated", types: ["content-plan", "feedback", "blog-migrate", "blog-page", "product-migrate"] },
  { id: "revision", label: "Revisions", what: "edits, restores and designer work", types: ["edit", "restore", "enhancement", "perform-pr", "pre-release", "seo", "mockup-capture", "wireframe-audit"] },
  { id: "redesign", label: "Redesign", what: "a new design from a mockup, and its ship", types: ["restyle", "restyle-ship"] },
  { id: "other", label: "Other", what: "runs with no category yet", types: [] },
];

// Pre-release and Onboarding QA runs have their own tabs on Activity; this screen
// keeps them under Revisions.
const AS_REVISION = new Set(["pre-release", "onboarding-qa"]);
const inCategory = (j, cat) => (j.category ? (AS_REVISION.has(j.category) ? "revision" : j.category) === cat.id : cat.types.includes(j.type));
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
    "blog-page": "Build blog page",
    "product-migrate": "Migrate products",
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
  redesign: { name: "Redesign", desc: "A new design from a mockup, and its ship to the beta", dot: "#BE185D" },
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

const S = { tab: "all", view: "runs", status: "any", q: "", limit: {}, sort: "recent" };
// Sections newest first by default: the group whose latest run was created most recently is on top.
const SORTS = [{ id: "recent", label: "Newest first" }, { id: "type", label: "By type" }];
const runTime = (x) => Date.parse((x && (x.createdAt || x.receivedAt || x.startedAt)) || "") || 0;
const svg = window.G99.svg;
// Light pastel monograms, as on the Clients list.
const MONO = [["#eef0ff", "#4338ca"], ["#e6f6f3", "#0f766e"], ["#f3efff", "#6d28d9"], ["#fff3e8", "#c2410c"], ["#fdeef5", "#be185d"], ["#e8f4fd", "#0369a1"]];
const monoOf = (name) => { let h = 0; for (const c of String(name || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0; return MONO[h % MONO.length]; };
const TYPE_LOOK = {
  beta: { icon: "build", tile: "t-indigo" }, "service-pages": { icon: "pages", tile: "t-violet" },
  content: { icon: "edit", tile: "t-green" }, revision: { icon: "refresh", tile: "t-orange" }, redesign: { icon: "spark", tile: "t-violet" },
  other: { icon: "dots", tile: "t-grey" }, uploads: { icon: "upload", tile: "t-violet" }, elsewhere: { icon: "ext", tile: "t-grey" },
};
// Search over what a row shows: its title, the run id, the type.
function matchesQuery(x) {
  if (!S.q) return true;
  const hay = [x.editSummary, x.payload && x.payload.prompt, x.draftId, x.type, x.fileName, x.status, x.type && runTitle(x)].filter(Boolean).join(" ").toLowerCase();
  return S.q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}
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
  // How long the agent took, said plainly; a run still going says how long it has been at it.
  const ran = took(j);
  const going = (j.status === "running" || j.status === "queued") && (j.startedAt || j.createdAt)
    ? took({ startedAt: j.startedAt || j.createdAt, finishedAt: new Date().toISOString() }) : "";
  const meta = [
    when ? `<span>${esc(stamp(when))}</span>` : "",
    ran ? `<span class="c-took" title="Time the agent spent on this run">${svg("clock", 13)}Took ${esc(ran)}</span>`
      : going ? `<span class="c-took run">${svg("clock", 13)}Running for ${esc(going)}</span>` : "",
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

// ── Runs, paged on the server ───────────────────────────────────────────────
// A client's runs are no longer fetched all at once (NUVO had ninety-nine and grows daily). The
// counts behind the tabs and cards come from /api/jobs facets; each group's rows come a page at a
// time, already filtered by status and search on the server (?part=own|elsewhere&cat=&status=&q=).
const SV = { facets: null, elseTotal: 0, groups: {}, latest: null, lastAt: null };

function scopeParams() {
  const c = DATA.client;
  const p = new URLSearchParams();
  if (c.tedClientId) p.set("ted", String(c.tedClientId));
  if (c.betaSite) p.set("client", c.betaSite);
  if (c.client) p.set("name", c.client);
  return p;
}
function runsURL(extra) {
  const p = scopeParams();
  for (const [k, v] of Object.entries(extra)) if (v !== "" && v != null) p.set(k, String(v));
  if (S.status !== "any") p.set("status", S.status);
  if (S.q) p.set("q", S.q);
  return "/api/jobs?" + p;
}
const catCount = (id) => (SV.facets && SV.facets.categories[id] ? SV.facets.categories[id].runs : 0);

/** One page of one group. `per` is 3 for the All-jobs previews, PAGE on the group's own tab. */
async function fetchGroup(id, page, per) {
  const d = await getJSON(runsURL(id === "elsewhere" ? { part: "elsewhere", page, per } : { part: "own", cat: id, page, per }));
  const g = SV.groups[id];
  const items = page > 1 && g ? g.items.concat((d.jobs || []).filter((j) => !g.items.some((x) => x.draftId === j.draftId))) : (d.jobs || []);
  SV.groups[id] = { items, total: d.total || 0, page, per };
}

/** The rows the current tab needs. */
async function fetchRuns() {
  if (S.view !== "runs") return;
  if (S.tab === "uploads") return;
  if (S.tab === "all") {
    const ids = CATEGORIES.map((c) => c.id).filter((id) => catCount(id) > 0);
    if (SV.elseTotal > 0) ids.push("elsewhere");
    SV.groups = {};
    await Promise.all(ids.map((id) => fetchGroup(id, 1, PREVIEW_ROWS)));
  } else {
    await fetchGroup(S.tab, 1, PAGE);
  }
}

/** Counts for the tabs and cards (they follow the search, not the status filter), newest run, latest build. */
async function fetchSummary() {
  const [own, other, builds] = await Promise.all([
    getJSON(runsURL({ part: "own", facets: 1, per: 1, status: "" }).replace(/&status=[^&]*/, "")),
    getJSON(runsURL({ part: "elsewhere", per: 1 }).replace(/&status=[^&]*/, "")),
    SV.latest ? null : getJSON((() => { const p = scopeParams(); p.set("part", "own"); p.set("cat", "beta"); p.set("status", "done"); p.set("per", "10"); return "/api/jobs?" + p; })()).catch(() => null),
  ]);
  SV.facets = own.facets || SV.facets;
  if (!S.q && own.jobs && own.jobs[0]) SV.lastAt = own.jobs[0].finishedAt || own.jobs[0].receivedAt || own.jobs[0].createdAt;
  SV.elseTotal = other.total || 0;
  if (builds) SV.latest = (builds.jobs || []).find((j) => j.type === "build" && j.status === "done" && j._histVersion) || null;
}

// The groups behind the tabs: one per category with runs, designer uploads, and filed-elsewhere.
function groups() {
  const out = [];
  for (const c of CATEGORIES) {
    const n = catCount(c.id);
    if (c.id === "other" && !n) continue;   // only worth a group when something lands in it
    const g = SV.groups[c.id];
    out.push({ id: c.id, kind: "run", items: g ? g.items : [], total: g ? g.total : n, count: n });
  }
  const arts = DATA.arts || [];
  if (arts.length) { const items = markReplaced(arts); out.push({ id: "uploads", kind: "art", items, total: items.length, count: items.length }); }
  if (SV.elseTotal) { const g = SV.groups.elsewhere; out.push({ id: "elsewhere", kind: "stray", items: g ? g.items : [], total: g ? g.total : SV.elseTotal, count: SV.elseTotal }); }
  if (S.sort === "recent") {
    // Each group arrives newest first, so its first item is its latest run.
    const latest = (g) => Math.max(0, ...g.items.slice(0, 3).map(runTime));
    out.sort((a, b) => latest(b) - latest(a));
  }
  return out;
}

// Runs arrive already filtered by the server; designer uploads are few and filtered here.
function filtered(g) {
  if (g.kind === "art") return S.status === "any" ? g.items.filter(matchesQuery) : [];
  return g.items;
}

function rowOf(g, x) { return g.kind === "art" ? artifactRow(x) : g.kind === "stray" ? strayRow(x) : runRow(x); }

function groupCard(g, all) {
  const st = GROUP_STYLE[g.id] || { name: g.id, desc: "", dot: "#A8A29E" };
  const items = filtered(g);
  const total = g.kind === "art" ? items.length : g.total;
  const shown = all ? items.slice(0, PREVIEW_ROWS) : items;
  const viewAll = all && total > shown.length
    ? `<button type="button" class="c-link" data-open="${esc(g.id)}">View all ${total}</button>` : "";
  const foot = !all && total > shown.length
    ? `<div class="c-gfoot"><span>Showing ${shown.length} of ${total}</span><button type="button" class="c-btn c-sm" data-more="${esc(g.id)}"${S.loadingMore ? " disabled" : ""}>${S.loadingMore ? "Loading…" : "Load more"}</button></div>` : "";
  const empty = !items.length
    ? `<p class="c-none">${S.q ? `No runs match <b>${esc(S.q)}</b>.` : S.status === "any" ? `No ${st.name.toLowerCase()} runs for this client yet.` : "No runs with this status."}</p>` : "";
  return `<section class="c-group">
    <div class="c-ghead"><span class="c-dot" style="background:${st.dot}"></span><h2>${esc(st.name)}</h2><span class="c-n">${total}</span><span class="c-desc">${esc(st.desc)}</span><span class="c-grow"></span>${viewAll}</div>
    ${shown.map((x) => rowOf(g, x)).join("")}${empty}${foot}
  </section>`;
}

function tabsHTML() {
  const gs = groups();
  const tabs = [{ id: "all", label: "All jobs", count: SV.facets ? SV.facets.all : 0 }]
    .concat(gs.map((g) => ({ id: g.id, label: (GROUP_STYLE[g.id] || {}).name || g.id, count: g.count })));
  return tabs.map((t) => `<button type="button" class="c-tab" role="tab" data-tab="${esc(t.id)}" aria-selected="${t.id === S.tab}">${esc(t.label)}<span class="c-count">${t.count}</span></button>`).join("");
}

function listHTML() {
  const gs = groups();
  if (S.tab === "all") {
    // On "All jobs" a group with nothing under the current filter is left out.
    const cards = gs.filter((g) => filtered(g).length).map((g) => groupCard(g, true));
    return cards.length ? cards.join("") : `<p class="c-emptylist">${S.q ? `No runs match <b>${esc(S.q)}</b>.` : S.status === "any" ? "No runs for this client yet." : "No runs with this status."}</p>`;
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
function render(client, arts, alerts) {
  DATA = { client, arts, alerts };
  const color = avatarColor(client.client || KEY);
  // Totals from the server's facets, not from rows held here (the rows are paged).
  const F = SV.facets || { all: 0, running: 0, categories: {} };
  const runs = { length: F.all };
  const failed = Object.values(F.categories).reduce((n, c) => n + (c.failed || 0), 0);
  const active = F.running || 0;
  const last = SV.lastAt;
  const covPct = client.coveragePct != null ? client.coveragePct : null;
  const cov = covPct != null ? `${covPct}%` : (client.pagesBuilt != null ? String(client.pagesBuilt) : "—");
  const covSub = client.pagesBuilt != null && client.pagesPlanned != null ? `${client.pagesBuilt} of ${client.pagesPlanned} pages` : "not scanned yet";

  // Of six "Done" builds, which one is the beta site now? The newest finished build
  // with a stored version. "Latest build", not "live": a later edit or designer
  // upload can change the site without a new build.
  const latest = SV.latest;
  const latestSite = latest ? urlKey(runKeys(latest).url || client.betaSite) : "";
  const latestHref = latest && latestSite ? `/preview/${encodeURIComponent(latestSite)}/v${encodeURIComponent(latest._histVersion)}/` : "";
  // TED's record of the client first: a run carries whatever site it was started with, and
  // test runs started with another site (NUVO's clone showed ruma.com) would otherwise win.
  const oldSite = client.tedLive
    || (latest && (latest.existingWebsite || (latest.payload || {}).existingWebsite)) || "";
  // The stored scan, not the old live crawl (that one read the beta as the client's own site).
  // Always offered: without a beta site the scan page asks which site to scan against.
  const covHref = "/scan?" + new URLSearchParams({ client: client.betaSite || "", live: oldSite, name: client.client || "", repo: client.repo || "", ted: client.tedClientId || "" });
  const status = active
    ? { icon: I.running, label: "Running", sub: `${active} run${active === 1 ? "" : "s"} in progress` }
    : client.status && client.status !== "done"
      ? { icon: I.queued, label: ({ error: "Last run failed", cancelled: "Last run cancelled", interrupted: "Interrupted", paused: "Paused", queued: "Queued" })[client.status] || (client.status.charAt(0).toUpperCase() + client.status.slice(1)), sub: "No runs in progress" }
      : { icon: I.done, label: "Idle — all done", sub: "No runs in progress" };

  const [mbg, mfg] = monoOf(client.client || KEY);
  void color;
  // The client's current site (its old site, live today) is what a beta build is made from.
  // client.currentSite === "" means TED answered that there is none; then the next beta build fails.
  const currentSite = oldSite || client.currentSite || "";
  const abs = (u) => (/^https?:\/\//.test(u) ? u : `https://${u}`);
  const sites = [
    client.betaSite
      ? `<a class="c-sb" href="${esc(client.betaSite)}" target="_blank" rel="noopener" title="Beta site">${svg("beaker", 13)}<b>Beta</b><span>${esc(host(client.betaSite))}</span></a>`
      : `<span class="c-sb plain">No beta site recorded</span>`,
    client.repo ? `<a class="c-sb" href="https://github.com/${esc(client.repo)}" target="_blank" rel="noopener" title="${esc(client.repo)}">${svg("code", 13)}<b>Repo</b><span>${esc(client.repo)}</span></a>` : "",
    currentSite
      ? `<a class="c-sb" href="${esc(abs(currentSite))}" target="_blank" rel="noopener" title="Current site — the source for the beta build">${svg("globe", 13)}<b>Current</b><span>${esc(host(currentSite))}</span></a>`
      : client.currentSite === "" ? `<span class="c-sb miss" title="TED has no current site for this client — its beta build will fail">${svg("linkoff", 13)}<b>Current</b><span>Missing — beta build will fail</span></span>` : "",
  ].filter(Boolean).join("");

  // Runs per type, for the type card. Clicking a box opens that tab.
  const typeBoxes = groups().filter((g) => g.kind === "run" || g.id === "elsewhere").map((g) => {
    const st = GROUP_STYLE[g.id] || { name: g.id, desc: "" };
    const look = TYPE_LOOK[g.id] || TYPE_LOOK.other;
    const n = g.count;
    const bad = g.id === "elsewhere" ? 0 : ((F.categories[g.id] || {}).failed || 0);
    const pct = runs.length ? Math.round((n / runs.length) * 100) : 0;
    return `<button type="button" class="c-tbox${S.tab === g.id ? " on" : ""}" data-tab="${esc(g.id)}">
      <div class="c-trow"><span class="c-tile ${look.tile}">${svg(look.icon, 16)}</span><b>${esc(st.name)}</b><span class="n">${n}</span></div>
      <div class="c-tbar"><i style="width:${pct}%"></i></div>
      <div class="c-tfoot"><span>${pct}% of runs</span><span class="${bad ? "bad" : ""}">${bad ? `${bad} failed` : "none failed"}</span></div>
    </button>`;
  }).join("");

  $("wrap").innerHTML = `
    <section class="c-head">
      <div class="c-logo" style="background:${mbg};color:${mfg}">${esc(initials(client.client || "?"))}</div>
      <div class="c-info">
        <div class="c-titlerow">
          <h1>${esc(client.client || KEY)}</h1>
          ${latest && client.betaSite ? `<span class="c-pill-live"><i></i>Beta live · V${esc(latest._histVersion)}</span>` : ""}
        </div>
        <div class="c-metalinks">
          ${client.tedClientId ? `<span>TED client <b style="font-family:'Geist Mono',monospace;font-weight:500">#${esc(String(client.tedClientId))}</b></span>` : ""}
          ${latest ? `<span>Latest build <b>V${esc(latest._histVersion)}</b> · ${esc(stamp(latest.finishedAt || latest.startedAt || latest.createdAt))}</span>` : ""}
          ${last ? `<span>Last run ${esc(relTime(last))}</span>` : ""}
        </div>
        <div class="c-sites">${sites}</div>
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
      <div class="c-stat"><div class="c-stop"><span class="c-tile t-violet">${svg("activity", 18)}</span><span class="c-label">Total runs</span></div>
        <span class="c-value">${runs.length}</span><span class="c-sub">${active ? `${active} running now` : last ? `Last run ${esc(relTime(last))}` : "No runs yet"}</span></div>
      <div class="c-stat"><div class="c-stop"><span class="c-tile t-red">${svg("warn", 18)}</span><span class="c-label">Failed</span></div>
        <span class="c-value${failed ? " bad" : ""}">${failed}</span><span class="c-sub ${failed ? "bad" : runs.length ? "ok" : ""}">${failed ? `${Math.round((failed / Math.max(1, runs.length)) * 100)}% of runs` : runs.length ? "All runs succeeded" : "Nothing run yet"}</span></div>
      <div class="c-stat"><div class="c-stop"><span class="c-tile t-indigo">${svg("pages", 18)}</span><span class="c-label">Page coverage</span></div>
        <div class="c-covrow"><span class="c-value">${esc(cov)}</span><span class="c-sub">${esc(covSub)}</span></div>
        ${covPct != null ? `<div class="c-bar"><span style="width:${Math.min(100, Math.max(0, covPct))}%"></span></div>` : ""}
      </div>
      <div class="c-stat"><div class="c-stop"><span class="c-tile ${active ? "t-violet" : client.status === "error" ? "t-red" : "t-green"}">${svg(active ? "refresh" : client.status === "error" ? "warn" : "check", 18)}</span><span class="c-label">Status</span></div>
        <span class="c-statusval">${esc(status.label)}</span><span class="c-sub">${esc(status.sub)}</span></div>
    </section>

    ${alertsHTML(alerts)}

    ${typeBoxes ? `<section class="c-types"><h2>Runs by type <span>· share of ${runs.length} runs</span></h2><div class="c-tgrid">${typeBoxes}</div></section>` : ""}

    <section class="c-jobs c-runcard">
      <div class="c-jobsbar">
        <div class="c-tabs" role="tablist" aria-label="Job type" id="c-tabs">${tabsHTML()}</div>
        <div class="c-barright">
          <div class="c-seg">
            <button type="button" data-view="runs" aria-pressed="${S.view === "runs"}">Runs</button>
            <button type="button" data-view="versions" aria-pressed="${S.view === "versions"}">Versions</button>
          </div>
        </div>
      </div>
      <div class="c-tools">
        <label class="c-search">${svg("search", 16)}<input id="c-q" type="search" placeholder="Search runs, pages or run ID" autocomplete="off" aria-label="Search runs" value="${esc(S.q)}"></label>
        <div class="c-menu">
          <button type="button" class="c-btn c-sm c-dash${S.status !== "any" ? " set" : ""}" data-menu="status" aria-expanded="false" id="c-statusbtn">${I.filter}${esc(STATUS_FILTERS.find((f) => f.id === S.status).label)}</button>
          <div class="c-menu-list" data-menu-list="status" hidden>
            ${STATUS_FILTERS.map((f) => `<button type="button" data-status="${f.id}" aria-pressed="${f.id === S.status}">${esc(f.label)}</button>`).join("")}
          </div>
        </div>
        <div class="c-menu">
          <button type="button" class="c-btn c-sm c-dash" data-menu="sort" aria-expanded="false" id="c-sortbtn">${svg("sort", 14)}Sort: ${esc(SORTS.find((x) => x.id === S.sort).label)}</button>
          <div class="c-menu-list" data-menu-list="sort" hidden>
            ${SORTS.map((x) => `<button type="button" data-sort="${x.id}" aria-pressed="${x.id === S.sort}">${esc(x.label)}</button>`).join("")}
          </div>
        </div>
      </div>
      <div id="c-list">${listHTML()}</div>
    </section>

    <p class="c-foot">${client.tedClientId
      ? `Runs are matched to this client by its TED client (${esc(String(client.tedClientId))}), whatever repository or beta site they used.`
      : "Runs are matched to this client by their build target — the repository, or the beta site URL when a run carries no repository."}${SV.elseTotal ? " A run that carried the wrong target, or none, is listed under Filed elsewhere rather than hidden." : ""}</p>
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
  sb.classList.toggle("set", S.status !== "any");
  for (const b of document.querySelectorAll(".c-tbox")) b.classList.toggle("on", b.dataset.tab === S.tab && S.view === "runs");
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
    const sort = e.target.closest("[data-sort]");
    if (sort) {
      S.sort = sort.dataset.sort; closeMenus();
      const sb = $("c-sortbtn");
      if (sb) sb.innerHTML = svg("sort", 14) + "Sort: " + esc(SORTS.find((x) => x.id === S.sort).label);
      for (const b of document.querySelectorAll("[data-sort]")) b.setAttribute("aria-pressed", String(b.dataset.sort === S.sort));
      redrawJobs();
      return;
    }
    if (tab) { S.tab = tab.dataset.tab; S.view = "runs"; refetchRuns(); }
    else if (open) { S.tab = open.dataset.open; S.view = "runs"; refetchRuns(); $("c-tabs").scrollIntoView({ block: "nearest" }); }
    else if (more) {
      const id = more.dataset.more;
      if (id === "__versions") { S.limit.__versions = (S.limit.__versions || PAGE) + PAGE; redrawJobs(); return; }
      const g = SV.groups[id];
      if (!g || S.loadingMore) return;
      S.loadingMore = true; redrawJobs();
      try { await fetchGroup(id, g.page + 1, PAGE); } catch (err) { toast("Could not load more: " + err.message, true); }
      S.loadingMore = false; redrawJobs();
    }
    else if (status) { S.status = status.dataset.status; closeMenus(); refetchRuns(); }
    else if (view) {
      S.view = view.dataset.view;
      redrawJobs();
      if (S.view === "versions") { try { await loadVersions(); redrawJobs(); } catch { /* message already drawn */ } }
    }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenus(); });
  // Search runs on the server over all of this client's runs; debounced, so typing a word is one call.
  let typing = null;
  document.addEventListener("input", (e) => {
    if (e.target.id !== "c-q") return;
    S.q = e.target.value.trim();
    if (S.view !== "runs") { S.view = "runs"; }
    clearTimeout(typing);
    typing = setTimeout(() => refetchRuns(true), 250);
  });
}

// Re-read the rows (and, after a search, the counts) for the current tab and filters. The newest
// request wins; the list dims meanwhile so a click visibly landed.
let runSeq = 0;
async function refetchRuns(withSummary) {
  const my = ++runSeq;
  redrawJobs();
  const card = document.querySelector(".c-runcard");
  if (card) card.classList.add("c-busy");
  try {
    if (withSummary) await fetchSummary();
    await fetchRuns();
  } catch (e) {
    if (my === runSeq) toast("Could not load runs: " + e.message, true);
  }
  if (my !== runSeq) return;
  if (card) card.classList.remove("c-busy");
  redrawJobs();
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
    // Runs are paged on the server: counts from facets, then only the rows the open tab shows
    // (a page of each group). Runs that carried this client's name but went somewhere else are
    // their own part ("Filed elsewhere"), split in the database rather than here.
    DATA = { client, arts: [], alerts: [] };
    // Asked for alongside the runs, not after them. A failure here costs the
    // uploads section and nothing else.
    const arts = client.betaSite
      ? getJSON("/api/artifact/list?client=" + encodeURIComponent(urlKey(client.betaSite)))
        .then((d) => d.artifacts || []).catch(() => [])
      : Promise.resolve([]);
    const tedLive = client.tedClientId
      ? getJSON("/api/coverage/live-site?ted=" + encodeURIComponent(client.tedClientId)).then((d) => d.liveUrl || "").catch(() => "")
      : Promise.resolve("");
    const alertsP = client.betaSite
      ? getJSON("/api/reminders?limit=100&client=" + encodeURIComponent(urlKey(client.betaSite))).then((d) => d.reminders || []).catch(() => [])
      : Promise.resolve([]);
    await fetchSummary();
    DATA.arts = await arts;
    await fetchRuns();
    client.tedLive = await tedLive;
    const alerts = await alertsP;
    render(client, DATA.arts, alerts);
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
