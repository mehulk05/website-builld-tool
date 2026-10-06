// Growth99 Website Studio — page coverage from a stored scan.
//
// Nothing is crawled when this page opens. It shows the newest stored scan for
// the client and a Scan button that runs a new one (live sitemap + the beta
// site's WordPress pages, sorted by Claude, stored in Postgres). A scan takes a
// minute or two; the page polls until it lands.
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

let SCAN = null;
let FILTER = "all";
let POLL = null;

const ICON = { built: "✓", partial: "½", missing: "✕" };
const LABEL = { built: "Built", partial: "Partly covered", missing: "Missing" };

function bar(t) {
  const w = (n) => (t.pages ? (n / t.pages) * 100 : 0).toFixed(2) + "%";
  return `<div class="bar" role="img" aria-label="${t.built} built, ${t.partial} partly covered, ${t.missing} missing of ${t.pages}">
    <i class="b" style="width:${w(t.built)}"></i><i class="p" style="width:${w(t.partial)}"></i><i class="m" style="width:${w(t.missing)}"></i></div>`;
}

function header() {
  const live = CLIENT.live || (SCAN && SCAN.liveUrl) || "";
  const running = SCAN && SCAN.status === "running";
  const when = SCAN && SCAN.status === "done" && SCAN.finishedAt ? `Scanned ${relTime(SCAN.finishedAt)}` : "";
  return `<div class="head">
    <div class="who">
      <h1>${esc(CLIENT.name || host(CLIENT.beta) || "Page coverage")}</h1>
      <div class="sites">
        ${live ? `<a href="${esc(live)}" target="_blank" rel="noopener">Live: ${esc(host(live))}</a>` : `<span>Live site unknown</span>`}
        <span class="arrow">→</span>
        ${CLIENT.beta ? `<a href="${esc(CLIENT.beta)}" target="_blank" rel="noopener">Beta: ${esc(host(CLIENT.beta))}</a>` : `<span>No beta site</span>`}
      </div>
    </div>
    <div class="scan">
      ${live
    ? `<button class="btn primary" id="go" ${running ? "disabled" : ""}>${running ? `<span class="spin"></span>Scanning…` : SCAN ? "Scan again" : "Scan site"}</button>`
    : `<form class="liveform" id="liveform"><input id="liveurl" type="url" required placeholder="https://client-site.com" aria-label="Client's live site"><button class="btn primary">Scan site</button></form>`}
      ${!running && SCAN && SCAN.status === "done" && SCAN.totals && SCAN.totals.missing
    ? `<button class="btn" id="buildnext" title="Claude writes the next missing pages in the site's current design, from the live pages' content. You get a preview first.">Build next ${Math.min(6, SCAN.totals.missing)} pages</button>` : ""}
      <small>${running ? "Reading both sites and sorting pages — about a minute or two" : esc(when)}</small>
    </div>
  </div>`;
}

