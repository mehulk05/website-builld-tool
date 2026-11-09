// Growth99 Website Studio — page scan (page coverage) from a stored scan.
//
// Nothing is crawled when this page opens. It shows the newest stored scan for
// the client and a Rescan button that runs a new one (live sitemap + the beta
// site's WordPress pages, sorted by Claude, stored in Postgres). A scan takes a
// minute or two; the page polls until it lands.
//
// States: never scanned · scanning · failed · done (stale after 7 days), plus a
// banner while a page build for this client is running. Missing pages can be
// ticked and built (at most 12 per run, the server's limit).
"use strict";

const { esc, relTime, getJSON, postJSON, ensureAuth, toast } = window.G99;
const $ = (id) => document.getElementById(id);

const Q = new URLSearchParams(location.search);
const CLIENT = {
  beta: Q.get("client") || "",
  live: Q.get("live") || "",
  name: Q.get("name") || "",
  repo: Q.get("repo") || "",
  ted: Q.get("ted") || "",
};
const host = (u) => String(u || "").replace(/^https?:\/\//, "").replace(/\/+$/, "");

const MAX_BUILD = 12;           // /api/build-pages/next builds at most 12 per run
const STALE_DAYS = 7;
const CAP = 10;                 // rows shown per section before "Show N more"

let SCAN = null;
let BUILDS = [];                // running build-pages jobs for this client
let LIVE_FROM_TED = false;
let FILTER = "all";
let QUERY = "";
const SEL = new Set();          // ticked paths
const CLOSED = new Set();       // collapsed section names
const OPEN_ALL = new Set();     // sections showing every row
let POLL = null;

const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const I = {
  scan: svg('<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/>'),
  pages: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>'),
  check: svg('<path d="M20 6 9 17l-5-5"/>'),
  half: svg('<circle cx="12" cy="12" r="9"/><path d="M12 3v18"/>'),
  x: svg('<circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6M9 9l6 6"/>'),
  refresh: svg('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>'),
  play: svg('<path d="M6 4l14 8-14 8z"/>'),
  bulb: svg('<path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/>'),
  alert: svg('<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>'),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  chev: svg('<path d="M6 9l6 6 6-6"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>'),
  ext: svg('<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>'),
  build: svg('<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z"/>'),
};

const LABEL = { built: "Built", partial: "Partly built", missing: "Not started" };
const liveOf = () => CLIENT.live || (SCAN && SCAN.liveUrl) || "";
const betaOf = () => CLIENT.beta || (SCAN && SCAN.betaUrl) || "";
const isDone = () => SCAN && SCAN.status === "done" && SCAN.result;
const isRunning = () => SCAN && SCAN.status === "running";
const ageDays = () => (SCAN && SCAN.finishedAt ? (Date.now() - new Date(SCAN.finishedAt).getTime()) / 864e5 : 0);
const buildable = (r) => r.kind === "page" && r.status === "missing" && r.path !== "/";
const realRows = () => ((SCAN && SCAN.result && SCAN.result.rows) || []).filter((r) => r.kind === "page" || r.kind === "blog" || r.kind === "product");
const buildableRows = () => realRows().filter(buildable);

function link(origin, p) {
  if (!p) return "";
  return `<a href="${esc((origin || "") + p)}" target="_blank" rel="noopener" title="${esc(p)}">${esc(p)}</a>`;
}
function stBadge(status, kind) {
  if (kind === "other") return `<span class="st s-other"><i></i>${esc(status)}</span>`;
  return `<span class="st s-${esc(status)}"><i></i>${esc(LABEL[status] || status)}</span>`;
}
function pbar(t) {
  const n = t.pages || 0;
  const w = (x) => (n ? (x / n) * 100 : 0).toFixed(2) + "%";
  return `<div class="pbar" role="img" aria-label="${t.built} built, ${t.partial} partly built of ${n}"><i class="b" style="width:${w(t.built)}"></i><i class="p" style="width:${w(t.partial)}"></i></div>`;
}

// ---------- header ----------
function header() {
  const live = liveOf(), beta = betaOf();
  const name = CLIENT.name || host(beta) || "Client";
  const clientHref = beta ? "/client?client=" + encodeURIComponent(beta) + (CLIENT.name ? "&name=" + encodeURIComponent(CLIENT.name) : "") : "/clients";
  const left = isDone() ? buildableRows().length : 0;
  const when = isDone() && SCAN.finishedAt
    ? `Scanned ${esc(relTime(SCAN.finishedAt))} · <span class="num">${SCAN.totals && SCAN.totals.urls != null ? SCAN.totals.urls : realRows().length}</span> URLs` : "";
  const btns = [];
  if (SCAN && !isRunning()) btns.push(`<button class="btn2" data-act="rescan">${I.refresh}Rescan</button>`);
  if (left && !isRunning()) btns.push(`<button class="btn2 dark" data-act="buildnext" ${BUILDS.length ? "disabled title=\"A page build is already running for this client\"" : ""}>${I.build}Build next ${Math.min(6, left)} pages</button>`);
  return `<nav class="crumb"><a href="/clients">Clients</a><span>/</span><a href="${esc(clientHref)}">${esc(name)}</a><span>/</span><b>Page scan</b></nav>
  <div class="ph">
    <div class="ic">${I.scan}</div>
    <div class="grow">
      <h1>Page scan</h1>
      <div class="sites">
        <span class="lb">Live</span>${live ? `<a href="${esc(live)}" target="_blank" rel="noopener">${esc(host(live))}</a>` : `<span>not set</span>`}
        <span class="lb">→ Beta</span>${beta ? `<a href="${esc(beta)}" target="_blank" rel="noopener">${esc(host(beta))}</a>` : `<span>no beta site</span>`}
      </div>
    </div>
    <div class="side"><div class="btns">${btns.join("")}</div>${when ? `<small>${when}</small>` : ""}</div>
  </div>`;
}

function buildBanner() {
  if (!BUILDS.length) return "";
  const j = BUILDS[0];
  const n = j.pagesCount || (j.pages && j.pages.length) || (j.payload && j.payload.pages && j.payload.pages.length) || "";
  return `<div class="banner bn-run"><span class="spin"></span>
    <span class="grow"><b>Building${n ? ` ${n}` : ""} page${n === 1 ? "" : "s"}</b>${j.startedAt || j.createdAt ? ` · started ${esc(relTime(j.startedAt || j.createdAt))}` : ""}. The scan shows them once the build is pushed and you rescan.</span>
    <a class="btn2 sm" href="/job?id=${encodeURIComponent(j.id || j.draftId)}">View job</a></div>`;
}

// ---------- states ----------
function neverScanned() {
  const live = liveOf();
  return `<div class="card state">
    <div class="tile t-indigo">${I.scan}</div>
    <h2>This client has not been scanned yet</h2>
    <p>A scan reads every URL in the live site's sitemap, checks which ones the beta site already has, and sorts them into built, partly built and not started. It takes a minute or two.</p>
    <form id="liveform">
      <input class="field" id="liveurl" type="url" required placeholder="https://client-site.com" aria-label="Client's live site" value="${esc(live)}">
      <button class="btn2 dark">${I.play}Run scan</button>
    </form>
    <p style="font-size:12.5px">${live && LIVE_FROM_TED ? "Live site from TED. " : live ? "" : "TED has no live site for this client — type it in. "}${betaOf() ? `Compared with the beta site ${esc(host(betaOf()))}.` : "No beta site in the link — only the live site's pages will be listed."}</p>
  </div>`;
}

function running() {
  const since = SCAN.startedAt ? relTime(SCAN.startedAt) : "";
  return `<div class="card state">
    <div class="tile t-violet"><span class="spin" style="width:22px;height:22px"></span></div>
    <h2>Scanning ${esc(host(liveOf()))}</h2>
    <p>Started ${esc(since)}. This page updates by itself when the scan lands — you can leave and come back.</p>
    <div class="run-bar"><i></i></div>
    <div class="steps">
      <div>${I.pages} Reading the live sitemap</div>
      <div>${I.pages} Reading the beta site's WordPress pages</div>
      <div>${I.check} Claude matches each URL to a beta page</div>
    </div>
  </div>`;
}

function failed() {
  return `<div class="card state">
    <div class="tile t-red">${I.alert}</div>
    <h2>${/^Not started:/.test(SCAN.error || "") ? "The last scan did not start" : "The last scan failed"}</h2>
    <p>${esc(SCAN.startedAt ? relTime(SCAN.startedAt) : "")}${liveOf() ? ` against ${esc(host(liveOf()))}` : ""}. If the live site is wrong or missing, set it and scan again.</p>
    <div class="err">${esc(SCAN.error || "unknown error")}</div>
    <div class="row-btns">
      <button class="btn2" data-act="change">Change live site</button>
      <button class="btn2 dark" data-act="retry">${I.refresh}Retry scan</button>
    </div>
  </div>`;
}

function staleBanner() {
  // Pages pushed to (or removed from) the beta site since this scan: the scan cannot show them yet.
  const drift = SCAN && SCAN.betaDrift;
  if (drift && (drift.added.length || drift.removed.length)) {
    const parts = [];
    if (drift.added.length) parts.push(`${drift.added.length} page${drift.added.length === 1 ? "" : "s"} added (${esc(drift.added.slice(0, 6).join(", "))}${drift.added.length > 6 ? "…" : ""})`);
    if (drift.removed.length) parts.push(`${drift.removed.length} removed`);
    return `<div class="banner bn-amber">${I.clock}<span class="grow"><b>The beta site changed since this scan:</b> ${parts.join(" · ")}. It had ${drift.scanned} page${drift.scanned === 1 ? "" : "s"} then and has ${drift.now} now — rescan to see them here.</span>
    <button class="btn2 sm" data-act="rescan">${I.refresh}Rescan now</button></div>`;
  }
  const d = Math.floor(ageDays());
  if (d < STALE_DAYS) return "";
  return `<div class="banner bn-amber">${I.clock}<span class="grow"><b>This scan is ${d} days old.</b> Pages built since then show as not started — rescan before building.</span>
    <button class="btn2 sm" data-act="rescan">${I.refresh}Rescan now</button></div>`;
}

// ---------- results ----------
function kpis(t) {
  const real = t.realPages != null ? t.realPages : t.pages;
  const blog = t.blog || 0;
  return `<div class="kpis">
    <div class="kpi"><div class="top"><span class="tile t-indigo">${I.pages}</span><span class="lb">Coverage</span></div>
      <div class="v num">${t.incomplete ? "—" : `${t.coveragePct}%`}</div>
      <div class="s">${t.incomplete ? "scan incomplete" : `of <span class="num">${t.total != null ? t.total : t.pages}</span> pages${blog || t.products ? ` (${real}${blog ? ` + ${blog} blog` : ""}${t.products ? ` + ${t.products} products` : ""})` : ""}`}</div>${pbar(t)}</div>
    ${[["built", "Built", "t-green", I.check, "on the beta site"], ["partial", "Partly built", "t-amber", I.half, "beta has some of it"], ["missing", "Not started", "t-grey", I.x, `${buildableRows().length} can be built`]].map(([k, l, c, ic, s]) =>
    `<button class="kpi ${FILTER === k ? "on" : ""}" data-f="${k}"><div class="top"><span class="tile ${c}">${ic}</span><span class="lb">${l}</span></div>
      <div class="v num">${t[k] || 0}</div><div class="s">${s}</div></button>`).join("")}
  </div>`;
}

function infoLine(t) {
  const ex = t.excluded || {};
  const parts = [
    `<b>${t.realPages != null ? t.realPages : t.pages}</b> pages`,
    t.blog ? `<b>${t.blog}</b> blog` : "",
    ex.archives ? `${ex.archives} category / FAQ archives` : "",
    ex.utility ? `${ex.utility} other` : "",
    t.products ? `<b>${t.products}</b> products` : "",
    // Product categories: counted, not listed (older scans counted products here too).
    t.products == null ? (ex.products ? `${ex.products} products` : "") : ex.products > t.products ? `${ex.products - t.products} product categories` : "",
  ].filter(Boolean);
  return `<div class="info">The live sitemap lists ${t.urls != null ? `<b>${t.urls}</b> URLs` : "these URLs"}: ${parts.join(" · ")}. Pages, blog and products count towards coverage (partly built counts as half); archives and fragments are listed but not counted.${t.real ? ` Real pages only: <b>${t.real.coveragePct}%</b>.` : ""}</div>`;
}

function insights(res) {
  if (!(res.notes || []).length) return "";
  return `<div class="card insights"><span class="tile t-amber">${I.bulb}</span><div><h3>Worth acting on</h3><ul>${res.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></div></div>`;
}

function toolbar(t) {
  const tabs = [["all", "All", t.pages], ["missing", "Not started", t.missing], ["partial", "Partly built", t.partial], ["built", "Built", t.built]];
  return `<div class="tabsbar">
    <div class="seg2" role="group" aria-label="Show">${tabs.map(([k, l, n]) => `<button data-f="${k}" class="${FILTER === k ? "on" : ""}">${l}<span class="c">${n || 0}</span></button>`).join("")}</div>
    <label class="sbox">${I.search}<input id="q" type="search" placeholder="Search pages or paths" value="${esc(QUERY)}" autocomplete="off"></label>
  </div>`;
}

function matches(r) {
  if (FILTER !== "all" && r.status !== FILTER) return false;
  if (!QUERY) return true;
  const q = QUERY.toLowerCase();
  return String(r.title || "").toLowerCase().includes(q) || String(r.path || "").toLowerCase().includes(q);
}

// The theme status of the beta page a scan row maps to (status.pages, by slug of its beta path), or null.
function tmPageOf(r) {
  if (!THEME || !THEME.design || !Array.isArray(THEME.pages) || !r.betaPath) return null;
  const slug = String(r.betaPath).replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop() || "home";
  return THEME.pages.find((p) => p.slug === slug) || null;
}
function designBadge(tp) {
  return tp ? `<span class="st ${tp.design === "new" ? "s-built" : "s-partial"}" title="${tp.source === "beta" ? "Only on the beta site — read from it before the redesign" : "The build tool has a copy of this page"}"><i></i>${tp.design === "new" ? "New design" : "Old design"}</span>` : "";
}
function row(r, res) {
  const can = buildable(r);
  const tp = r.status === "built" ? tmPageOf(r) : null;
  const on = can ? SEL.has(r.path) : tp ? RSEL.has(tp.slug) : false;
  const box = can
    ? `<input type="checkbox" data-path="${esc(r.path)}" ${on ? "checked" : ""} aria-label="Select ${esc(r.title || r.path)}">`
    : tp && !activeMigration() ? `<input type="checkbox" data-rslug="${esc(tp.slug)}" ${on ? "checked" : ""} aria-label="Redesign ${esc(r.title || r.path)}" title="Tick to redesign this page in the new theme">`
    : `<input type="checkbox" disabled title="${r.kind === "blog" ? "Blog posts are copied by Migrate blog" : r.kind === "product" ? "Products are copied by Migrate products" : r.status === "missing" ? "The home page is built with the beta site" : "Already on the beta site"}">`;
  const tpAll = tmPageOf(r);
  return `<div class="row ${on ? "sel" : ""}">
    ${box}
    <span class="t"><b title="${esc(r.title)}">${esc(r.title || r.path)}</b>${link(res.liveOrigin, r.path)}${designBadge(tpAll)}</span>
    <span class="to">${r.betaPath ? link(res.betaOrigin, r.betaPath) : "not on the beta site"}</span>
    ${stBadge(r.status)}
    ${r.note ? `<span class="note">${esc(r.note)}</span>` : ""}
  </div>`;
}

function section(name, rows, res, t, extra) {
  const all = OPEN_ALL.has(name);
  const list = all ? rows : rows.slice(0, CAP);
  let last = null;
  const body = list.map((r) => {
    const g = r.group && r.group !== last ? `<div class="sub">${esc(r.group)}</div>` : "";
    last = r.group || last;
    return g + row(r, res);
  }).join("");
  const ct = (t.byCategory || {})[name];
  const mini = ct ? `<span class="mini">${ct.built} built${ct.partial ? ` · ${ct.partial} partly` : ""} · ${ct.missing} not started ${pbar(ct)}</span>` : "";
  return `<section class="card grp ${CLOSED.has(name) ? "closed" : ""}" data-g="${esc(name)}">
    <header data-toggle="${esc(name)}">${I.chev.replace("<svg", '<svg class="chev"')}<h2>${esc(name)}</h2><span class="cnt">${rows.length}</span>${(extra && extra.head) || ""}${mini}</header>
    <div class="body">${(extra && extra.note) || ""}${body}${rows.length > CAP ? `<button class="more" data-more="${esc(name)}">${all ? "Show fewer" : `Show ${rows.length - CAP} more`}</button>` : ""}</div>
  </section>`;
}

function sections(res, t) {
  const real = realRows();
  const cats = [...new Set(real.map((r) => r.category))];
  const html = cats.map((c) => {
    const mine = real.filter((r) => r.category === c && matches(r));
    if (!mine.length) return "";
    // The blog is moved, not rebuilt: its own button copies the posts the beta site lacks.
    const isBlog = real.some((r) => r.category === c && r.kind === "blog");
    if (!isBlog) return section(c, mine, res, t);
    const left = real.filter((r) => r.kind === "blog" && r.source === "post" && r.status !== "built").length;
    return section(c, mine, res, t, {
      head: left ? `<button type="button" class="btn2 sm" data-act="migrate" data-n="${left}">Migrate blog · ${left} post${left === 1 ? "" : "s"}</button>` : `<span class="tag">all posts on the beta site</span>`,
      note: `<p class="blognote">Migrate blog copies every post word for word, with its image, categories, date and SEO. It starts as a dry run; nothing reaches the beta site until you press Push.</p>`,
    });
  }).join("");
  return html || `<div class="card"><p class="empty">No pages match${QUERY ? ` “${esc(QUERY)}”` : ""} in this tab.</p></div>`;
}

// The second source of the beta site's pages: every service the onboarding answers name (typed by the client
// or pre-filled by AI). Each must have its page on the beta site and a link in the menu.
function onboardingSection() {
  const o = SCAN && SCAN.onboarding;
  if (!o || !o.total) return "";
  const left = o.services.filter((s) => s.status !== "built");
  const rows = [...left, ...o.services.filter((s) => s.status === "built")].map((s) => `<div class="row"><span></span>
    <span class="t"><b>${esc(s.name)}</b>${s.betaPath ? link(SCAN.betaUrl ? new URL(SCAN.betaUrl).origin : "", s.betaPath) : `<span class="to">/${esc(s.slug)}/ — not on the beta site yet</span>`}</span>
    <span class="to">onboarding form</span>${stBadge(s.status === "built" ? "Built" : "Not started", s.status === "built" ? "built" : "missing")}</div>`).join("");
  return `<h3 class="src-h">From the onboarding form <span>services named in the answers (typed or pre-filled)</span></h3>
  <section class="card grp" data-g="Onboarding services"><header data-toggle="Onboarding services">${I.chev.replace("<svg", '<svg class="chev"')}<h2>Onboarding services</h2><span class="cnt">${o.total}</span>
    <span class="mini">${o.built} built · ${left.length} not started ${pbar({ built: o.built, partial: 0, pages: o.total })}</span></header>
    <div class="body">${rows}</div></section>`;
}

// The rest of the sitemap: shown, not counted.
function extras(res) {
  const rows = res.rows || [];
  const plain = (title, list, what) => {
    if (!list.length) return "";
    const all = OPEN_ALL.has(title);
    const shown = all ? list : list.slice(0, CAP);
    return `<section class="card grp closed-default" data-g="${esc(title)}">
      <header data-toggle="${esc(title)}">${I.chev.replace("<svg", '<svg class="chev"')}<h2>${esc(title)}</h2><span class="cnt">${list.length}</span><span class="tag">not counted</span><span class="mini">${esc(what)}</span></header>
      <div class="body">${shown.map((r) => `<div class="row"><span></span><span class="t"><b>${esc(r.title || r.path)}</b>${link(r.origin || res.liveOrigin, r.path)}</span><span class="to">${esc(r.note || "")}</span>${stBadge(r.label || "Not counted", "other")}</div>`).join("")}
      ${list.length > CAP ? `<button class="more" data-more="${esc(title)}">${all ? "Show fewer" : `Show ${list.length - CAP} more`}</button>` : ""}</div></section>`;
  };
  const betaOnly = (res.betaOnly || []).map((b) => ({ path: b.path, note: b.note, origin: res.betaOrigin, label: "Beta only" }));
  return plain("Category & FAQ archives", rows.filter((r) => r.kind === "archive"), "WordPress listings, rebuilt by the theme")
    + plain("Other URLs", rows.filter((r) => r.kind === "utility"), "not a page a visitor lands on")
    + plain("Only on the beta site", betaOnly, "pages the live site does not have");
}

function results() {
  const t = SCAN.totals || {}, res = SCAN.result;
  const dim = ageDays() >= STALE_DAYS ? "dim" : "";
  return staleBanner()
    + `<div class="${dim}" style="display:flex;flex-direction:column;gap:18px">${kpis(t)}${infoLine(t)}${insights(res)}</div>`
    + toolbar(t)
    + `<div id="secs" style="display:flex;flex-direction:column;gap:12px"><h3 class="src-h">From the existing site <span>every page of ${esc(res.liveOrigin || "the live site")}</span></h3>${sections(res, t)}${onboardingSection()}${extras(res)}</div>`
    + `<p class="foot">Pages are read from the live site's sitemap and the beta site's own WordPress pages. Claude decides what each URL is and which beta page covers it; the counts are worked out from those rows. Only pages that are not started can be ticked — the build writes them in the beta site's current design from the live pages' content.</p>`;
}

// ---------- theme: pages in the old design, and the migration that moves them ----------
// After a Regenerate only the pages someone picked are in the new design. This says how many are
// still in the old one, offers to migrate them (a person decides: the design may not be liked yet),
// and shows the migration's batches and waves while it runs (lib/theme-migration).
let THEME = null;
const TM_LABEL = { pending: "waiting", running: "building", checked: "built · not shipped yet", shipping: "shipping", shipped: "on the beta site",
  kept_old: "kept the old design", failed: "failed" };
// The migration running now, whatever it does: the new theme for every page, or a phase of what the
// beta is missing. One per site at a time, so one banner.
function activeMigration() {
  const m = THEME && THEME.migration;
  return m && ["running", "paused"].includes(m.status) ? m : null;
}
function migrationBanner(m) {
  const c = m.counts || {};
  const job = m.phase === "blog" || m.phase === "products";
  const done = c.shipped || 0, built = (c.checked || 0) + (c.shipping || 0), todo = (c.pending || 0) + (c.running || 0);
  const bad = m.pages.filter((p) => ["kept_old", "failed"].includes(p.status));
  const paused = m.status === "paused";
  const what = m.phase === "theme" ? "Migrating to the new theme" : `Building: ${esc(m.phaseLabel || m.phase)}`;
  const unit = m.phase === "blog" ? "post" : m.phase === "products" ? "product" : "page";
  const why = paused ? (m.pauseReason === "claude_limit" ? `Paused: Claude's limit${m.resumeAt ? ` · resumes by itself ${esc(relTime(m.resumeAt))}` : ""}`
    : m.pauseReason === "ship_failed" ? "Paused: two ships in a row failed"
    : m.pauseReason === "wrong_site" ? "Paused: the live site does not match the beta site" : "Paused") : "";
  const jobLink = job && m.pages.find((p) => p.status === "running" && p.jobId);
  return `<div class="banner ${paused ? "bn-amber" : "bn-run"} tm">${paused ? "" : '<span class="spin"></span>'}
    <span class="grow"><b>${paused ? why : what}</b> · ${done} of ${m.total} on the beta site${job ? "" : ` · ${built} built, not shipped yet`} · ${todo} to do${m.wavesShipped ? ` · ${m.wavesShipped} wave${m.wavesShipped === 1 ? "" : "s"} shipped` : ""}
      ${m.pauseMessage && paused ? `<br><small>${esc(m.pauseMessage)}</small>` : ""}
      ${bad.length ? `<br><small>${bad.length} ${unit}${bad.length === 1 ? "" : "s"} ${m.phase === "theme" ? "kept the old design" : "not done"}: ${bad.map((p) => `${esc(p.slug)} (${esc(p.reason || TM_LABEL[p.status])})`).join(" · ")}</small>` : ""}
      <span class="tmbar"><i style="width:${m.total ? Math.round(done / m.total * 100) : 0}%"></i><i class="b" style="width:${m.total ? Math.round(built / m.total * 100) : 0}%"></i></span></span>
    ${jobLink ? `<a class="btn2 sm" href="/job?id=${encodeURIComponent(jobLink.jobId)}">Job ↗</a>` : ""}
    ${paused ? `<button class="btn2 sm" data-tm="resume">Resume</button>` : `<button class="btn2 sm" data-tm="pause">Pause</button>`}
    ${bad.length ? `<button class="btn2 sm" data-tm="retry">Retry ${bad.length}</button>` : ""}
    <button class="btn2 sm" data-tm="cancel">Cancel</button></div>`;
}
// Built pages ticked for a redesign (slugs of status.pages): old → new, or a redo of a new-design page.
const RSEL = new Set();
function redesignButton() {
  return RSEL.size ? `<button class="btn2 sm dark" data-tm="redesign" id="rdbtn">Redesign ticked (${RSEL.size})</button>` : "";
}
// Every beta page (status.pages) and its design, so any page can be ticked — also the ones the scan has no row for.
let DFILTER = "all";
function designList() {
  if (!THEME || !THEME.design || activeMigration() || !(THEME.pages || []).length) return "";
  const all = THEME.pages.slice().sort((a, b) => (a.design === b.design ? 0 : a.design === "old" ? -1 : 1) || a.path.localeCompare(b.path));
  const nOld = all.filter((p) => p.design === "old").length;
  const shown = all.filter((p) => DFILTER === "all" || p.design === DFILTER);
  const origin = THEME.betaUrl ? new URL(THEME.betaUrl).origin : "";
  const tabs = [["all", "All", all.length], ["old", "Old design", nOld], ["new", "New design", all.length - nOld]];
  return `<section class="card grp dl" data-g="__design">
    <header data-toggle="__design">${I.chev.replace("<svg", '<svg class="chev"')}<h2>Design of every beta page</h2><span class="cnt">${all.length}</span></header>
    <div class="body">
      <div class="dl-bar"><div class="seg2" role="group" aria-label="Show">${tabs.map(([k, l, n]) => `<button data-df="${k}" class="${DFILTER === k ? "on" : ""}">${l}<span class="c">${n}</span></button>`).join("")}</div>
        <span class="grow"></span>
        <button class="btn2 sm" data-dsel="old">Select all old</button><button class="btn2 sm" data-dsel="clear">Clear</button>
        <span class="rdslot">${redesignButton()}</span></div>
      ${shown.map((p) => `<div class="row ${RSEL.has(p.slug) ? "sel" : ""}">
        <input type="checkbox" data-rslug="${esc(p.slug)}" ${RSEL.has(p.slug) ? "checked" : ""} aria-label="Redesign ${esc(p.title || p.slug)}">
        <span class="t"><b title="${esc(p.title)}">${esc(p.title || p.slug)}</b>${link(origin, p.path)}</span>
        <span class="to">${p.source === "beta" ? "Only on the beta site — read from it first" : "Copy in the build tool"}</span>
        ${designBadge(p)}
      </div>`).join("") || '<p class="empty">No page in this filter.</p>'}
    </div></section>`;
}
function themeBanner() {
  if (!THEME || !THEME.design || activeMigration()) return "";
  const nNew = THEME.inTheme.length, nOld = THEME.oldTheme.length;
  const total = nNew + nOld;
  const m = THEME.migration && THEME.migration.phase === "theme" && THEME.migration.designJobId === THEME.design.jobId ? THEME.migration : null;
  const of = THEME.betaCount != null ? `${nOld} of ${total} beta page${total === 1 ? "" : "s"}` : `${nOld} page${nOld === 1 ? "" : "s"}`;
  const warn = THEME.mismatch
    ? `<br><small>The beta site has ${THEME.betaCount} pages; the build tool has a copy of only ${THEME.historyCount}. The other ${(THEME.pages || []).filter((p) => p.source === "beta").length} are read from the beta site when they are migrated.</small>`
    : THEME.betaError ? `<br><small>Could not read the beta site's page list (${esc(THEME.betaError)}) — counting only the pages the build tool has a copy of.</small>` : "";
  const rd = `<span class="rdslot">${redesignButton()}</span>`;
  if (!nOld) return `<div class="banner bn-green tm"><span class="grow"><b>Every page is in the new theme</b> · ${nNew} page${nNew === 1 ? "" : "s"}${warn}</span>${rd}</div>`;
  if (!nNew) return "";
  const bad = m && m.status === "done" ? m.pages.filter((p) => ["kept_old", "failed"].includes(p.status)) : [];
  return `<div class="banner bn-amber tm"><span class="grow"><b>${of} ${nOld === 1 ? "is" : "are"} still in the old design</b> · ${nNew} in the new design.
      Migrate them all to the new theme, or tick built pages below and redesign just those. They are rebuilt in batches in the background and shipped to the beta site in waves of 10;
      every word stays.${warn}${bad.length ? `<br><small>The last migration kept the old design on: ${bad.map((p) => `${esc(p.slug)} (${esc(p.reason || "")})`).join(" · ")}</small>` : ""}</span>
    ${bad.length ? `<button class="btn2 sm" data-tm="retry">Retry ${bad.length}</button>` : ""}
    ${rd}
    <button class="btn2 sm dark" data-tm="start" data-phase="theme">Migrate all ${nOld}</button></div>`;
}
// What the beta is still missing from the live site, in phases a person starts one at a time.
const PHASE_NOTE = {
  "pages-core": "built from their live page in the site's design, 6 per Claude call, shipped in waves of 10",
  "pages-other": "memberships, offers, locations, proof, legal — the same way",
  blog: "copied as posts, 16 per job (two Claude calls), each chunk pushed when it passes the check",
  products: "read from the live store, a dry run then its push (WooCommerce must be active on the beta)",
};
function phasesCard() {
  const ph = (THEME && THEME.phases) || [];
  if (!ph.some((x) => x.remaining)) return "";
  const busy = activeMigration();
  const last = THEME.migration && THEME.migration.status === "done" && THEME.migration.phase !== "theme" ? THEME.migration : null;
  const bad = last ? last.pages.filter((p) => p.status === "failed") : [];
  return `<div class="card phases"><div class="ph-h"><b>Build what the beta site is missing</b>
      <small>One phase at a time — a person starts each. Every new page is made in the site's current design.</small></div>
    ${ph.map((x, i) => `<div class="ph-row${x.remaining ? "" : " dim"}">
      <span class="ph-n">${i + 1}</span>
      <span class="grow"><b>${esc(x.label)}</b> · ${x.remaining ? `${x.remaining} to build` : "nothing left"}<br><small>${esc(PHASE_NOTE[x.phase] || "")}</small></span>
      ${x.remaining ? `<button class="btn2 sm${busy ? "" : " dark"}" data-tm="start" data-phase="${esc(x.phase)}" data-n="${x.remaining}"${busy ? ` disabled title="${esc((busy.phaseLabel || "A migration") + " is running — one at a time")}"` : ""}>Start</button>` : ""}
    </div>`).join("")}
    ${bad.length ? `<p class="ph-bad">${esc(last.phaseLabel)}: ${bad.length} not done — ${bad.map((p) => `${esc(p.slug)} (${esc(p.reason || "")})`).join(" · ")}
      <button class="btn2 sm" data-tm="retry">Retry ${bad.length}</button></p>` : ""}
  </div>`;
}
async function loadTheme() {
  const beta = betaOf();
  if (!beta) { THEME = null; return; }
  try { THEME = await getJSON("/api/theme?client=" + encodeURIComponent(beta)); } catch { THEME = null; }
}
async function themeAction(act, btn) {
  const m = THEME && THEME.migration;
  const phase = btn.dataset.phase || "theme";
  if (act === "start" && phase === "theme" && !confirm(`Migrate ${THEME.oldTheme.length} pages to the new theme? This uses Claude in the background for a while.`)) return;
  let slugs = null;
  if (act === "redesign") {
    slugs = [...RSEL];
    const picked = (THEME.pages || []).filter((p) => RSEL.has(p.slug));
    const nOld = picked.filter((p) => p.design === "old").length, nRedo = picked.length - nOld, nBeta = picked.filter((p) => p.source === "beta").length;
    if (!confirm(`Redesign ${slugs.length} page${slugs.length === 1 ? "" : "s"} in the new theme?\n\n${nOld} old → new design\n${nRedo} redo (already in the new design)\n${nBeta} read from the beta site first (no copy in the build tool)\n\nThis uses Claude in the background for a while.`)) return;
  }
  if (act === "start" && phase !== "theme") {
    const x = (THEME.phases || []).find((y) => y.phase === phase);
    if (!confirm(`Start "${x ? x.label : phase}": ${btn.dataset.n || ""} to build? It runs in the background and ships to the beta site as it goes.`)) return;
  }
  if (act === "cancel" && !confirm("Cancel? What is already on the beta site stays.")) return;
  btn.disabled = true;
  try {
    if (act === "start") await postJSON("/api/theme/migrate", { client: betaOf(), phase, business: CLIENT.name || "" });
    else if (act === "redesign") { await postJSON("/api/theme/migrate", { client: betaOf(), phase: "theme", business: CLIENT.name || "", slugs }); RSEL.clear(); }
    else await postJSON(`/api/theme/migration/${m.id}/${act}`, {});
    toast(act === "start" || act === "redesign" ? "Started" : `Migration: ${act}`);
  } catch (e) { toast(e.message || "could not " + act, true); }
  await load();
}
document.addEventListener("click", (e) => {
  const df = e.target.closest("[data-df]");
  if (df) { DFILTER = df.dataset.df; render(); return; }
  const ds = e.target.closest("[data-dsel]");
  if (ds) {
    if (ds.dataset.dsel === "clear") RSEL.clear();
    else for (const p of (THEME && THEME.pages) || []) if (p.design === "old") RSEL.add(p.slug);
    render(); return;
  }
  const b = e.target.closest("[data-tm]");
  if (b && !b.disabled) themeAction(b.dataset.tm, b);
});

// ---------- render ----------
function render() {
  // Extras start collapsed until someone opens them.
  let body;
  if (!SCAN) body = neverScanned();
  else if (isRunning()) body = running() + (SCAN.result ? results() : "");
  else if (SCAN.status === "error") body = failed();
  else if (isDone()) body = results();
  else body = `<div class="card"><p class="empty">Scan status: ${esc(SCAN.status)}</p></div>`;
  const y = window.scrollY;
  const active = activeMigration();
  $("wrap").innerHTML = header() + buildBanner() + (active ? migrationBanner(active) : "") + themeBanner() + designList() + phasesCard() + body;
  for (const s of document.querySelectorAll(".grp.closed-default")) if (!OPEN_EXTRA.has(s.dataset.g)) s.classList.add("closed");
  window.scrollTo(0, y);
  selbar();
}
const OPEN_EXTRA = new Set();

function redrawSections() {
  const el = $("secs");
  if (!el || !isDone()) return render();
  el.innerHTML = sections(SCAN.result, SCAN.totals || {}) + extras(SCAN.result);
  for (const s of el.querySelectorAll(".grp.closed-default")) if (!OPEN_EXTRA.has(s.dataset.g)) s.classList.add("closed");
  for (const b of document.querySelectorAll("[data-f]")) b.classList.toggle("on", b.dataset.f === FILTER);
  selbar();
}

function selbar() {
  const bar = $("selbar");
  if (!SEL.size || !isDone()) { bar.hidden = true; return; }
  const over = SEL.size > MAX_BUILD;
  bar.hidden = false;
  bar.innerHTML = `<span><b class="num">${SEL.size}</b> page${SEL.size === 1 ? "" : "s"} selected${over ? ` · max ${MAX_BUILD} per run` : ""}</span>
    <button class="lnk" data-act="clear">Clear</button>
    <button class="btn2 sm" data-act="buildsel" ${over || BUILDS.length ? "disabled" : ""}>${I.build}Build ${SEL.size} page${SEL.size === 1 ? "" : "s"}</button>`;
}

// ---------- dialogs ----------
function openDlg(html) { $("dlg").innerHTML = html; $("ov").hidden = false; const f = $("dlg").querySelector("input,button.dark"); if (f) f.focus(); }
function closeDlg() { $("ov").hidden = true; $("dlg").innerHTML = ""; }

function scanDialog() {
  openDlg(`<header><span class="tile t-indigo">${I.scan}</span><div><h3>Run page scan</h3><p>${esc(CLIENT.name || host(betaOf()))}</p></div></header>
    <form id="scanform"><div class="in">
      <label>Live site <small>${LIVE_FROM_TED ? "From TED. " : ""}The client's current site — the source of the pages.</small>
        <input class="field" id="dlglive" type="url" required placeholder="https://client-site.com" value="${esc(liveOf())}"></label>
      <label>Beta site <small>Compared against the live site.</small>
        <input class="field" type="url" value="${esc(betaOf())}" disabled></label>
      <div class="box"><h4>What it checks</h4><ul>
        <li>Every URL in the live site's sitemap</li>
        <li>Which of them the beta site already has</li>
        <li>Built, partly built or not started — decided by Claude</li></ul></div>
    </div>
    <footer><span class="note">${I.clock.replace("<svg", '<svg style="width:14px;height:14px;vertical-align:-2px"')} Takes a minute or two</span>
      <button type="button" class="btn2" data-act="close">Cancel</button><button class="btn2 dark">${I.play}Start scan</button></footer></form>`);
}

function buildDialog(paths) {
  const res = SCAN.result;
  const rows = buildableRows().filter((r) => paths.includes(r.path));
  const mins = Math.max(3, Math.round(rows.length * 2.5));
  openDlg(`<header><span class="tile t-indigo">${I.build}</span><div><h3>Build ${rows.length} page${rows.length === 1 ? "" : "s"}?</h3><p>On ${esc(host(betaOf()))}</p></div></header>
    <div class="in">
      <div class="box plist"><h4>Pages</h4><ol>${rows.map((r) => `<li>${esc(r.title || r.path)} <span style="color:#a1a1aa;font-family:var(--mono);font-size:12px">${esc(r.path)}</span></li>`).join("")}</ol></div>
      <div class="box"><h4>What will run</h4><ul>
        <li>Claude reads each live page's content from ${esc(host(res.liveOrigin))}</li>
        <li>Writes the page in the beta site's current design</li>
        <li>You get a preview first; nothing is pushed without approval</li></ul></div>
    </div>
    <footer><span class="note">About ${mins} min · limit ${MAX_BUILD} pages per run</span>
      <button type="button" class="btn2" data-act="close">Cancel</button>
      <button type="button" class="btn2 dark" data-act="confirmbuild" data-paths="${esc(JSON.stringify(rows.map((r) => r.path)))}">${I.build}Start build</button></footer>`);
}

// ---------- actions ----------
async function startScan(live) {
  if (!live) return;
  CLIENT.live = live;
  try {
    await postJSON("/api/coverage/scan", { liveUrl: live, betaUrl: CLIENT.beta, repo: CLIENT.repo, business: CLIENT.name });
    toast("Scan started");
  } catch (e) {
    if (e.status !== 409) { toast(e.message || "could not start the scan", true); return; }
    toast("A scan is already running");
  }
  SEL.clear();
  await load();
}

async function startBuild(paths, btn) {
  if (btn) { btn.disabled = true; btn.textContent = "Starting…"; }
  try {
    const body = { client: betaOf(), business: CLIENT.name };
    if (paths) { body.paths = paths; body.count = paths.length; }
    const r = await postJSON("/api/build-pages/next", body);
    location.href = r.jobUrl;
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = "Start build"; }
    toast(e.message || "could not start", true);
  }
}

