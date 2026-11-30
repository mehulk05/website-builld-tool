// A task's own page on Run Automation (user, 30 Nov 2026): one queue request
// (/revision-tracker/request/<id>) or one run (/revision-tracker/run/<jobId>).
// Everything about it is here, with no pop-ups: the full request, its grade, its
// questions as a form on the page, Run / Done manually / Ignore (each confirmed
// on the page), the runs with their live progress and result, and Undo.
// Nothing here posts in TED.
(function () {
  const { esc, me, firstName, plural, when, age, requestUrl, runUrl, isLive, isChecking, isWaiting, needsAnswer, statusOf, took,
    UNDO, runBody, runFromText, REQUEST_STATUS, FROM, gradeLine, answerForm, bindAnswers, typing, post } = window.RT;
  const $ = (id) => document.getElementById(id);
  const TED = "https://ted.growth99.com/dashboard/tasks/";
  const m = location.pathname.match(/^\/revision-tracker\/(request|run)\/([^/]+)\/?$/);
  const KIND = m ? m[1] : "";
  let ID = "";
  try { ID = m ? decodeURIComponent(m[2]) : ""; } catch (_) { ID = ""; }

  let DATA = null;          // request: { request, runs, prev, next, position, grader }; run: { run, answerRuns }
  let confirming = "";      // the action waiting for its Yes: "run", "manual", "dismissed", "clear", "undo:<jobId>"
  let actErr = "";          // why the last action did not go through
  let timer = null, msgTimer = null, held = false;

  // Back to the list the way it was left (revision-tracker.js keeps it for this tab).
  let back = "";
  try { back = sessionStorage.getItem("g99RtBack") || ""; } catch (_) { back = ""; }
  if (!back || !back.startsWith(KIND === "run" ? "runs" : "queue")) back = KIND === "run" ? "runs" : "queue";
  $("back").href = "/revision-tracker#" + back;
  $("back").textContent = KIND === "run" ? "← Runs" : "← Queue";

  function showMsg(kind, html, { stay = kind === "bad" } = {}) {
    const el = $("msg"); el.className = "msg " + kind; el.innerHTML = html; el.hidden = false;
    // The buttons are far down the page: bring the answer to where it can be read.
    if (el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: "start", behavior: "smooth" });
    clearTimeout(msgTimer);
    if (!stay) msgTimer = setTimeout(() => { el.hidden = true; }, 10000);
  }
  const card = (title, inner, extra = "") => `<section class="card pad"${extra}>${title ? `<h2>${esc(title)}</h2>` : ""}${inner}</section>`;
  const list = (arr, cls) => arr.length ? `<ul class="items">${arr.map((t) => `<li class="${cls}">${esc(t)}</li>`).join("")}</ul>` : "";
  const tedLink = (taskId, commentId) => TED + taskId + (commentId ? "?tab=details&comment=" + commentId : "");
  function confirmBox(text, yes) {
    return `<div class="confirm" role="group" aria-label="Confirm"><p>${esc(text)}</p>
      <div class="row"><button type="button" class="btn primary sm" data-yes>${esc(yes)}</button><button type="button" class="btn sm" data-no>Cancel</button></div></div>`;
  }

  // ---- one run ----------------------------------------------------------------
  function runBlock(x, { showRequest = false } = {}) {
    const [label, cls] = statusOf(x);
    const links = [];
    if (KIND === "request") links.push(`<a href="${esc(runUrl(x.jobId))}">Run page</a>`);
    if (x.betaUrl && x.status === "done" && (x.prUrl || (x.pages || []).length)) {
      const base = x.betaUrl.replace(/\/$/, ""), page = (x.pages || [])[0] || "/";
      links.push(`<a href="${esc(base + page)}" target="_blank" rel="noopener" title="${esc(base + page)}">Open page ↗</a>`);
    }
    links.push(`<a href="/job?id=${encodeURIComponent(x.jobId)}">Job</a>`);
    if (x.prUrl) links.push(`<a href="${esc(x.prUrl)}" target="_blank" rel="noopener">PR ↗</a>`);

    const answered = (x.answeredBy || []).filter(Boolean);
    const by = [esc(x.by || "Someone"), esc(runFromText(x)), answered.length ? "answered by " + esc(answered.join(", ")) : "",
      esc([when(x.createdAt), took(x)].filter(Boolean).join(" · "))].filter(Boolean).join(" · ");
    const out = [`<div class="rh"><span class="pill ${cls}">${esc(label)}</span>${x.answerOf ? `<span class="tag">Answer run</span>` : ""}<span class="by">${by}</span><span class="links">${links.join("")}</span></div>`];

    if (showRequest) {
      const body = runBody(x);
      out.push(`<div>${x.title ? `<div class="who">${esc(x.title)}</div>` : ""}${body ? `<div class="body">${esc(body)}</div>` : ""}</div>`);
    }
    if ((x.answers || []).length) {
      out.push(`<div><h3>Answers to the earlier run's questions</h3><ul class="items">${x.answers.map((a) => `<li>${esc(a.q)}<span class="sub">${esc(a.a)}</span></li>`).join("")}</ul></div>`);
    }
    if ((x.preAnswers || []).length) {
      out.push(`<div><h3>Answered before it ran</h3><ul class="items">${x.preAnswers.map((a) => `<li>${esc(a.q)}<span class="sub">${a.type === "code" ? "(embed code given)" : esc(a.a)}</span></li>`).join("")}</ul></div>`);
    }

    // Where it is now.
    if (isChecking(x)) {
      out.push(`<div class="hint">Reading the request against the site${x.preflight && x.preflight.round > 1 ? " again, with your answers" : ""}. Nothing changed yet; any questions show here before anything runs.</div>`);
    } else if (isWaiting(x)) {
      const qs = x.preQuestions, c = (x.preflight && x.preflight.counts) || null;
      out.push(`<div><b class="preq">${plural(qs.length, "question", "questions")} before it runs</b>`
        + (c ? `<span class="sub">${c.do} change${c.do === 1 ? "" : "s"} ready${c.person ? ` · ${c.person} for a person` : ""}</span>` : "") + `</div>`);
      out.push(answerForm({ key: "pre:" + x.jobId, ctx: x, questions: qs, submitLabel: "Send answers and start",
        lead: "Nothing has changed on the site yet. Answer these and the run starts once; anything your answers leave open is asked here again first." }));
    } else if (isLive(x)) {
      if (x.stepTotal) {
        const pct = Math.max(4, Math.min(100, Math.round(((x.stepNo - 1) / x.stepTotal) * 100)));
        out.push(`<div><span class="hint">Step ${x.stepNo} of ${x.stepTotal}${x.step ? " · " + esc(x.step) : ""}</span><div class="prog" aria-hidden="true"><i style="width:${pct}%"></i></div></div>`);
      } else out.push(`<div class="hint">${x.status === "queued" ? "Waiting for its turn." : "Running."}</div>`);
    }

    // What it did.
    const r = x.result;
    if (r) {
      out.push(`<div><span class="res">${r.done} of ${r.total} done</span>${list(r.doneTitles || [], "ok")}${list(r.open || [], "open")}</div>`);
      const qs = r.questions || [];
      if (qs.length && needsAnswer(x)) {
        out.push(answerForm({ key: "post:" + x.jobId, ctx: x, questions: qs.map((q) => ({ n: q.n, q: q.q })), submitLabel: "Send answers and run",
          lead: "The run finished with questions. Your answers start a new run, shown under this one." }));
      } else if (qs.length) out.push(list(qs.map((q) => "Question: " + q.q + (x.answerRun ? " (answered)" : "")), "open"));
    } else if (x.status === "done" && !isWaiting(x)) out.push(`<div class="hint">Done.</div>`);
    const f = (x.preflight && x.preflight.found) || [];
    if (f.length) out.push(`<details class="found"><summary>Found by itself: ${f.length}</summary><ul class="items">${f.map((y) => `<li>${esc(y.item)}<span class="sub">from ${esc(y.source)}</span></li>`).join("")}</ul></details>`);
    if (x.error) out.push(`<div class="err">${esc(x.error)}</div>`);

    // Undo, confirmed on the page.
    let undo = "";
    if (x.undo) {
      const [ul, uc] = UNDO[x.undo.status] || [x.undo.status, ""];
      undo = `<span class="pill ${uc}">${esc(ul)}</span>` + (x.undo.status === "failed" && x.undoUrl ? `<button type="button" class="btn sm" data-undo="${esc(x.jobId)}">Try again</button>` : "")
        + (x.undo.error ? `<span class="err">${esc(x.undo.error)}</span>` : "");
    } else if (x.undoUrl) undo = `<button type="button" class="btn sm" data-undo="${esc(x.jobId)}">Undo this change</button>`;
    if (undo) out.push(`<div class="undo">${undo}</div>`);
    if (confirming === "undo:" + x.jobId) {
      out.push(confirmBox("Undo this change? It reverses what this run changed and publishes that to the beta site. Nothing else is touched; if the same part of the site has changed again since, it stops and says so instead of guessing. Nothing is posted in TED.", "Yes, undo it"));
    }
    return `<div class="run${x.answerOf ? " child" : ""}" data-run="${esc(x.jobId)}">${out.join("")}</div>`;
  }

  // ---- a queue request ---------------------------------------------------------
  function requestNotes(x) {
    const notes = [];
    if (x.chatAuthor) {
      const words = String(x.chatText || "").replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();
      notes.push(`<span class="note">${esc(firstName(x.chatAuthor))} in the chat${x.chatAt ? ", " + esc(when(x.chatAt)) : ""}${words ? `: “${esc(words)}”` : ""}`
        + `${(x.chatMessageIds || []).length > 1 ? ` · linked ${x.chatMessageIds.length} times` : ""}${FROM[x.resolvedFrom] ? ` · the link is to the task, so this is ${FROM[x.resolvedFrom]}` : ""}</span>`);
    }
    if (x.setup) notes.push(`<span class="note setup">Can't run yet: ${esc(x.setup)}${x.status === "pending" ? ". It runs from here once that is added (the next check of the chats picks it up)." : ""}</span>`);
    for (const f of x.flags || []) notes.push(`<span class="note warn">⚠ ${esc(f)}</span>`);
    if (x.images) notes.push(`<span class="note">${x.images} picture${x.images === 1 ? "" : "s"} in TED: <a href="${esc(x.link)}" target="_blank" rel="noopener">see them in the task ↗</a></span>`);
    if (x.status === "manual") notes.push(`<span class="note good">Done manually${x.statusBy ? " by " + esc(x.statusBy) : ""}${x.statusAt ? ", " + esc(when(x.statusAt)) : ""}</span>`);
    if (x.status === "answered") {
      const who = x.answeredBy && x.answeredBy.author ? firstName(x.answeredBy.author) : "the team";
      notes.push(`<span class="note good">Done manually - ${esc(who)} said so in the chat${x.answeredBy && x.answeredBy.at ? ", " + esc(when(x.answeredBy.at)) : ""}</span>`);
    }
    if (x.status === "dismissed") notes.push(`<span class="note">Ignored${x.statusBy ? " by " + esc(x.statusBy) : ""}${x.statusAt ? ", " + esc(when(x.statusAt)) : ""}</span>`);
    if (x.status === "started") notes.push(`<span class="note">Sent to automation${x.statusBy ? " by " + esc(x.statusBy) : ""}${x.statusAt ? ", " + esc(when(x.statusAt)) : ""}</span>`);
    return notes.length ? `<div class="notes">${notes.join("")}</div>` : "";
  }
  function gradeCard(x, grader) {
    const line = gradeLine(x, grader);
    const items = (x.gradeItems || []).filter((i) => i.bucket !== "runs");
    const runs = (x.gradeItems || []).filter((i) => i.bucket === "runs");
    const parts = [line];
    if (x.gradeWhy && !x.grading) parts.push(`<p class="hint">${esc(x.gradeWhy)}</p>`);
    if (runs.length) parts.push(`<h3>The tool can do</h3><ul class="items">${runs.map((i) => `<li class="ok">${esc(i.title)}${i.note ? `<span class="sub">${esc(i.note)}</span>` : ""}</li>`).join("")}</ul>`);
    if (items.length) parts.push(`<h3>Needs a person or an answer</h3><ul class="items">${items.map((i) => `<li class="${esc(i.bucket)}">${esc(i.title)}${i.note ? `<span class="sub">${esc(i.note)}</span>` : ""}</li>`).join("")}</ul>`);
    if ((x.answers || []).length) {
      parts.push(`<h3>${plural(x.answers.length, "answer", "answers")} saved${(x.answersBy || []).length ? " by " + esc(x.answersBy.map(firstName).join(", ")) : ""}</h3><ul class="items">`
        + x.answers.map((a) => `<li>${esc(a.q)}<span class="sub">${a.type === "photo" ? `<a href="${esc(a.a)}" target="_blank" rel="noopener">photo</a>` : a.type === "code" ? "(embed code given)" : esc(a.a)}</span></li>`).join("") + `</ul>`);
      parts.push(`<div class="acts" style="margin-top:8px"><button type="button" class="linkbtn" data-pclear>Clear the answers</button></div>`);
    }
    if (x.answersStale) parts.push(`<div class="notes"><span class="note stale">The request changed in TED after these answers were saved - check them, or clear them.</span></div>`);
    if (confirming === "clear") parts.push(confirmBox("Clear every saved answer on this request? It is read again without them and asks its questions afresh.", "Yes, clear them"));
    return line || parts.length > 1 ? card("How much the tool can do", parts.join("")) : "";
  }
  function actionsCard(x) {
    const acts = [];
    const qs = (x.questions || []).length;
    if (x.status === "pending") {
      // Missing in TED (no beta site / repo): nothing to run against until it is added.
      if (x.setup) acts.push(`<span class="pill bad" title="${esc(x.setup)}">Setup needed in TED</span>`);
      else acts.push(`<button type="button" class="btn primary" data-act="run">Run automation</button>`);
      acts.push(`<button type="button" class="btn" data-act="manual" title="Someone made this change by hand">Done manually</button>`);
      acts.push(`<button type="button" class="btn" data-act="dismissed" title="Not a change to make">Ignore</button>`);
    } else if (["manual", "answered", "dismissed"].includes(x.status)) {
      acts.push(`<button type="button" class="btn" data-act="pending">Back to the queue</button>`);
    }
    if (!acts.length) return "";
    let box = "";
    if (confirming === "run") {
      const saved = (x.answers || []).length ? `\n\nThe ${plural(x.answers.length, "answer", "answers")} saved here go in with it.` : "";
      const open = qs ? `\n\n${plural(qs, "question is", "questions are")} still open: they are asked on this page before anything changes. You can answer them above first.` : "";
      const warn = (x.flags || []).length ? "\n\nCheck first: " + x.flags.join("; ") + "." : "";
      box = confirmBox(`Run the automation for ${x.clientName || "this client"}?\n\nIt is checked against the beta site first; anything it cannot find is asked here before anything changes. Nothing is posted in TED.${saved}${open}${warn}`, "Yes, run it");
    } else if (confirming === "manual") box = confirmBox("Mark this as done by hand? It leaves the queue; you can put it back from Done manually.", "Yes, done manually");
    else if (confirming === "dismissed") box = confirmBox(`Ignore this request? It leaves the queue; you can put it back from "Ignored".`, "Yes, ignore it");
    return card("What to do", `<div class="acts">${acts.join("")}</div>${box}${actErr ? `<div class="err acterr" role="alert">${esc(actErr)}</div>` : ""}`);
  }
  function renderRequest() {
    const { request: x, runs = [], prev, next, position, grader } = DATA;
    document.title = `${x.clientName || "Request"} · Run Automation`;
    $("pager").hidden = !position;
    if (position) {
      $("pos").textContent = `${position.n} of ${position.of} to do`;
      for (const [el, to] of [[$("prev"), prev], [$("next"), next]]) {
        el.href = to ? requestUrl(to.id) : "#"; el.setAttribute("aria-disabled", to ? "false" : "true");
        el.title = to && to.clientName ? to.clientName : "";
      }
    }
    const [stLabel, stCls] = REQUEST_STATUS[x.status] || [x.status, ""];
    const askedAt = x.chatAt || x.requestedAt || x.firstSeen;
    const head = card("", `<div class="head"><div>
        <h1>${esc(x.clientName || "Unknown client")}</h1>
        <div class="meta"><a href="${esc(x.link)}" target="_blank" rel="noopener" class="mono">TED ${esc(x.taskId)}${x.threadTitle ? " · " + esc(x.threadTitle) : ""} ↗</a>
          ${x.chatLink ? `<a href="${esc(x.chatLink)}" target="_blank" rel="noopener">Chat ↗</a>` : ""}
          <span>Asked ${esc(when(askedAt))}${x.status === "pending" && x.chatAt ? " · waiting " + esc(age(x.chatAt)) : ""}</span></div></div>
        <div class="state"><span class="pill ${stCls}">${esc(stLabel)}</span>${(x.questions || []).length && x.status === "pending" ? `<span class="pill warn">${plural(x.questions.length, "question", "questions")}</span>` : ""}</div>
      </div>`);
    const req = card("Request", `<div class="who">${esc(x.author || "Someone")}${x.kind === "task" ? `<span class="tag">Task description</span>` : ""}</div>
      <div class="body">${esc(x.text || "")}</div>${requestNotes(x)}`);
    const grade = x.status === "pending" ? gradeCard(x, grader) : "";
    let questions = "";
    const qs = x.questions || [];
    if (x.status === "pending" && qs.length && !x.setup) {
      questions = card(`${plural(qs.length, "question", "questions")} before it runs`, x.grading === "now"
        ? `<p class="hint"><span class="spin"></span>Being read again right now; the questions show here once it is done.</p>`
        : answerForm({ key: "q:" + x.id, ctx: x, questions: qs, submitLabel: "Save answers",
          lead: "Answer these here and they are saved with the request for everyone. It is read again with your answers; once nothing is left to ask, Run automation goes straight to the change." }));
    }
    const runsCard = card(runs.length ? plural(runs.length, "run", "runs") : "Runs",
      runs.length ? runs.map((r) => runBlock(r)).join("") : `<p class="hint">Not run yet.${x.status === "pending" && !x.setup ? " Run automation above starts it, and its progress shows here." : ""}</p>`);
    $("page").innerHTML = [head, req, grade, questions, actionsCard(x), runsCard].filter(Boolean).join("");
  }

  // ---- a run -------------------------------------------------------------------
  function renderRun() {
    const { run: x, answerRuns = [] } = DATA;
    document.title = `${x.businessName || "Run"} · Run Automation`;
    $("pager").hidden = true;
    const [label, cls] = statusOf(x);
    const from = [];
    if (x.queue && x.queue.requestId) from.push(`<a href="${esc(requestUrl(x.queue.requestId))}">The queue request</a>`);
    if (x.answerOf) from.push(`<a href="${esc(runUrl(x.answerOf))}">The run it answers</a>`);
    const head = card("", `<div class="head"><div>
        <h1>${esc(x.businessName || "Unknown client")}</h1>
        <div class="meta"><a href="${esc(tedLink(x.taskId, x.commentId))}" target="_blank" rel="noopener" class="mono">TED ${esc(x.taskId)}${x.commentId ? " · comment" : ""} ↗</a>${from.join("")}</div></div>
        <div class="state"><span class="pill ${cls}">${esc(label)}</span></div></div>`);
    const body = runBody(x);
    const req = card("Request", `${x.title ? `<div class="who">${esc(x.title)}</div>` : ""}<div class="body">${esc(body || "(no text)")}</div>`);
    const runs = card(answerRuns.length ? `The run, and ${plural(answerRuns.length, "answer run", "answer runs")}` : "The run",
      [x, ...answerRuns].map((r) => runBlock(r)).join(""));
    $("page").innerHTML = [head, req, runs].join("");
  }

  // ---- load and refresh --------------------------------------------------------
  function render() {
    // Typing an answer must survive the refresh: hold it until the field is left.
    if (typing($("page"))) { held = true; return; }
    held = false;
    if (!DATA) return;
    KIND === "request" ? renderRequest() : renderRun();
  }
  function busy() {
    if (!DATA) return false;
    const runs = KIND === "request" ? DATA.runs || [] : [DATA.run, ...(DATA.answerRuns || [])];
    return runs.some((x) => isLive(x) || isChecking(x) || (x.undo && x.undo.status === "undoing")) || !!(DATA.request && DATA.request.grading);
  }
  function notFound(text) {
    $("page").innerHTML = card("", `<h1 style="margin:0 0 8px;font-size:22px">${esc(text)}</h1><p class="hint">It may have been removed, or the address is not quite right. <a href="${esc($("back").href)}">Back to the list</a></p>`);
  }
  async function load() {
    clearTimeout(timer);
    if (!KIND || !ID) { notFound("This page does not exist"); return; }
    try {
      const r = await fetch((KIND === "request" ? "/api/revision-tracker/pending/one?id=" : "/api/revision-tracker/runs/one?id=") + encodeURIComponent(ID));
      if (r.status === 404) { DATA = null; notFound(KIND === "request" ? "This request is not in the list" : "This run is not in the list"); return; }
      const out = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(out.error || "HTTP " + r.status);
      DATA = out;
      render();
    } catch (e) {
      if (!DATA) $("page").innerHTML = card("", `<p class="err">Could not load this: ${esc(e.message)}</p>`);
      else showMsg("bad", "Could not refresh: " + esc(e.message));
    }
    // Every few seconds while something is happening, slowly otherwise.
    timer = setTimeout(load, busy() ? 4000 : 20000);
  }
  document.addEventListener("focusout", () => setTimeout(() => { if (held) render(); }, 200));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });

  // ---- actions -------------------------------------------------------------------
  async function act(what) {
    const x = DATA && DATA.request;
    if (!x) return;
    actErr = "";
    if (what === "run") {
      const { ok, status, out } = await post("/api/revision-tracker/run", { link: x.link, by: me(), requestId: x.id });
      if (!ok) { actErr = out.error || "Could not start (HTTP " + status + ")."; return; }
      if (out.dedupe) {
        showMsg("info", (out.status === "awaiting-answers"
          ? "Another run on this task is waiting for answers. Answer it first, then run this."
          : "Another run on this task is still going. Run this once it has finished.")
          + (out.jobId ? ` <a href="${esc(runUrl(out.jobId))}">Open that run</a>` : ""), { stay: true });
        return;
      }
      showMsg("ok", `Checking the request for <b>${esc(out.businessName || x.clientName || "")}</b> against the site. Its progress shows under Runs below; any questions show there before anything changes.`);
      return;
    }
    const next = DATA.next;
    const { ok, status, out } = await post("/api/revision-tracker/pending/status", { id: x.id, status: what, by: me() });
    if (!ok) { actErr = out.error || "Could not change it (HTTP " + status + ")."; return; }
    const done = { manual: "Marked as done manually.", dismissed: "Ignored.", pending: "Back in the queue." }[what];
    showMsg("ok", esc(done) + (what !== "pending" && next ? ` <a href="${esc(requestUrl(next.id))}">Next request${next.clientName ? ": " + esc(next.clientName) : ""} →</a>` : ""));
  }
  async function undo(jobId) {
    const runs = KIND === "request" ? DATA.runs || [] : [DATA.run, ...(DATA.answerRuns || [])];
    const x = runs.find((r) => r.jobId === jobId);
    let t = "";
    try { t = new URL(x.undoUrl, location.origin).searchParams.get("t") || ""; } catch (_) { t = ""; }
    if (!t) { showMsg("bad", "This run's undo link is not readable."); return; }
    const { ok, out } = await post("/api/undo", { t });
    if (out && out.title) showMsg(out.ok ? "ok" : "bad", `<b>${esc(out.title)}.</b> ${esc(out.message || "")}`);
    else showMsg(ok ? "ok" : "bad", ok ? "Undo started." : "Could not start the undo.");
  }

  const page = $("page");
  page.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-act], [data-undo], [data-pclear], [data-pgrade], [data-yes], [data-no]");
    if (!b) return;
    if (b.matches("[data-no]")) { confirming = ""; render(); return; }
    if (b.matches("[data-act]")) {
      // Back to the queue needs no Yes; the rest are confirmed on the page.
      if (b.dataset.act === "pending") { b.disabled = true; await act("pending"); await load(); return; }
      confirming = b.dataset.act; actErr = ""; render();
      const yes = page.querySelector("[data-yes]"); if (yes) yes.focus();
      return;
    }
    if (b.matches("[data-undo]")) { confirming = "undo:" + b.dataset.undo; render(); const yes = page.querySelector("[data-yes]"); if (yes) yes.focus(); return; }
    if (b.matches("[data-pclear]")) { confirming = "clear"; render(); return; }
    if (b.matches("[data-pgrade]")) {
      b.disabled = true;
      const { ok, status, out } = await post("/api/revision-tracker/pending/grade", { id: DATA.request.id });
      if (!ok) showMsg("bad", esc(out.error || "Could not do that (HTTP " + status + ")."));
      await load();
      return;
    }
    if (b.matches("[data-yes]")) {
      const what = confirming;
      b.disabled = true; b.textContent = "Working…";
      try {
        if (what.startsWith("undo:")) await undo(what.slice(5));
        else if (what === "clear") {
          const { ok, status, out } = await post("/api/revision-tracker/pending/answers/clear", { id: DATA.request.id });
          if (!ok) showMsg("bad", esc(out.error || "Could not clear them (HTTP " + status + ")."));
        } else await act(what);
      } catch (err) { actErr = "Could not reach the tool: " + err.message; }
      confirming = "";
      await load();
    }
  });
  // Every answer form on the page: a queue request's (saved ahead of its run),
  // a run's before it starts, or a finished run's (starts an answer run).
  bindAnswers(page, async (key, answers) => {
    const [kind, ...rest] = key.split(":"), id = rest.join(":");
    if (kind === "q") {
      const { ok, status, out } = await post("/api/revision-tracker/pending/answers", { id, by: me(), answers });
      if (!ok) return out.error || "Could not save (HTTP " + status + ").";
      showMsg("ok", "Answers saved. The request is read again with them; the grade and any further questions show here.");
    } else {
      const { ok, status, out } = await post("/api/revision-tracker/answer", { jobId: id, by: me(), answers });
      if (!ok) return out.error || "Could not send (HTTP " + status + ").";
      showMsg("ok", kind === "pre" ? "Answers sent. It checks the request once more with them and starts as soon as nothing is left to ask."
        : "Answers sent. A new run started; it shows under this one.");
    }
    document.activeElement && document.activeElement.blur();
    await load();
    return "";
  });

  load();
})();
