// Growth99 Website Studio: the Beta Pipeline.
// Every client in onboarding, from the daily readiness check (server.js readinessSweep), with live builds on
// top: who is blocked, waiting, stuck, being built or done, what holds each one up, and who has to act.
"use strict";

const { esc, relTime, getJSON, postJSON, ensureAuth, svg, toast } = window.G99;
const $ = (id) => document.getElementById(id);

const ICON = { ok: "✅", wait: "⏳", bad: "❌", unknown: "❔" };
const STATUS = {
  blocked: ["bad", "Blocked"], waiting: ["warn", "Waiting"], building: ["accent", "Building"], ready: ["good", "Ready"],
  done: ["good", "Done"], onhold: ["", "On hold"], unchecked: ["", "Not checked"],
};
const ORDER = { blocked: 0, waiting: 1, unchecked: 2, building: 3, ready: 4, done: 5, onhold: 6 };
const WHO = ["All", "Infra", "Onboarding", "Dev team"];

let DATA = null;
const state = { tile: "", who: "All", q: "", open: new Set() };
let polling = null;

const inTile = (c, t) => {
  if (!t) return ["blocked", "waiting", "unchecked", "building", "ready"].includes(c.status);
  if (t === "stuck") return c.stuck;
  if (t === "done") return c.status === "done" || c.status === "onhold";
  return c.status === t;
};

function day(iso) {
  const d = new Date(iso);
  return isNaN(d) ? "" : d.toLocaleDateString("en-US", { day: "numeric", month: "short" });
}

function tiles() {
  const c = DATA.clients;
  const n = (f) => c.filter(f).length;
  const onhold = n((x) => x.status === "onhold");
  const T = [
    ["blocked", n((x) => x.status === "blocked"), "Blocked", "something is wrong"],
    ["waiting", n((x) => x.status === "waiting"), "Waiting", "on a normal next step"],
    ["stuck", n((x) => x.stuck), "Stuck", `same item ${DATA.stuckDays}+ days`],
    ["building", n((x) => x.status === "building"), "Building", "right now"],
    ["done", n((x) => x.status === "done"), "Done", onhold ? `beta built · ${onhold} on hold` : "beta built"],
  ];
  $("tiles").innerHTML = T.map(([k, v, label, sub]) =>
    `<button class="tile ${k}${state.tile === k ? " on" : ""}" data-tile="${k}" aria-pressed="${state.tile === k}"><b>${v}</b><span>${label}</span><small>${esc(sub)}</small></button>`).join("");
}

function meta() {
  const d = DATA;
  const when = d.checkedAt ? `Checked ${relTime(d.checkedAt)}` : "Not checked yet";
  const run = d.running
    ? `<span class="pill accent"><span class="spin"></span>Checking every client… started ${esc(relTime(d.startedAt))}</span>`
    : `<button class="btn sm" id="runAll">${svg("refresh", 14)}Check all now</button>`;
  $("meta").innerHTML = `<span>${esc(when)} · runs daily</span>${d.mode === "quiet" ? '<span class="pill">Quiet: not posted to TED or Chat</span>' : ""}${run}`;
}

function whoBar() {
  $("who").innerHTML = WHO.map((w) => `<button data-who="${esc(w)}" aria-pressed="${state.who === w}">${esc(w)}</button>`).join("");
}

function rowsTable(rows) {
  return `<table class="rdy"><tr><th>Check</th><th>Status</th><th>Action needed</th><th>Who</th><th>Since</th></tr>`
    + rows.map((r) => `<tr class="${r.state === "bad" ? "bad" : ""}"><td>${esc(r.check)}</td><td>${ICON[r.state] || ""} ${esc(r.status)}</td>`
      + `<td>${esc(r.action || "—")}</td><td>${esc(r.who || "—")}</td><td>${r.state === "ok" || !r.since ? "—" : esc(day(r.since))}</td></tr>`).join("")
    + `</table>`;
}