document.addEventListener("click", async (e) => {
  const t = e.target;
  if (t === $("ov")) return closeDlg();
  const tog = t.closest("[data-toggle]");
  if (tog && !t.closest("button")) {
    const g = tog.dataset.toggle, sec = tog.parentElement;
    const nowClosed = !sec.classList.contains("closed");
    sec.classList.toggle("closed", nowClosed);
    if (sec.classList.contains("closed-default")) { if (nowClosed) OPEN_EXTRA.delete(g); else OPEN_EXTRA.add(g); }
    else if (nowClosed) CLOSED.add(g); else CLOSED.delete(g);
    return;
  }
  const more = t.closest("[data-more]");
  if (more) { const g = more.dataset.more; if (OPEN_ALL.has(g)) OPEN_ALL.delete(g); else OPEN_ALL.add(g); return redrawSections(); }
  const f = t.closest("[data-f]");
  if (f) { FILTER = FILTER === f.dataset.f && f.classList.contains("kpi") ? "all" : f.dataset.f; return render(); }
  const a = t.closest("[data-act]");
  if (!a || a.disabled) return;
  const act = a.dataset.act;
  if (act === "close") return closeDlg();
  if (act === "rescan" || act === "change") return scanDialog();
  if (act === "retry") return startScan(liveOf());
  if (act === "clear") { SEL.clear(); return redrawSections(); }
  if (act === "buildsel") return buildDialog([...SEL]);
  if (act === "buildnext") {
    // The server's own pick: the next missing pages in build order.
    const ORDER = ["Treatments", "Offers & memberships", "Proof & trust", "Locations", "Service hubs", "Forms & booking", "Pre / post care", "Core", "Legal", "Other", "Blog"];
    const rank = (r) => { const i = ORDER.indexOf(r.category); return i < 0 ? 99 : i; };
    const next = buildableRows().slice().sort((x, y) => rank(x) - rank(y)).slice(0, 6).map((r) => r.path);
    return buildDialog(next);
  }
  if (act === "confirmbuild") return startBuild(JSON.parse(a.dataset.paths || "[]"), a);
  if (act === "migrate") {
    a.disabled = true; a.textContent = "Starting dry run…";
    try {
      const r = await postJSON("/api/blog-migrate", { client: betaOf(), business: CLIENT.name, dryRun: true });
      location.href = r.jobUrl;
    } catch (err) { a.disabled = false; a.textContent = `Migrate blog · ${a.dataset.n} posts`; toast(err.message || "could not start", true); }
  }
});