function summary(t, res) {
  const ex = t.excluded || {};
  // Where every sitemap URL went. "102 in the sitemap, 30 on screen" read as a
  // bug until the rest were accounted for.
  const real = t.realPages != null ? t.realPages : t.pages;
  const blog = t.blog || 0;
  const skipped = [
    `${real} pages`,
    blog ? `${blog} blog` : "",
    ex.archives ? `${ex.archives} category / FAQ archives` : "",
    ex.utility ? `${ex.utility} other` : "",
    ex.products ? `${ex.products} products` : "",
  ].filter(Boolean);
  return `<div class="hero">
    <div class="card pct">
      <div class="n">${t.incomplete ? "Incomplete" : `${t.coveragePct}%`}</div>
      <div class="l">of the live site is on the beta site, blog included${t.partial ? " (partly covered counts as half)" : ""}</div>
      ${t.real ? `<div class="sub">Real pages only: <b>${t.real.coveragePct}%</b> · ${t.real.built} of ${t.realPages} built</div>` : ""}
    </div>
    <div class="card">
      <div class="counts">
        <div><b>${t.total != null ? t.total : t.pages}</b><span>total pages${blog ? ` (${real} real + ${blog} blog)` : ""}</span></div>
        <div><b>${t.built}</b><span><i class="dot" style="background:var(--good)"></i>built</span></div>
        <div><b>${t.partial}</b><span><i class="dot" style="background:var(--warn)"></i>partly covered</span></div>
        <div><b>${t.missing}</b><span><i class="dot" style="background:var(--bad)"></i>missing</span></div>
      </div>
      ${bar(t)}
      <div class="skipped">The live sitemap lists ${t.urls != null ? `<b>${t.urls}</b> URLs` : "these URLs"}: ${esc(skipped.join(" · "))}. Pages and blog count towards coverage; archives and fragments are listed but not counted.</div>
    </div>
  </div>
  ${(res.notes || []).length ? `<div class="notes"><b>Worth acting on</b><ul>${res.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></div>` : ""}`;
}

function link(origin, p) {
  if (!p) return "";
  return `<a href="${esc(origin + p)}" target="_blank" rel="noopener">${esc(p)}</a>`;
}

function row(r, res) {
  return `<div class="row" data-st="${esc(r.status)}">
    <span class="ic ${esc(r.status)}" title="${esc(LABEL[r.status] || r.status)}">${ICON[r.status] || ""}</span>
    <span class="t"><b title="${esc(r.title)}">${esc(r.title || r.path)}</b>${link(res.liveOrigin, r.path)}</span>
    <span class="to">${r.betaPath ? `on beta ${link(res.betaOrigin, r.betaPath)}` : "not on the beta site"}</span>
    <span class="pill ${r.status === "built" ? "good" : r.status === "partial" ? "warn" : "bad"}">${esc(LABEL[r.status] || r.status)}</span>
    ${r.note ? `<span class="note">${esc(r.note)}</span>` : ""}
  </div>`;
}

function categories(res, t) {
  const real = (res.rows || []).filter((r) => r.kind === "page" || r.kind === "blog");
  const shown = real.filter((r) => FILTER === "all" || r.status === FILTER);
  const cats = [...new Set(real.map((r) => r.category))];
  const html = cats.map((c) => {
    const mine = shown.filter((r) => r.category === c);
    if (!mine.length) return "";
    const ct = (t.byCategory || {})[c] || { pages: mine.length, built: 0, partial: 0, missing: 0 };
    let last = null;
    const draw = (list) => list.map((r) => {
      const g = r.group && r.group !== last ? `<div class="grp">${esc(r.group)}</div>` : "";
      last = r.group || last;
      return g + row(r, res);
    }).join("");
    const CAP = 12;
    const body = draw(mine.slice(0, CAP))
      + (mine.length > CAP ? `<details class="more"><summary>Show ${mine.length - CAP} more</summary>${draw(mine.slice(CAP))}</details>` : "");
    // The blog is moved, not rebuilt: its own button copies the posts the beta site lacks.
    const isBlog = mine.some((r) => r.kind === "blog");
    const blogLeft = isBlog ? real.filter((r) => r.kind === "blog" && r.source === "post" && r.status !== "built").length : 0;
    const blogBtn = isBlog && blogLeft
      ? `<button type="button" class="btn small" id="migrateblog" data-n="${blogLeft}">Migrate blog · ${blogLeft} post${blogLeft === 1 ? "" : "s"}</button>`
      : isBlog ? `<span class="tag">all posts on the beta site</span>` : "";
    return `<section class="cat">
      <h2>${esc(c)}<span class="n">${ct.pages}</span>
        <span class="mini">${ct.built} built${ct.partial ? ` · ${ct.partial} partly` : ""} · ${ct.missing} missing ${bar(ct)}</span>${blogBtn}</h2>
      ${isBlog ? `<p class="note blognote">Copies every post word for word, with its image, categories, date and SEO. Starts as a dry run; nothing reaches the beta site until you press Push.</p>` : ""}
      ${body}
    </section>`;
  }).join("");
  return html || `<p class="empty">No pages match this filter.</p>`;
}

// The rest of the sitemap, each with its own section: shown, not counted.
const SHOWN = 8;
function listSection(title, what, rows, res, withStatus) {
  if (!rows.length) return "";
  const one = (r) => withStatus
    ? row({ ...r, status: r.status === "not-needed" ? "missing" : r.status }, res)
    : `<div class="row plain"><span class="t"><b title="${esc(r.title)}">${esc(r.title || r.path)}</b>${link(res.liveOrigin, r.path)}</span><span class="to">${esc(r.note || "")}</span></div>`;
  const built = rows.filter((r) => r.status === "built").length;
  return `<section class="cat">
    <h2>${esc(title)}<span class="n">${rows.length}</span><span class="tag">not counted</span>
      <span class="mini">${withStatus ? `${built} on beta · ${rows.length - built} not` : esc(what)}</span></h2>
    ${rows.slice(0, SHOWN).map(one).join("")}
    ${rows.length > SHOWN ? `<details class="more"><summary>Show ${rows.length - SHOWN} more</summary>${rows.slice(SHOWN).map(one).join("")}</details>` : ""}
  </section>`;
}

function extras(res) {
  const rows = res.rows || [];
  const betaOnly = res.betaOnly || [];
  return `
    ${listSection("Category & FAQ archives", "WordPress listings, rebuilt by the theme", rows.filter((r) => r.kind === "archive"), res, false)}
    ${listSection("Other URLs", "not a page a visitor lands on", rows.filter((r) => r.kind === "utility"), res, false)}
    ${betaOnly.length ? `<section class="cat"><h2>Only on the beta site<span class="n">${betaOnly.length}</span></h2>
      ${betaOnly.map((b) => `<div class="row plain"><span class="t">${link(res.betaOrigin, b.path)}</span><span class="to">${esc(b.note)}</span></div>`).join("")}</section>` : ""}`;
}

function render() {
  const wrap = $("wrap");
  let body = "";
  if (!SCAN) {
    body = `<p class="empty">This client has not been scanned yet.<br>Scan reads every page on the live site, checks which ones the beta site already has, and keeps the result.</p>`;
  } else if (SCAN.status === "error") {
    body = `<p class="empty">The last scan failed: ${esc(SCAN.error || "unknown error")}<br>Scan again to retry.</p>`;
  } else if (SCAN.status === "running" && !SCAN.result) {
    body = `<p class="empty"><span class="spin"></span>Scanning. This page updates by itself when it lands.</p>`;
  } else {
    const t = SCAN.totals, res = SCAN.result;
    body = summary(t, res) + `
      <div class="filters" role="group" aria-label="Show">
        ${["all", "missing", "partial", "built"].map((f) => `<button data-f="${f}" class="${FILTER === f ? "on" : ""}">${
    f === "all" ? `All ${t.pages}` : `${LABEL[f]} ${t[f]}`}</button>`).join("")}
      </div>
      <div id="cats" class="stack">${categories(res, t)}</div>
      <div class="stack">${extras(res)}</div>
      <p class="foot">Pages are read from the live site's sitemap and the beta site's own WordPress pages. Claude decides what each URL is and which beta page covers it; the counts are worked out from those rows.</p>`;
  }
  wrap.innerHTML = header() + body;
  wire();
}

function wire() {
  const bn = $("buildnext");
  if (bn) bn.addEventListener("click", async () => {
    bn.disabled = true; bn.textContent = "Starting…";
    try {
      const r = await postJSON("/api/build-pages/next", { client: CLIENT.beta || SCAN.betaUrl, business: CLIENT.name });
      location.href = r.jobUrl;
    } catch (e) { bn.disabled = false; bn.textContent = "Build next pages"; toast(e.message || "could not start", true); }
  });
  const go = $("go");
  if (go) go.addEventListener("click", () => start(CLIENT.live || SCAN.liveUrl));
  const form = $("liveform");
  if (form) form.addEventListener("submit", (e) => { e.preventDefault(); start($("liveurl").value.trim()); });
  for (const b of document.querySelectorAll(".filters button")) {
    b.addEventListener("click", () => {
      FILTER = b.dataset.f;
      for (const x of document.querySelectorAll(".filters button")) x.classList.toggle("on", x === b);
      $("cats").innerHTML = categories(SCAN.result, SCAN.totals);
    });
  }
}

async function start(live) {
  if (!live) return;
  CLIENT.live = live;
  try {
    await postJSON("/api/coverage/scan", { liveUrl: live, betaUrl: CLIENT.beta, repo: CLIENT.repo, business: CLIENT.name });
    toast("Scan started");
  } catch (e) {
    if (e.status !== 409) { toast(e.message || "could not start the scan", true); return; }
  }
  await load();
}

async function load() {
  clearTimeout(POLL);
  try {
    SCAN = await getJSON("/api/coverage/latest?client=" + encodeURIComponent(CLIENT.beta || CLIENT.live));
  } catch (e) {
    if (e.status === 404) SCAN = null;
    else { $("wrap").innerHTML = `<p class="empty">Could not read the scan: ${esc(e.message)}</p>`; return; }
  }
  render();
  if (SCAN && SCAN.status === "running") POLL = setTimeout(load, 4000);
}

// Migrate blog: one listener for the page, since the categories are redrawn on every filter click.
document.addEventListener("click", async (e) => {
  const mb = e.target.closest && e.target.closest("#migrateblog");
  if (!mb || mb.disabled) return;
  mb.disabled = true; mb.textContent = "Starting dry run…";
  try {
    const r = await postJSON("/api/blog-migrate", { client: CLIENT.beta || SCAN.betaUrl, business: CLIENT.name, dryRun: true });
    location.href = r.jobUrl;
  } catch (err) { mb.disabled = false; mb.textContent = `Migrate blog · ${mb.dataset.n} posts`; toast(err.message || "could not start", true); }
});

ensureAuth().then((ok) => {
  if (!ok) { $("wrap").innerHTML = '<p class="empty">Unauthorized — reload and enter the admin password.</p>'; return; }
  if (!CLIENT.beta && !CLIENT.live) { $("wrap").innerHTML = '<p class="empty">No client given. <a href="/">← all clients</a></p>'; return; }
  // No live site in the link: TED's record of the client says which site it is (before a past
  // scan's, which may have been run against the wrong site).
  const fromTed = !CLIENT.live && CLIENT.ted
    ? getJSON("/api/coverage/live-site?ted=" + encodeURIComponent(CLIENT.ted)).then((r) => { if (r && r.liveUrl) CLIENT.live = r.liveUrl; }).catch(() => {})
    : Promise.resolve();
  fromTed.then(load);
});
