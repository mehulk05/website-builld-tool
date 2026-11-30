// Run Automation page (/revision-tracker). The lists show what is there; each
// request and each run opens on its own page (rt-item.js), where it is read in
// full, answered, run, marked or undone (user, 30 Nov 2026). Pasting a TED link
// here starts a run and opens its page. Nothing on these pages posts in TED.
(function () {
  const { esc, store, me, firstName, plural, when, age, requestUrl, runUrl, isLive, isChecking, statusOf, took,
    runBody, runFromText, runSummary, REQUEST_STATUS, gradeLine } = window.RT;
  const TED = "https://ted.growth99.com/dashboard/tasks/";
  const $ = (id) => document.getElementById(id);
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

  let RUNS = [];
  const view = { who: store.get("g99RunWho", "all"), st: "all", from: "all", q: "" };
  let msgTimer = null;

  function showMsg(kind, html, { stay = kind === "bad" } = {}) {
    const m = $("msg"); m.className = "msg " + kind; m.innerHTML = html; m.hidden = false;
    clearTimeout(msgTimer);
    if (!stay) msgTimer = setTimeout(() => { m.hidden = true; }, 8000);
  }

  // ---- runs list ------------------------------------------------------------
  // Where a run came from: the queue (a chat request) or a pasted link. An answer run follows its first run.
  const runFrom = (x) => (x.runFrom === "queue" ? "queue" : "link");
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
  function runRow(x) {
    const [label, cls] = statusOf(x);
    const href = runUrl(x.jobId);
    const body = (x.answers || []).length ? "Answers to the earlier run's questions" : runBody(x);
    let status = `<span class="pill ${cls}">${esc(label)}</span>`;
    if (isLive(x) && x.stepTotal) {
      const pct = Math.max(4, Math.min(100, Math.round(((x.stepNo - 1) / x.stepTotal) * 100)));
      status += `<div class="prog" aria-hidden="true"><i style="width:${pct}%"></i></div>`;
    }
    const sum = runSummary(x);
    return `<tr class="${x.answerOf ? "child " : ""}go" data-href="${esc(href)}">
      <td class="c-client"><a href="${esc(href)}"><b>${esc(x.businessName)}</b></a>
        <span class="sub mono">TED ${esc(x.taskId)}${x.commentId ? " · comment" : ""}</span>
        ${x.answerOf ? `<span class="tag">Answer run</span>` : ""}</td>
      <td class="req">${x.title ? `<span class="ttl">${esc(x.title)}</span>` : ""}<span class="body">${esc(body)}</span></td>
      <td class="c-status">${status}</td>
      <td class="result">${sum ? `<span class="${statusOf(x)[2] === "answer" ? "preq" : x.error ? "err" : "res"}">${esc(sum)}</span>` : ""}</td>
      <td class="c-started"><span class="by">${esc(x.by || "Someone")}</span><span class="sub">${esc(runFromText(x))}</span>
        <span class="sub">${esc([when(x.createdAt), took(x)].filter(Boolean).join(" · "))}</span></td>
      <td class="acts"><a class="open" href="${esc(href)}" aria-hidden="true" tabindex="-1">Open →</a></td>
    </tr>`;
  }
  function render() {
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
    $("rows").innerHTML = ordered.length ? ordered.map(runRow).join("")
      : `<tr><td colspan="6" class="empty">${RUNS.length ? "No runs match these filters." : "No runs yet. Run one from the queue, or paste a TED link above."}</td></tr>`;
    renderTabs();
    renderOverview();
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
    view.st = b.dataset.st; pick("status", "st", view.st); render(); remember("runs");
  });
  $("from").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    view.from = b.dataset.from; pick("from", "from", view.from); render(); remember("runs");
  });
  $("search").addEventListener("input", (e) => { view.q = e.target.value.trim().toLowerCase(); render(); });
  pick("who", "who", view.who);

  // ---- run a link: it starts, and its own page opens --------------------------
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
      // Someone is already starting this same link: it shows under Runs once read.
      if (out.starting && !out.jobId) {
        showMsg("info", `This task is already being started${out.by ? " by " + esc(out.by) : ""}. It shows under Runs once the request has been read (a few minutes with Loom videos).`, { stay: true });
        return;
      }
      // A new run, or the one already going on that task: either way, its page.
      $("link").value = "";
      location.href = runUrl(out.jobId);
    } catch (err) {
      showMsg("bad", "Could not reach the tool: " + esc(err.message));
    } finally {
      btn.disabled = false; btn.textContent = "Run Automation";
    }
  });

  // ---- the queue: requests from client chats ---------------------------------
  // A requester's link in a client's TED Chat (server: tedPendingSweep). Each one
  // opens on its own page, where it is run, marked done by hand, or ignored.
  // TODO and PCOUNTS: every day (the tab's number, Waiting longest). QUEUE and
  // QCOUNTS: what the Queue shows, for its chosen days.
  let TODO = [], QUEUE = [], PCOUNTS = {}, QCOUNTS = {}, SWEEP = null, GRADER = null;
  const PGRADES = ["all", "easy", "medium", "hard", "ask"];
  const pview = { st: "todo", q: "", grade: PGRADES.includes(store.get("g99QueueGrade", "all")) ? store.get("g99QueueGrade", "all") : "all",
    when: storedPeriod("g99QueueWhen", "today") };
  const QUERY = { todo: "pending", manual: "manual,answered", ignored: "dismissed" };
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
  // One line under the request: who asked, and anything that stops it or settled it.
  function queueNote(x) {
    if (x.setup) return `<span class="note setup">Can't run yet: setup needed in TED</span>`;
    const [label, cls] = REQUEST_STATUS[x.status] || ["", ""];
    if (x.status !== "pending" && label) return `<span class="note ${cls === "good" ? "good" : ""}">${esc(label)}${x.statusBy ? " by " + esc(x.statusBy) : ""}${x.statusAt ? ", " + esc(when(x.statusAt)) : ""}</span>`;
    const bits = [];
    if ((x.questions || []).length) bits.push(`<span class="qn">${plural(x.questions.length, "question", "questions")}</span>`);
    if ((x.flags || []).length) bits.push(`<span class="warn">⚠ ${plural(x.flags.length, "thing", "things")} to check</span>`);
    if (x.images) bits.push(plural(x.images, "picture", "pictures"));
    return bits.length ? `<span class="note">${bits.join(" · ")}</span>` : "";
  }
  function queueRow(x) {
    const href = requestUrl(x.id);
    return `<tr class="go" data-href="${esc(href)}">
      <td class="c-client"><a href="${esc(href)}"><b>${esc(x.clientName || "Unknown client")}</b></a>
        <span class="sub mono">TED ${esc(x.taskId)}${x.threadTitle ? " · " + esc(x.threadTitle) : ""}</span></td>
      <td class="req">${x.status === "pending" ? gradeLine(x, GRADER, { regrade: false }) : ""}
        <span class="who">${esc(x.author || "Someone")}${x.kind === "task" ? `<span class="tag">Task description</span>` : ""}</span>
        <span class="body">${esc(String(x.text || "").replace(/\s+/g, " "))}</span>${queueNote(x)}</td>
      <td class="c-started">${esc(when(x.chatAt || x.requestedAt || x.firstSeen))}${x.status === "pending" && x.chatAt ? `<span class="sub">waiting ${esc(age(x.chatAt))}</span>` : ""}
        ${x.chatAuthor ? `<span class="sub">${esc(firstName(x.chatAuthor))} in the chat</span>` : ""}</td>
      <td class="acts"><a class="open" href="${esc(href)}" aria-hidden="true" tabindex="-1">Open →</a></td>
    </tr>`;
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
    // Counted from the list: the grader's own queue also holds rows it will skip.
    const gWaiting = QUEUE.filter((x) => x.grading === "queued").length, gNow = QUEUE.some((x) => x.grading === "now");
    $("pGrader").textContent = todoView && GRADER && GRADER.on && (gNow || gWaiting)
      ? `Grading requests: ${gNow ? "1 being read, " : ""}${gWaiting} waiting${GRADER.perHour ? ` (up to ${GRADER.perHour} an hour)` : ""}.` : "";
    const rows = QUEUE.filter((x) => byGrade(x) && (!pview.q || [x.clientName, x.author, x.chatAuthor, x.taskId, x.threadTitle, x.text, x.chatText].join(" ").toLowerCase().includes(pview.q)));
    $("pRows").innerHTML = rows.length ? rows.map(queueRow).join("")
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

  function setQueueFilter(st) {
    pview.st = QUERY[st] ? st : "todo"; pick("pStatus", "pst", pview.st);
    $("pRows").innerHTML = `<tr><td colspan="4" class="empty"><span class="spin"></span>Loading requests…</td></tr>`;
    loadQueue();
  }
  $("pStatus").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { setQueueFilter(b.dataset.pst); remember("queue"); } });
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

  // A click anywhere on a row opens its page; its own links and buttons still do their thing.
  for (const id of ["rows", "pRows"]) {
    $(id).addEventListener("click", (e) => {
      const tr = e.target.closest("tr[data-href]");
      if (!tr || e.target.closest("a, button, input, details, summary")) return;
      if (window.getSelection && String(window.getSelection())) return;   // selecting text, not opening
      location.href = tr.dataset.href;
    });
  }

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
      + `<a href="${esc(requestUrl(x.id))}"><b>${esc(x.clientName || "")}</b></a><span class="what">${esc(firstName(x.chatAuthor))}: ${esc(String(x.text || "").replace(/\s+/g, " ").slice(0, 140))}</span></li>`).join("")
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
  // The view and its filter, for this tab: a task page's "Back" link returns to it.
  function remember(tab) {
    const f = tab === "queue" ? pview.st : tab === "runs" ? (view.from !== "all" ? view.from : view.st) : "";
    const target = tab + (f ? ":" + f : "");
    try { sessionStorage.setItem("g99RtBack", target); } catch (_) { /* private mode */ }
    try { history.replaceState(null, "", "#" + target); } catch (_) { /* file:// */ }
  }
  function show(tab, { focus = false } = {}) {
    if (!TABS.includes(tab)) tab = "overview";
    for (const t of TABS) {
      const on = t === tab, b = $("tab-" + t);
      b.setAttribute("aria-selected", on ? "true" : "false"); b.tabIndex = on ? 0 : -1;
      $("view-" + t).hidden = !on;
      if (on && focus) b.focus();
    }
    remember(tab);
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
