// Novamira sites: paste logins to connect many sites, and see / re-check / forget
// the connected ones. Talks to /api/novamira/* (lib/novamira/routes.js).
"use strict";

const { esc, relTime, getJSON, postJSON, authHeaders, ensureAuth, toast } = window.G99;
const $ = (id) => document.getElementById(id);
const BATCH = 4;   // sites per request, so a long list shows progress and no request runs for minutes

const hostOf = (u) => { try { return new URL(u).host; } catch (e) { return String(u || ""); } };

/**
 * One site per line: "url, user, password" (commas or tabs). Application Passwords
 * contain spaces, so a line with neither is split as url, user, then the rest.
 * @returns {{sites: {siteUrl, username, appPassword}[], bad: number[]}} bad = 1-based line numbers
 */
function parse(text) {
  const sites = [], bad = [], seen = new Set();
  String(text || "").split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    let parts = /[,\t]/.test(line) ? line.split(/[,\t]/).map((s) => s.trim()) : null;
    if (!parts) { const m = line.split(/\s+/); parts = [m[0], m[1], m.slice(2).join(" ")]; }
    let [url, user, ...rest] = parts;
    const pass = rest.join(" ").trim();
    if (url && !/^https?:\/\//i.test(url)) url = "https://" + url;
    let ok = false;
    try { const h = new URL(url).hostname; ok = !!((h.includes(".") || h === "localhost") && user && pass); } catch (e) { ok = false; }
    if (!ok) { bad.push(i + 1); return; }
    const host = new URL(url).host.toLowerCase();
    if (seen.has(host)) return;
    seen.add(host);
    sites.push({ siteUrl: new URL(url).origin, username: user, appPassword: pass });
  });
  return { sites, bad };
}

function showParsed() {
  const { sites, bad } = parse($("paste").value);
  const el = $("parsed");
  if (!sites.length && !bad.length) { el.textContent = ""; el.className = "hint"; return; }
  el.className = bad.length ? "hint bad" : "hint";
  el.textContent = `${sites.length} site${sites.length === 1 ? "" : "s"} ready` + (bad.length ? ` · line${bad.length === 1 ? "" : "s"} ${bad.join(", ")} not understood (need url, user, password)` : "");
}

const PILL = { connected: ["good", "Connected"], auth_failed: ["bad", "Login refused"], unreachable: ["warn", "Unreachable"], error: ["bad", "Error"] };
const pill = (status) => { const [c, l] = PILL[status] || ["", status || "?"]; return `<span class="pill ${c}">${esc(l)}</span>`; };

