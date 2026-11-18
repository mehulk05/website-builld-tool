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
const OSEL = new Set();         // ticked onboarding services (slugs) — built as new pages from the answers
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

// The live site refused the scan: say so, say what fixes it, and keep a way to move the blog.
function accessBanner(res) {
  const a = res && res.access;
  if (!a || !a.blocked) return "";
  const where = (a.urls || []).slice(0, 3).map((u) => `<code>${esc(u.replace(/^https?:\/\/[^/]+/, "") || "/")}</code>`).join(", ");
  return `<div class="card insights" data-access="${esc(a.reason || "error")}" style="border-color:#E8B4A0"><span class="tile t-amber">${I.bulb}</span><div>
    <h3>${esc(a.title || "Live site could not be read")}</h3>
    <p>${esc(a.why || "")}${where ? ` Blocked: ${where}.` : ""} This is not the same as a site with no pages or posts.</p>
    <p><span style="font-weight:600">To fix:</span> ${esc(a.fix || "")}</p>
    ${a.carriedPosts ? `<p>${a.carriedPosts} blog post${a.carriedPosts === 1 ? " is" : "s are"} still listed from an earlier scan, so you can migrate them once the site lets us read them.</p>` : ""}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
      <button class="btn2 sm" data-act="rescan">${I.refresh}Rescan</button>
      <button class="btn2 sm" data-act="importxml">Upload WordPress export (.xml)</button>
    </div></div></div>`;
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
    <span class="to">${r.betaPath ? link(res.betaOrigin, r.betaPath) : r.placeholder ? `${link(res.betaOrigin, r.placeholderPath)} <small>empty page</small>` : "not on the beta site"}</span>
    ${r.placeholder ? `<span class="st s-empty" title="The beta page has no content of its own. Tick it to build it from the live page."><i></i>Page is empty</span>` : stBadge(r.status)}
    ${r.note ? `<span class="note">${esc(r.note)}</span>` : ""}
    ${r.kind === "blog" && r.source !== "post" ? `<span class="rowact">${blogPageBtn()}<small>Builds only this listing page from the posts already on the beta site. Dry run first.</small></span>` : ""}
  </div>`;
}
// "Build blog page": only the listing page, from the posts the beta already has (/api/blog-page, dry run first).
const blogPageBtn = () => `<button type="button" class="btn2 sm" data-act="blogpage">Build blog page</button>`;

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
    // No blog index row to put the button on, but posts on the beta: the button goes in the header.
    const pageBtn = !real.some((r) => r.kind === "blog" && r.source !== "post") && real.some((r) => r.kind === "blog" && r.source === "post" && r.status === "built") ? blogPageBtn() : "";
    return section(c, mine, res, t, {
      head: pageBtn + (left ? `<button type="button" class="btn2 sm" data-act="migrate" data-n="${left}">Migrate blog · ${left} post${left === 1 ? "" : "s"}</button>` : `<span class="tag">all posts on the beta site</span>`)
        + (res && res.access && res.access.blocked ? ` <button type="button" class="btn2 sm" data-act="importxml">Upload WordPress export (.xml)</button>` : ""),
      note: `<p class="blognote">Migrate blog copies every post word for word, with its image, categories, date and SEO. It starts as a dry run; nothing reaches the beta site until you press Push.</p>`,
    });
  }).join("");
  // Blocked and no post known: the Blog section stays, saying why it is empty and how to move the posts anyway.
  const blockedBlog = res && res.access && res.access.blocked && !real.some((r) => r.kind === "blog")
    ? `<div class="card" data-blog-blocked><h3 style="font-weight:600">Blog</h3><p class="empty">The live site's blog posts could not be read (${esc(res.access.title || "the site blocked our server")}). Rescan once the site owner allows us, or upload the site's WordPress export to migrate its posts.</p>
      <div style="display:flex;gap:8px"><button class="btn2 sm" data-act="rescan">${I.refresh}Rescan</button><button class="btn2 sm" data-act="importxml">Upload WordPress export (.xml)</button></div></div>` : "";
  return (html + blockedBlog) || `<div class="card"><p class="empty">No pages match${QUERY ? ` “${esc(QUERY)}”` : ""} in this tab.</p></div>`;
}

// The second source of the beta site's pages: every service the onboarding answers name (typed by the client
// or pre-filled by AI). Each must have its page on the beta site and a link in the menu.
function onboardingSection() {
  const o = SCAN && SCAN.onboarding;
  if (!o || !o.total) return "";
  const left = o.services.filter((s) => s.status !== "built");
  // A not-started service can be ticked and built like a missing live page (as a NEW page from the onboarding
  // answers, in the service template). Magnolia, 13 Nov 2026: 2 of its 8 services had no way to be built.
  const rows = [...left, ...o.services.filter((s) => s.status === "built")].map((s) => `<div class="row ${OSEL.has(s.slug) ? "sel" : ""}">${s.status === "built"
      ? `<input type="checkbox" disabled title="Already on the beta site">`
      : `<input type="checkbox" data-oslug="${esc(s.slug)}" ${OSEL.has(s.slug) ? "checked" : ""} aria-label="Build ${esc(s.name)}">`}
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
    <button class="btn2 sm" data-tm="cancel">Cancel</button>
    ${tmActivity(m, unit)}</div>`;
}
// What each page of the running migration is doing now. A migration is not a job (its batches call Claude
// straight from the queue), so this list is its activity view: every page's status, tries, why it waits or
// failed, its ship wave's job, and when it last moved. The page polls every 15 s while a migration runs.
let TM_SHOW = true;
const TM_PILL = {
  pending: ["waiting", "Waiting"], running: ["busy", "Building"], checked: ["built", "Built · waiting to ship"],
  shipping: ["ship", "Shipping"], shipped: ["done", "On the beta site"], kept_old: ["bad", "Kept the old design"],
  failed: ["bad", "Failed"], skipped: ["waiting", "Skipped"],
};
function tmActivity(m, unit) {
  const pages = m.pages || [];
  if (!pages.length) return "";
  const busy = pages.filter((p) => p.status === "running");
  const head = `<div class="tma-h">
      <span class="grow">${busy.length ? `<b>Now:</b> ${m.phase === "blog" || m.phase === "products" ? "copying" : "building"} ${busy.map((p) => esc(p.slug)).join(", ")}`
        : m.status === "paused" ? "<b>Now:</b> nothing — paused" : "<b>Now:</b> between batches"}
        <small>${m.startedBy ? ` · started by ${esc(m.startedBy)}` : ""}${m.createdAt ? ` ${esc(relTime(m.createdAt))}` : ""} · refreshes every 15 s</small></span>
      <button class="lnk" data-tmshow>${TM_SHOW ? "Hide" : "Show"} ${pages.length} ${unit}${pages.length === 1 ? "" : "s"}</button></div>`;
  if (!TM_SHOW) return `<div class="tma">${head}</div>`;
  const beta = betaOf() ? betaOf().replace(/\/+$/, "") : "";
  const rows = pages.map((p) => {
    const [cls, label] = TM_PILL[p.status] || ["waiting", p.status];
    const meta = [
      p.attempts > 1 ? `try ${p.attempts}` : "",
      p.wave != null && p.shipJobId ? `<a href="/job?id=${encodeURIComponent(p.shipJobId)}">wave ${p.wave} ↗</a>` : p.wave != null ? `wave ${p.wave}` : "",
      p.jobId ? `<a href="/job?id=${encodeURIComponent(p.jobId)}">job ↗</a>` : "",
      p.status === "shipped" && beta && m.phase !== "products" ? `<a href="${esc(beta)}/${p.slug === "home" ? "" : esc(p.slug) + "/"}" target="_blank" rel="noopener">view ↗</a>` : "",
      p.updatedAt ? esc(relTime(p.updatedAt)) : "",
    ].filter(Boolean).join(" · ");
    return `<div class="tma-r">
      <span class="tma-p ${cls}">${cls === "busy" ? '<span class="spin"></span>' : "<i></i>"}${label}</span>
      <span class="tma-t"><b>${esc(p.slug)}</b>${p.plan ? planLine(p) : ""}${p.reason ? `<small class="tma-why">${esc(p.reason)}</small>` : ""}</span>
      <span class="tma-m">${meta}</span></div>`;
  }).join("");
  return `<div class="tma">${head}<div class="tma-list">${rows}</div></div>`;
}
document.addEventListener("click", (e) => {
  if (!e.target.closest("[data-tmshow]")) return;
  TM_SHOW = !TM_SHOW;
  render();
});
// Built pages ticked for a redesign (slugs of status.pages): old → new, or a redo of a new-design page.
const RSEL = new Set();
// The page-type groups the design list is shown in: the scan's categories (lib/coverage/scan CATEGORIES order),
// "Core" and "Other" named as pages. A beta page with no scan row is placed by its slug.
const GROUP_ORDER = ["Core pages", "Service hubs", "Treatments", "Offers & memberships", "Proof & trust", "Locations",
  "Forms & booking", "Pre / post care", "Legal", "Other pages"];
const GROUP_NAME = { Core: "Core pages", Other: "Other pages", Services: "Service hubs" };
function groupOf(p) {
  const rows = (SCAN && SCAN.result && SCAN.result.rows) || [];
  const r = rows.find((x) => x.betaPath && x.kind === "page" && tmPageOf(x) === p);
  if (r && r.category) return GROUP_NAME[r.category] || r.category;
  if (/^(home|about|about-us|contact|contact-us|services)$/.test(p.slug)) return "Core pages";
  if (/review|testimonial|gallery|before-after|results/i.test(p.slug)) return "Proof & trust";
  if (/privacy|terms|policy|disclaimer|accessibility/i.test(p.slug)) return "Legal";
  if (/location|near|office/i.test(p.slug)) return "Locations";
  if (/member|plan|club|subscription/i.test(p.slug)) return "Offers & memberships";
  return "Other pages";
}
function groupRank(g) { const i = GROUP_ORDER.indexOf(g); return i < 0 ? GROUP_ORDER.length - 1.5 : i; }
// Every beta page (status.pages) grouped by type, with its design, so any page can be ticked — also the ones the scan has no row for.
let DFILTER = "all";
function designList() {
  if (!THEME || !THEME.design || activeMigration() || !(THEME.pages || []).length) return "";
  const all = THEME.pages;
  const nOld = all.filter((p) => p.design === "old").length;
  const nEmpty = all.filter((p) => p.empty).length;
  const tabs = [["all", "All", all.length], ["old", "Old", nOld], ["new", "New", all.length - nOld - nEmpty],
    ...(nEmpty ? [["empty", "Empty", nEmpty]] : [])];
  const by = new Map();
  for (const p of all) { const g = groupOf(p); if (!by.has(g)) by.set(g, []); by.get(g).push(p); }
  const names = [...by.keys()].sort((a, b) => groupRank(a) - groupRank(b) || a.localeCompare(b));
  const cards = names.map((g) => {
    const mine = by.get(g), shown = mine.filter((p) => DFILTER === "all" || p.design === DFILTER);
    if (!shown.length) return "";
    const o = mine.filter((p) => p.design === "old").length, e = mine.filter((p) => p.empty).length, n = shown.filter((p) => RSEL.has(p.slug)).length;
    const st = n && n === shown.length ? "on" : n ? "part" : "";
    return `<section class="card dg" data-dg="${esc(g)}">
      <header><button type="button" class="box ${st}" data-dgrp="${esc(g)}" aria-label="Tick all ${esc(g)}">${st === "on" ? "✓" : st === "part" ? "–" : ""}</button>
        <h2>${esc(g)}</h2><span class="cnt">${mine.length}</span><span class="grow"></span>
        ${o ? `<span class="dbadge d-old"><i></i>${o} old</span>` : ""}${mine.length - o - e ? `<span class="dbadge d-new"><i></i>${mine.length - o - e} new</span>` : ""}${e ? `<span class="dbadge d-old"><i></i>${e} empty</span>` : ""}</header>
      ${shown.map((p) => `<label class="drow ${RSEL.has(p.slug) ? "sel" : ""}">
        ${p.empty ? `<input type="checkbox" disabled title="Empty placeholder: restyling would keep it empty. Build it from the live site (tick it in the page list above, then build).">` : `<input type="checkbox" data-rslug="${esc(p.slug)}" ${RSEL.has(p.slug) ? "checked" : ""} aria-label="Redesign ${esc(p.title || p.slug)}">`}
        <span class="t"><b title="${esc(p.title)}">${esc(p.title || p.slug)}</b><span class="mono">${esc(p.path)}</span></span>
        <span class="src ${p.source === "beta" ? "beta" : ""}" title="${p.source === "beta" ? "No copy in the build tool — read from the beta site before the redesign" : "The build tool has a copy of this page"}">${p.source === "beta" ? "Read from beta site" : "Build tool copy"}</span>
        ${p.empty ? `<span class="built is-empty" title="Page is empty: the beta page has no content of its own. Build it from the live site.">● Empty</span>` : `<span class="built">● Built</span>`}
        ${p.empty ? `<span class="dbadge d-old" title="Build it from the live site: tick it in the page list below, then build"><i></i>Not built</span>` : `<span class="dbadge ${p.design === "new" ? "d-new" : "d-old"}"><i></i>${p.design === "new" ? "New design" : "Old design"}</span>`}
      </label>`).join("")}</section>`;
  }).join("");
  return `<div class="dl" id="dl">
    <div class="dl-bar"><div class="seg2" role="group" aria-label="Show">${tabs.map(([k, l, c]) => `<button data-df="${k}" class="${DFILTER === k ? "on" : ""}">${l}<span class="c">${c}</span></button>`).join("")}</div>
      <span class="meta">Design of every beta page, by type</span></div>
    ${cards || '<div class="card"><p class="empty">No page in this filter.</p></div>'}</div>`;
}
// The dark bar at the foot of the viewport while pages are ticked for a redesign.
function rdbar() {
  const bar = $("rdbar");
  if (!bar) return;
  if (!RSEL.size || !THEME || activeMigration()) { bar.hidden = true; return; }
  const picked = (THEME.pages || []).filter((p) => RSEL.has(p.slug));
  const nOld = picked.filter((p) => p.design === "old").length;
  bar.hidden = false;
  bar.classList.toggle("up", !$("selbar").hidden);
  bar.innerHTML = `<span><b class="num">${RSEL.size}</b> ticked <span class="sub2">· ${nOld} old → new · ${picked.length - nOld} redo</span></span>
    <button class="lnk" data-dsel="clear">Clear</button>
    <button class="btn2 sm" data-tm="redesign" id="rdbtn">Redesign ${RSEL.size} in the new design</button>`;
}
function themeBanner() {
  if (!THEME || !THEME.design) return "";
  const act = activeMigration();
  const run = act && act.phase === "theme" ? act : null;
  if (act && !run) return "";
  const nNew = THEME.inTheme.length, nOld = THEME.oldTheme.length;
  const total = nNew + nOld;
  if (!total) return "";
  const m = THEME.migration && THEME.migration.phase === "theme" && THEME.migration.designJobId === THEME.design.jobId ? THEME.migration : null;

  const c = (run && run.counts) || {};
  const nRun = run ? Math.min(nOld, (c.pending || 0) + (c.running || 0) + (c.checked || 0) + (c.shipping || 0)) : 0;
  const nBeta = (THEME.pages || []).filter((p) => p.source === "beta").length;
  const info = THEME.mismatch
    ? `<p class="ro-info">ⓘ ${nBeta} of these pages were never built in the build tool (it has a copy of ${THEME.historyCount} of the beta site's ${THEME.betaCount}) — they are read from the beta site when you migrate them.</p>`
    : THEME.betaError ? `<p class="ro-info">ⓘ Could not read the beta site's page list (${esc(THEME.betaError)}) — counting only the pages the build tool has a copy of.</p>` : "";
  const bad = !run && m && m.status === "done" ? m.pages.filter((p) => ["kept_old", "failed"].includes(p.status)) : [];
  const title = !nOld ? `Every page is in the new design · ${nNew} page${nNew === 1 ? "" : "s"}`
    : run ? `Migrating ${nRun} page${nRun === 1 ? "" : "s"} to the new design`
    : THEME.betaCount != null ? `${nOld} of ${total} beta page${total === 1 ? "" : "s"} ${nOld === 1 ? "is" : "are"} still in the old design`
    : `${nOld} page${nOld === 1 ? " is" : "s are"} still in the old design`;
  const seg = (n, cls) => n ? `<i class="${cls}" style="flex:${n}"></i>` : "";
  return `<section class="card ro">
    <div class="ro-main"><b class="ro-t">${title}</b>
      <div class="ro-bar">${seg(nNew, "n")}${seg(nRun, "r")}${seg(nOld - nRun, "o")}</div>
      <div class="ro-leg"><span><i class="n"></i>New design <b class="num">${nNew}</b></span>${nRun ? `<span><i class="r"></i>Migrating now <b class="num">${nRun}</b></span>` : ""}<span><i class="o"></i>Old design <b class="num">${nOld - nRun}</b></span></div>
      ${nOld && !run ? `<span class="meta">Tick pages below, or migrate every old page. Pages are rebuilt in the background and shipped in waves of 10; every word stays.</span>` : ""}
      ${info}
      ${m && m.pages.some((p) => p.plan) ? `<span class="rv-plans">Last run: ${m.pages.filter((p) => p.plan).map((p) => `<span><b>${esc(p.slug)}</b> ${planLine(p)}</span>`).join("")}</span>` : ""}
      ${bad.length ? `<p class="ro-bad">The last migration kept the old design on: ${bad.map((p) => `${esc(p.slug)} (${esc(p.reason || "")})`).join(" · ")}</p>` : ""}</div>
    <div class="ro-act">${bad.length ? `<button class="btn2 sm" data-tm="retry">Retry ${bad.length}</button>` : ""}
      ${nOld && !run ? `<button class="btn2 sm" data-tm="start" data-phase="theme">Migrate all ${nOld} old</button>` : ""}</div></section>`;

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
  // Both open the review dialog (design references + the per-page plan) instead of a confirm.
  if (act === "start" && phase === "theme") return openReview(THEME.oldTheme.slice(), "Migrate all");
  if (act === "redesign") return openReview([...RSEL], "Redesign");
  if (act === "start" && phase !== "theme") {
    const x = (THEME.phases || []).find((y) => y.phase === phase);
    if (!confirm(`Start "${x ? x.label : phase}": ${btn.dataset.n || ""} to build? It runs in the background and ships to the beta site as it goes.`)) return;
  }
  if (act === "cancel" && !confirm("Cancel? What is already on the beta site stays.")) return;
  btn.disabled = true;
  try {
    if (act === "start") await postJSON("/api/theme/migrate", { client: betaOf(), phase, business: CLIENT.name || "" });
    else await postJSON(`/api/theme/migration/${m.id}/${act}`, {});
    toast(act === "start" ? "Started" : `Migration: ${act}`);
  } catch (e) { toast(e.message || "could not " + act, true); }
  await load();
}
document.addEventListener("click", (e) => {
  const df = e.target.closest("[data-df]");
  if (df) { DFILTER = df.dataset.df; render(); return; }
  const dg = e.target.closest("[data-dgrp]");
  if (dg) {
    const list = ((THEME && THEME.pages) || []).filter((p) => !p.empty && groupOf(p) === dg.dataset.dgrp && (DFILTER === "all" || p.design === DFILTER));
    const on = !list.every((p) => RSEL.has(p.slug));
    for (const p of list) if (on) RSEL.add(p.slug); else RSEL.delete(p.slug);
    render(); return;
  }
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
  // A blocked live site goes first: everything below it is read from an incomplete scan.
  const access = SCAN && SCAN.result ? accessBanner(SCAN.result) : "";
  $("wrap").innerHTML = header() + access + buildBanner() + (active ? migrationBanner(active) : "") + themeBanner() + designList() + phasesCard() + body;
  for (const s of document.querySelectorAll(".grp.closed-default")) if (!OPEN_EXTRA.has(s.dataset.g)) s.classList.add("closed");
  window.scrollTo(0, y);
  selbar();
  rdbar();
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
  const n = SEL.size + OSEL.size;
  if (!n || !isDone()) { bar.hidden = true; return; }
  const over = n > MAX_BUILD;
  bar.hidden = false;
  bar.innerHTML = `<span><b class="num">${n}</b> page${n === 1 ? "" : "s"} selected${OSEL.size ? ` <span class="sub2">· ${OSEL.size} from the onboarding form</span>` : ""}${over ? ` · max ${MAX_BUILD} per run` : ""}</span>
    <button class="lnk" data-act="clear">Clear</button>
    <button class="btn2 sm" data-act="buildsel" ${over || BUILDS.length ? "disabled" : ""}>${I.build}Build ${n} page${n === 1 ? "" : "s"}</button>`;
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

// The client's service template: the base page its last migration followed (e.g. Magnolia's /services/), else none.
function serviceTemplateGuess() {
  const ref = THEME && THEME.migration && THEME.migration.reference;
  const u = ref && Array.isArray(ref.urls) && ref.urls[0] && (typeof ref.urls[0] === "string" ? ref.urls[0] : ref.urls[0].url);
  return u ? String(u).replace(/^https?:\/\/[^/]+/i, "") || "/" : "";
}

function buildDialog(paths, oslugs = []) {
  const res = SCAN.result;
  const rows = buildableRows().filter((r) => paths.includes(r.path));
  const svc = ((SCAN.onboarding && SCAN.onboarding.services) || []).filter((s) => oslugs.includes(s.slug) && s.status !== "built");
  const n = rows.length + svc.length;
  const mins = Math.max(3, Math.round(n * 2.5));
  const tpl = serviceTemplateGuess();
  openDlg(`<header><span class="tile t-indigo">${I.build}</span><div><h3>Build ${n} page${n === 1 ? "" : "s"}?</h3><p>On ${esc(host(betaOf()))}</p></div></header>
    <div class="in">
      <div class="box plist"><h4>Pages</h4><ol>${rows.map((r) => `<li>${esc(r.title || r.path)} <span style="color:#a1a1aa;font-family:var(--mono);font-size:12px">${esc(r.path)}</span></li>`).join("")}${svc.map((s) => `<li>${esc(s.name)} <span style="color:#a1a1aa;font-family:var(--mono);font-size:12px">/${esc(s.slug)}/ · from the onboarding form</span></li>`).join("")}</ol></div>
      <label>Service template <small>The base page every service page copies its design from (all its sections, banner photo, motion). Empty = the beta site's general design.</small>
        <input class="field" id="dlgtpl" type="text" placeholder="/services/" value="${esc(tpl)}"></label>
      <div class="box"><h4>What will run</h4><ul>
        ${rows.length ? `<li>Claude reads each live page's content from ${esc(host(res.liveOrigin))}</li>` : ""}
        ${svc.length ? `<li>A page for each onboarding service, written from the onboarding answers (no invented facts)</li>` : ""}
        <li>Written in the service template's design when one is set, else the beta site's current design; checked against the template</li>
        <li>You get a preview first; nothing is pushed without approval</li></ul></div>
    </div>
    <footer><span class="note">About ${mins} min · limit ${MAX_BUILD} pages per run</span>
      <button type="button" class="btn2" data-act="close">Cancel</button>
      <button type="button" class="btn2 dark" data-act="confirmbuild" data-paths="${esc(JSON.stringify(rows.map((r) => r.path)))}" data-oslugs="${esc(JSON.stringify(svc.map((s) => s.slug)))}">${I.build}Start build</button></footer>`);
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

async function startBuild(paths, btn, oslugs = [], template = "") {
  if (btn) { btn.disabled = true; btn.textContent = "Starting…"; }
  try {
    const body = { client: betaOf(), business: CLIENT.name };
    if (paths && paths.length) { body.paths = paths; body.count = paths.length; }
    if (oslugs.length) body.onboarding = oslugs;
    if (template) body.template = { url: template };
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
  if (act === "clear") { SEL.clear(); OSEL.clear(); return render(); }
  if (act === "buildsel") return buildDialog([...SEL], [...OSEL]);
  if (act === "buildnext") {
    // The server's own pick: the next missing pages in build order.
    const ORDER = ["Treatments", "Offers & memberships", "Proof & trust", "Locations", "Service hubs", "Forms & booking", "Pre / post care", "Core", "Legal", "Other", "Blog"];
    const rank = (r) => { const i = ORDER.indexOf(r.category); return i < 0 ? 99 : i; };
    const next = buildableRows().slice().sort((x, y) => rank(x) - rank(y)).slice(0, 6).map((r) => r.path);
    return buildDialog(next);
  }
  if (act === "confirmbuild") {
    const tplField = $("dlgtpl");
    return startBuild(JSON.parse(a.dataset.paths || "[]"), a, JSON.parse(a.dataset.oslugs || "[]"), tplField ? tplField.value.trim() : "");
  }
  if (act === "blogpage") {
    a.disabled = true; a.textContent = "Starting dry run…";
    try {
      const r = await postJSON("/api/blog-page", { client: betaOf(), business: CLIENT.name });
      location.href = r.jobUrl;
    } catch (err) { a.disabled = false; a.textContent = "Build blog page"; toast(err.message || "could not start", true); }
    return;
  }
  if (act === "importxml") {
    const f = document.createElement("input");
    f.type = "file"; f.accept = ".xml,text/xml,application/xml";
    f.onchange = async () => {
      const file = f.files && f.files[0];
      if (!file) return;
      a.disabled = true; const label = a.textContent; a.textContent = "Reading the export…";
      try {
        const r = await postJSON("/api/blog-migrate/import", { client: betaOf(), business: CLIENT.name, xml: await file.text(), dryRun: true });
        location.href = r.jobUrl;
      } catch (err) { a.disabled = false; a.textContent = label; toast(err.message || "could not read the export", true); }
    };
    f.click();
    return;
  }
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
    render();
    return;
  }
  const ob = e.target.closest("input[type=checkbox][data-oslug]");
  if (ob) {
    if (ob.checked) OSEL.add(ob.dataset.oslug); else OSEL.delete(ob.dataset.oslug);
    ob.closest(".row").classList.toggle("sel", ob.checked);
    selbar();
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

// ---- Review dialog before a theme migration starts (design references; lib/theme-migration/references.js) ----
// "Redesign ticked" and "Migrate all N old" open it instead of a confirm. The per-page plan comes from
// POST /api/theme/plan (the same rule the migration runs), so what is shown is what Claude will be told.
const RV_SERVICE = /service|treatment|condition|therap|procedure/i;
// Same kinds as kindOf in lib/theme-migration/references.js: the slug first (Home, core pages, a blog index),
// then service-like categories as one, then the category.
function rvKind(slug, type) {
  const s = String(slug || "").toLowerCase();
  if (s === "home" || s === "") return "home";
  if (/^about(-us)?$/.test(s)) return "core:about";
  if (/^contact(-us)?$/.test(s)) return "core:contact";
  if (/^(our-team|team|meet-the-team)$/.test(s)) return "core:team";
  if (/^(blog|news|articles|resources|insights)$/.test(s)) return "blog";
  if (s === "services" || RV_SERVICE.test(type || "")) return "service";
  return type ? "type:" + type : null; // a category never equals the slug kinds above
}
const rvKindOfSlug = (slug) => slug ? rvKind(slug, (rvPageOf(slug) || {}).type) : null;
const RV_FILE_TYPES = /\.(html?|pdf|png|jpe?g|md|txt)$/i;
const RV_MAX_FILES = 5, RV_MAX_BYTES = 5 * 1024 * 1024;
let RV = null;
function rvPages() { return (THEME && THEME.pages) || []; }
function rvPageOf(slug) { return rvPages().find((p) => p.slug === slug); }
function rvLabelOf(slug) { const p = rvPageOf(slug); return p ? (p.title || p.slug) : slug; }
function rvPathOf(url) { return String(url).replace(/^https?:\/\/[^/]+/i, "") || "/"; }
/** A reference's page type: a beta path is looked up in status.pages; another site has none. */
function rvRefType(url) {
  const beta = THEME && THEME.betaUrl ? new URL(THEME.betaUrl).host.replace(/^www\./, "") : "";
  let p = url;
  if (/^https?:\/\//i.test(url)) { try { const u = new URL(url); if (u.host.replace(/^www\./, "") !== beta) return null; p = u.pathname; } catch { return null; } }
  const slug = rvRefSlugOf(p);
  const pg = rvPageOf(slug);
  return pg ? pg.type : null;
}
/** A reference's beta slug, or null for another site. */
function rvRefSlug(url) {
  const beta = THEME && THEME.betaUrl ? new URL(THEME.betaUrl).host.replace(/^www\./, "") : "";
  let p = url;
  if (/^https?:\/\//i.test(url)) { try { const u = new URL(url); if (u.host.replace(/^www\./, "") !== beta) return null; p = u.pathname; } catch { return null; } }
  return rvRefSlugOf(p);
}
function rvRefSlugOf(p) { return String(p).split(/[?#]/)[0].split("/").filter(Boolean).pop() || "home"; }
function rvTypes() { return [...new Set(RV.slugs.map((s) => (rvPageOf(s) || {}).type).filter(Boolean))]; }
/** What a reference does for this run's pages, by the same-type rule (or by hand). */
function rvRoleOf(r) {
  if (r.role) return { role: r.role, why: "Set by hand" };
  const t = rvRefType(r.url), types = rvTypes(), k = rvKindOfSlug(rvRefSlug(r.url));
  const match = [...new Set(RV.slugs.filter((s) => k && rvKindOfSlug(s) === k).map((s) => (rvPageOf(s) || {}).type).filter(Boolean))];
  if (match.length) return { role: "layout", why: `${t} page → used for the layout of ${match.join(", ")} pages${match.length < types.length ? "; brand only for the others" : ""}` };
  return { role: "brand", why: `${t || "Other site's"} page → only colours, fonts and buttons for ${types.join(", ") || "these"} pages` };
}
function rvReference() {
  const per = {};
  for (const [slug, o] of Object.entries(RV.per)) {
    const urls = [...(o.layout ? [{ url: o.layout, role: "layout" }] : []), ...(o.brand || []).map((u) => ({ url: u, role: "brand" }))];
    if (urls.length || o.note) per[slug] = { urls, instructions: o.note || "" };
  }
  const ref = { urls: RV.refs.map((r) => (r.role ? { url: r.url, role: r.role } : r.url)), instructions: RV.instructions.trim(),
    files: RV.files.map((f) => ({ name: f.name, contentType: f.contentType, dataBase64: f.dataBase64 })), references: per };
  return ref.urls.length || ref.instructions || ref.files.length || Object.keys(per).length ? ref : null;
}
let rvTimer = null;
function rvReplan() {
  clearTimeout(rvTimer);
  rvTimer = setTimeout(async () => {
    const want = JSON.stringify(rvReference());
    try {
      const r = await postJSON("/api/theme/plan", { client: betaOf(), slugs: RV.slugs, reference: rvReference() });
      if (RV && JSON.stringify(rvReference()) === want) { RV.plan = r.pages; RV.err = ""; rvRender(); }
    } catch (e) { if (RV) { RV.err = e.message || "could not plan"; rvRender(); } }
  }, 150);
}
function openReview(slugs, title) {
  RV = { slugs, title, refs: [], instructions: "", files: [], per: {}, plan: null, picker: false, q: "", edit: null, err: "" };
  rvRender(); rvReplan();
}
function rvClose() { RV = null; const el = document.getElementById("rv"); if (el) el.remove(); }
function rvChip(role, label, attrs = "") { return `<button type="button" class="rv-role ${role === "layout" ? "lay" : "brd"}" ${attrs}>${esc(label)}</button>`; }
function rvPickerHtml() {
  const types = rvTypes(), q = RV.q.trim().toLowerCase();
  const groups = {};
  for (const p of rvPages()) {
    if (q && !`${p.title || ""} ${p.path}`.toLowerCase().includes(q)) continue;
    (groups[p.type || "Pages"] = groups[p.type || "Pages"] || []).push(p);
  }
  const isUrl = /^(https?:\/\/\S+|\/\S*)$/i.test(RV.q.trim());
  return `<div class="rv-card rv-picker">
    <input class="rv-field" id="rv-q" placeholder="Search pages or paste https://…" value="${esc(RV.q)}" aria-label="Search pages or paste a URL">
    ${isUrl ? `<button type="button" class="rv-opt" data-rvadd="${esc(RV.q.trim())}"><span class="ell">Add <span class="mono">${esc(RV.q.trim())}</span></span>${rvChip(rvRoleOf({ url: RV.q.trim() }).role, rvRoleOf({ url: RV.q.trim() }).role === "layout" ? "Layout" : "Brand only")}</button>` : ""}
    ${Object.entries(groups).map(([g, list]) => `<span class="rv-cap">${esc(g)}</span>${list.map((p) => {
      const lay = RV.slugs.some((s) => rvKindOfSlug(s) === rvKind(p.slug, p.type));
      return `<button type="button" class="rv-opt" data-rvadd="${esc(p.path)}"><span class="ell">${esc(p.title || p.slug)} <span class="mono meta">${esc(p.path)}</span></span>${rvChip(lay ? "layout" : "brand", `${lay ? "Layout" : "Brand only"} for ${types.join(", ") || "these"} pages`, 'tabindex="-1"')}</button>`;
    }).join("")}`).join("")}
  </div>`;
}
function rvPlanRows() {
  if (!RV.plan) return `<div class="rv-prow"><span class="meta">${esc(RV.err || "Working out the plan…")}</span></div>`;
  return RV.plan.map((p) => {
    const lay = p.layout ? `${rvChip("layout", p.layout.label, 'tabindex="-1" disabled')} <span class="meta">${esc(p.layout.why || "")}</span>` : '<span class="meta">its own sections · no page of this type yet</span>';
    const brand = p.brand.length ? p.brand.map((b) => rvChip("brand", b.label === "/" ? "Home" : b.label, 'tabindex="-1" disabled')).join(" ") : rvChip("brand", "New design (Home)", 'tabindex="-1" disabled');
    const edited = !!RV.per[p.slug];
    return `<div class="rv-prow${edited ? " edited" : ""}"><span class="ell"><b>${esc(rvLabelOf(p.slug))}</b><br><span class="meta">${esc(p.pageType)}</span></span>
      <span class="ell">${lay}</span><span class="ell">${brand}</span><button type="button" class="rv-lnk" data-rvedit="${esc(p.slug)}">${edited ? "Edited" : "Change"}</button></div>`;
  }).join("");
}
function rvEditHtml() {
  const slug = RV.edit, o = RV.per[slug] || {}, pg = rvPageOf(slug) || { type: "" };
  const planned = (RV.plan || []).find((p) => p.slug === slug);
  const cur = o.layout || (planned && planned.layout && (planned.layout.url || `/${planned.layout.slug === "home" ? "" : planned.layout.slug + "/"}`)) || "";
  const newOfType = rvPages().filter((p) => p.design === "new" && p.slug !== slug && rvKind(p.slug, p.type) === rvKind(slug, pg.type));
  const choices = [...newOfType, ...rvPages().filter((p) => p.slug === "home" && !newOfType.includes(p))];
  const sel = RV.editLayout !== undefined ? RV.editLayout : cur;
  const selType = sel ? rvRefType(sel) : null;
  const brand = RV.editBrand || o.brand || [];
  return `<div class="rv-shade"></div><div class="rv-edit" role="dialog" aria-modal="true" aria-labelledby="rv-et">
    <div class="rv-eh"><h3 id="rv-et">${esc(rvLabelOf(slug))} · how to build it</h3><span class="meta">Only this page. The rest of the run keeps the shared references.</span></div>
    <div class="rv-eb"><b class="rv-lbl">Layout from</b>
      <div class="rv-wrap">${choices.map((p) => `<button type="button" class="rv-btn sm${sel === p.path ? " on" : ""}" data-rvlay="${esc(p.path)}">${esc(p.slug === "home" ? "Home" : p.path)}</button>`).join("")}
        <select class="rv-field sm" id="rv-anylay" aria-label="Any page as layout"><option value="">Any page…</option>${rvPages().filter((p) => p.slug !== slug).map((p) => `<option value="${esc(p.path)}"${sel === p.path && !choices.includes(p) ? " selected" : ""}>${esc(p.title || p.slug)} · ${esc(p.path)}</option>`).join("")}</select></div>
      ${sel && rvKindOfSlug(rvRefSlug(sel)) !== rvKind(slug, pg.type) ? `<div class="rv-warn">${esc((rvPages().find((p) => p.path === sel) || {}).slug === "home" ? "Home" : sel)} is a different type of page (${esc(selType || "another site")}). Its sections would replace the ${esc(pg.type)} layout. Usually you want it as Brand only.</div>` : ""}
      <b class="rv-lbl">Brand from</b>
      <div class="rv-wrap">${brand.map((u) => `<span class="rv-role brd">${esc(u === "/" ? "Home" : u)} <button type="button" class="rv-x" data-rvbrandrm="${esc(u)}" aria-label="Remove ${esc(u)}">✕</button></span>`).join("")}
        <select class="rv-field sm" id="rv-addbrand" aria-label="Add a brand source"><option value="">＋ Add</option>${rvPages().map((p) => `<option value="${esc(p.path)}">${esc(p.title || p.slug)} · ${esc(p.path)}</option>`).join("")}</select></div>
      <label class="rv-lbl" for="rv-note">Note for this page</label>
      <textarea id="rv-note" rows="2" class="rv-ta">${esc(RV.editNote !== undefined ? RV.editNote : o.note || "")}</textarea></div>
    <div class="rv-ef">${RV.per[slug] ? '<button type="button" class="rv-btn" data-rvact="edit-reset">Use the default</button><span class="grow"></span>' : ""}<button type="button" class="rv-btn" data-rvact="edit-cancel">Cancel</button><button type="button" class="rv-btn pri" data-rvact="edit-save">Save for this page</button></div>
  </div>`;
}
function rvRender() {
  if (!RV) return;
  let el = document.getElementById("rv");
  const focus = document.activeElement && document.activeElement.id;
  if (!el) { el = document.createElement("div"); el.id = "rv"; document.body.appendChild(el); }
  const n = RV.slugs.length;
  el.innerHTML = `<div class="rv-back"></div><div class="rv" role="dialog" aria-modal="true" aria-labelledby="rv-h">
    <div class="rv-head"><div class="rv-top"><span class="meta">Review before it starts</span><span class="grow"></span><button type="button" class="rv-btn sm sq" data-rvact="close" aria-label="Close">✕</button></div>
      <h2 id="rv-h">Review the migration · ${n} page${n === 1 ? "" : "s"}</h2>
      <span class="meta">Each page follows a page of its own type that is already in the new design. Add references to change that.</span></div>
    <div class="rv-body">
      <section><div class="rv-sh"><h3>Design references</h3><span class="meta">optional · for every page in this run</span></div>
        ${RV.refs.map((r, i) => { const ro = rvRoleOf(r); const pg = rvPages().find((p) => p.path === rvPathOf(r.url));
          return `<div class="rv-card rv-ref"><div class="rv-thumb"></div><div class="rv-rt"><span class="ell"><b>${esc(pg ? (pg.title || pg.slug) : rvPathOf(r.url))}</b> <span class="mono meta">${esc(r.url)}</span></span><span class="meta">${esc(ro.why)}</span></div>
            ${rvChip(ro.role, ro.role === "layout" ? "Layout ▾" : "Brand only ▾", `data-rvflip="${i}" aria-label="Change what ${esc(r.url)} is used for"`)}
            <button type="button" class="rv-btn sm sq" data-rvrm="${i}" aria-label="Remove ${esc(r.url)}">✕</button></div>`; }).join("")}
        <div class="rv-rel"><button type="button" class="rv-field rv-add" data-rvact="picker"><span aria-hidden="true">＋</span>Add a page as reference — pick a beta page or paste any URL</button>${RV.picker ? rvPickerHtml() : ""}</div>
        <div class="rv-info"><b>i</b><span><b>Layout</b> = copy its sections and their order. <b>Brand only</b> = take its colours, fonts, buttons and spacing, not its sections. A page of the same type as the one being rebuilt is used for layout; any other page only for its brand. Header and footer always stay the site’s own.</span></div>
        <label class="rv-lbl" for="rv-ins">Instructions <span class="meta">· optional</span></label>
        <textarea id="rv-ins" rows="3" class="rv-ta">${esc(RV.instructions)}</textarea>
        <span class="rv-lbl">Files <span class="meta">· mockup HTML, PDF, image, Markdown or text · up to 5 files, 5 MB each</span></span>
        <div class="rv-wrap">${RV.files.map((f, i) => `<span class="rv-card rv-file"><span class="mono meta">${esc(f.name.split(".").pop().toUpperCase())}</span>${esc(f.name)}<span class="meta">${Math.max(1, Math.round(f.size / 1024))} KB</span><button type="button" class="rv-x" data-rvfrm="${i}" aria-label="Remove ${esc(f.name)}">✕</button></span>`).join("")}</div>
        <div class="rv-drop" id="rv-drop">Drop files here or <button type="button" class="rv-lnk" data-rvact="browse">browse</button><input type="file" id="rv-file" multiple accept=".html,.htm,.pdf,.png,.jpg,.jpeg,.md,.txt" hidden></div>
      </section>
      <section><div class="rv-sh"><h3>How each page will be built</h3><span class="meta">decided for you · change any page</span></div>
        <div class="rv-card rv-table"><div class="rv-prow hd"><span class="rv-cap">Page</span><span class="rv-cap">Layout from</span><span class="rv-cap">Brand from</span><span></span></div>${rvPlanRows()}</div>
      </section>
    </div>
    <div class="rv-foot"><span class="meta">${RV.refs.length ? `${RV.refs.length} reference${RV.refs.length > 1 ? "s" : ""}` : "No references"}${RV.files.length ? ` · ${RV.files.length} file${RV.files.length > 1 ? "s" : ""}` : ""} · ${n} page${n === 1 ? "" : "s"} · runs in the background</span><span class="grow"></span>
      <button type="button" class="rv-btn" data-rvact="close">← Back</button><button type="button" class="rv-btn pri" data-rvact="start"${RV.busy ? " disabled" : ""}>Start migration</button></div>
    ${RV.edit ? rvEditHtml() : ""}
  </div>`;
  if (focus && document.getElementById(focus)) { const f = document.getElementById(focus); f.focus(); if (f.setSelectionRange && f.value) f.setSelectionRange(f.value.length, f.value.length); }
}
async function rvStart() {
  RV.busy = true; rvRender();
  try {
    await postJSON("/api/theme/migrate", { client: betaOf(), phase: "theme", business: CLIENT.name || "", slugs: RV.slugs, reference: rvReference() });
    RSEL.clear(); rvClose(); toast("Started");
  } catch (e) { RV.busy = false; rvRender(); toast(e.message || "could not start", true); return; }
  await load();
}
function rvAddFiles(list) {
  for (const f of list) {
    if (RV.files.length >= RV_MAX_FILES) { toast(`At most ${RV_MAX_FILES} files`, true); break; }
    if (!RV_FILE_TYPES.test(f.name)) { toast(`${f.name}: only html, pdf, png, jpg, md or txt`, true); continue; }
    if (f.size > RV_MAX_BYTES) { toast(`${f.name}: larger than 5 MB`, true); continue; }
    const rd = new FileReader();
    rd.onload = () => { if (!RV) return; RV.files.push({ name: f.name, contentType: f.type, size: f.size, dataBase64: String(rd.result).split(",")[1] || "" }); rvRender(); rvReplan(); };
    rd.readAsDataURL(f);
  }
}
document.addEventListener("click", (e) => {
  if (!RV || !e.target.closest("#rv")) return;
  const t = e.target;
  const act = t.closest("[data-rvact]") && t.closest("[data-rvact]").dataset.rvact;
  if (act === "close") return rvClose();
  if (act === "picker") { RV.picker = !RV.picker; rvRender(); if (RV.picker) document.getElementById("rv-q").focus(); return; }
  if (act === "browse") return document.getElementById("rv-file").click();
  if (act === "start") return rvStart();
  if (act === "edit-cancel") { RV.edit = null; delete RV.editLayout; delete RV.editBrand; delete RV.editNote; return rvRender(); }
  if (act === "edit-reset") { delete RV.per[RV.edit]; RV.edit = null; delete RV.editLayout; delete RV.editBrand; delete RV.editNote; rvRender(); return rvReplan(); }
  if (act === "edit-save") {
    const note = document.getElementById("rv-note").value.trim();
    const o = { layout: RV.editLayout !== undefined ? RV.editLayout : (RV.per[RV.edit] || {}).layout || null, brand: RV.editBrand || (RV.per[RV.edit] || {}).brand || [], note };
    RV.per[RV.edit] = o; RV.edit = null; delete RV.editLayout; delete RV.editBrand; delete RV.editNote; rvRender(); return rvReplan();
  }
  const add = t.closest("[data-rvadd]");
  if (add) { const u = add.dataset.rvadd; if (!RV.refs.some((r) => r.url === u)) RV.refs.push({ url: u }); RV.picker = false; RV.q = ""; rvRender(); return rvReplan(); }
  const flip = t.closest("[data-rvflip]");
  if (flip) { const r = RV.refs[+flip.dataset.rvflip]; r.role = rvRoleOf(r).role === "layout" ? "brand" : "layout"; rvRender(); return rvReplan(); }
  const rm = t.closest("[data-rvrm]");
  if (rm) { RV.refs.splice(+rm.dataset.rvrm, 1); rvRender(); return rvReplan(); }
  const frm = t.closest("[data-rvfrm]");
  if (frm) { RV.files.splice(+frm.dataset.rvfrm, 1); rvRender(); return rvReplan(); }
  const ed = t.closest("[data-rvedit]");
  if (ed) { RV.edit = ed.dataset.rvedit; return rvRender(); }
  const lay = t.closest("[data-rvlay]");
  if (lay) { RV.editNote = document.getElementById("rv-note").value; RV.editLayout = lay.dataset.rvlay; return rvRender(); }
  const brm = t.closest("[data-rvbrandrm]");
  if (brm) { RV.editNote = document.getElementById("rv-note").value; RV.editBrand = (RV.editBrand || (RV.per[RV.edit] || {}).brand || []).filter((u) => u !== brm.dataset.rvbrandrm); return rvRender(); }
  if (RV.picker && !t.closest(".rv-rel")) { RV.picker = false; rvRender(); }
});
document.addEventListener("input", (e) => {
  if (!RV) return;
  if (e.target.id === "rv-q") { RV.q = e.target.value; rvRender(); }
  else if (e.target.id === "rv-ins") { RV.instructions = e.target.value; rvReplan(); }
});
document.addEventListener("change", (e) => {
  if (!RV) return;
  if (e.target.id === "rv-file") rvAddFiles([...e.target.files]);
  else if (e.target.id === "rv-anylay" && e.target.value) { RV.editNote = document.getElementById("rv-note").value; RV.editLayout = e.target.value; rvRender(); }
  else if (e.target.id === "rv-addbrand" && e.target.value) { RV.editNote = document.getElementById("rv-note").value; const b = RV.editBrand || (RV.per[RV.edit] || {}).brand || []; if (!b.includes(e.target.value)) RV.editBrand = [...b, e.target.value]; rvRender(); }
});
document.addEventListener("keydown", (e) => {
  if (!RV || e.key !== "Escape") return;
  if (RV.edit) { RV.edit = null; rvRender(); } else if (RV.picker) { RV.picker = false; rvRender(); } else rvClose();
});
document.addEventListener("dragover", (e) => { if (RV && e.target.closest("#rv-drop")) { e.preventDefault(); e.target.closest("#rv-drop").classList.add("over"); } });
document.addEventListener("drop", (e) => { if (RV && e.target.closest("#rv-drop")) { e.preventDefault(); rvAddFiles([...e.dataTransfer.files]); } });
/** "Layout … · Brand …" for a migrated page, when the migration stored its plan. */
function planLine(p) {
  if (!p || !p.plan) return "";
  const lab = (x) => (x.label === "/" ? "Home" : x.label);
  return `<small class="rv-planline">Layout ${esc(p.plan.layout ? lab(p.plan.layout) : "its own sections")} · Brand ${esc(p.plan.brand.length ? p.plan.brand.map(lab).join(", ") : "new design")}</small>`;
}
// The review dialog's styles (the approved board: MigrateReferences), added once.
(function rvStyles() {
  if (document.getElementById("rv-css")) return;
  const st = document.createElement("style");
  st.id = "rv-css";
  st.textContent = `
#rv{position:fixed;inset:0;z-index:1000;font-size:13px;color:#18181B}
#rv *{box-sizing:border-box}
.rv-back{position:absolute;inset:0;background:rgba(17,17,19,.35)}
.rv{position:absolute;top:24px;bottom:24px;left:50%;transform:translateX(-50%);width:min(760px,calc(100vw - 32px));background:#fff;border:1px solid #E7E7E4;border-radius:16px;box-shadow:0 18px 50px rgba(0,0,0,.12);display:flex;flex-direction:column;overflow:hidden}
.rv .meta{font-size:12.5px;color:#71717A}
.rv .mono{font-family:'Geist Mono',ui-monospace,Menlo,monospace;font-size:12px}
.rv .grow{flex:1}
.rv .ell{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.rv-head{padding:18px 22px 14px;border-bottom:1px solid #F0F0EE;display:flex;flex-direction:column;gap:6px}
.rv-top{display:flex;align-items:center;gap:10px}
.rv-head h2{margin:0;font-size:19px;font-weight:600}
.rv-body{flex:1;overflow:auto;padding:18px 22px;display:flex;flex-direction:column;gap:18px}
.rv-body section{display:flex;flex-direction:column;gap:10px}
.rv-sh{display:flex;align-items:baseline;gap:10px}.rv-sh h3{margin:0;font-size:15px;font-weight:600}
.rv-card{background:#fff;border:1px solid #EBEBE8;border-radius:12px}
.rv-ref{padding:10px 12px;display:flex;align-items:center;gap:12px}
.rv-thumb{width:54px;height:38px;border-radius:6px;background:linear-gradient(180deg,#1F3540 0 30%,#EDE7DA 30%);flex:none}
.rv-rt{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.rv-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:36px;padding:0 14px;border:1px solid #E4E4E1;background:#fff;border-radius:9px;font:inherit;font-size:13px;font-weight:500;cursor:pointer;color:#18181B;white-space:nowrap}
.rv-btn:hover{border-color:#A1A1AA}.rv-btn.sm{height:30px;padding:0 10px;font-size:12.5px}.rv-btn.sq{width:30px;padding:0}
.rv-btn.pri,.rv-btn.on{background:#18181B;border-color:#18181B;color:#fff}.rv-btn:disabled{opacity:.5;cursor:default}
.rv-lnk{border:0;background:none;color:#0E6B60;font:inherit;font-size:13px;font-weight:500;cursor:pointer;padding:2px}
.rv-x{border:0;background:none;color:#71717A;cursor:pointer;padding:0 2px;font:inherit}
.rv-role{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 9px;border-radius:999px;font:inherit;font-size:12px;font-weight:500;white-space:nowrap;border:1px solid transparent;cursor:pointer}
.rv-role:disabled{cursor:default;opacity:1}
.rv-role.lay{background:#EEF2FF;color:#3730A3;border-color:#DCE1FB}.rv-role.brd{background:#FDF4E3;color:#8A5A00;border-color:#F4E2BC}
.rv-field{display:flex;align-items:center;gap:8px;height:38px;padding:0 12px;border:1px solid #E4E4E1;border-radius:9px;background:#fff;font:inherit;font-size:13px;width:100%}
.rv-field.sm{height:30px;width:auto;font-size:12.5px}
.rv-add{cursor:pointer;color:#71717A;text-align:left}
.rv-rel{position:relative}
.rv-picker{position:absolute;left:0;right:0;top:44px;z-index:5;padding:8px;box-shadow:0 14px 40px rgba(0,0,0,.14);display:flex;flex-direction:column;gap:2px;max-height:360px;overflow:auto}
.rv-cap{font-size:11px;font-weight:500;letter-spacing:.07em;text-transform:uppercase;color:#71717A;padding:8px 12px 4px}
.rv-opt{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:center;padding:8px 12px;font:inherit;font-size:13px;border-radius:8px;cursor:pointer;border:0;background:transparent;width:100%;text-align:left}
.rv-opt:hover{background:#F6F6F4}
.rv-info{display:flex;gap:10px;padding:10px 12px;border-radius:10px;background:#F4F7FF;color:#2F4A9E;font-size:12.5px;line-height:1.5}
.rv-lbl{font-size:13px;font-weight:500;margin-top:4px}
.rv-ta{font:inherit;font-size:13px;padding:10px 12px;border:1px solid #E4E4E1;border-radius:10px;resize:vertical;width:100%}
.rv-wrap{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.rv-file{display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 10px;font-size:12.5px}
.rv-drop{border:1.5px dashed #D4D4D0;border-radius:10px;padding:14px;text-align:center;color:#71717A}.rv-drop.over{border-color:#0E6B60;background:#F5FBFA}
.rv-table{overflow:hidden}
.rv-prow{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1.3fr) minmax(0,1fr) 64px;gap:14px;align-items:center;padding:11px 16px;border-top:1px solid #F0F0EE}
.rv-prow.hd{border-top:0;background:#FAFAF9;padding-top:6px;padding-bottom:6px}.rv-prow.hd .rv-cap{padding:0}.rv-prow.edited{background:#F5FBFA}
.rv-foot{border-top:1px solid #EBEBE8;padding:14px 22px;display:flex;gap:10px;align-items:center;background:#FCFCFB}
.rv-shade{position:absolute;inset:0;background:rgba(17,17,19,.28)}
.rv-edit{position:absolute;left:40px;right:40px;top:140px;background:#fff;border-radius:14px;box-shadow:0 24px 60px rgba(0,0,0,.2);display:flex;flex-direction:column}
.rv-eh{padding:18px 20px 8px;display:flex;flex-direction:column;gap:4px}.rv-eh h3{margin:0;font-size:16px;font-weight:600}
.rv-eb{padding:10px 20px;display:flex;flex-direction:column;gap:10px}
.rv-ef{padding:12px 20px 16px;display:flex;gap:10px;justify-content:flex-end;border-top:1px solid #F0F0EE}
.rv-warn{font-size:12.5px;padding:8px 10px;border-radius:8px;background:#FFF7E6;color:#8A5A00}
.rv-plans{display:flex;flex-direction:column;gap:2px;margin-top:6px}.rv-planline{color:#52525B}
@media (max-width:640px){.rv{top:0;bottom:0;border-radius:0;width:100vw}.rv-prow{grid-template-columns:1fr;gap:4px}.rv-edit{left:12px;right:12px;top:60px}}
`;
  document.head.appendChild(st);
})();