function list() {
  const q = state.q.toLowerCase();
  const items = DATA.clients
    .filter((c) => inTile(c, state.tile))
    .filter((c) => state.who === "All" || c.whos.includes(state.who))
    .filter((c) => !q || String(c.name || "").toLowerCase().includes(q) || String(c.clientId).includes(q))
    .sort((a, b) => (ORDER[a.status] - ORDER[b.status]) || (b.days - a.days) || String(a.name).localeCompare(String(b.name)));
  if (!DATA.clients.length) {
    $("list").innerHTML = `<p class="empty">No results yet. The check runs once a day, or press "Check all now" (it takes about 20 minutes).</p>`;
    return;
  }
  if (!items.length) { $("list").innerHTML = `<p class="empty">No clients here.</p>`; return; }
  const body = items.map((c) => {
    const [tone, label] = STATUS[c.status] || ["", c.status];
    const h = c.holding;
    const hold = h
      ? `${esc(h.check)}: ${esc(h.status)}${h.action ? `<div class="act">${esc(h.action)}</div>` : ""}${c.open > 1 ? `<div class="act">+${c.open - 1} more</div>` : ""}`
      : `<span class="note">${esc(c.note || "—")}</span>`;
    // The item open the longest, named when it is not the one shown as holding the client up.
    const L = c.longest;
    const since = L && L.since ? `<td class="since${c.stuck ? " old" : ""}">${esc(day(L.since))}<div class="d">${c.days ? c.days + " days" : "today"}</div>`
      + `${h && L.check !== h.check ? `<div class="w">${esc(L.check)}</div>` : ""}</td>` : `<td class="since">—</td>`;
    const links = [
      c.taskUrl ? `<a href="${esc(c.taskUrl)}" target="_blank" rel="noopener">TED task</a>` : "",
      c.jobId ? `<a href="/job?id=${encodeURIComponent(c.jobId)}">Build job</a>` : "",
      c.betaUrl ? `<a href="${esc(c.betaUrl)}" target="_blank" rel="noopener">Beta</a>` : "",
    ].join("");
    const open = state.open.has(String(c.clientId));
    const main = `<tr class="main${open ? " open" : ""}" data-id="${esc(c.clientId)}">
      <td class="name">${esc(c.name)}<div class="sub">TED ${esc(c.clientId)}</div></td>
      <td><span class="pill ${tone}">${esc(label)}</span>${c.stuck ? '<span class="stuckflag">Stuck</span>' : ""}</td>
      <td class="hold">${hold}</td>
      <td>${c.whos.map((w) => `<span class="who">${esc(w)}</span>`).join("") || "—"}</td>
      ${since}
      <td class="links">${links}</td></tr>`;
    const detail = open ? `<tr class="detail"><td colspan="6">${c.rows.length ? rowsTable(c.rows) : `<p class="note">${esc(c.note || "No readiness table for this client.")}</p>`}
      <div class="detail-foot">Checked ${esc(relTime(c.at))}<button class="btn sm" data-recheck="${esc(c.clientId)}">${svg("refresh", 14)}Check again</button></div></td></tr>` : "";
    return main + detail;
  }).join("");
  $("list").innerHTML = `<table class="pl"><tr><th>Client</th><th>Status</th><th>What's holding it</th><th>Who</th><th>Since</th><th></th></tr>${body}</table>`;
  $("foot").textContent = `${items.length} of ${DATA.clients.length} clients shown. Stuck = blocked or waiting on the same item for ${DATA.stuckDays} days or more. `
    + `Test clients and clients on hold are not checked; "Done" means the beta site is already built.`;
}

function render() { meta(); tiles(); whoBar(); list(); }

async function load() {
  try {
    DATA = await getJSON("/api/pipeline");
    render();
    clearTimeout(polling);
    if (DATA.running) polling = setTimeout(load, 30000);
  } catch (e) {
    $("list").innerHTML = `<p class="empty">Could not load the pipeline: ${esc(e.message)}</p>`;
  }
}

document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-tile]");
  if (t) { state.tile = state.tile === t.dataset.tile ? "" : t.dataset.tile; tiles(); list(); return; }
  const w = e.target.closest("[data-who]");
  if (w) { state.who = w.dataset.who; whoBar(); list(); return; }
  const rc = e.target.closest("[data-recheck]");
  if (rc) {
    rc.disabled = true; rc.innerHTML = `<span class="spin"></span>Checking…`;
    try { await postJSON("/api/readiness/sweep", { clientId: rc.dataset.recheck }); toast("Checked again"); }
    catch (err) { toast("Could not check: " + err.message); }
    return load();
  }
  if (e.target.closest("#runAll")) {
    try { await postJSON("/api/readiness/sweep", {}); toast("Checking every client: about 20 minutes"); }
    catch (err) { toast("Could not start: " + err.message); }
    return load();
  }
  if (e.target.closest("a")) return;
  const row = e.target.closest("tr.main");
  if (row) {
    const id = row.dataset.id;
    if (state.open.has(id)) state.open.delete(id); else state.open.add(id);
    list();
  }
});
$("q").addEventListener("input", (e) => { state.q = e.target.value.trim(); list(); });

ensureAuth().then((ok) => {
  if (!ok) { $("list").innerHTML = '<p class="empty">Unauthorized: reload and enter the admin password.</p>'; return; }
  load();
});