document.addEventListener("change", (e) => {
  const rb = e.target.closest("input[type=checkbox][data-rslug]");
  if (rb) {
    if (rb.checked) RSEL.add(rb.dataset.rslug); else RSEL.delete(rb.dataset.rslug);
    rb.closest(".row").classList.toggle("sel", rb.checked);
    for (const x of document.querySelectorAll(`input[data-rslug="${CSS.escape(rb.dataset.rslug)}"]`)) { x.checked = rb.checked; x.closest(".row").classList.toggle("sel", rb.checked); }
    for (const slot of document.querySelectorAll(".rdslot")) slot.innerHTML = redesignButton();
    return;
  }
  const cb = e.target.closest("input[type=checkbox][data-path]");
  if (!cb) return;
  if (cb.checked) SEL.add(cb.dataset.path); else SEL.delete(cb.dataset.path);
  cb.closest(".row").classList.toggle("sel", cb.checked);
  selbar();
});

document.addEventListener("input", (e) => {
  if (e.target.id !== "q") return;
  QUERY = e.target.value.trim();
  redrawSections();
});

document.addEventListener("submit", (e) => {
  if (e.target.id === "liveform") { e.preventDefault(); startScan($("liveurl").value.trim()); }
  if (e.target.id === "scanform") { e.preventDefault(); const v = $("dlglive").value.trim(); closeDlg(); startScan(v); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("ov").hidden) closeDlg(); });

