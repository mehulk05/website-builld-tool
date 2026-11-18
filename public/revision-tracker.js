// Run Automation page (/revision-tracker). Paste a TED link, run it, watch the runs.
// A run started here posts nothing in TED: its result, questions and Undo live on this page.
(function () {
  const TED = "https://ted.growth99.com/dashboard/tasks/";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const store = { get(k, d) { try { return localStorage.getItem(k) || d; } catch (_) { return d; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} } };
  const me = () => store.get("g99UserName", "");
  // Date filters: Today / last 7 days / last 30 days / everything. The server
  // filters (?since=), from local midnight so "Today" is the viewer's day.
  const PERIOD_DAYS = { today: 0, "7d": 6, "30d": 29 };
  const PERIODS = [...Object.keys(PERIOD_DAYS), "all"];
  const PERIOD_WORDS = { today: "today", "7d": "in the last 7 days", "30d": "in the last 30 days", all: "" };
  function sinceOf(per) {
    if (!(per in PERIOD_DAYS)) return null;
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - PERIOD_DAYS[per]);
    return d.toISOString();
  }
  const storedPeriod = (k, d) => { const v = store.get(k, d); return PERIODS.includes(v) ? v : d; };
  const UNDO = { undoing: ["Undoing…", "accent"], undone: ["Undone", ""], failed: ["Undo failed", "bad"], cancelled: ["Undo cancelled", ""] };

  let RUNS = [];
  const view = { who: store.get("g99RunWho", "all"), st: "all", from: "all", q: "" };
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
  // What the check found by itself on the site or earlier in the task, with where:
  // a person can see it is a fact, not a guess, before and after the run.
  function foundList(x) {
    const f = (x.preflight && x.preflight.found) || [];
    if (!f.length) return "";
    return `<details class="found"><summary>Found by itself: ${f.length}</summary><ul>${f.map((y) => `<li>${esc(y.item)}<span class="sub">from ${esc(y.source)}</span></li>`).join("")}</ul></details>`;
  }
  function resultCell(x) {
    if (isWaiting(x)) {
      const qs = x.preQuestions, c = (x.preflight && x.preflight.counts) || null;
      return `<b class="preq">${qs.length} question${qs.length > 1 ? "s" : ""} before it runs</b>`
        + (c ? `<span class="sub">${c.do} change${c.do === 1 ? "" : "s"} ready${c.person ? ` · ${c.person} for a person` : ""}</span>` : "")
        + `<ul class="open">${qs.slice(0, 4).map((q) => `<li>${esc(q.item || q.q)}</li>`).join("")}${qs.length > 4 ? `<li>and ${qs.length - 4} more</li>` : ""}</ul>`
        + `<button type="button" class="btn primary sm ask" data-ask="${esc(x.jobId)}">Answer ${qs.length > 1 ? "all " + qs.length : "it"}</button>`
        + foundList(x);
    }
    if (isChecking(x)) return `<span class="hint">Questions, if any, show here before anything runs.</span>`;
    const r = x.result;
    if (!r) return x.error ? "" : (x.status === "done" ? `<span class="hint">Done</span>` + foundList(x) : foundList(x));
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
    return `<b class="res">${r.done} of ${r.total} done</b>${list(r.doneTitles || [], "ok")}${list(r.open || [], "open")}${questions}${foundList(x)}`;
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
    if (view.from !== "all" && runFrom(x) !== view.from) return false;
    if (view.q) {
      const hay = [x.businessName, x.taskId, x.commentId, x.title, x.request, x.by, ...(x.answeredBy || []), x.queue && x.queue.chatAuthor,
        ...(x.answers || []).map((a) => a.a)].join(" ").toLowerCase();
      if (!hay.includes(view.q)) return false;
    }
    return true;
  }

  // Where a run came from: the queue (a chat request) or a pasted link. An answer run follows its first run.
  const runFrom = (x) => (x.runFrom === "queue" ? "queue" : "link");
  // Who ran it, where it came from, who answered its questions, and when.
  function byCell(x) {
    const from = x.runFrom === "queue"
      ? `From the queue${x.queue && x.queue.chatAuthor ? ` · ${esc(firstName(x.queue.chatAuthor))}'s chat request${x.queue.chatAt ? ", " + esc(when(x.queue.chatAt)) : ""}` : ""}`
      : x.runFrom === "answers" ? "Answers to an earlier run" : "Pasted link";
    const answered = (x.answeredBy || []).filter(Boolean);
    return `<span class="by">${esc(x.by || "Someone")}</span>`
      + `<span class="sub">${from}</span>`
      + (answered.length ? `<span class="sub">Answered by ${esc(answered.join(", "))}</span>` : "")
      + `<span class="sub">${esc([when(x.createdAt), took(x)].filter(Boolean).join(" · "))}</span>`;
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
      return `<tr class="${x.answerOf ? "child" : ""}">
        <td class="c-client"><b>${esc(x.businessName)}</b>
          <a class="sub mono" href="${esc(tedUrl)}" target="_blank" rel="noopener">TED ${esc(x.taskId)}${x.commentId ? " · comment" : ""} ↗</a>
          ${x.answerOf ? `<span class="tag">Answer run</span>` : ""}</td>
        <td class="req${opened.has(x.jobId) ? " open" : ""}">${requestCell(x)}${x.error ? `<div class="err">${esc(x.error)}</div>` : ""}</td>
        <td class="c-status">${statusCell(x, label, cls)}</td>
        <td class="result">${resultCell(x)}</td>
        <td class="c-started">${byCell(x)}</td>
        <td class="acts">${actionsCell(x)}</td>
      </tr>`;
    }).join("") : `<tr><td colspan="6" class="empty">${RUNS.length ? "No runs match these filters." : "No runs yet. Run one from the queue, or paste a TED link above."}</td></tr>`;
    renderTabs();
    renderOverview();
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
  $("from").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    view.from = b.dataset.from; pick("from", "from", view.from); render();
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
    openAskPanel({
      key: jobId, ctx: x, questions: x.preQuestions,
      title: `${x.businessName}: ${x.preQuestions.length} question${x.preQuestions.length > 1 ? "s" : ""} before it runs`,
      lead: "Nothing has changed on the site yet. Answer these and the run starts once; anything your answers leave open is asked here again first.",
      submitLabel: "Send answers and start",
      submit: async (answers) => {
        const r = await fetch("/api/revision-tracker/answer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jobId, by: me(), answers }) });
        const out = await r.json().catch(() => ({}));
        if (!r.ok) return out.error || "Could not send (HTTP " + r.status + ").";
        showMsg("ok", `Answers sent for <b>${esc(x.businessName)}</b>. It checks the request once more with them and starts as soon as nothing is left to ask.`);
        load();
        return "";
      },
    });
  }
  // One panel for every open question: a run's (above) or a queue request's,
  // answered ahead of its run (openQueueAsk). submit(answers) -> "" or an error.
  function openAskPanel({ key, ctx, questions, title, lead, submitLabel, submit }) {
    const x = ctx || {};
    const d = drafts.get(key) || {};
    drafts.set(key, d);
    const qs = questions;
    const scrim = document.createElement("div");
    scrim.className = "g99scrim";
    scrim.innerHTML = `<form class="g99panel ask" role="dialog" aria-modal="true" aria-labelledby="askTitle" novalidate>
      <div class="pb">
        <div><h2 id="askTitle">${esc(title)}</h2>
        <p class="lead">${esc(lead)}</p></div>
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
        <button type="submit" class="btn primary">${esc(submitLabel)}</button></div>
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
        const bad = await submit(answers);
        if (bad) { msg.textContent = bad; btn.disabled = false; btn.textContent = submitLabel; return; }
        drafts.delete(key);
        close();
      } catch (err) {
        msg.textContent = "Could not reach the tool: " + err.message;
        btn.disabled = false; btn.textContent = submitLabel;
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

  // ---- the queue: requests from client chats ---------------------------------
  // A requester's link in a client's TED Chat (server: tedPendingSweep). Each one
  // gets one decision: run the automation (checked first, asks what it cannot
  // find), done by hand, or ignore. A run goes through the same
  // /api/revision-tracker/run as a pasted link, and remembers the request.
  // TODO and PCOUNTS: every day (the tab's number, Waiting longest). QUEUE and
  // QCOUNTS: what the Queue shows, for its chosen days.
  let TODO = [], QUEUE = [], PCOUNTS = {}, QCOUNTS = {}, SWEEP = null, GRADER = null;
  const PGRADES = ["all", "easy", "medium", "hard", "ask"];
  const pview = { st: "todo", q: "", grade: PGRADES.includes(store.get("g99QueueGrade", "all")) ? store.get("g99QueueGrade", "all") : "all",
    when: storedPeriod("g99QueueWhen", "today") };
  const popened = new Set();
  const QUERY = { todo: "pending", manual: "manual,answered", ignored: "dismissed" };
  const FROM = { "latest-comment": "their latest comment on the task", "latest-person-comment": "the latest comment on the task", description: "the task description" };
  const counted = (c) => ({ todo: c.pending || 0, automation: c.started || 0, manual: (c.manual || 0) + (c.answered || 0), ignored: c.dismissed || 0,
    marked: c.manual || 0, inChat: c.answered || 0 });

  function sweepText(s) {
    if (!s) return ["", ""];
    if (!s.on) return ["Client chats are not read on this server.", "bad"];
    if (s.running) return ["Reading client chats…", ""];
    if (s.error) return ["Last check failed: " + s.error.message, "bad"];
    if (s.last) return [`Checked ${s.last.chats} chats ${when(s.last.at)} · every ${s.everyMin} min`, ""];
    return ["The first check of the chats is coming up.", ""];
  }
  const age = (iso) => {
    if (!iso) return "";
    const d = (Date.now() - new Date(iso)) / 86400000;
    return d < 1 ? "today" : d < 2 ? "1 day" : Math.floor(d) + " days";
  };
  function queueRequestCell(x) {
    const body = String(x.text || "");
    const long = body.length > 220 || body.split("\n").length > 3;
    const notes = [];
    if (x.chatAuthor) {
      const words = String(x.chatText || "").replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim().slice(0, 140);
      notes.push(`<span class="note">${esc(firstName(x.chatAuthor))} in the chat${x.chatAt ? ", " + esc(when(x.chatAt)) : ""}${words ? `: “${esc(words)}”` : ""}`
        + `${(x.chatMessageIds || []).length > 1 ? ` · linked ${x.chatMessageIds.length} times` : ""}${FROM[x.resolvedFrom] ? ` · the link is to the task, so this is ${FROM[x.resolvedFrom]}` : ""}</span>`);
    }
    if (x.setup) notes.push(`<span class="note setup">Can't run yet: ${esc(x.setup)}${x.status === "pending" ? ". It runs from here once that is added (the next check of the chats picks it up)." : ""}</span>`);
    for (const f of x.flags || []) notes.push(`<span class="note warn">⚠ ${esc(f)}</span>`);
    if (x.images) notes.push(`<span class="note">${x.images} picture${x.images === 1 ? "" : "s"} in TED</span>`);
    if (x.status === "manual") notes.push(`<span class="note good">Done manually${x.statusBy ? " by " + esc(x.statusBy) : ""}${x.statusAt ? ", " + esc(when(x.statusAt)) : ""}</span>`);
    if (x.status === "answered") {
      const who = x.answeredBy && x.answeredBy.author ? firstName(x.answeredBy.author) : "the team";
      notes.push(`<span class="note good">Done manually - ${esc(who)} said so in the chat${x.answeredBy && x.answeredBy.at ? ", " + esc(when(x.answeredBy.at)) : ""}</span>`);
    }
    if (x.status === "dismissed") notes.push(`<span class="note">Ignored${x.statusBy ? " by " + esc(x.statusBy) : ""}${x.statusAt ? ", " + esc(when(x.statusAt)) : ""}</span>`);
    return (x.status === "pending" ? gradeLine(x) : "")
      + `<span class="who">${esc(x.author || "Someone")}${x.kind === "task" ? `<span class="tag">Task description</span>` : ""}</span>`
      + `<span class="body">${esc(body)}</span>`
      + (long ? `<button type="button" class="more" data-pmore="${esc(x.id)}">${popened.has(x.id) ? "Show less" : "Show more"}</button>` : "")
      + notes.join("") + (x.status === "pending" ? gradeDetails(x) : "");
  }

  // ---- Easy / Medium / Hard, read when the request was listed (lib/ted/grade.js) ----
  const GRADE = { none: ["Nothing to do", ""], easy: ["Easy", "good"], medium: ["Medium", "warn"], hard: ["Hard", "bad"] };
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  function gradeLine(x) {
    let pill;
    // A request being read again shows that, not its old grade (user, 18 Nov):
    // the old grade stays as a note, its counts are left out until the new one lands.
    const again = !!(x.grading && x.grade);
    if (x.grading === "now") pill = `<span class="pill accent"><span class="spin"></span>${x.grade ? "Re-grading…" : "Grading…"}</span>`;
    else if (x.grading === "queued") pill = `<span class="pill">${x.grade ? "Waiting to be re-graded" : "Waiting to be graded"}</span>`;
    else if (x.grade && GRADE[x.grade]) pill = `<span class="pill ${GRADE[x.grade][1]}" title="${esc(x.gradeWhy || "")}">${GRADE[x.grade][0]}</span>`;
    else if (x.gradeError) pill = `<span class="pill" title="${esc(x.gradeError)}">Not graded</span>`;
    else if (GRADER && GRADER.on) pill = `<span class="pill">Not graded yet</span>`;
    else return "";
    const c = x.gradeCounts, parts = [];
    if (again && GRADE[x.grade]) parts.push(`was ${GRADE[x.grade][0]}`);
    else if (x.grade && c) {
      parts.push(`Tool does ${c.runs}`);
      if (c.ask) parts.push(plural(c.ask, "needs an answer", "need answers"));
      if (c.cant) parts.push(`${c.cant} for a person`);
    }
    const regrade = x.grading ? "" : `<button type="button" class="linkbtn" data-pgrade="${esc(x.id)}" title="Read the request again now">${x.grade || x.gradeError ? "Re-grade" : "Grade now"}</button>`;
    const err = again ? ((x.answers || []).length ? `<span class="split">· with the saved answers</span>` : "")
      : !x.gradeError || x.grading ? "" : x.grade ? `<span class="split" title="${esc(x.gradeError)}">· last re-read failed</span>`
      : `<span class="split">${esc(x.gradeError)}</span>`;
    return `<div class="grade">${pill}${parts.length ? `<span class="split">${esc(parts.join(" · "))}</span>` : ""}${err}${regrade}</div>`;
  }
  function gradeDetails(x) {
    const out = [];
    const items = (x.gradeItems || []).filter((i) => i.bucket !== "runs");
    const cant = items.filter((i) => i.bucket === "cant");
    if (items.length) {
      out.push(`<details class="gi"${x.grade === "hard" ? " open" : ""}><summary>${cant.length ? plural(cant.length, "item", "items") + " for a person" : ""}${cant.length && items.length > cant.length ? " · " : ""}${items.length > cant.length ? plural(items.length - cant.length, "question", "questions") : ""}</summary><ul>`
        + items.map((i) => `<li class="${i.bucket}">${esc(i.title)}${i.note ? `<span class="sub">${esc(i.note)}</span>` : ""}</li>`).join("") + `</ul></details>`);
    }
    if ((x.answers || []).length) {
      out.push(`<details class="gi"><summary>${plural(x.answers.length, "answer", "answers")} saved${(x.answersBy || []).length ? " by " + esc(x.answersBy.map(firstName).join(", ")) : ""}</summary><ul>`
        + x.answers.map((a) => `<li>${esc(a.q)}<span class="sub">${a.type === "photo" ? `<a href="${esc(a.a)}" target="_blank" rel="noopener">photo</a>` : a.type === "code" ? "(embed code given)" : esc(a.a)}</span></li>`).join("") + `</ul></details>`);
    }
    if (x.answersStale) out.push(`<span class="note stale">The request changed in TED after these answers were saved - check them. <button type="button" class="linkbtn" data-pclear="${esc(x.id)}">Clear the answers</button></span>`);
    return out.join("");
  }
  function openQueueAsk(id) {
    const x = QUEUE.find((p) => p.id === id);
    if (!x || !(x.questions || []).length) return;
    const qs = x.questions;
    openAskPanel({
      key: "q:" + id, ctx: x, questions: qs,
      title: `${x.clientName || "This request"}: ${plural(qs.length, "question", "questions")} before it runs`,
      lead: "Answer these now and they are saved with the request for everyone. It is read again with your answers; once nothing is left to ask, Run automation goes straight to the change.",
      submitLabel: "Save answers",
      submit: async (answers) => {
        const r = await fetch("/api/revision-tracker/pending/answers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, by: me(), answers }) });
        const out = await r.json().catch(() => ({}));
        if (!r.ok) return out.error || "Could not save (HTTP " + r.status + ").";
        showMsg("ok", `Answers saved for <b>${esc(x.clientName || "this request")}</b>. It is read again with them; the grade and any further questions show on its row.`);
        loadQueue();
        return "";
      },
    });
  }
  function queueActions(x) {
    const out = [];
    if (x.status === "pending") {
      // Missing in TED (no beta site / repo): nothing to run against until it is added.
      const qs = (x.questions || []).length;
      if (x.setup) out.push(`<span class="cant" title="${esc(x.setup)}">Setup needed in TED</span>`);
      // Questions first, answered here ahead of the run; Run stays for anyone who would rather answer during it.
      // Still offered while it waits to be re-graded (the answers are read with it);
      // only not while it is being read this minute.
      else if (qs && x.grading !== "now") {
        out.push(`<button type="button" class="btn primary sm ask" data-pask="${esc(x.id)}">Answer ${plural(qs, "question", "questions")}</button>`);
        out.push(`<button type="button" class="btn sm" data-prun="${esc(x.id)}" title="Run now; its questions are asked under Runs before anything changes">Run automation</button>`);
      } else out.push(`<button type="button" class="btn primary sm" data-prun="${esc(x.id)}">Run automation</button>`);
      out.push(`<button type="button" class="btn sm" data-pset="manual" data-pid="${esc(x.id)}" title="Someone made this change by hand">Done manually</button>`);
      out.push(`<button type="button" class="btn sm" data-pset="dismissed" data-pid="${esc(x.id)}" title="Not a change to make">Ignore</button>`);
    } else if (["manual", "answered", "dismissed"].includes(x.status)) {
      out.push(`<button type="button" class="linkbtn" data-pset="pending" data-pid="${esc(x.id)}">Back to the queue</button>`);
    }
    out.push(`<a class="lnk" href="${esc(x.link)}" target="_blank" rel="noopener">TED ↗</a>`);
    if (x.chatLink) out.push(`<a class="lnk" href="${esc(x.chatLink)}" target="_blank" rel="noopener">Chat ↗</a>`);
    return `<div class="grp">${out.join("")}</div><div class="err" data-perr="${esc(x.id)}" hidden></div>`;
  }
  function renderQueue() {
    const c = counted(QCOUNTS);
    document.querySelectorAll("#pStatus [data-pn]").forEach((el) => { el.textContent = c[el.dataset.pn] || ""; });
    const [txt, cls] = sweepText(SWEEP);
    for (const id of ["pSweep", "oSweep"]) { $(id).textContent = txt; $(id).className = "right hint " + cls; }
    document.querySelectorAll("[data-refresh]").forEach((b) => { b.disabled = !SWEEP || !SWEEP.on || SWEEP.running; });
    // Grade chips: counted over the to-do list, filtering it; other lists are not graded.
    const todoView = pview.st === "todo";
    $("pGrade").hidden = !todoView || !GRADER || !GRADER.on;
    const gc = { easy: 0, medium: 0, hard: 0, ask: 0 };
    for (const x of todoView ? QUEUE : TODO) { if (gc[x.grade] != null) gc[x.grade]++; if ((x.questions || []).length) gc.ask++; }
    document.querySelectorAll("#pGrade [data-pgn]").forEach((el) => { el.textContent = gc[el.dataset.pgn] || ""; });
    const byGrade = (x) => !todoView || pview.grade === "all" || (pview.grade === "ask" ? (x.questions || []).length > 0 : x.grade === pview.grade);
    // Counted from the list: the grader's own queue also holds rows it will skip
    // (unchanged since their grade), which showed as "70 waiting" for 31 requests.
    const gWaiting = QUEUE.filter((x) => x.grading === "queued").length, gNow = QUEUE.some((x) => x.grading === "now");
    $("pGrader").textContent = todoView && GRADER && GRADER.on && (gNow || gWaiting)
      ? `Grading requests: ${gNow ? "1 being read, " : ""}${gWaiting} waiting${GRADER.perHour ? ` (up to ${GRADER.perHour} an hour)` : ""}.` : "";
    const rows = QUEUE.filter((x) => byGrade(x) && (!pview.q || [x.clientName, x.author, x.chatAuthor, x.taskId, x.threadTitle, x.text, x.chatText].join(" ").toLowerCase().includes(pview.q)));
    $("pRows").innerHTML = rows.length ? rows.map((x) => `<tr>
        <td class="c-client"><b>${esc(x.clientName || "Unknown client")}</b>
          <a class="sub mono" href="${esc(x.link)}" target="_blank" rel="noopener" title="Open in TED">TED ${esc(x.taskId)}${x.threadTitle ? " · " + esc(x.threadTitle) : ""} ↗</a></td>
        <td class="req${popened.has(x.id) ? " open" : ""}">${queueRequestCell(x)}</td>
        <td class="c-started">${esc(when(x.chatAt || x.requestedAt || x.firstSeen))}${x.status === "pending" && x.chatAt ? `<span class="sub">waiting ${esc(age(x.chatAt))}</span>` : ""}</td>
        <td class="acts">${queueActions(x)}</td>
      </tr>`).join("")
      : `<tr><td colspan="4" class="empty">${pview.q ? "No requests match this search."
        : todoView && pview.grade !== "all" ? "No requests with this grade."
        : pview.when !== "all" ? `None ${PERIOD_WORDS[pview.when]}.${todoView && TODO.length ? ` ${plural(TODO.length, "older request is", "older requests are")} still to do. <button type="button" class="linkbtn" data-pw-all>Show all</button>` : ""}`
        : pview.st === "todo" ? "Nothing waiting. Beta-site changes handed over in client chats show up here." : "None here yet."}</td></tr>`;
    renderTabs();
    renderOverview();
  }
  async function loadQueue() {
    try {
      // The to-do list feeds the Overview and the tab's number whatever the Queue shows.
      const get = async (st, since) => {
        const r = await fetch("/api/revision-tracker/pending?status=" + encodeURIComponent(QUERY[st]) + (since ? "&since=" + encodeURIComponent(since) : ""));
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      };
      const todo = await get("todo");
      TODO = todo.requests || []; PCOUNTS = todo.counts || {}; SWEEP = todo.sweep || null; GRADER = todo.grader || null;
      // The Queue's days are filtered on the server: only those rows ever reach the list.
      const since = sinceOf(pview.when);
      const shown = pview.st === "todo" && !since ? todo : await get(pview.st, since);
      QUEUE = shown.requests || []; QCOUNTS = (since && shown.window && shown.window.counts) || PCOUNTS;
      renderQueue();
      loadOverview();
    } catch (e) {
      $("pSweep").textContent = "Could not load requests: " + e.message; $("pSweep").className = "right hint bad";
    }
  }
  const perr = (id, text) => { const el = document.querySelector(`[data-perr="${CSS.escape(id)}"]`); if (el) { el.textContent = text; el.hidden = !text; } };

  function setQueueFilter(st) {
    pview.st = QUERY[st] ? st : "todo"; pick("pStatus", "pst", pview.st);
    $("pRows").innerHTML = `<tr><td colspan="4" class="empty"><span class="spin"></span>Loading requests…</td></tr>`;
    loadQueue();
  }
  $("pStatus").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setQueueFilter(b.dataset.pst); });
  function setQueueWhen(per, { reload = true } = {}) {
    pview.when = PERIODS.includes(per) ? per : "today";
    store.set("g99QueueWhen", pview.when); pick("pWhen", "pw", pview.when);
    if (reload) setQueueFilter(pview.st);
  }
  $("pWhen").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setQueueWhen(b.dataset.pw); });
  $("pRows").addEventListener("click", (e) => { if (e.target.closest("[data-pw-all]")) setQueueWhen("all"); });
  pick("pWhen", "pw", pview.when);
  $("pSearch").addEventListener("input", (e) => { pview.q = e.target.value.trim().toLowerCase(); renderQueue(); });
  pick("pGrade", "pg", pview.grade);
  $("pGrade").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    pview.grade = PGRADES.includes(b.dataset.pg) ? b.dataset.pg : "all";
    store.set("g99QueueGrade", pview.grade); pick("pGrade", "pg", pview.grade); renderQueue();
  });
  document.querySelectorAll("[data-refresh]").forEach((btn) => btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      const r = await fetch("/api/revision-tracker/pending/refresh", { method: "POST" });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) showMsg("bad", esc(out.error || "Could not check TED (HTTP " + r.status + ")."));
      else if (out.recent) showMsg("info", "TED was checked less than two minutes ago.");
      if (out.sweep) { SWEEP = out.sweep; renderQueue(); }
    } catch (err) { showMsg("bad", "Could not reach the tool: " + esc(err.message)); }
    loadQueue();
  }));
  const ASK = {
    manual: (x) => `Mark this as done by hand?\n\n${x.clientName || ""}: ${String(x.text || "").slice(0, 160)}`,
    dismissed: (x) => `Ignore this request? It leaves the queue; you can put it back from "Ignored".\n\n${x.clientName || ""}: ${String(x.text || "").slice(0, 160)}`,
  };
  $("pRows").addEventListener("click", async (e) => {
    const more = e.target.closest("[data-pmore]");
    if (more) { const id = more.dataset.pmore; popened.has(id) ? popened.delete(id) : popened.add(id); renderQueue(); return; }
    const pask = e.target.closest("[data-pask]");
    if (pask) { openQueueAsk(pask.dataset.pask); return; }
    // Re-grade, or drop answers that no longer fit: both read the request again.
    const pg = e.target.closest("[data-pgrade], [data-pclear]");
    if (pg) {
      const id = pg.dataset.pgrade || pg.dataset.pclear;
      if (pg.dataset.pclear && !window.confirm("Clear every saved answer on this request? It is read again without them and asks its questions afresh.")) return;
      pg.disabled = true; perr(id, "");
      try {
        const r = await fetch(pg.dataset.pclear ? "/api/revision-tracker/pending/answers/clear" : "/api/revision-tracker/pending/grade",
          { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
        const out = await r.json().catch(() => ({}));
        if (!r.ok) { perr(id, out.error || "Could not do that (HTTP " + r.status + ")."); pg.disabled = false; return; }
        loadQueue();
      } catch (err) { perr(id, "Could not reach the tool: " + err.message); pg.disabled = false; }
      return;
    }
    const set = e.target.closest("[data-pset]");
    if (set) {
      const x = QUEUE.find((p) => p.id === set.dataset.pid);
      if (x && ASK[set.dataset.pset] && !window.confirm(ASK[set.dataset.pset](x))) return;
      set.disabled = true;
      try {
        const r = await fetch("/api/revision-tracker/pending/status", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: set.dataset.pid, status: set.dataset.pset, by: me() }) });
        const out = await r.json().catch(() => ({}));
        if (!r.ok) { perr(set.dataset.pid, out.error || "Could not change it (HTTP " + r.status + ")."); set.disabled = false; return; }
        loadQueue();
      } catch (err) { perr(set.dataset.pid, "Could not reach the tool: " + err.message); set.disabled = false; }
      return;
    }
    const run = e.target.closest("[data-prun]");
    if (!run) return;
    const x = QUEUE.find((p) => p.id === run.dataset.prun);
    if (!x) return;
    const warn = (x.flags || []).length ? "\n\nCheck first: " + x.flags.join("; ") + "." : "";
    const saved = (x.answers || []).length ? `\n\nThe ${plural(x.answers.length, "answer", "answers")} saved here go in with it.` : "";
    const open = (x.questions || []).length ? `\n\n${plural(x.questions.length, "question is", "questions are")} still open: they are asked under Runs before anything changes.` : "";
    if (!window.confirm(`Run the automation for ${x.clientName || "this client"}?\n\nIt is checked against the beta site first; anything it cannot find is asked under Runs before anything changes. Nothing is posted in TED.${saved}${open}${warn}`)) return;
    const label = run.textContent;
    run.disabled = true; run.textContent = "Starting…"; perr(x.id, "");
    try {
      const r = await fetch("/api/revision-tracker/run", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ link: x.link, by: me(), requestId: x.id }) });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) { perr(x.id, out.error || "Could not start (HTTP " + r.status + ")."); run.disabled = false; run.textContent = label; return; }
      if (out.dedupe) {
        // Another request on the same task is checking or waiting for answers: this one stays.
        perr(x.id, out.status === "awaiting-answers" ? "Another run on this task is waiting for answers under Runs. Answer it first, then run this." : "Another run on this task is still going. Run this once it has finished.");
        run.disabled = false; run.textContent = label;
        return;
      }
      showMsg("ok", `Checking the request for <b>${esc(out.businessName)}</b> against the site. It is at the top of <button type="button" class="linkbtn" data-go="runs:all">Runs</button>; any questions show there before anything changes.`);
      loadQueue(); load();
    } catch (err) { perr(x.id, "Could not reach the tool: " + err.message); run.disabled = false; run.textContent = label; }
  });

  // ---- overview: the numbers, each one opening the list behind it ------------
  // A queue tile opens the Queue on the same days as the Overview.
  function tile(target, label, value, sub, cls = "") {
    const per = target.startsWith("queue:") ? ` data-per="${operiod}"` : "";
    return `<button type="button" class="tile ${cls}" data-go="${target}"${per}><span class="k">${esc(label)}</span><span class="v">${value}</span>${sub ? `<span class="s">${esc(sub)}</span>` : ""}</button>`;
  }
  // The Overview's days (Today by default): OCOUNTS and ORUNS are its numbers for
  // them, null while loading or for "All time" (then the page's own lists count).
  let operiod = storedPeriod("g99OverviewPeriod", "today"), OCOUNTS = null, ORUNS = null, oseq = 0;
  async function loadOverview() {
    const since = sinceOf(operiod), mine = ++oseq;
    if (!since) { OCOUNTS = ORUNS = null; renderOverview(); return; }
    try {
      const [p, r] = await Promise.all([
        fetch("/api/revision-tracker/pending?status=pending&since=" + encodeURIComponent(since)).then((x) => { if (!x.ok) throw new Error("HTTP " + x.status); return x.json(); }),
        fetch("/api/revision-tracker/runs?since=" + encodeURIComponent(since)).then((x) => { if (!x.ok) throw new Error("HTTP " + x.status); return x.json(); }),
      ]);
      if (mine !== oseq) return;   // the days changed while this was loading
      OCOUNTS = (p.window && p.window.counts) || {}; ORUNS = r.runs || [];
      $("oPeriodNote").textContent = "";
    } catch (e) {
      if (mine === oseq) $("oPeriodNote").textContent = "Could not load these numbers: " + e.message;
    }
    renderOverview();
  }
  function setOverviewPeriod(per) {
    operiod = PERIODS.includes(per) ? per : "today";
    store.set("g99OverviewPeriod", operiod); pick("oPeriod", "per", operiod);
    OCOUNTS = ORUNS = null; renderOverview(); loadOverview();
  }
  $("oPeriod").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setOverviewPeriod(b.dataset.per); });
  pick("oPeriod", "per", operiod);
  function renderOverview() {
    const dated = operiod !== "all", words = PERIOD_WORDS[operiod];
    const wait = dated && !OCOUNTS;   // still loading this period's numbers
    const c = counted(dated ? OCOUNTS || {} : PCOUNTS);
    const v = (n) => (wait ? "…" : n);
    const since = SWEEP && SWEEP.since ? new Date(SWEEP.since).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "";
    $("oWindow").textContent = `Beta-site changes the account team handed over in a client's TED Chat${since ? `, since ${since}` : ""}.`;
    const oldestAt = TODO.length ? TODO[TODO.length - 1].chatAt : "";
    const todoSub = dated ? (c.todo ? `asked ${words}, still to do` : `nothing asked ${words}`) : c.todo ? `oldest waiting ${age(oldestAt)}` : "nothing waiting";
    $("oRequests").innerHTML = tile("queue:todo", "To do", v(c.todo), todoSub, c.todo ? "accent" : "")
      + tile("runs:queue", "Sent to automation", v(c.automation), "run from the queue" + (dated ? " " + words : ""))
      + tile("queue:manual", "Done manually", v(c.manual), (c.inChat ? `${c.marked} marked here · ${c.inChat} said done in the chat` : "marked here") + (dated ? " " + words : ""), "good")
      + tile("queue:ignored", "Ignored", v(c.ignored), dated ? `ignored ${words}` : "not a change to make");
    const n = { running: 0, answer: 0, done: 0, failed: 0 };
    for (const x of dated ? ORUNS || [] : RUNS) n[statusOf(x)[2]]++;
    $("oRuns").innerHTML = tile("runs:running", "Running", v(n.running), "checking or changing the site", n.running ? "accent" : "")
      + tile("runs:answer", "Needs your answer", v(n.answer), n.answer ? "questions before it runs" : "nothing to answer", n.answer ? "warn" : "")
      + tile("runs:done", "Done", v(n.done), dated ? `finished ${words}` : "finished runs")
      + tile("runs:failed", "Failed", v(n.failed), n.failed ? "see why under Runs" + (dated ? " · " + words : "") : "none" + (dated ? " " + words : ""), n.failed ? "bad" : "");
    const oldest = TODO.slice(-5).reverse();
    $("oOldest").innerHTML = oldest.length ? oldest.map((x) => `<li><span class="age">${esc(age(x.chatAt || x.firstSeen))}</span>`
      + `<b>${esc(x.clientName || "")}</b><span class="what">${esc(firstName(x.chatAuthor))}: ${esc(String(x.text || "").replace(/\s+/g, " ").slice(0, 140))}</span></li>`).join("")
      : `<li class="hint">Nothing waiting.</li>`;
  }

  // ---- views ----------------------------------------------------------------
  // Overview, Queue and Runs on one page; the view (and a filter) live in the URL
  // (#queue, #runs:answer) so a view can be bookmarked or sent.
  const TABS = ["overview", "queue", "runs"];
  function renderTabs() {
    const c = counted(PCOUNTS);
    $("tabQueueN").textContent = c.todo || ""; $("tabQueueN").className = "n" + (c.todo ? " hot" : "");
    const ask = RUNS.filter((x) => statusOf(x)[2] === "answer").length;
    $("tabRunsN").textContent = ask || ""; $("tabRunsN").className = "n" + (ask ? " hot" : "");
    $("tabRunsN").title = ask ? `${ask} waiting for your answer` : "";
  }
  function show(tab, { focus = false } = {}) {
    if (!TABS.includes(tab)) tab = "overview";
    for (const t of TABS) {
      const on = t === tab, b = $("tab-" + t);
      b.setAttribute("aria-selected", on ? "true" : "false"); b.tabIndex = on ? 0 : -1;
      $("view-" + t).hidden = !on;
      if (on && focus) b.focus();
    }
    try { history.replaceState(null, "", "#" + tab); } catch (_) { /* file:// */ }
  }
  // "queue:manual", "runs:answer", "runs:queue": open a view with a filter set.
  function go(target) {
    const [tab, f] = String(target || "").split(":");
    if (tab === "queue" && f) setQueueFilter(f);
    if (tab === "runs" && f) {
      if (["queue", "link"].includes(f)) { view.from = f; view.st = "all"; }
      else { view.st = f; view.from = "all"; }
      pick("status", "st", view.st); pick("from", "from", view.from); render();
    }
    show(tab);
  }
  document.querySelector(".tabs").addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) show(b.dataset.tab); });
  document.querySelector(".tabs").addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const i = TABS.findIndex((t) => $("tab-" + t).getAttribute("aria-selected") === "true");
    show(TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length], { focus: true });
  });
  document.addEventListener("click", (e) => {
    const g = e.target.closest("[data-go]"); if (!g) return;
    e.preventDefault();
    if (g.dataset.per) setQueueWhen(g.dataset.per, { reload: false });
    go(g.dataset.go); window.scrollTo({ top: 0 });
  });
  // A link to #queue or #runs:answer on this page, and the browser's back and forward.
  window.addEventListener("hashchange", () => go(String(location.hash || "").replace(/^#/, "")));

  // Refresh at once when the tab comes back into view: a hidden tab's timer is slowed down.
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { load(); loadQueue(); } });
  go(String(location.hash || "").replace(/^#/, "") || "overview");
  load();
  loadQueue();
  setInterval(load, 10000);
  setInterval(loadQueue, 30000);
})();
