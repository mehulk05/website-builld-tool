// Run Automation page (/revision-tracker). Paste a TED link, run it, watch the runs.
// A run started here posts nothing in TED: its result and its Undo live on this page.
(function () {
  const TED = "https://ted.growth99.com/dashboard/tasks/";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const PILL = { queued: ["Queued", "accent"], running: ["Running", "accent"], done: ["Done", "good"], completed: ["Done", "good"],
    failed: ["Failed", "bad"], error: ["Failed", "bad"], cancelled: ["Cancelled", ""], paused: ["Paused", "warn"], resuming: ["Running", "accent"] };
  const UNDO = { undoing: ["Undoing…", "accent"], undone: ["Undone", ""], failed: ["Undo failed", "bad"], cancelled: ["Undo cancelled", ""] };

  function when(iso) {
    if (!iso) return "";
    return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  }
  function took(r) {
    if (!r.startedAt) return "";
    const end = r.finishedAt ? new Date(r.finishedAt) : new Date();
    const m = Math.max(0, Math.round((end - new Date(r.startedAt)) / 60000));
    return (r.finishedAt ? "took " : "running ") + m + " min";
  }
  function showMsg(kind, html) { const m = $("msg"); m.className = "msg " + kind; m.innerHTML = html; m.hidden = false; }

  function resultCell(x) {
    const r = x.result;
    if (!r) return x.status === "done" ? `<span class="hint">Done</span>` : "";
    const list = (arr, cls) => arr.length ? `<ul class="${cls}">${arr.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : "";
    return `<b class="res">${r.done} / ${r.total}</b>${list(r.doneTitles || [], "ok")}${list(r.open || [], "open")}`;
  }
  function undoCell(x) {
    if (x.undo) {
      const [label, cls] = UNDO[x.undo.status] || [x.undo.status, ""];
      return `<span class="pill ${cls}">${esc(label)}</span>${x.undo.error ? `<div class="err">${esc(x.undo.error)}</div>` : ""}`
        + (x.undo.status === "failed" && x.undoUrl ? `<a class="btn sm" href="${esc(x.undoUrl)}" target="_blank" rel="noopener">Try again</a>` : "");
    }
    if (x.undoUrl) return `<a class="btn sm" href="${esc(x.undoUrl)}" target="_blank" rel="noopener" title="Opens a confirm page. Nothing is posted in TED.">Undo</a>`;
    return "";
  }

  async function load() {
    try {
      const r = await fetch("/api/revision-tracker/runs");
      if (!r.ok) throw new Error("HTTP " + r.status);
      const { runs } = await r.json();
      $("count").textContent = runs.length;
      $("updated").textContent = "Updated " + new Date().toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      $("rows").innerHTML = runs.length ? runs.map((x) => {
        const [label, cls] = PILL[x.status] || [x.status, ""];
        const tedUrl = TED + x.taskId + (x.commentId ? "?tab=details&comment=" + x.commentId : "");
        return `<tr>
          <td class="c-client"><b>${esc(x.businessName)}</b>${x.betaUrl ? `<a class="sub mono" href="${esc(x.betaUrl)}" target="_blank" rel="noopener">${esc(x.betaUrl.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</a>` : ""}</td>
          <td class="c-ted"><a class="mono" href="${esc(tedUrl)}" target="_blank" rel="noopener">${esc(x.taskId)}${x.commentId ? " · c" + esc(x.commentId) : ""} ↗</a></td>
          <td class="req">${x.title ? `<b>${esc(x.title)}</b>` : ""}${esc(x.request)}${x.error ? `<div class="err">${esc(x.error)}</div>` : ""}</td>
          <td class="c-status"><span class="pill ${cls}">${esc(label)}</span>${["running", "queued"].includes(x.status) && x.step ? `<span class="sub">${esc(x.step)}</span>` : ""}</td>
          <td class="result">${resultCell(x)}</td>
          <td class="mono c-started">${esc(when(x.createdAt))}<span class="sub">${esc(took(x))}</span><span class="sub">${x.manual ? esc((x.by || "Someone") + " · manual") : "Auto · TED"}</span></td>
          <td class="links"><a href="/job?id=${encodeURIComponent(x.jobId)}">Job</a>${x.prUrl ? `<a href="${esc(x.prUrl)}" target="_blank" rel="noopener">PR</a>` : ""}</td>
          <td class="undo">${undoCell(x)}</td>
        </tr>`;
      }).join("") : `<tr><td colspan="8" class="empty">No runs yet. Paste a TED link above to start one.</td></tr>`;
    } catch (e) {
      $("updated").textContent = "Could not load runs: " + e.message;
    }
  }

  $("runForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const link = $("link").value.trim();
    if (!link) { showMsg("bad", "Paste a TED task link or a task id."); return; }
    const btn = $("runBtn");
    btn.disabled = true; btn.textContent = "Starting…";
    showMsg("info", "Reading the task in TED…");
    try {
      const by = (() => { try { return localStorage.getItem("g99UserName") || ""; } catch (_) { return ""; } })();
      const r = await fetch("/api/revision-tracker/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ link, by }) });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) { showMsg("bad", esc(out.error || "Could not start (HTTP " + r.status + ").")); return; }
      const job = `<a href="/job?id=${encodeURIComponent(out.jobId)}">open the job</a>`;
      if (out.dedupe) showMsg("info", `A run for task ${esc(out.taskId)} is already going. ${job}.`);
      else showMsg("ok", `Started for <b>${esc(out.businessName)}</b> (task ${esc(out.taskId)}${out.commentId ? ", comment " + esc(out.commentId) : ""}). It shows in Runs below. You can also ${job}.`);
      $("link").value = "";
      load();
    } catch (err) {
      showMsg("bad", "Could not reach the tool: " + esc(err.message));
    } finally {
      btn.disabled = false; btn.textContent = "Run Automation";
    }
  });

  // Refresh at once when the tab comes back into view: a hidden tab's timer is slowed down.
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
  load();
  setInterval(load, 10000);
})();