// ---------- data ----------
async function loadBuilds() {
  const beta = betaOf();
  if (!beta) { BUILDS = []; return; }
  try {
    const r = await getJSON("/api/jobs?status=running&per=20&client=" + encodeURIComponent(beta));
    const list = r.jobs || r.runs || r.items || [];
    BUILDS = list.filter((j) => j.type === "build-pages" && ["running", "queued"].includes(j.status));
  } catch { BUILDS = []; }
}

async function load() {
  clearTimeout(POLL);
  try {
    SCAN = await getJSON("/api/coverage/latest?client=" + encodeURIComponent(CLIENT.beta || CLIENT.live));
  } catch (e) {
    if (e.status === 404) SCAN = null;
    else { $("wrap").innerHTML = header() + `<div class="card"><p class="empty">Could not read the scan: ${esc(e.message)}</p></div>`; return; }
  }
  await Promise.all([loadBuilds(), loadTheme()]);
  // Drop ticks that are no longer buildable (a rescan landed).
  const ok = new Set(isDone() ? buildableRows().map((r) => r.path) : []);
  for (const p of [...SEL]) if (!ok.has(p)) SEL.delete(p);
  const known = new Set(((THEME && THEME.pages) || []).map((p) => p.slug));
  for (const sl of [...RSEL]) if (!known.has(sl)) RSEL.delete(sl);
  render();
  const migrating = THEME && THEME.migration && ["running", "paused"].includes(THEME.migration.status);
  if (isRunning()) POLL = setTimeout(load, 4000);
  else if (BUILDS.length || migrating) POLL = setTimeout(load, 15000);
}

ensureAuth().then((ok) => {
  if (!ok) { $("wrap").innerHTML = '<p class="empty">Unauthorized — reload and enter the admin password.</p>'; return; }
  if (!CLIENT.beta && !CLIENT.live && !CLIENT.ted && !CLIENT.name) { $("wrap").innerHTML = '<p class="empty">No client given. <a href="/clients">← all clients</a></p>'; return; }
  // No live site in the link: TED's record of the client says which site it is (before a past
  // scan's, which may have been run against the wrong site).
  const fromTed = !CLIENT.live && CLIENT.ted
    ? getJSON("/api/coverage/live-site?ted=" + encodeURIComponent(CLIENT.ted)).then((r) => { if (r && r.liveUrl) { CLIENT.live = r.liveUrl; LIVE_FROM_TED = true; } }).catch(() => {})
    : Promise.resolve();
  fromTed.then(load);
});
