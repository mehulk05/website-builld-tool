// Growth99 Website Studio — the client pool. Every client that reached this tool: its sites, how far
// its beta site got, how many pages are built vs pending, and its newest run.
// Searching, filtering, sorting and paging all happen on the server (/api/pool): the list is paged,
// and a filter applied in the browser could only ever find rows already on screen.
"use strict";

const { esc, relTime, getJSON, ensureAuth, svg } = window.G99;
const $ = (id) => document.getElementById(id);
const host = (u) => String(u || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
const href = (u) => (/^https?:\/\//.test(u) ? u : `https://${u}`);

// Status of the client's newest pool run. "done" means its beta site is up.
const STATUS = {
  done: ["s-good", "check", "Beta live"],
  running: ["s-run", null, "Building"],
  queued: ["s-run", "clock", "Queued"],
  error: ["s-bad", "warn", "Failed"],
  cancelled: ["s-mute", "close", "Cancelled"],
  interrupted: ["s-warn", "warn", "Interrupted"],
};
const CAT = {
  beta: { label: "Beta site", icon: "build", color: "#4f46e5", tile: "t-indigo" },
  "service-pages": { label: "Service pages", icon: "pages", color: "#7c3aed", tile: "t-violet" },
  content: { label: "Content", icon: "edit", color: "#15803d", tile: "t-green" },
  revision: { label: "Revisions", icon: "refresh", color: "#c2410c", tile: "t-orange" },
  redesign: { label: "Redesign", icon: "spark", color: "#be185d", tile: "t-violet" },
};
// Light pastel monograms: soft background, darker ink of the same hue.
const MONO = [["#eef0ff", "#4338ca"], ["#e6f6f3", "#0f766e"], ["#f3efff", "#6d28d9"], ["#fff3e8", "#c2410c"], ["#fdeef5", "#be185d"], ["#e8f4fd", "#0369a1"]];
const monoOf = (name) => { let h = 0; for (const c of String(name || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0; return MONO[h % MONO.length]; };
const initials = (name) => String(name || "?").replace(/[^\w\s]/g, " ").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";

const VIEWS = [
  ["all", "All clients", "sites"], ["live", "Beta live", "beaker"], ["building", "Building", "refresh"],
  ["failed", "Needs attention", "warn"], ["pending", "Pages pending", "pages"], ["nosite", "No current site", "linkoff"],
];
const FILTERS = {
  type: { label: "Job type", icon: "build", head: "Newest run is", opts: Object.entries(CAT).map(([v, c]) => [v, c.label]) },
  pages: { label: "Pages", icon: "pages", head: "Pages", opts: [["pending", "Pages pending"], ["complete", "All pages built"], ["unscanned", "Not scanned"]] },
  arrived: { label: "Arrived", icon: "clock", head: "Beta site built", opts: [["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"]] },
};
const SORTS = [["", "Newest run"], ["activity", "Last activity"], ["arrived", "Newest arrived"], ["pending", "Most pages pending"], ["name", "Name A–Z"]];

// The state lives here, not in the DOM: the list reloads every ten seconds and a re-render must not
// drop what someone is halfway through typing, or which filter they picked.
const state = { query: "", view: "all", type: "", pages: "", arrived: "", sort: "", page: 1 };
const PER = 25;
let data = null;
let loadSeq = 0;              // newest load wins
let loading = false;          // a refresh never stacks on a load still in flight (a slow pool would never render)
let awaitingDesigner = new Map();
let openMenu = null;

function kpis(t) {
  const card = (view, tile, icon, label, v, sub, vcls = "") => `
    <button class="kpi${state.view === view ? " on" : ""}" type="button" data-view="${view}">
      <div class="top"><span class="tile ${tile}">${svg(icon, 19)}</span><span class="lb">${label}</span></div>
      <div class="v num ${vcls}">${v}</div><div class="s">${sub}</div>
    </button>`;
  return `<section class="kpis" aria-label="Summary">
    ${card("all", "t-indigo", "sites", "Clients", t.clients, "In the builder")}
    ${card("live", "t-green", "beaker", "Beta sites live", t.betaLive ?? t.done, "Beta site built")}
    ${card("building", "t-violet", "refresh", "Building now", t.running, "Runs in progress")}
    ${card("failed", "t-red", "warn", "Last run failed", t.failed, "Need a look", t.failed ? "v-red" : "")}
    ${card("nosite", "t-orange", "linkoff", "No current site", t.noCurrentSite ?? 0, "Beta build will fail", t.noCurrentSite ? "v-orange" : "")}
    ${card("pending", "t-grey", "pages", "Pages pending", t.pagesPending || 0, `across ${t.pagesPendingClients ?? 0} clients`)}
  </section>`;
}

function types(stats) {
  if (!stats || !stats.length) return "";
  const sev = (p) => (p > 20 ? "#b91c1c" : p >= 10 ? "#d97706" : "#a1a1aa");
  const worst = stats.reduce((m, s) => (s.runs && s.failedPct > (m ? m.failedPct : 20) ? s : m), null);
  return `<section class="card types">
    <h2>Jobs by type <span>· last 30 days, share that failed</span></h2>
    <div class="tgrid">${stats.map((s) => {
      const c = CAT[s.id] || { label: s.label, icon: "build", tile: "t-grey" };
      return `<div>
        <div class="trow"><span class="tile ${c.tile}">${svg(c.icon, 17)}</span><b>${esc(c.label)}</b>
          ${worst && worst.id === s.id ? `<span class="flag">Most failures</span>` : ""}<span class="n num">${s.runs}</span></div>
        <div class="bar split"><i class="ok" style="width:${100 - s.failedPct}%"></i><i style="width:${s.failedPct}%;background:${sev(s.failedPct)}"></i></div>
        <div class="tfoot"><span>${s.failed} failed of ${s.runs}</span><span class="num" style="color:${sev(s.failedPct)};font-weight:500">${s.failedPct}% failed</span></div>
      </div>`;
    }).join("")}</div>
    <div class="legend"><span><i style="background:#a1a1aa"></i>Under 10%</span><span><i style="background:#d97706"></i>10–20%</span><span><i style="background:#b91c1c"></i>Over 20%</span></div>
  </section>`;
}

function sites(r) {
  const out = [];
  out.push(r.betaSite
    ? `<a class="sb" href="${esc(href(r.betaSite))}" target="_blank" rel="noopener" title="Beta site · ${esc(host(r.betaSite))}">${svg("beaker", 13)}<b>Beta</b><span>${esc(host(r.betaSite))}</span></a>`
    : `<span class="sb none">${svg("beaker", 13)}No beta site yet</span>`);
  if (r.repo) out.push(`<a class="sb" href="https://github.com/${esc(r.repo)}" target="_blank" rel="noopener" title="${esc(r.repo)}">${svg("code", 13)}<b>Repo</b></a>`);
  // The client's current site — its old site, live today, which the beta build is made from.
  // "" means TED answered that there is none; undefined means TED has not answered yet.
  if (r.currentSite) out.push(`<a class="sb" href="${esc(href(r.currentSite))}" target="_blank" rel="noopener" title="Current site · source for the beta build">${svg("globe", 13)}<b>Current</b><span>${esc(host(r.currentSite))}</span></a>`);
  else if (r.currentSite === "") out.push(`<span class="sb miss" title="TED has no current site for this client — its beta build will fail">${svg("linkoff", 13)}<b>Current</b><span>Missing</span></span>`);
  return `<div class="sites">${out.join("")}</div>`;
}

function status(r) {
  const [cls, icon, label] = STATUS[r.status] || ["s-mute", null, r.status || "Unknown"];
  const live = r.live && ["running", "queued"].includes(r.status) && r.step;
  return `<div class="st ${cls}">${icon ? svg(icon, 15, 2.2) : `<span class="pulse"></span>`}${esc(label)}</div>
    ${live ? `<div class="st"><small>${esc(r.step)}</small></div>` : ""}`;
}

function pages(r) {
  if (r.pagesPlanned == null) return `<div class="pg"><span class="none">Not scanned</span></div>`;
  const total = r.pagesPlanned || 0, built = r.pagesBuilt || 0, part = r.pagesPartial || 0;
  const pct = (n) => (total ? (n / total) * 100 : 0);
  return `<div class="pg">
    <div class="l"><b class="num" style="font-weight:500">${built} / ${total}</b><span>${r.pagesPending ? `${r.pagesPending} left` : "all built"}</span></div>
    <div class="bar"><i class="b" style="width:${pct(built)}%"></i><i class="p" style="width:${pct(part)}%"></i></div>
  </div>`;
}

function lastJob(r) {
  const j = r.lastJob;
  if (!j) return `<span class="when"><small>${r.receivedAt ? esc(relTime(r.receivedAt)) : "—"}</small></span>`;
  const c = CAT[j.category] || { label: j.label || "Other", color: "#a1a1aa" };
  const failed = j.status === "error";
  return `<div class="when"><span class="jt"><i style="background:${c.color}"></i>${esc(c.label)}</span>
    <small style="${failed ? "color:#dc2626" : ""}">${failed ? "failed " : ""}${j.at ? esc(relTime(j.at)) : ""}</small></div>`;
}

function row(r, i) {
  const clientHref = `/client?key=${encodeURIComponent(r.siteKey || r.repo || r.betaSite || "")}`;
  const scanOf = r.scanSite ? `https://${r.scanSite}` : r.betaSite;
  const coverage = scanOf ? "/scan?" + new URLSearchParams({ client: scanOf, name: r.client || "", repo: r.repo || "", ted: r.tedClientId || "" }) : "";
  const hist = r.betaSite ? `/history?client=${encodeURIComponent(r.betaSite)}` : "";
  const upload = r.draftId ? `/artifact?draftId=${encodeURIComponent(r.draftId)}` : "";
  const waiting = awaitingDesigner.get(host(r.betaSite || "")) || 0;
  const [bg, fg] = monoOf(r.client);
  return `<tr class="rowlink" data-href="${esc(clientHref)}" tabindex="0" role="link" aria-label="Open ${esc(r.client || "this client")}">
    <td><div class="cl"><span class="mono-av" style="background:${bg};color:${fg}" aria-hidden="true">${esc(initials(r.client))}</span>
      <div style="min-width:0"><b title="${esc(r.client || "Client")}">${esc(r.client || "Client")}</b>
        <small>${r.tedClientId ? `<span class="num">#${esc(r.tedClientId)}</span> · ` : ""}${r.builds || 0} run${r.builds === 1 ? "" : "s"}</small>
        ${waiting ? `<span class="await" title="A designer's upload passed checks and has not been approved to ship">Designer upload: ${waiting} to approve</span>` : ""}</div></div></td>
    <td>${sites(r)}</td>
    <td>${status(r)}</td>
    <td>${pages(r)}</td>
    <td>${lastJob(r)}</td>
    <td class="when">${r.scannedAt ? esc(relTime(r.scannedAt)) : `<span style="color:#a1a1aa">Never</span>`}</td>
    <td class="when">${r.arrivedAt ? esc(new Date(r.arrivedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })) : `<span style="color:#a1a1aa">—</span>`}</td>
    <td><div class="acts">
      <a class="btn2" href="${esc(clientHref)}">${svg("ext", 15)}Open</a>
      <button class="btn2 icon" type="button" data-menu="row${i}" aria-label="More actions for ${esc(r.client || "this client")}" aria-haspopup="true">${svg("dots", 17)}</button>
      <div class="dd right" id="row${i}" role="menu">
        ${coverage ? `<a href="${esc(coverage)}" role="menuitem">${svg("pages", 16)}Pages &amp; scan</a>` : `<span class="muted" style="display:flex;gap:10px;padding:8px 10px;font-size:13.5px">${svg("pages", 16)}Pages · no beta site</span>`}
        ${hist ? `<a href="${esc(hist)}" role="menuitem">${svg("history", 16)}History</a>` : ""}
        ${upload ? `<a href="${esc(upload)}" role="menuitem">${svg("upload", 16)}Upload artifact</a>` : ""}
        ${r.betaSite ? `<a href="${esc(href(r.betaSite))}" target="_blank" rel="noopener" role="menuitem">${svg("eye", 16)}Open preview</a>` : ""}
      </div>
    </div></td>
  </tr>`;
}

function filterBtn(key) {
  const f = FILTERS[key];
  const cur = state[key];
  const curLabel = cur ? (f.opts.find(([v]) => v === cur) || [, cur])[1] : "";
  return `<span style="position:relative">
    <button class="fbtn${cur ? " set" : ""}" type="button" data-menu="f-${key}" aria-haspopup="true">${svg(f.icon, 16)}${cur ? `${f.label}: ${esc(curLabel)}` : f.label}</button>
    <div class="dd" id="f-${key}" role="menu"><div class="hd">${esc(f.head)}</div>
      ${f.opts.map(([v, l]) => `<button type="button" data-set="${key}" data-val="${v}" class="${cur === v ? "sel" : ""}">${esc(l)}</button>`).join("")}
      ${cur ? `<hr><button type="button" data-set="${key}" data-val="" class="muted">${svg("close", 14)}Clear</button>` : ""}
    </div></span>`;
}

function table(d) {
  const rows = d.rows || [];
  const vc = d.viewCounts || {};
  const sortLabel = (SORTS.find(([v]) => v === state.sort) || SORTS[0])[1];
  const filtered = state.query || state.type || state.pages || state.arrived || state.view !== "all";
  const from = (d.page - 1) * d.per + 1, to = Math.min(d.page * d.per, d.matched);
  return `<section class="card" style="overflow:visible">
    <div class="tabs" role="tablist" aria-label="Views">${VIEWS.map(([v, l, ic]) =>
      `<button type="button" role="tab" aria-selected="${state.view === v}" class="${state.view === v ? "on" : ""}" data-view="${v}">${svg(ic, 16)}${l}<span class="c">${vc[v] ?? ""}</span></button>`).join("")}</div>
    <div class="tools">
      <label class="sbox${state.query ? " has" : ""}" id="sbox">${svg("search", 17)}
        <input id="q" type="search" placeholder="Search client, TED ID, domain or repo" autocomplete="off" spellcheck="false" aria-label="Search clients" value="${esc(state.query)}">
        <button class="clear" id="clearq" type="button" aria-label="Clear search">×</button></label>
      ${filterBtn("type")}${filterBtn("pages")}${filterBtn("arrived")}
      <span class="grow"></span>
      <span style="position:relative">
        <button class="fbtn sortbtn" type="button" data-menu="f-sort" aria-haspopup="true">${svg("sort", 16)}<em>Sort:</em> ${esc(sortLabel)}${svg("chevron", 14)}</button>
        <div class="dd right" id="f-sort" role="menu">${SORTS.map(([v, l]) => `<button type="button" data-set="sort" data-val="${v}" class="${state.sort === v ? "sel" : ""}">${esc(l)}</button>`).join("")}</div>
      </span>
    </div>
    ${rows.length ? `<div class="tablewrap"><table>
      <thead><tr><th>Client</th><th>Sites</th><th>Status</th><th>Pages</th><th>Last job</th><th>Last scan</th><th>Arrived</th><th><span style="position:absolute;left:-9999px">Actions</span></th></tr></thead>
      <tbody>${rows.map(row).join("")}</tbody></table></div>
      <div class="pager"><span>${from}–${to} of ${d.matched}${d.matched === d.total ? "" : ` matching · ${d.total} total`}</span>
        <div><button type="button" data-pg="${d.page - 1}" aria-label="Previous page"${d.page <= 1 ? " disabled" : ""}>${svg("back", 16)}</button>
        <button type="button" data-pg="${d.page + 1}" aria-label="Next page"${d.page >= d.pages ? " disabled" : ""}>${svg("arrow", 16)}</button></div></div>`
    : `<p class="empty">${filtered ? `No client matches these filters.<br><button class="fbtn" type="button" data-reset style="margin-top:10px">Clear filters</button>` : "No clients yet. When an onboarding form is submitted, its row appears here and stays."}</p>`}
  </section>`;
}

function paintAll() {
  const d = data;
  $("kpis").innerHTML = kpis(d.totals || {});
  $("types").innerHTML = types(d.jobStats);
  $("list").innerHTML = table(d);
  $("list").classList.remove("busy");
  bindSearch();
  if (openMenu && $(openMenu)) $(openMenu).classList.add("open");
}

function render(d) {
  data = d;
  $("wrap").innerHTML = `
    <div class="ph"><span class="ic">${svg("sites", 24)}</span>
      <div class="grow"><h1>Clients</h1><p>${d.totals.clients} clients in the builder · ${d.totals.betaLive ?? d.totals.done} beta sites live</p></div>
      <div class="store${d.poolError ? " degraded" : ""}"><i></i>${d.poolError ? `Pool store unreachable — showing what is in memory (${esc(d.poolError)})` : `Stored in ${esc(d.storedIn)}`}</div>
    </div>
    <div id="kpis"></div><div id="types"></div><div id="list"></div>`;
  paintAll();
}

function bindSearch() {
  const q = $("q");
  if (!q || q.dataset.bound) return;
  q.dataset.bound = "1";
  let typing = null;
  q.addEventListener("input", () => {
    state.query = q.value.trim();
    $("sbox").classList.toggle("has", !!q.value);
    clearTimeout(typing);
    typing = setTimeout(() => { state.page = 1; $("list").classList.add("busy"); load(); }, 220);
  });
  q.addEventListener("keydown", (e) => { if (e.key === "Escape") { q.value = ""; q.dispatchEvent(new Event("input")); } });
  $("clearq").addEventListener("click", (e) => { e.preventDefault(); q.value = ""; q.dispatchEvent(new Event("input")); q.focus(); });
}

async function load() {
  const seq = ++loadSeq;
  loading = true;
  const p = new URLSearchParams({ page: state.page, per: PER });
  for (const k of ["query", "view", "type", "pages", "arrived", "sort"]) {
    if (state[k] && !(k === "view" && state[k] === "all")) p.set(k === "query" ? "q" : k, state[k]);
  }
  try {
    const [d, a] = await Promise.all([
      getJSON(`/api/pool?${p}`),
      getJSON("/api/artifact/awaiting").catch(() => ({ awaiting: [] })),
    ]);
    if (seq !== loadSeq) return;
    awaitingDesigner = new Map((a.awaiting || []).map((x) => [x.clientKey, x.pending]));
    if (!$("list")) return render(d);
    // A refresh repaints everything but the search box, so typing keeps its focus and caret.
    const focused = document.activeElement && document.activeElement.id === "q";
    const caret = focused ? $("q").selectionStart : null;
    data = d; paintAll();
    if (focused) { const q = $("q"); q.focus(); try { q.setSelectionRange(caret, caret); } catch (_) {} }
  } catch (e) {
    if (seq !== loadSeq) return;
    if (!$("list")) $("wrap").innerHTML = `<p class="empty">Could not read the client pool: ${esc(e.message)}</p>`;
  } finally {
    if (seq === loadSeq) loading = false;
  }
}

function setState(patch) {
  Object.assign(state, patch, { page: patch.page || 1 }); openMenu = null;
  // The pool can take seconds to answer: show that the click landed instead of a frozen table.
  if ($("list")) { $("list").classList.add("busy"); paintAll(); $("list").classList.add("busy"); }
  load();
}

document.addEventListener("click", (e) => {
  const menuBtn = e.target.closest("[data-menu]");
  if (menuBtn) {
    e.preventDefault(); e.stopPropagation();
    const id = menuBtn.dataset.menu;
    document.querySelectorAll(".dd.open").forEach((m) => { if (m.id !== id) m.classList.remove("open"); });
    const m = $(id); const open = !m.classList.contains("open");
    m.classList.toggle("open", open); openMenu = open ? id : null;
    return;
  }
  const set = e.target.closest("[data-set]");
  if (set) { e.stopPropagation(); return setState({ [set.dataset.set]: set.dataset.val }); }
  const v = e.target.closest("[data-view]");
  if (v) return setState({ view: v.dataset.view });
  if (e.target.closest("[data-reset]")) return setState({ query: "", view: "all", type: "", pages: "", arrived: "" });
  const pg = e.target.closest("button[data-pg]");
  if (pg && !pg.disabled) return setState({ page: Number(pg.dataset.pg) });
  if (!e.target.closest(".dd")) { document.querySelectorAll(".dd.open").forEach((m) => m.classList.remove("open")); openMenu = null; }
  if (e.target.closest("a, button, label, input")) return;
  const tr = e.target.closest("tr.rowlink");
  if (tr && tr.dataset.href) location.href = tr.dataset.href;
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { document.querySelectorAll(".dd.open").forEach((m) => m.classList.remove("open")); openMenu = null; }
  if (e.key === "/" && !e.metaKey && !e.ctrlKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && $("q")) { e.preventDefault(); $("q").focus(); $("q").select(); }
  if ((e.key === "Enter" || e.key === " ") && e.target.matches && e.target.matches("tr.rowlink")) { e.preventDefault(); location.href = e.target.dataset.href; }
});

ensureAuth().then((ok) => {
  if (!ok) { $("wrap").innerHTML = '<p class="empty">Unauthorized — reload and enter the admin password.</p>'; return; }
  load();
  // Not while a menu is open: a repaint would close it under someone's cursor.
  setInterval(() => { if (!openMenu && !loading) load(); }, 10000);
});
