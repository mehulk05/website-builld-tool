// Shared by the Run Automation list (/revision-tracker) and each task's own page
// (/revision-tracker/request/<id>, /revision-tracker/run/<id>): what a run or a
// request is in plain words, and the answer form for open questions.
(function () {
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const store = { get(k, d) { try { return localStorage.getItem(k) || d; } catch (_) { return d; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} } };
  const me = () => store.get("g99UserName", "");
  const firstName = (n) => String(n || "").trim().split(/\s+/)[0] || "";
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  // The task pages' addresses.
  const requestUrl = (id) => "/revision-tracker/request/" + encodeURIComponent(id);
  const runUrl = (id) => "/revision-tracker/run/" + encodeURIComponent(id);

  function when(iso) {
    if (!iso) return "";
    const d = new Date(iso), today = new Date();
    const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    if (d.toDateString() === today.toDateString()) return "Today, " + time;
    return d.toLocaleDateString(undefined, { day: "numeric", month: "short" }) + ", " + time;
  }
  const age = (iso) => {
    if (!iso) return "";
    const d = (Date.now() - new Date(iso)) / 86400000;
    return d < 1 ? "today" : d < 2 ? "1 day" : Math.floor(d) + " days";
  };

  // ---- what a run is ----------------------------------------------------------
  const isLive = (x) => ["queued", "running", "resuming"].includes(x.status);
  // Finished with questions (a run from before ask-first): answered by an answer run.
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
  function took(x) {
    if (!x.startedAt) return x.status === "queued" ? "waiting" : isWaiting(x) ? "not started" : "";
    const end = x.finishedAt ? new Date(x.finishedAt) : new Date();
    const m = Math.max(0, Math.round((end - new Date(x.startedAt)) / 60000));
    return (x.finishedAt ? "" : "running ") + m + " min";
  }
  const UNDO = { undoing: ["Undoing…", "accent"], undone: ["Undone", ""], failed: ["Undo failed", "bad"], cancelled: ["Undo cancelled", ""] };
  // The request text, without the title it repeats and the answers it carries.
  function runBody(x) {
    let body = String(x.request || "");
    if (x.title && body.startsWith(x.title)) body = body.slice(x.title.length).trim();
    const cut = body.indexOf("\n\nANSWERS FROM THE TEAM");
    return cut >= 0 ? body.slice(0, cut) : body;
  }
  // Where it came from, in words.
  function runFromText(x) {
    return x.runFrom === "queue"
      ? `From the queue${x.queue && x.queue.chatAuthor ? ` · ${firstName(x.queue.chatAuthor)}'s chat request${x.queue.chatAt ? ", " + when(x.queue.chatAt) : ""}` : ""}`
      : x.runFrom === "answers" ? "Answers to an earlier run" : "Pasted link";
  }
  // One line for a list row: what it did, or what it waits for.
  function runSummary(x) {
    if (isWaiting(x)) return plural(x.preQuestions.length, "question", "questions") + " before it runs";
    if (isChecking(x)) return "Reading the request against the site";
    if (isLive(x) && x.stepTotal) return `Step ${x.stepNo} of ${x.stepTotal}${x.step ? " · " + x.step : ""}`;
    if (needsAnswer(x)) return plural(x.result.questions.length, "question", "questions") + " to answer";
    if (x.result && x.result.total) return `${x.result.done} of ${x.result.total} done`;
    return x.error ? String(x.error).slice(0, 120) : "";
  }

  // ---- queue requests -----------------------------------------------------------
  const REQUEST_STATUS = {
    pending: ["To do", "accent"], started: ["Sent to automation", ""], manual: ["Done manually", "good"],
    answered: ["Done manually", "good"], dismissed: ["Ignored", ""], gone: ["No longer in TED", "bad"],
  };
  const FROM = { "latest-comment": "their latest comment on the task", "latest-person-comment": "the latest comment on the task", description: "the task description" };
  // Easy / Medium / Hard, read when the request was listed (lib/ted/grade.js).
  const GRADE = { none: ["Nothing to do", ""], easy: ["Easy", "good"], medium: ["Medium", "warn"], hard: ["Hard", "bad"] };
  function gradePill(x, grader) {
    if (x.grading === "now") return `<span class="pill accent"><span class="spin"></span>${x.grade ? "Re-grading…" : "Grading…"}</span>`;
    if (x.grading === "queued") return `<span class="pill">${x.grade ? "Waiting to be re-graded" : "Waiting to be graded"}</span>`;
    if (x.grade && GRADE[x.grade]) return `<span class="pill ${GRADE[x.grade][1]}" title="${esc(x.gradeWhy || "")}">${GRADE[x.grade][0]}</span>`;
    if (x.gradeError) return `<span class="pill" title="${esc(x.gradeError)}">Not graded</span>`;
    if (grader && grader.on) return `<span class="pill">Not graded yet</span>`;
    return "";
  }
  // The pill, its split (what the tool does, what needs an answer) and Re-grade.
  function gradeLine(x, grader, { regrade = true } = {}) {
    const pill = gradePill(x, grader);
    if (!pill) return "";
    // A request being read again shows that, not its old grade (user, 18 Nov).
    const again = !!(x.grading && x.grade);
    const c = x.gradeCounts, parts = [];
    if (again && GRADE[x.grade]) parts.push(`was ${GRADE[x.grade][0]}`);
    else if (x.grade && c) {
      parts.push(`Tool does ${c.runs}`);
      if (c.ask) parts.push(plural(c.ask, "needs an answer", "need answers"));
      if (c.cant) parts.push(`${c.cant} for a person`);
    }
    const btn = regrade && !x.grading ? `<button type="button" class="linkbtn" data-pgrade="${esc(x.id)}" title="Read the request again now">${x.grade || x.gradeError ? "Re-grade" : "Grade now"}</button>` : "";
    const err = again ? ((x.answers || []).length ? `<span class="split">· with the saved answers</span>` : "")
      : !x.gradeError || x.grading ? "" : x.grade ? `<span class="split" title="${esc(x.gradeError)}">· last re-read failed</span>`
      : `<span class="split">${esc(x.gradeError)}</span>`;
    return `<div class="grade">${pill}${parts.length ? `<span class="split">${esc(parts.join(" · "))}</span>` : ""}${err}${btn}</div>`;
  }

  // ---- open questions, answered on the page ---------------------------------------
  // One field per question, shaped by what the answer is: a link (with the site's
  // own booking links one click away), a photo, embed code, words or a choice.
  // Typed answers are kept per form while the page is open, so a refresh of the
  // page around them does not lose them.
  const drafts = new Map();          // form key -> { n: value }
  const NEEDS_LABEL = { link: "Link", photo: "Photo", code: "Embed code", text: "Words", choice: "Choose one" };
  function fieldFor(q, ctx, val, key) {
    const t = (q.needs && q.needs.type) || "text";
    const id = `ask-${esc(key)}-${q.n}`;
    if (t === "link") {
      const chips = (ctx.bookingLinks || []).length
        ? `<div class="chips" aria-label="Links the site already uses">${ctx.bookingLinks.map((l) => `<button type="button" data-fill="${esc(l.url)}" title="${esc(l.url)}">Use “${esc(l.label)}” link${l.where === "header" ? " (header)" : ""}</button>`).join("")}</div>` : "";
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
  // The form itself. Questions are [{n, q, item?, quote?, needs?}].
  function answerForm({ key, ctx = {}, questions, submitLabel, lead = "" }) {
    const d = drafts.get(key) || {};
    drafts.set(key, d);
    return `<form class="askform" data-key="${esc(key)}" novalidate>
      ${lead ? `<p class="lead">${esc(lead)}</p>` : ""}
      ${questions.map((q) => `<div class="askq" data-q="${q.n}">
        <div class="it"><span>${q.n}. ${esc(q.item || "")}</span><span class="kind">${esc(NEEDS_LABEL[(q.needs && q.needs.type) || "text"] || "")}</span></div>
        <label class="qt" for="ask-${esc(key)}-${q.n}">${esc(q.q)}</label>
        ${q.quote ? `<div class="quote">${esc(q.quote)}</div>` : ""}
        ${fieldFor(q, ctx, d[q.n], key)}
        <div class="bad" hidden></div>
      </div>`).join("")}
      <div class="pf"><button type="submit" class="btn primary">${esc(submitLabel)}</button><span class="amsg" role="alert"></span></div>
    </form>`;
  }
  // Wires every answer form inside root. submit(key, answers) -> "" or an error to show.
  function bindAnswers(root, submit) {
    const formOf = (el) => el.closest && el.closest("form.askform");
    const valueOf = (form, n) => {
      const box = form.querySelector(`.askq[data-q="${n}"]`);
      const hidden = box.querySelector("[data-val]");
      if (hidden) return hidden.value.trim();
      if (box.querySelector("input[type=radio]")) { const r = box.querySelector("input[type=radio]:checked"); return r ? r.value : ""; }
      const f = box.querySelector("[data-n]");
      return f ? f.value.trim() : "";
    };
    root.addEventListener("input", (e) => {
      const form = formOf(e.target), n = e.target.dataset && e.target.dataset.n;
      if (form && n && !e.target.dataset.photo) drafts.get(form.dataset.key)[n] = e.target.value;
    });
    root.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-fill]");
      if (!chip || !formOf(chip)) return;
      const input = chip.closest(".askq").querySelector("input[type=url]");
      input.value = chip.dataset.fill; drafts.get(formOf(chip).dataset.key)[input.dataset.n] = input.value; input.focus();
    });
    root.addEventListener("change", async (e) => {
      const f = e.target, form = formOf(f);
      if (!form || !f.dataset || !f.dataset.photo || !f.files || !f.files[0]) return;
      const box = f.closest(".askq"), bad = box.querySelector(".bad"), note = box.querySelector(".photo span");
      bad.hidden = true; note.textContent = "Uploading…";
      try {
        const dataBase64 = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error("could not read the file")); r.readAsDataURL(f.files[0]); });
        const r = await fetch("/api/upload-attachment", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ filename: f.files[0].name, dataBase64 }) });
        const out = await r.json().catch(() => ({}));
        if (!r.ok || !out.url) throw new Error(out.error || "upload failed (HTTP " + r.status + ")");
        box.querySelector("[data-val]").value = out.url; drafts.get(form.dataset.key)[f.dataset.n] = out.url;
        let img = box.querySelector(".photo img");
        if (!img) { img = document.createElement("img"); img.alt = ""; note.before(img); }
        img.src = out.url; note.textContent = "Uploaded";
      } catch (err) { note.textContent = ""; bad.textContent = err.message; bad.hidden = false; }
    });
    root.addEventListener("submit", async (e) => {
      const form = formOf(e.target);
      if (!form) return;
      e.preventDefault();
      const msg = form.querySelector(".amsg");
      msg.textContent = "";
      form.querySelectorAll(".askq .bad").forEach((b) => { b.hidden = true; });
      const answers = [...form.querySelectorAll(".askq")].map((box) => ({ n: Number(box.dataset.q), a: valueOf(form, box.dataset.q) }));
      const missing = answers.find((a) => !a.a);
      if (missing) {
        const box = form.querySelector(`.askq[data-q="${missing.n}"]`), bad = box.querySelector(".bad");
        bad.textContent = "This one still needs an answer."; bad.hidden = false;
        box.scrollIntoView({ block: "center", behavior: "smooth" });
        const f = box.querySelector("input:not([type=hidden]), textarea"); if (f) f.focus();
        return;
      }
      const btn = form.querySelector("button[type=submit]"), label = btn.textContent;
      btn.disabled = true; btn.textContent = "Sending…";
      try {
        const bad = await submit(form.dataset.key, answers);
        if (bad) { msg.textContent = bad; btn.disabled = false; btn.textContent = label; return; }
        drafts.delete(form.dataset.key);
      } catch (err) {
        msg.textContent = "Could not reach the tool: " + err.message;
        btn.disabled = false; btn.textContent = label;
      }
    });
  }
  // A form field has focus or holds typed text: a refresh must not wipe it.
  const typing = (root) => {
    const a = document.activeElement;
    return !!(a && root.contains(a) && a.closest("form") && ["INPUT", "TEXTAREA", "SELECT"].includes(a.tagName));
  };

  async function post(url, body) {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const out = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, out };
  }

  window.RT = {
    esc, store, me, firstName, plural, when, age, requestUrl, runUrl,
    isLive, needsAnswer, isChecking, isWaiting, statusOf, took, UNDO, runBody, runFromText, runSummary,
    REQUEST_STATUS, FROM, GRADE, gradePill, gradeLine,
    answerForm, bindAnswers, drafts, typing, post,
  };
})();
