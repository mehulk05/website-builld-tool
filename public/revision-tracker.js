// Run Automation page (/revision-tracker). Paste a TED link, run it, watch the runs.
// A run started here posts nothing in TED: its result, questions and Undo live on this page.
(function () {
  const TED = "https://ted.growth99.com/dashboard/tasks/";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const store = { get(k, d) { try { return localStorage.getItem(k) || d; } catch (_) { return d; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} } };
  const me = () => store.get("g99UserName", "");
  const UNDO = { undoing: ["Undoing…", "accent"], undone: ["Undone", ""], failed: ["Undo failed", "bad"], cancelled: ["Undo cancelled", ""] };

  let RUNS = [];
  const view = { who: store.get("g99RunWho", "all"), st: "all", q: "" };
  const opened = new Set();     // requests expanded with "Show more"
  let msgTimer = null;

  // ---- what a run is, in plain words -------------------------------------
  const isLive = (x) => ["queued", "running", "resuming"].includes(x.status);
  function needsAnswer(x) {
    const qs = (x.result && x.result.questions) || [];
    if (!qs.length || !x.manual || isLive(x)) return false;
    return !x.answerRun || ["error", "cancelled"].includes(x.answerRun.status);
  }
  // Ask first: read against the site before it runs, then waiting for the team.
  const isChecking = (x) => x.status === "checking";
  const isWaiting = (x) => x.status === "awaiting-answers" && (x.preQuestions || []).length > 0;
  // [label, pill class, filter group]
  function statusOf(x) {
    if (isChecking(x)) return ["Checking request", "accent", "running"];
    if (isWaiting(x)) return ["Needs your answer", "warn", "answer"];
    if (x.status === "queued") return ["Queued", "accent", "running"];
    if (isLive(x)) return ["Running", "accent", "running"];
    if (needsAnswer(x)) return ["Needs your answer", "warn", "answer"];
    if (x.status === "cancelled") return ["Cancelled", "", "failed"];
    if (["error", "failed"].includes(x.status)) return ["Failed", "bad", "failed"];
    if (x.status === "paused") return ["Paused", "warn", "running"];
    const r = x.result;
    if (r && (r.questions || []).length && x.answerRun) return ["Answered", "accent", "done"];
    if (r && r.total && r.done < r.total) return [r.done ? "Partly done" : "Not done", "warn", "done"];
    return ["Done", "good", "done"];
  }

  function when(iso) {
    if (!iso) return "";
    const d = new Date(iso), today = new Date();
    const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    if (d.toDateString() === today.toDateString()) return "Today, " + time;
    return d.toLocaleDateString(undefined, { day: "numeric", month: "short" }) + ", " + time;
  }
  function took(x) {
    if (!x.startedAt) return x.status === "queued" ? "waiting" : isWaiting(x) ? "not started" : "";
    const end = x.finishedAt ? new Date(x.finishedAt) : new Date();
    const m = Math.max(0, Math.round((end - new Date(x.startedAt)) / 60000));
    return (x.finishedAt ? "" : "running ") + m + " min";
  }
  const firstName = (n) => String(n || "").trim().split(/\s+/)[0] || "";

  function showMsg(kind, html, { stay = kind === "bad" } = {}) {
    const m = $("msg"); m.className = "msg " + kind; m.innerHTML = html; m.hidden = false;
    clearTimeout(msgTimer);
    if (!stay) msgTimer = setTimeout(() => { m.hidden = true; }, 8000);
  }

  // ---- cells --------------------------------------------------------------
  function requestCell(x) {
    if (x.answers && x.answers.length) {
      return `<span class="ttl">Answers to the earlier run's questions</span>
        <ul class="qa">${x.answers.map((a) => `<li><span>${esc(a.q)}</span>${esc(a.a)}</li>`).join("")}</ul>`;
    }
    let body = String(x.request || "");
    // The request text starts with the task title again; say it once.
    if (x.title && body.startsWith(x.title)) body = body.slice(x.title.length).trim();
    // The answers given before the run are part of its request now: shown once, below it.
    const cut = body.indexOf("\n\nANSWERS FROM THE TEAM");
    if (cut >= 0) body = body.slice(0, cut);
    const long = body.length > 170;
    const pre = (x.preAnswers || []).length
      ? `<ul class="qa">${x.preAnswers.map((a) => `<li><span>${esc(a.q)}</span>${a.type === "code" ? "(embed code given)" : esc(a.a)}</li>`).join("")}</ul>` : "";
    return `${x.title ? `<span class="ttl">${esc(x.title)}</span>` : ""}<span class="body">${esc(body)}</span>`
      + (long ? `<button type="button" class="more" data-more="${esc(x.jobId)}">${opened.has(x.jobId) ? "Show less" : "Show more"}</button>` : "") + pre;
  }
  function statusCell(x, label, cls) {
    let extra = "";
    if (isChecking(x)) extra = `<span class="sub">Reading the request against the site${x.preflight && x.preflight.round > 1 ? " again, with your answers" : ""}. Nothing changed yet.</span>`;
    else if (isWaiting(x)) extra = `<span class="sub">Nothing changed yet. It runs once you answer.</span>`;
    else if (isLive(x) && x.stepTotal) {
      const pct = Math.max(4, Math.min(100, Math.round(((x.stepNo - 1) / x.stepTotal) * 100)));
      extra = `<span class="sub">Step ${x.stepNo} of ${x.stepTotal}${x.step ? " · " + esc(x.step) : ""}</span><div class="prog" aria-hidden="true"><i style="width:${pct}%"></i></div>`;
    }
    return `<span class="pill ${cls}">${esc(label)}</span>${extra}`;
  }
  function resultCell(x) {
    if (isWaiting(x)) {
      const qs = x.preQuestions, c = (x.preflight && x.preflight.counts) || null;
      return `<b class="preq">${qs.length} question${qs.length > 1 ? "s" : ""} before it runs</b>`
        + (c ? `<span class="sub">${c.do} change${c.do === 1 ? "" : "s"} ready${c.person ? ` · ${c.person} for a person` : ""}</span>` : "")
        + `<ul class="open">${qs.slice(0, 4).map((q) => `<li>${esc(q.item || q.q)}</li>`).join("")}${qs.length > 4 ? `<li>and ${qs.length - 4} more</li>` : ""}</ul>`
        + `<button type="button" class="btn primary sm ask" data-ask="${esc(x.jobId)}">Answer ${qs.length > 1 ? "all " + qs.length : "it"}</button>`;
    }
    if (isChecking(x)) return `<span class="hint">Questions, if any, show here before anything runs.</span>`;
    const r = x.result;
    if (!r) return x.error ? "" : (x.status === "done" ? `<span class="hint">Done</span>` : "");
    const list = (arr, cls) => arr.length ? `<ul class="${cls}">${arr.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : "";
    const qs = r.questions || [];
    let questions = "";
    if (qs.length && needsAnswer(x)) {
      questions = `<form class="answers" data-job="${esc(x.jobId)}">
        <div class="qhead">The agent needs your answer${qs.length > 1 ? "s" : ""}</div>
        ${qs.map((q) => `<label class="q"><span>${esc(q.q)}</span>
          <textarea class="ans" rows="2" data-n="${q.n}" data-key="${esc(x.jobId)}:${q.n}" placeholder="Your answer"></textarea></label>`).join("")}
        <button class="btn primary sm" type="submit">Send answer${qs.length > 1 ? "s" : ""} and run</button>
        <div class="amsg" hidden></div>
      </form>`;
    } else if (qs.length) {
      questions = list(qs.map((q) => "Question: " + q.q + (x.answerRun ? " (answered)" : "")), "open");
    }
    return `<b class="res">${r.done} of ${r.total} done</b>${list(r.doneTitles || [], "ok")}${list(r.open || [], "open")}${questions}`;
  }
  function actionsCell(x) {
    const out = [];
    // Only when the run changed something: a run that only asked questions has nothing to open.
    if (x.betaUrl && x.status === "done" && (x.prUrl || (x.pages || []).length)) {
      const base = x.betaUrl.replace(/\/$/, "");
      const page = (x.pages || [])[0] || "/";
      out.push(`<a class="lnk" href="${esc(base + page)}" target="_blank" rel="noopener" title="${esc(base + page)}">Open page</a>`);
    }
    out.push(`<a class="lnk" href="/job?id=${encodeURIComponent(x.jobId)}">Job</a>`);
    if (x.prUrl) out.push(`<a class="lnk" href="${esc(x.prUrl)}" target="_blank" rel="noopener">PR</a>`);
    let undo = "";
    if (x.undo) {
      const [label, cls] = UNDO[x.undo.status] || [x.undo.status, ""];
      undo = `<span class="pill ${cls}">${esc(label)}</span>`
        + (x.undo.status === "failed" && x.undoUrl ? `<a class="btn sm" href="${esc(x.undoUrl)}" target="_blank" rel="noopener">Try again</a>` : "");
    } else if (x.undoUrl) {
      undo = `<a class="btn sm" href="${esc(x.undoUrl)}" target="_blank" rel="noopener" title="Opens a confirm page. Nothing is posted in TED.">Undo</a>`;
    }
    return `<div class="grp">${out.join("")}${undo}</div>${x.undo && x.undo.error ? `<div class="err">${esc(x.undo.error)}</div>` : ""}`;
  }

  // ---- list ---------------------------------------------------------------
  function visible(x, { anyStatus = false } = {}) {
    if (view.who === "mine" && (!me() || x.by !== me())) return false;
    if (!anyStatus && view.st !== "all" && statusOf(x)[2] !== view.st) return false;
    if (view.q) {
      const hay = [x.businessName, x.taskId, x.commentId, x.title, x.request, ...(x.answers || []).map((a) => a.a)].join(" ").toLowerCase();
      if (!hay.includes(view.q)) return false;
    }
    return true;
  }

  function render() {
    // Typing an answer must survive the refresh: skip it while an answer box
    // has focus, and carry typed text over otherwise.
    if (document.activeElement && document.activeElement.classList.contains("ans")) return;
    const kept = {};
    document.querySelectorAll("#rows .ans").forEach((i) => { if (i.value) kept[i.dataset.key] = i.value; });

    // Counts follow the "All / Mine" choice and the search, not the status tab itself.
    const base = RUNS.filter((x) => visible(x, { anyStatus: true }));
    const n = { all: base.length, running: 0, answer: 0, done: 0, failed: 0 };
    for (const x of base) n[statusOf(x)[2]]++;
    document.querySelectorAll("#status [data-n]").forEach((el) => { el.textContent = n[el.dataset.n] || ""; });

    // An answer run sits right under the run whose questions it answers.
    const shown = RUNS.filter(visible);
    const byId = new Map(RUNS.map((x) => [x.jobId, x]));
    const kids = new Map();
    for (const x of shown) if (x.answerOf && byId.has(x.answerOf)) kids.set(x.answerOf, [...(kids.get(x.answerOf) || []), x]);
    const ordered = [];
    const add = (x) => { ordered.push(x); for (const k of kids.get(x.jobId) || []) add(k); };
    for (const x of shown) if (!(x.answerOf && byId.has(x.answerOf) && shown.includes(byId.get(x.answerOf)))) add(x);
    $("count").textContent = ordered.length;

    $("rows").innerHTML = ordered.length ? ordered.map((x) => {
      const [label, cls] = statusOf(x);
      const tedUrl = TED + x.taskId + (x.commentId ? "?tab=details&comment=" + x.commentId : "");
      const who = x.manual ? firstName(x.by) || "Someone" : "Auto (TED)";
      return `<tr class="${x.answerOf ? "child" : ""}">
        <td class="c-client"><b>${esc(x.businessName)}</b>
          <a class="sub mono" href="${esc(tedUrl)}" target="_blank" rel="noopener">TED ${esc(x.taskId)}${x.commentId ? " · comment" : ""} ↗</a>
          ${x.answerOf ? `<span class="tag">Answer run</span>` : ""}</td>
        <td class="req${opened.has(x.jobId) ? " open" : ""}">${requestCell(x)}${x.error ? `<div class="err">${esc(x.error)}</div>` : ""}</td>
        <td class="c-status">${statusCell(x, label, cls)}</td>
        <td class="result">${resultCell(x)}</td>
        <td class="c-started">${esc(when(x.createdAt))}<span class="sub">${esc([took(x), who].filter(Boolean).join(" · "))}</span></td>
        <td class="acts">${actionsCell(x)}</td>
      </tr>`;
    }).join("") : `<tr><td colspan="6" class="empty">${RUNS.length ? "No runs match these filters." : "No runs yet. Paste a TED link above to start one."}</td></tr>`;
    document.querySelectorAll("#rows .ans").forEach((i) => { if (kept[i.dataset.key]) i.value = kept[i.dataset.key]; });
  }

  async function load() {
    try {
      const r = await fetch("/api/revision-tracker/runs");
      if (!r.ok) throw new Error("HTTP " + r.status);
      RUNS = (await r.json()).runs || [];
      $("updated").textContent = "Updated " + new Date().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" });
      render();
    } catch (e) {
      $("updated").textContent = "Could not load runs: " + e.message;
    }
  }

  // ---- filters ------------------------------------------------------------
  function pick(groupId, attr, value) {
    document.querySelectorAll(`#${groupId} button`).forEach((b) => {
      const on = b.dataset[attr] === value;
      b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }
  $("who").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    view.who = b.dataset.who; store.set("g99RunWho", view.who); pick("who", "who", view.who); render();
  });
  $("status").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    view.st = b.dataset.st; pick("status", "st", view.st); render();
  });
  $("search").addEventListener("input", (e) => { view.q = e.target.value.trim().toLowerCase(); render(); });
  pick("who", "who", view.who);

  // ---- run a link ---------------------------------------------------------
  $("runForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const link = $("link").value.trim();
    if (!link) { showMsg("bad", "Paste a TED task link or a task id."); return; }
    const btn = $("runBtn");
    btn.disabled = true; btn.textContent = "Starting…";
    showMsg("info", "Reading the task in TED…", { stay: true });
    try {
      const r = await fetch("/api/revision-tracker/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ link, by: me() }) });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) { showMsg("bad", esc(out.error || "Could not start (HTTP " + r.status + ").")); return; }
      const job = `<a href="/job?id=${encodeURIComponent(out.jobId)}">Open the job</a>`;
      if (out.dedupe) showMsg("info", out.status === "awaiting-answers" ? `A run for task ${esc(out.taskId)} is waiting for your answers. Use its <b>Answer</b> button under Runs.` : `A run for task ${esc(out.taskId)} is already going. ${job}.`);
      else showMsg("ok", `Checking the request for <b>${esc(out.businessName)}</b> (task ${esc(out.taskId)}${out.commentId ? ", comment " + esc(out.commentId) : ""}) against the site. Any questions show at the top of Runs before anything changes; with none, it runs straight away.`);
      $("link").value = "";
      load();
    } catch (err) {
      showMsg("bad", "Could not reach the tool: " + esc(err.message));
    } finally {
      btn.disabled = false; btn.textContent = "Run Automation";
    }
  });

  // ---- ask first: every open question on one panel ------------------------
  // One field per question, shaped by what the answer is: a link (with the
  // site's own booking links one click away), a photo, embed code, words or a
  // choice. Typed answers are kept per run while the page is open.
  const drafts = new Map();          // jobId -> { n: value }
  const NEEDS_LABEL = { link: "Link", photo: "Photo", code: "Embed code", text: "Words", choice: "Choose one" };
  function fieldFor(q, x, val) {
    const t = (q.needs && q.needs.type) || "text";
    const id = `ask-${q.n}`;
    if (t === "link") {
      const chips = (x.bookingLinks || []).length
        ? `<div class="chips" aria-label="Links the site already uses">${x.bookingLinks.map((l) => `<button type="button" data-fill="${esc(l.url)}" title="${esc(l.url)}">Use “${esc(l.label)}” link${l.where === "header" ? " (header)" : ""}</button>`).join("")}</div>` : "";
      return `<input id="${id}" type="url" data-n="${q.n}" placeholder="https://… or /page-on-the-site/" value="${esc(val || "")}">${chips}`;
    }
    if (t === "photo") {
      return `<div class="photo"><input id="${id}" type="file" accept="image/png,image/jpeg,image/gif,image/webp" data-n="${q.n}" data-photo="1">
        ${val ? `<img src="${esc(val)}" alt=""><span>Uploaded</span>` : `<span>PNG, JPEG, GIF or WebP</span>`}</div><input type="hidden" data-n="${q.n}" data-val="1" value="${esc(val || "")}">`;
    }
    if (t === "code") return `<textarea id="${id}" class="code" rows="6" data-n="${q.n}" spellcheck="false" placeholder="Paste the embed code exactly as the provider gives it">${esc(val || "")}</textarea>`;
    if (t === "choice" && (q.needs.options || []).length) {
      return `<div class="opts" role="radiogroup">${q.needs.options.map((o) => `<label><input type="radio" name="${id}" data-n="${q.n}" value="${esc(o)}"${val === o ? " checked" : ""}> <span>${esc(o)}</span></label>`).join("")}</div>`;
    }
    return `<textarea id="${id}" rows="3" data-n="${q.n}" placeholder="Your answer">${esc(val || "")}</textarea>`;
  }
  function openAsk(jobId) {
    const x = RUNS.find((r) => r.jobId === jobId);
    if (!x || !isWaiting(x)) return;
    const d = drafts.get(jobId) || {};
    drafts.set(jobId, d);
    const qs = x.preQuestions;
    const scrim = document.createElement("div");
    scrim.className = "g99scrim";
    scrim.innerHTML = `<form class="g99panel ask" role="dialog" aria-modal="true" aria-labelledby="askTitle" novalidate>
      <div class="pb">
        <div><h2 id="askTitle">${esc(x.businessName)}: ${qs.length} question${qs.length > 1 ? "s" : ""} before it runs</h2>
        <p class="lead">Nothing has changed on the site yet. Answer these and the run starts once; anything your answers leave open is asked here again first.</p></div>
        ${qs.map((q) => `<div class="askq" data-q="${q.n}">
          <div class="it"><span>${q.n}. ${esc(q.item || "")}</span><span class="kind">${esc(NEEDS_LABEL[(q.needs && q.needs.type) || "text"] || "")}</span></div>
          <label class="qt" for="ask-${q.n}">${esc(q.q)}</label>
          ${q.quote ? `<div class="quote">${esc(q.quote)}</div>` : ""}
          ${fieldFor(q, x, d[q.n])}
          <div class="bad" hidden></div>
        </div>`).join("")}
      </div>
      <div class="pf"><span class="amsg" role="alert"></span>
        <button type="button" class="btn" data-x="close">Close</button>
        <button type="submit" class="btn primary">Send answers and start</button></div>
    </form>`;
    const form = scrim.querySelector("form");
    const close = () => { window.removeEventListener("keydown", onKey, true); scrim.remove(); };
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); close(); } };
    const valueOf = (n) => {
      const box = form.querySelector(`.askq[data-q="${n}"]`);
      const hidden = box.querySelector("[data-val]");
      if (hidden) return hidden.value.trim();
      const radio = box.querySelector("input[type=radio]:checked");
      if (box.querySelector("input[type=radio]")) return radio ? radio.value : "";
      const f = box.querySelector("[data-n]");
      return f ? f.value.trim() : "";
    };
    scrim.addEventListener("click", (e) => { if (e.target === scrim) close(); });
    form.querySelector('[data-x="close"]').onclick = close;
    form.addEventListener("input", (e) => {
      const n = e.target.dataset && e.target.dataset.n;
      if (n && !e.target.dataset.photo) d[n] = e.target.type === "radio" ? e.target.value : e.target.value;
    });
    form.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-fill]");
      if (!chip) return;
      const input = chip.closest(".askq").querySelector("input[type=url]");
      input.value = chip.dataset.fill; d[input.dataset.n] = input.value; input.focus();
    });
    form.addEventListener("change", async (e) => {
      const f = e.target;
      if (!f.dataset || !f.dataset.photo || !f.files || !f.files[0]) return;
      const box = f.closest(".askq"), bad = box.querySelector(".bad"), note = box.querySelector(".photo span");
      bad.hidden = true; note.textContent = "Uploading…";
      try {
        const dataBase64 = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error("could not read the file")); r.readAsDataURL(f.files[0]); });
        const r = await fetch("/api/upload-attachment", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ filename: f.files[0].name, dataBase64 }) });
        const out = await r.json().catch(() => ({}));
        if (!r.ok || !out.url) throw new Error(out.error || "upload failed (HTTP " + r.status + ")");
        box.querySelector("[data-val]").value = out.url; d[f.dataset.n] = out.url;
        let img = box.querySelector(".photo img");
        if (!img) { img = document.createElement("img"); img.alt = ""; note.before(img); }
        img.src = out.url; note.textContent = "Uploaded";
      } catch (err) { note.textContent = ""; bad.textContent = err.message; bad.hidden = false; }
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = form.querySelector(".amsg");
      msg.textContent = "";
      form.querySelectorAll(".askq .bad").forEach((b) => { b.hidden = true; });
      const answers = qs.map((q) => ({ n: q.n, a: valueOf(q.n) }));
      const missing = answers.find((a) => !a.a);
      if (missing) {
        const box = form.querySelector(`.askq[data-q="${missing.n}"]`), bad = box.querySelector(".bad");
        bad.textContent = "This one still needs an answer."; bad.hidden = false;
        box.scrollIntoView({ block: "center", behavior: "smooth" });
        const f = box.querySelector("input:not([type=hidden]), textarea"); if (f) f.focus();
        return;
      }
      const btn = form.querySelector("button[type=submit]");
      btn.disabled = true; btn.textContent = "Sending…";
      try {
        const r = await fetch("/api/revision-tracker/answer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jobId, by: me(), answers }) });
        const out = await r.json().catch(() => ({}));
        if (!r.ok) { msg.textContent = out.error || "Could not send (HTTP " + r.status + ")."; btn.disabled = false; btn.textContent = "Send answers and start"; return; }
        drafts.delete(jobId);
        close();
        showMsg("ok", `Answers sent for <b>${esc(x.businessName)}</b>. It checks the request once more with them and starts as soon as nothing is left to ask.`);
        load();
      } catch (err) {
        msg.textContent = "Could not reach the tool: " + err.message;
        btn.disabled = false; btn.textContent = "Send answers and start";
      }
    });
    window.addEventListener("keydown", onKey, true);
    document.body.appendChild(scrim);
    const first = form.querySelector(".askq input:not([type=hidden]), .askq textarea");
    if (first) first.focus();
  }

  // ---- rows: show more, answers --------------------------------------------
  $("rows").addEventListener("click", (e) => {
    const ask = e.target.closest("[data-ask]");
    if (ask) { openAsk(ask.dataset.ask); return; }
    const b = e.target.closest(".more"); if (!b) return;
    const id = b.dataset.more;
    opened.has(id) ? opened.delete(id) : opened.add(id);
    render();
  });
  $("rows").addEventListener("input", (e) => { const f = e.target.closest("form.answers"); if (f) f.querySelector(".amsg").hidden = true; });
  $("rows").addEventListener("submit", async (e) => {
    const form = e.target.closest("form.answers");
    if (!form) return;
    e.preventDefault();
    const msg = form.querySelector(".amsg");
    const boxes = [...form.querySelectorAll(".ans")];
    const empty = boxes.find((b) => !b.value.trim());
    if (empty) { msg.className = "amsg err"; msg.textContent = "Answer every question first."; msg.hidden = false; empty.focus(); return; }
    const btn = form.querySelector("button");
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = "Starting…";
    try {
      const r = await fetch("/api/revision-tracker/answer", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: form.dataset.job, by: me(), answers: boxes.map((b) => ({ n: Number(b.dataset.n), a: b.value.trim() })) }) });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) { msg.className = "amsg err"; msg.textContent = out.error || "Could not start (HTTP " + r.status + ")."; msg.hidden = false; btn.disabled = false; btn.textContent = label; return; }
      boxes.forEach((b) => { b.value = ""; b.blur(); });
      showMsg("ok", `Answers sent. A new run started for <b>${esc(out.businessName)}</b>; it is listed under the first one.`);
      load();
    } catch (err) {
      msg.className = "amsg err"; msg.textContent = "Could not reach the tool: " + err.message; msg.hidden = false;
      btn.disabled = false; btn.textContent = label;
    }
  });

  // Refresh at once when the tab comes back into view: a hidden tab's timer is slowed down.
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
  load();
  setInterval(load, 10000);
})();