function resultsTable(rows) {
  const done = rows.filter((r) => r.state !== "waiting" && r.state !== "running");
  const ok = rows.filter((r) => r.ok).length;
  const fail = done.length - ok;
  return `
    <div class="tiles" style="margin-top:16px">
      <div class="tile"><b>${rows.length}</b><span>Sites</span></div>
      <div class="tile good"><b>${ok}</b><span>Connected</span></div>
      <div class="tile bad"><b>${fail}</b><span>Failed</span></div>
      <div class="tile"><b>${rows.length - done.length}</b><span>Still to do</span></div>
    </div>
    <div class="tablewrap"><table>
      <thead><tr><th>Site</th><th>Result</th><th>Details</th></tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td class="host">${esc(hostOf(r.siteUrl))}</td>
        <td>${r.state === "waiting" ? '<span class="pill">Waiting</span>' : r.state === "running" ? '<span class="pill accent"><span class="spin"></span>Connecting</span>' : r.ok ? '<span class="pill good">Connected</span>' : '<span class="pill bad">Failed</span>'}</td>
        <td class="${r.ok || !r.error ? "muted" : "err"}">${r.ok ? `abilities ${esc(r.abilitiesVersion || "?")} (${esc(r.install || "")})` : esc(r.error || "")}</td>
      </tr>`).join("")}</tbody>
    </table></div>`;
}

let busy = false;
async function connect() {
  if (busy) return;
  const { sites, bad } = parse($("paste").value);
  if (!sites.length) { toast(bad.length ? "No line could be read: use url, user, password" : "Paste at least one site"); return; }
  busy = true;
  $("go").disabled = true;
  $("paste").value = "";            // the passwords leave the page's form as soon as they are sent
  showParsed();
  const rows = sites.map((s) => ({ siteUrl: s.siteUrl, state: "waiting" }));
  const paint = () => { $("results").innerHTML = resultsTable(rows); };
  paint();
  try {
    for (let i = 0; i < sites.length; i += BATCH) {
      const chunk = sites.slice(i, i + BATCH);
      chunk.forEach((_, k) => { rows[i + k].state = "running"; });
      paint();
      let answer;
      try {
        answer = await postJSON("/api/novamira/connect-many", { sites: chunk });
      } catch (e) {
        answer = { results: chunk.map((s) => ({ siteUrl: s.siteUrl, ok: false, error: e.message || "request failed" })) };
      }
      chunk.forEach((s, k) => {
        const r = (answer.results || [])[k] || { ok: false, error: "no answer" };
        rows[i + k] = { ...r, siteUrl: r.siteUrl || s.siteUrl, state: "done" };
      });
      paint();
    }
    const ok = rows.filter((r) => r.ok).length;
    toast(`${ok} of ${rows.length} connected`);
  } finally {
    sites.length = 0;
    busy = false;
    $("go").disabled = false;
    loadSites();
  }
}

async function loadSites() {
  let d;
  try { d = await getJSON("/api/novamira/sites"); }
  catch (e) { $("sites").innerHTML = `<p class="empty">Could not load: ${esc(e.message)}</p>`; return; }
  $("ver").textContent = d.abilitiesVersion ? `This build installs abilities ${d.abilitiesVersion}` : "";
  $("store").innerHTML = !d.canStore
    ? `<div class="warnbox">NOVAMIRA_SECRET_KEY is not set on this server, so no site can be connected.</div>`
    : !d.persistent ? `<div class="warnbox">No database: connections are kept in memory and are lost when the server restarts.</div>` : "";
  const sites = d.sites || [];
  if (!sites.length) { $("sites").innerHTML = `<p class="empty">No site connected yet.</p>`; return; }
  $("sites").innerHTML = `<div class="tablewrap"><table>
    <thead><tr><th>Site</th><th>Status</th><th>Abilities</th><th>User</th><th>Checked</th><th></th></tr></thead>
    <tbody>${sites.map((s) => `<tr>
      <td class="host"><a href="${esc(s.siteUrl)}" target="_blank" rel="noopener">${esc(hostOf(s.siteUrl))}</a>${s.lastError && s.status !== "connected" ? `<div class="hint bad" style="font-weight:500">${esc(s.lastError.slice(0, 200))}</div>` : ""}</td>
      <td>${pill(s.status)}</td>
      <td class="muted">${esc(s.abilitiesVersion || "-")}${d.abilitiesVersion && s.abilitiesVersion && s.abilitiesVersion !== d.abilitiesVersion ? ' <span class="pill warn">update</span>' : ""}</td>
      <td class="muted">${esc(s.username || "")}</td>
      <td class="muted">${esc(relTime(s.checkedAt) || "-")}</td>
      <td class="act">
        <button class="btn sm" data-ensure="${esc(s.siteUrl)}">Re-check</button>
        <button class="btn sm danger" data-forget="${esc(s.siteUrl)}">Forget</button>
      </td>
    </tr>`).join("")}</tbody>
  </table></div>`;
}

async function onSitesClick(e) {
  const ensure = e.target.closest("[data-ensure]");
  const forget = e.target.closest("[data-forget]");
  if (ensure) {
    ensure.disabled = true; ensure.textContent = "Checking…";
    try { const r = await postJSON("/api/novamira/ensure", { siteUrl: ensure.dataset.ensure }); toast(`${hostOf(ensure.dataset.ensure)}: ok, abilities ${r.install && r.install.version} (${r.install && r.install.action})`); }
    catch (err) { toast(`${hostOf(ensure.dataset.ensure)}: ${err.message}`); }
    loadSites();
  } else if (forget) {
    const url = forget.dataset.forget;
    const sure = await window.G99.confirm({ title: `Forget ${hostOf(url)}?`, body: "The build tool deletes its stored login for this site and stops reading it in edit runs. Nothing on the site changes; connect it again any time.", confirmLabel: "Forget", tone: "danger" });
    if (!sure) return;
    const r = await fetch(`/api/novamira/site?siteUrl=${encodeURIComponent(url)}`, { method: "DELETE", headers: authHeaders() });
    toast(r.ok ? `${hostOf(url)} forgotten` : `Could not forget (HTTP ${r.status})`);
    loadSites();
  }
}

(async function init() {
  await ensureAuth();
  $("paste").addEventListener("input", showParsed);
  $("go").addEventListener("click", connect);
  $("sites").addEventListener("click", onSitesClick);
  loadSites();
})();

