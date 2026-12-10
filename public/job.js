// Growth99 Website Studio — run detail (build + edit). Plain-language progress
// up top, engineer detail behind a disclosure, real actions against the runner.
"use strict";

const { esc, avatarColor, initials, croColor, relTime, toast, getJSON, postJSON, emitHops,
        stepEmissions, authHeaders,
        ensureAuth, svg, jobState, jobCost } = window.G99;

const $ = (id) => document.getElementById(id);
const ID = new URLSearchParams(location.search).get("id");

let JOB = null, TECH_OPEN = false, diffLoaded = false, timer;
let GENPROG = { phase: "idle", pages: {} };   // live per-page Stitch progress
// Which disclosures the user opened. The page re-renders on every poll (3s), which
// would otherwise wipe <details open> — that's why a brief collapsed while reading.
const OPEN = new Set();

const verdict = (d) => d == null ? "" : d >= 15 ? "Significant improvement" : d >= 5 ? "Improved" : d >= 0 ? "Stable" : "Regressed";

// ---- per-step detail ---------------------------------------------------------
// The brand system chosen in "Compose build prompt": swatches + fonts + the full
// generated brief behind a disclosure.
function brandBlock(j) {
  const c = j.composed;
  if (!c) return "";
  const sw = (hex, label) => hex ? `<span class="sw"><i style="background:${esc(hex)}"></i><b>${esc(label)}</b><code>${esc(hex)}</code></span>` : "";
  const fonts = [c.headingFont, c.bodyFont].filter(Boolean).join(" + ");
  return `<div class="sub-detail">
    <div class="swatches">${sw(c.primary, "Primary")}${sw(c.secondary, "Secondary")}${sw(c.accent, "Accent")}</div>
    ${fonts ? `<div class="kv">Typography · ${esc(fonts)}</div>` : ""}
    ${c.brief ? `<details class="brief">
      <summary>View the full build prompt (${c.brief.length} chars)</summary>
      <div class="briefwrap">
        <button class="copybtn" data-copy="brief" title="Copy the prompt">${svg("copy", 13)} Copy</button>
        <div class="brieftext" id="brieftext">${esc(c.brief)}</div>
      </div>
    </details>` : ""}
  </div>`;
}
// Per-page generation status. While the step is running we use the live global
// progress (queued → generating → post-processing → done); once finished we use
// the job's own snapshot so the breakdown survives a reload.
const PAGE_ORDER = [["home", "Home"], ["services", "Services"], ["about", "About"], ["contact", "Contact"]];
const PG_TXT = { queued: "queued", generating: "generating…", "post-processing": "optimising images / SEO…", done: "", error: "" };
function pageRows(j, live) {
  const src = live && GENPROG && GENPROG.pages && Object.keys(GENPROG.pages).length ? GENPROG.pages : (j.pages || {});
  const keys = Object.keys(src);
  if (!keys.length) return "";
  const order = PAGE_ORDER.filter(([k]) => keys.includes(k)).concat(keys.filter((k) => !PAGE_ORDER.some(([p]) => p === k)).map((k) => [k, k]));
  return `<div class="sub-detail"><div class="pages">${order.map(([k, label]) => {
    const st = src[k] || {};
    const status = st.status || "queued";
    const right = status === "done" ? (st.bytes ? (st.bytes / 1024).toFixed(1) + " KB" : "done")
      : status === "error" ? (st.error || "failed") : (PG_TXT[status] || status);
    const dot = status === "done" ? "done" : status === "error" ? "error" : status === "queued" ? "queued" : "running";
    const wn = (jobWarnings(j).byFile[(k === "home" ? "index" : k) + ".html"] || []).length;
    return `<div class="pg ${status}"><span class="dot ${dot}"></span><span class="pgn">${esc(label)}</span><span class="pgs">${esc(right)}</span>${wn ? `<span class="pgw" title="checker warnings on this page">${wn} warning${wn === 1 ? "" : "s"}</span>` : ""}</div>`;
  }).join("")}</div></div>`;
}
// Proof that the build reached GitHub, on the step that did the pushing. The PR
// link alone does not say what was committed — and after the branch is merged and
// deleted, the link is all that is left. So the commit, branch and file list are
// snapshotted onto the job at push time and replayed here.
function pushBlock(j) {
  const p = j.pushed;
  if (!p) return "";
  if (p.noChanges) {
    return `<div class="sub-detail"><div class="kv">Nothing to push — the repository already matches this build.</div></div>`;
  }
  if (!p.commit && !p.branch) return "";
  const repoUrl = p.repo ? `https://github.com/${p.repo}` : "";
  const row = (label, value) => `<div class="kv"><b>${esc(label)}</b> ${value}</div>`;
  const rows = [];
  if (p.repo) rows.push(row("Repository", `<a href="${esc(repoUrl)}" target="_blank" rel="noopener">${esc(p.repo)}</a>`));
  if (p.branch) rows.push(row("Branch", `<code>${esc(p.branch)}</code>`));
  if (p.commit) {
    rows.push(row("Commit", repoUrl
      ? `<a href="${esc(repoUrl)}/commit/${esc(p.commit)}" target="_blank" rel="noopener"><code>${esc(p.commit)}</code></a>`
      : `<code>${esc(p.commit)}</code>`));
  }
  if (p.siteZip) rows.push(row("Site archive", `<code>${esc(p.siteZip)}</code>`));
  const ea = j.elementorAgent && Object.entries(j.elementorAgent);
  if (ea && ea.length) {
    const native = ea.filter(([, r]) => r && r.native != null);
    const avg = native.length ? Math.round(native.reduce((a, [, r]) => a + r.native, 0) / native.length) : null;
    rows.push(row("Elementor", `${native.length}/${ea.length} pages native${avg != null ? ` · ${avg}% native widgets` : ""}`
      + (native.length < ea.length ? ` · ${ea.length - native.length} kept as html` : "")));
  }
  const files = Array.isArray(p.files) ? p.files : [];
  const key = "push-files";
  const list = files.length
    ? `<details class="brief" data-k="${key}"${OPEN.has(key) ? " open" : ""}>`
      + `<summary>${files.length} file${files.length === 1 ? "" : "s"} committed</summary>`
      + `<div class="pages">${files.map((f) => `<div class="pg"><span class="pgn"><code>${esc(f)}</code></span></div>`).join("")}</div>`
      + `</details>`
    : "";
  return `<div class="sub-detail">${rows.join("")}${list}</div>`;
}

// What left the building at this step: the callback posted to product-service, and any ledger event
// that callback wrote for TED. Rendered on the step itself, because "kaunsa event kab nikla" is a
// question about a step and a list at the bottom of the page cannot answer it.
function stepEvents(j, i, s) {
  const rows = stepEmissions(j, i, s.key, s.status);
  if (!rows.length) return "";
  return `<div class="sev">${rows.map((e) => `
    <div class="sev-row ${e.state} ${e.kind}">
      <span class="dot ${e.state === "ok" ? "done" : "error"}"></span>
      <span class="sev-n">${esc(e.label)}</span>
      ${e.type ? `<code class="sev-t">${esc(e.type)}</code>` : ""}
      ${e.task ? `<span class="sev-k" title="TED task closed by this event">${esc(e.task)}</span>` : ""}
      <span class="sev-d">${esc(e.detail)}</span>
      <span class="sev-w">${e.at ? esc(relTime(e.at)) : (e.state === "missing" ? "never" : "")}</span>
      ${e.error ? `<span class="sev-e">${esc(e.error)}</span>` : ""}
    </div>`).join("")}</div>`;
}

// "/" is a path, not a place. Everywhere else in this tool a page is called by
// its name, and a report that says a note was left on "/" makes the reader do a
// translation the page could have done for them.
function pageName(p) {
  const s = String(p || "/").replace(/^\/+|\/+$/g, "");
  if (!s) return "Home";
  const last = s.split("/").pop();
  return last.replace(/-/g, " ").replace(/ [a-z]/g, (c) => c.toUpperCase());
}

// "~9 min" for a step just starting, "~3 min left" once elapsed time eats into
// the historical median — server-computed from real past runs on this engine
// (medianStepSeconds() in server.js), not a guess baked into the frontend.
function fmtMin(sec) { const m = Math.round(sec / 60); return m < 1 ? "<1 min" : `~${m} min`; }
function etaBadge(s) {
  if (!s.etaSeconds || !s.startedAt) return "";
  const elapsed = (Date.now() - s.startedAt) / 1000;
  const remaining = s.etaSeconds - elapsed;
  return remaining > 15
    ? `<span class="eta">${fmtMin(remaining)} left</span>`
    : `<span class="eta">usually ${fmtMin(s.etaSeconds)}</span>`;
}

function stepper(j) {
// One row per note: what was asked, which part of which page it was left on,
// and what became of it.
//
// The outcome text is written by the engine, not summarised here — a refusal
// says what could not be done and often what to do instead, and shortening that
// would throw away the only part the reviewer can act on.
//
// The section is named, not numbered. "Testimonials" is a place on the page the
// reviewer recognises; an element id is not.
/**
 * A picture note, shown as pictures.
 *
 * "markup adjusted" is a true and useless answer to "did my photo go on".
 * The reviewer chose a file; the only thing they want back is whether that
 * file is what is on the page now, and — when they were replacing rather than
 * adding — what it went over.
 *
 * `imageWas` is the src the widget recorded under the click, so it exists for a
 * replacement and not for an addition. That is the whole difference between the
 * two shapes here, and it is read from the data rather than from the wording of
 * the note, which could say anything.
 */
function notePics(x) {
  if (!x.imageNow) return "";
  const shot = (src, cap, cls) => `<div class="fbpic ${cls || ""}">`
    + `<img src="${esc(src)}" alt="" loading="lazy">`
    + `<span class="fbcap">${esc(cap)}</span></div>`;
  if (x.imageWas) {
    return `<div class="fbpics">${shot(x.imageWas, "Before", "gone")}`
      + `<span class="fbarrow">&rarr;</span>${shot(x.imageNow, "After")}</div>`;
  }
  // No "before" recorded. Usually that means there was none — the band had no
  // picture and one was added. But a click on the SECTION of a band that does
  // have a picture also records no src, and patch.js swaps it anyway, so the
  // outcome is asked rather than assumed: calling a replacement "Added" would
  // tell the reviewer their old photo is still somewhere on the page.
  const replaced = /replac/i.test(String(x.outcome || ""));
  return `<div class="fbpics">${shot(x.imageNow, replaced ? "Now on the page" : "Added")}</div>`;
}

function noteRows(j) {
  const items = Array.isArray(j.feedbackItems) ? j.feedbackItems : [];
  if (!items.length) return "";
  return `<div class="fblist">${items.map((x) => `<div class="fbrow ${x.ok ? "is-ok" : "is-refused"}">`
    + `<span class="vk ${x.ok ? "yes" : "no"}">${x.ok ? svg("check", 11, 3.4) : svg("close", 11, 3.4)}</span>`
    + `<div class="fbcontent">`
    + `<div class="fbtitle">${esc(x.note || "(no wording)")}</div>`
    + (x.outcome ? `<div class="fbout">${esc(x.outcome)}</div>` : "")
    + notePics(x)
    + `</div>`
    + `<div class="fbmeta">`
    + `<span class="fbtag">${esc(pageName(x.page))}${x.section ? " · " + esc(x.section) : ""}</span>`
    + `<span class="fbpill ${x.ok ? "good" : "bad"}">${x.ok ? "Applied" : "Refused"}</span>`
    + `</div></div>`).join("")}</div>`;
}

  const ic = { done: svg("check", 13, 3), running: `<span class="spin" style="margin:0;border-color:var(--accent);border-top-color:transparent"></span>`, error: svg("close", 13, 3), pending: "", skipped: svg("minus", 13, 3) };
  const isBuild = j.type === "build";
  return `<div class="steps">${(j.steps || []).map((s, i) => {
    let extra = "";
    if (isBuild && i === 1 && s.status !== "pending") extra = brandBlock(j);
    if (isBuild && i === 2 && s.status !== "pending") extra = pageRows(j, s.status === "running");
    // Keyed by step key, not index: the push panel must follow the step that
    // actually clones, commits and pushes even if the stepper is reordered.
    if (isBuild && s.key === "wp_theme_pr" && s.status !== "pending") extra = pushBlock(j);
    // A feedback run's whole point is which notes landed and which did not, but
    // keeping it inside a collapsible disclosure keeps the stepper timeline clean.
    if (j.type === "feedback" && i === 1 && s.status !== "pending") {
      const items = Array.isArray(j.feedbackItems) ? j.feedbackItems : [];
      if (items.length) {
        const done = items.filter((x) => x.ok).length;
        const key = "fb-step-notes";
        extra = `<details class="brief notes-d" data-k="${key}"${OPEN.has(key) ? " open" : ""}><summary>View note breakdown (${done} of ${items.length} applied)</summary>${noteRows(j)}</details>`;
      }
    }
    // The build's own step only ever shows "pending" or a mirrored status
    // line — the actual live job is a separate record (runServicesJob), so
    // this is where a link down to it belongs, right at the step a user
    // reading top-to-bottom would expect it, not just in the top action bar.
    if (isBuild && s.key === "service_pages" && j.servicesJobId) {
      extra += `<a class="btn sm" href="/job?id=${encodeURIComponent(j.servicesJobId)}" style="margin-top:8px">${svg("ext", 14)}View service pages job</a>`;
    }
    extra += stepEvents(j, i, s);
    // A build most often stalls waiting on the mu-plugin to flip the live theme —
    // let that one step retry on its own (PR is already merged; no need to
    // re-run Stitch/CI to try again) instead of forcing a full "Run again".
    const canRetryStep = isBuild && s.key === "theme_activation_watch" && s.status === "error" && j.status === "error";
    return `
    <div class="jstep ${s.status}">
      <span class="ic">${ic[s.status] || ""}</span>
      <div class="jb">
        <span class="lb">${esc(s.label)}${s.status === "running" ? etaBadge(s) : ""}</span>
        ${s.detail ? `<span class="dt"${s.status === "error" ? ' style="color:var(--bad)"' : ""}>${esc(isAgentJob(j) ? inlineText(s.detail) : s.detail)}</span>` : ""}
        ${canRetryStep ? `<button class="btn sm" data-act="retry-step" data-step="theme_activation_watch" style="margin-top:8px">${svg("refresh", 14)}Retry this step</button>` : ""}
        ${extra}
      </div>
    </div>`;
  }).join("")}</div>`;
}


// What the tool understood the request to mean, before it went looking for
// files. Shown next to the request itself so a misread is obvious at a glance —
// and so the parts it deliberately did not action are stated rather than
// silently missing from the result.
// A TED run that was understood first carries a checklist: every item in the
// request, whether the tool did it, and what was left for a person or needs an
// answer. Shown instead of the work order, which only holds the "do" items.
const OWNER = { engineer: "Onboarding Engineer", content: "Content team", design: "Design team", client: "Client", team: "Team" };
function tedChecklist(j) {
  const c = j.tedChecklist;
  const items = c.items || [];
  const stopped = j.status === "error" || j.status === "cancelled";
  const mark = (it) => {
    const r = it.result;
    if (!r || r.status === "unsure") return `<span class="vk none" title="${esc(r ? r.note || "Could not be confirmed" : "Not checked yet")}"></span>`;
    if (stopped && r.status === "done") return `<span class="vk none" title="Checked locally, but the run did not finish"></span>`;
    return r.status === "done"
      ? `<span class="vk yes" title="${r.how === "screenshot" ? "Seen on the live page" : "Confirmed in the change"}">${svg("check", 11, 3.4)}</span>`
      : `<span class="vk no" title="${esc(r.note || "Not done")}">${svg("close", 11, 3.4)}</span>`;
  };
  const pages = (it) => (it.pages || []).length ? ` <span class="whr">· ${esc(it.pages.slice(0, 3).join(", "))}${it.pages.length > 3 ? ` +${it.pages.length - 3}` : ""}</span>` : "";
  const why = (it) => stopped && it.result && it.result.status === "done"
    ? `<div class="wo-note">Checked locally, but the run did not finish. Confirm the change on the live site.</div>`
    : it.result && it.result.status !== "done" && it.result.note ? `<div class="wo-note">${esc(it.result.note)}</div>` : "";
  const group = (label, list, row) => list.length ? `<div class="wo-hd">${label} (${list.length})</div><ul class="wo">${list.map(row).join("")}</ul>` : "";
  const doing = items.filter((i) => i.action === "do");
  const done = stopped ? 0 : doing.filter((i) => i.result && i.result.status === "done").length;
  return `<div class="wo-hd">Understood by ${esc(c.model || "the model")} · ${c.imageCount || 0} screenshot(s) read · ${c.pageCount || 0} pages known${doing.some((i) => i.result) ? ` · ${done} of ${doing.length} done` : ""}</div>`
    + (c.summary ? `<p class="req" style="margin-top:6px">${esc(c.summary)}</p>` : "")
    + group("For the tool", doing, (it) => `<li>${mark(it)}${esc(it.title)}${pages(it)}${why(it)}</li>`)
    + group("Needs a person", items.filter((i) => i.action === "person"), (it) => `<li>${esc(it.title)} <span class="whr">· ${esc(OWNER[it.owner] || "Team")}</span><div class="wo-note">${esc(it.reason)}</div></li>`)
    + group("Questions", items.filter((i) => i.action === "question"), (it) => `<li>${esc(it.question)} <span class="whr">· ${esc(OWNER[it.owner] || "Team")}</span></li>`)
    + ((c.notes || []).length ? `<div class="wo-note"><b>Notes:</b> ${esc(c.notes.join("; "))}</div>` : "");
}


// ── Content Agent runs (TED) ────────────────────────────────────────────────
// A Content Agent request runs as two jobs: a plan job (content-plan) and, once the plan is
// approved (or applied straight from a page thread), an edit job. Both pages lead with what the
// person asked for, in their words, then the plan — as page text, never as the HTML the agent quoted.
const isAgentJob = (j) => j.type === "content-plan" || !!(j.payload && j.payload.source === "ted-content");

/** What a plan's before/after says as page text (agents sometimes quote the HTML they edit). */
// Text only, by pattern: the input is agent output, so it is never parsed as HTML (an
// <img onerror> would run even in a detached element).
function asText(s) {
  const v = String(s || "");
  if (!/<[a-z][^>]*>/i.test(v)) return v.trim();
  return window.G99.plain(v);
}

/** A line that quotes HTML fragments ('"<th>A</th><th>B</th>" → …'): cells joined, tags dropped. */
function inlineText(s) {
  return String(s || "")
    .replace(/<\/t[dh]>\s*<t[dh]\b[^>]*>/gi, " · ")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function agentBrief(j) {
  const P = j.payload || {};
  const ca = P.contentAgent || {};
  const w = P.work || P.request || {};
  const plan = j.type === "content-plan" ? ((j.contentAgentResult || {}).plan || null) : (ca.plan || null);
  const question = j.type === "content-plan" ? ((j.contentAgentResult || {}).question || null) : null;
  return { w, plan, question, requestId: ca.requestId || w.requestId || null, taskId: ca.taskId || w.taskId || null };
}

function agentTitle(j) {
  const { requestId } = agentBrief(j);
  return (j.type === "content-plan" ? "Content plan" : "Content change") + (requestId ? ` · request #${requestId}` : "");
}

function agentCard(j) {
  const { w, plan, question, requestId, taskId } = agentBrief(j);
  const files = Array.isArray(w.fileNames) ? w.fileNames : [];
  const convo = Array.isArray(w.conversation) ? w.conversation : [];
  const pages = (Array.isArray(w.pageUrls) ? w.pageUrls : []).map((u) => String(u).replace(/^https?:\/\/[^/]+/i, "") || "/");
  const changes = (plan && plan.changes) || [];
  const notes = (plan && plan.notApplied) || [];
  // Which content guidelines the planner had and which rules it says shaped the wording.
  const gUsed = (plan && Array.isArray(plan.guidelinesUsed) && plan.guidelinesUsed) || [];
  const gNote = (plan && plan.guidelinesNote) || (j.guidelines && j.guidelines.note) || "";
  const gGiven = (j.guidelines && Array.isArray(j.guidelines.given) && j.guidelines.given) || [];
  const gMissing = (j.guidelines && Array.isArray(j.guidelines.missing) && j.guidelines.missing) || [];
  const guides = gUsed.length || gNote || gGiven.length || gMissing.length ? `<div class="ag-notes ag-guides">
      <b>Content guidelines</b>
      ${gUsed.length ? `<ul>${gUsed.map((u) => `<li>${esc(asText(u))}</li>`).join("")}</ul>` : `<p class="ag-muted">${gGiven.length ? "None of them applied to this change." : ""}</p>`}
      ${gGiven.length ? `<p class="ag-muted">Given to the AI: ${gGiven.map((g) => esc(g)).join(" · ")}</p>` : ""}
      ${gMissing.length ? `<p class="ag-muted">Not available: ${gMissing.map((m) => `${esc(m.name)} (${esc(m.reason)})`).join("; ")}</p>` : ""}
      ${gNote ? `<p class="ag-warn">${esc(gNote)}</p>` : ""}
      ${plan && plan.compliance ? `<p><b>Compliance: ${esc(plan.compliance.verdict)}</b></p>${(plan.compliance.changes || []).length ? `<ul>${plan.compliance.changes.map((c) => `<li>${esc(asText(c))}</li>`).join("")}</ul>` : ""}` : ""}
    </div>` : "";
  const row = (c) => {
    const before = asText(c.before), after = asText(c.after);
    if (before && before === after) {
      return `<li class="ag-chg ag-same">
      <div class="ag-where">${esc(c.page || "")}${c.section ? ` · ${esc(c.section)}` : ""}</div>
      <div class="ag-after"><span>Same text</span>${esc(after)} <em>· no visible change (layout only, e.g. an empty cell)</em></div>
    </li>`;
    }
    return `<li class="ag-chg">
      <div class="ag-where">${esc(c.page || "")}${c.section ? ` · ${esc(c.section)}` : ""}</div>
      ${before ? `<div class="ag-before"><span>Before</span>${esc(before)}</div>` : ""}
      ${after ? `<div class="ag-after"><span>${before ? "After" : "Added"}</span>${esc(after)}</div>` : `<div class="ag-after"><span>Removed</span>—</div>`}
    </li>`;
  };
  return `<div class="card pad ag">
    <div class="card-h"><h2>What was asked</h2><span class="card-sub">${requestId ? `Content Agent request #${esc(requestId)}` : "Content Agent"}${w.requestedBy ? ` · asked by ${esc(w.requestedBy)}` : ""}</span>
      ${taskId ? `<a class="right linkbtn" data-ted-task="${esc(taskId)}" href="#" target="_blank" rel="noopener">Open in TED${svg("ext", 13)}</a>` : ""}</div>
    ${w.instruction ? `<blockquote class="ag-ask">${esc(w.instruction)}</blockquote>` : files.length ? `<p class="ag-muted">No message — the request came with a file only.</p>` : `<p class="ag-muted">The request's words are on the plan run and in TED.</p>`}
    ${files.length ? `<div class="ag-files">${files.map((f) => `<span class="ag-file">${svg("file", 13)}${esc(f)}</span>`).join("")}</div>` : ""}
    ${w.fileText ? `<details class="ag-filetext"><summary>What the file says</summary><pre>${esc(String(w.fileText).slice(0, 4000))}${String(w.fileText).length > 4000 ? "\n…" : ""}</pre></details>` : ""}
    ${convo.length ? `<div class="ag-convo">${convo.map((m) => {
      const agent = m.kind === "question" || m.author === "build-tool" || m.role === "agent";
      const who = agent ? "The agent asked" : `${m.author || "Answer"} answered`;
      return `<div class="ag-msg ${agent ? "a" : "u"}"><b>${esc(who)}</b> ${esc(m.message || m.text || "")}</div>`;
    }).join("")}</div>` : ""}
    ${pages.length ? `<div class="ag-pages">${pages.length > 6 ? `${pages.length} pages` : pages.map((p) => `<code>${esc(p)}</code>`).join("")}</div>` : ""}
    ${question ? `<div class="ag-q"><b>The agent asked</b> ${esc(question.text || "")}${(question.options || []).length ? `<ul>${question.options.map((o) => `<li>${esc(o)}</li>`).join("")}</ul>` : ""}</div>` : ""}
    ${plan ? `<div class="ag-plan">
      <h3>${j.type === "content-plan" ? "The plan" : "What this run changes"}</h3>
      ${plan.summary ? `<p class="ag-sum">${esc(asText(plan.summary))}</p>` : ""}
      ${changes.length ? `<ul class="ag-chgs">${changes.map(row).join("")}</ul>` : ""}
      ${notes.length ? `<div class="ag-notes"><b>Not changed — the agent's notes</b><ul>${notes.map((n) => `<li>${esc(asText(n))}</li>`).join("")}</ul></div>` : ""}
      ${guides}
    </div>` : guides}
  </div>`;
}

async function linkTed() {
  const els = document.querySelectorAll("[data-ted-task]");
  if (!els.length) return;
  try {
    const d = await getJSON("/api/auth-check");
    const base = d && d.tedLoginUrl ? new URL(d.tedLoginUrl).origin : "";
    for (const a of els) {
      if (base) a.href = `${base}/dashboard/tasks/${encodeURIComponent(a.dataset.tedTask)}?tab=pages`;
      else a.remove();
    }
  } catch { for (const a of els) a.remove(); }
}

function workOrder(j) {
  if (j.tedChecklist && Array.isArray(j.tedChecklist.items)) return tedChecklist(j);
  const w = j.workOrder;
  if (!w || !w.changes || !w.changes.length) return "";
  // Once the run has checked its own work, each item carries a verdict from the
  // diff. Before that — and if the check could not run — they stay unmarked
  // rather than showing a tick nothing has earned.
  const v = (j.verification && j.verification.results) || [];
  const mark = (i) => {
    const r = v.find((x) => x.n === i + 1);
    if (!r || r.done == null) return `<span class="vk none" title="Not checked"></span>`;
    return r.done
      ? `<span class="vk yes" title="Confirmed in the diff${r.how ? " · " + r.how : ""}">${svg("check", 11, 3.4)}</span>`
      : `<span class="vk no" title="No change in the diff does this">${svg("close", 11, 3.4)}</span>`;
  };
  // A swap reads as old → new. Showing one blob of text made it impossible to
  // tell what was being replaced from what it was becoming.
  const text = (c) => {
    // Only markup changed (e.g. an empty table cell added): the words read the same, so no strike.
    if (c.replaces && c.literal && asText(c.replaces) === asText(c.literal)) return `<span class="lit">${esc(asText(c.literal))} <em class="same">· no visible change (layout only, e.g. an empty cell)</em></span>`;
    if (c.replaces && c.literal) return `<span class="lit"><s>${esc(asText(c.replaces))}</s> → ${esc(asText(c.literal))}</span>`;
    if (c.literal) return `<span class="lit">${esc(asText(c.literal))}</span>`;
    if (c.replaces) return `<span class="lit">remove: <s>${esc(asText(c.replaces))}</s></span>`;
    return "";
  };
  const agent = isAgentJob(j);
  const items = w.changes.map((c, i) => `<li>${mark(i)}${agent ? "" : esc(c.what)}${c.where ? ` <span class="whr">${agent ? "" : "· "}${esc(c.where)}</span>` : ""}${text(c)}</li>`).join("");
  const note = (label, list) => (list && list.length ? `<div class="wo-note"><b>${label}</b> ${esc(list.join("; "))}</div>` : "");
  const chk = j.verification;
  return (chk ? `<div class="wo-hd">${chk.done} of ${chk.total} confirmed in the changes${chk.missed ? ` · ${chk.missed} not done` : ""}${j.retried ? " · retried once" : ""}</div>` : "")
    + `<ul class="wo">${items}</ul>`
    + note("Left alone as asked:", w.constraints)
    + note("Not actioned — too vague to do without guessing:", w.unclear);
}

function scoresCard(j) {
  if (!j.before && !j.after) return "";
  const before = j.before ? j.before.overall : null;
  const after = j.after ? j.after.overall : null;
  return `<div class="card scores">
    <div class="n"><b style="font-size:30px;color:var(--muted)">${before == null ? "—" : before}</b><i>Before</i></div>
    ${svg("arrow", 20)}
    <div class="n"><b style="font-size:44px;color:${croColor(after)}">${after == null ? "—" : after}</b><i>Now</i></div>
    <div style="margin-left:auto;text-align:right">
      ${j.delta == null ? "" : `<span class="pill ${j.delta >= 0 ? "good" : "bad"}" style="font-size:15px;padding:4px 12px">${j.delta >= 0 ? "+" : ""}${j.delta}</span>`}
      <div style="font-size:12px;color:var(--ink-3);font-weight:600;margin-top:6px">CRO score${j.delta == null ? "" : " · " + verdict(j.delta)}</div>
    </div>
  </div>`;
}

/**
 * What the page writer was given for this build and where each part came from
 * (server.js contentSourcesOf): the Growth99 guideline docs, this client's
 * onboarding answers and the reference website. <details data-k> keeps each
 * part open across the 3s re-render.
 */
function sourcesCard(j) {
  const blocks = [["Core pages", j.contentSources], ["Service pages", j.serviceContentSources]].filter(([, c]) => c);
  if (!blocks.length) return "";
  const R = window.G99Rules;
  const kindOf = (id) => (id === "brand" || id === "brief" ? id : "rules");
  const det = (k, icon, title, sub, body) => `<details class="cs-item" data-k="${esc(k)}"${OPEN.has(k) ? " open" : ""}>
      <summary><span class="cs-ic">${icon}</span><span class="cs-t"><b>${title}</b><i>${sub}</i></span><span class="cs-chev">&#8250;</span></summary>
      <div class="cs-body">${body}</div></details>`;
  const body = blocks.map(([label, c]) => {
    const facts = (c.facts || []).map((f, i) => det(`src-${label}-f${i}`, f.url ? "🌐" : "📝", esc(f.source),
      esc(f.url ? f.url.replace(/^https?:\/\//, "") : (f.keys || []).length + " answers used"),
      `<p class="cs-p">${esc(f.detail)}</p>` + ((f.keys || []).length && R ? R.chips(f.keys) : ""))).join("");
    const rules = (c.sections || []).map((x) => det(`src-${label}-${x.id}`, { brand: "🎨", writing: "✍️", compliance: "🛡️", brief: "🎯" }[x.id] || "📄",
      esc(x.title), `${esc(x.from)} · <a href="/guidelines#${encodeURIComponent(x.source)}">${esc(x.source)}</a>`,
      R ? R.render(x.text, kindOf(x.id)) : `<pre>${esc(x.text)}</pre>`)).join("");
    return `<div class="cs-block">
      <div class="cs-bh"><b>${esc(label)}</b><span class="pill ${c.guidelinesOn ? "good" : ""}">${c.guidelinesOn ? "Guidelines on" : "Guidelines off"}</span>
        <span class="cs-pages">${esc((c.pages || []).length)} page(s)</span></div>
      <div class="cs-sec">Facts · what the copy is about</div>${facts}
      <div class="cs-sec">Rules · how it is written</div>${rules || '<p class="cs-p">No guideline rules on this build.</p>'}
    </div>`;
  }).join("");
  return `<div class="card pad cs">
    <div class="cs-head">${svg("panel", 16)}<span>Content sources</span><a href="/guidelines">All guidelines ${svg("ext", 12)}</a></div>
    <p class="cs-p">What the page writer was given for this build, and where each part came from. Open a row to read it.</p>
    ${body}
  </div>`;
}

/**
 * The client's revenue, grow and newer-service answers the build did not use for a page, and why (server.js
 * cleanServiceAnswers, PLAN-service-answers.md step 6): goals, group names, "Not sure", names not on their list.
 * A person checks these; the build never guesses. Newer services that did get a page are listed too.
 */
function serviceAnswersCard(j) {
  const A = j.answers || {};
  const flags = Array.isArray(A.service_flags) ? A.service_flags : [];
  const added = Array.isArray(A.new_services) ? A.new_services : [];
  if (!flags.length && !added.length) return "";
  const Q = { revenue: "Revenue", known_for: "Known for", grow: "Grow", newer: "Newer", services: "Services" };
  const row = (op, cls, text) => `<div class="frow"><span class="fop ${cls}">${esc(op)}</span><span class="fpath">${text}</span></div>`;
  return `<div class="card pad">
    <div class="card-h"><h2>Service answers</h2><span class="card-sub">${flags.length} not used${added.length ? ` · ${added.length} newer service${added.length > 1 ? "s" : ""} added` : ""}</span></div>
    <p class="cs-p">Only the client's own service list makes service pages. These answers from the onboarding form did not match it, so no page was made for them. Check them with the client if needed.</p>
    ${flags.length ? `<div class="filebox"><div class="fhead">Not used</div>${flags.map((f) =>
      row(Q[f.question] || f.question, "edit", `${f.answer ? `<b>${esc(f.answer)}</b> · ` : ""}${esc(f.reason)}`)).join("")}</div>` : ""}
    ${added.length ? `<div class="filebox"><div class="fhead">Newer services that got their own page</div>${added.map((n) => row("Newer", "add", esc(n))).join("")}</div>` : ""}
  </div>`;
}

function techCard(j) {
  const c = j.cost || {};
  return `<div class="card pad">
    <button class="disc-btn" id="techBtn" aria-expanded="${TECH_OPEN}" aria-controls="tech">
      ${svg("code", 16)}<span class="t">Technical details</span><span class="h">for engineers</span>
    </button>
    <div class="tech${TECH_OPEN ? " open" : ""}" id="tech">
      <div class="grid">
        <div><span class="k">Repository</span><div class="v">${esc(jobRepo(j) || "—")}</div></div>
        <div><span class="k">Theme</span><div class="v">${esc((j.payload && j.payload.themeSlug) || "—")}</div></div>
        <div><span class="k">Branch</span><div class="v">${esc(jobBranch(j) || "—")}</div></div>
        <div><span class="k">Usage</span><div class="v">${c.gemini || 0} Gemini · ${c.stitch || 0} Stitch · ${esc(jobCost(j))}</div></div>
      </div>
      ${j.prUrl ? `<a href="${esc(j.prUrl)}" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;gap:6px;margin-top:14px;font-size:12.5px;font-weight:700">Open pull request on GitHub${svg("ext", 13)}</a>` : ""}
      ${j.prUrl ? `<pre class="diff" id="diffBox" style="margin-top:14px"><span class="spin"></span>loading diff…</pre>` : ""}
    </div>
  </div>`;
}

// A build waiting for its client's repo / beta URL (server.js pauseBuild). Nothing was built.
function pausedBanner(j) {
  const P = j.paused || {};
  // Waiting on TED's KOC step (server.js kocGate). It fell through to "no build target" below, which told people
  // to fix a repo that was fine (St James, Studio 17 and two more sat seven weeks like that, Oct-Dec 2026).
  if (P.reason === "koc_pending") {
    return `<div class="banner">${svg("warn", 18)}<div style="flex:1"><div class="bt">Paused: waiting for "Start beta site creation" in TED</div>`
      + `<div class="bd">Nothing was built or pushed. The build starts by itself once the KOC call is done and "Start beta site creation" is pressed `
      + `on the client in TED (TED also starts it when the KOC notes come in).${j.readiness ? " The Readiness table below shows which of the two is still open." : ""}</div></div></div>`;
  }
  if (P.reason === "existing_site_missing" || P.reason === "existing_site_unreadable") {
    const head = P.reason === "existing_site_missing" ? "no existing website was given"
      : `the existing website${P.siteTried ? " " + esc(P.siteTried) : ""} could not be read`;
    return `<div class="banner">${svg("warn", 18)}<div style="flex:1"><div class="bt">Paused: ${head}</div>`
      + `<div class="bd">Nothing was built or pushed. Give a reference site — on the Beta site task in TED, or with Resume here — and the build runs from the onboarding answers with that site's layout and palette, for this build only.`
      + `${P.error ? ` <br>${esc(P.error)}` : ""}${P.tedError ? ` <br>TED: ${esc(P.tedError)}` : ""}</div></div></div>`;
  }
  const names = { repo: "GitHub repo", betaUrl: "beta site URL" };
  const miss = (P.missing || []).map((m) => names[m] || m);
  const what = miss.length > 1 ? miss.slice(0, -1).join(", ") + " and " + miss[miss.length - 1] : (miss[0] || "build target");
  const where = P.tedClientId
    ? `Add it on the client in TED (client ${esc(P.tedClientId)}), then press Resume on the Beta site task there — or "Check TED &amp; resume" here.`
    : "No TED client matched this build's HubSpot company, so TED could not be told. Set the values in TED, then use \"Check TED &amp; resume\" here.";
  return `<div class="banner">${svg("warn", 18)}<div style="flex:1"><div class="bt">Paused: no ${esc(what)}</div>`
    + `<div class="bd">This build has not run and nothing was pushed — it never builds into the prod team repo by default. ${where}${P.tedError ? ` <br>TED: ${esc(P.tedError)}` : ""}</div></div></div>`;
}

function actions(j) {
  const b = [];
  if (j.awaitingApproval && !j.approved) b.push(`<button class="btn primary" data-act="approve">${svg("check", 15, 2.2)}Approve &amp; ship</button>`);
  if (j.status === "paused") b.push(`<button class="btn primary" data-act="resume">${svg("refresh", 15)}Check TED &amp; resume</button>`);
  if (j.status === "running" || j.status === "queued" || j.status === "paused") b.push(`<button class="btn danger" data-act="cancel">Cancel</button>`);
  if ((j.log || []).length) b.push(`<button class="btn" data-act="logs">${svg("refresh", 15)}Logs</button>`);
  // A snapshot taken the moment pages were generated/assembled (or service pages were added) —
  // survives the NEXT build overwriting generated/site/, so nothing gets silently lost between runs.
  // data-act="zip", not a bare href: /api/* is gated on the x-admin-key HEADER, which a
  // browser navigation cannot send — the plain anchor always came back 401. Fetched below.
  if (j.zipUrl) b.push(`<a class="btn" href="${esc(j.zipUrl)}" data-act="zip">${svg("download", 15)}Download ZIP</a>`);
  // Download and hand-back belong side by side: the designer takes the zip from
  // here, and this is where they bring it back. Offered on any build that got
  // far enough to produce a zip — a run that failed at step 2 has nothing to
  // hand a designer.
  if (j.zipUrl) b.push(`<a class="btn" href="/artifact?draftId=${encodeURIComponent(j.draftId)}" data-act="artifact">${svg("upload", 15)}Designer artifact</a>`);
  // The build and its auto-queued service-pages job are two separate job
  // records (see runServicesJob) so the build's own page doesn't sit blocked
  // on N more page generations — but that means a build that DID trigger one
  // has to say so, or "where did my service pages go" is a dead end.
  if (j.servicesJobId) b.push(`<a class="btn" href="/job?id=${encodeURIComponent(j.servicesJobId)}">${svg("ext", 15)}Service pages job</a>`);
  // A finished services job also gets a real inline preview lower on the page
  // (sitePreviewCard, in render()) — this stays as a quick "open it now" link
  // in the action bar, the card below is where it's actually shown properly.
  if (j.type === "services" && j.status === "done" && j.payload && j.payload.parentDraftId) {
    b.push(`<a class="btn primary" href="/view/${encodeURIComponent(j.payload.parentDraftId)}/" target="_blank" rel="noopener">${svg("ext", 15)}Open site</a>`);
  }
  if (["done", "error", "cancelled"].includes(j.status) && !isAgentJob(j)) b.push(`<button class="btn" data-act="retry">${svg("refresh", 15)}Run again</button>`);
  b.push(`<div style="position:relative">
    <button class="dots-btn" id="dotsBtn" title="More options">&#8942;</button>
    <div class="job-menu" id="jobMenu">
      <button data-act="edit-job">&#9998; Edit job data</button>
      <button data-act="stitch-key">&#128273; Change Stitch key &amp; re-run</button>
    </div>
  </div>`);
  return b.join("");
}

const TYPE_LABEL = { edit: "Edit", enrich: "Enrich", services: "Service pages", restore: "Restore", build: "Build", seo: "SEO", "pre-release": "Pre-release", "wireframe-audit": "Wireframe QA", enhancement: "Designer upload", "blog-migrate": "Blog migration", "product-migrate": "Product migration", "perform-pr": "Pre-release", "onboarding-qa": "Onboarding QA", restyle: "Restyle", "restyle-ship": "Ship design", "build-pages": "Build pages", "content-plan": "Content plan", feedback: "Content revision" };

// ---- SEO run detail ----------------------------------------------------------
// What the run decided, page by page, plus the two things it deliberately did
// not change on its own: URLs it renamed (with the redirect behind them) and
// content it judged off-topic.
function seoCards(j) {
  if (j.type !== "seo") return "";
  const out = [];

  // A dry run's whole output is on disk, so the paths are the result.
  if (j.payload && j.payload.dryRun) {
    out.push(`<div class="card pad"><div class="card-h"><h2>Dry run</h2><span class="right" style="font-size:12px;color:var(--muted)">nothing reached GitHub</span></div>
      <div class="wo-note" style="margin-top:4px">Every step ran and the result was written to disk — no branch, no pull request.</div>
      ${j.previewDir ? `<div class="seorow"><div class="seohd"><span class="seokw">Preview folder</span></div><div class="seot"><code>${esc(j.previewDir)}</code></div></div>` : ""}
      ${j.reportPath ? `<div class="seorow"><div class="seohd"><span class="seokw">Report</span></div><div class="seot"><code>${esc(j.reportPath)}</code></div></div>` : ""}
    </div>`);
  }
  const chk = j.seoCheck;
  const rowFor = (slug) => (chk && chk.rows.find((r) => r.slug === slug)) || null;

  if (j.seoPages && j.seoPages.length) {
    out.push(`<div class="card pad">
      <div class="card-h"><h2>Every page</h2>${chk ? `<span class="right" style="font-size:12px;color:var(--muted)">${chk.pass} of ${chk.total} checks pass</span>` : ""}</div>
      <div class="seolist">${j.seoPages.map((p) => {
        const r = rowFor(p.slug);
        const fails = r ? r.checks.filter((c) => !c.ok) : [];
        return `<div class="seorow">
          <div class="seohd">
            <span class="seoslug">/${esc(p.slug === "home" ? "" : p.slug + "/")}</span>
            ${r ? `<span class="pill ${fails.length ? "warn" : "good"}">${r.pass}/${r.total}</span>` : ""}
            <span class="seokw">${esc(p.primaryKeyword || "")}</span>
          </div>
          <div class="seot">${esc(p.metaTitle)} <i>${p.metaTitle.length}</i></div>
          <div class="seod">${esc(p.metaDescription)} <i>${p.metaDescription.length}</i></div>
          ${fails.length ? `<div class="seofail">${fails.map((c) => `${esc(c.k)} — ${esc(c.got)}`).join(" · ")}</div>` : ""}
        </div>`;
      }).join("")}</div>
    </div>`);
  }

  if (j.seoRenames && j.seoRenames.length) {
    out.push(`<div class="card pad"><div class="card-h"><h2>URLs renamed</h2><span class="right" style="font-size:12px;color:var(--muted)">301 redirects shipped alongside</span></div>
      <div class="seolist">${j.seoRenames.map((r) => `<div class="seorow"><div class="seohd"><span class="seoslug"><s>/${esc(r.from)}/</s> → /${esc(r.to)}/</span></div><div class="seod">${esc(r.why)}</div></div>`).join("")}</div></div>`);
  }

  const links = (j.seoLinks && j.seoLinks.added) || [];
  const broken = (j.seoLinks && j.seoLinks.broken) || [];
  if (links.length || broken.length) {
    out.push(`<div class="card pad"><div class="card-h"><h2>Internal links</h2></div>
      ${links.length ? `<div class="seolist">${links.map((p) => `<div class="seorow"><div class="seohd"><span class="seoslug">/${esc(p.slug)}/</span></div><div class="seod">${p.links.map((l) => `“${esc(l.anchor)}” → <code>${esc(l.to)}</code>`).join(" · ")}</div></div>`).join("")}</div>` : ""}
      ${broken.length ? `<div class="wo-note"><b>Broken links found:</b> ${broken.map((p) => `/${esc(p.slug)}/ → ${p.broken.map((b) => esc(b.href)).join(", ")}`).join(" · ")}</div>` : ""}
    </div>`);
  }

  if (j.contentAudit && j.contentAudit.length) {
    const sorted = [...j.contentAudit].sort((a, b) => (a.onTopicPercent ?? 101) - (b.onTopicPercent ?? 101));
    out.push(`<div class="card pad">
      <div class="card-h"><h2>Content audit</h2><span class="right" style="font-size:12px;color:var(--muted)">reported, not rewritten</span></div>
      <div class="seolist">${sorted.map((a) => {
        const pct = a.onTopicPercent;
        const tone = pct == null ? "" : pct >= 75 ? "good" : pct >= 60 ? "warn" : "bad";
        return `<div class="seorow">
          <div class="seohd">
            <span class="seoslug">/${esc(a.slug === "home" ? "" : a.slug + "/")}</span>
            <span class="pill ${tone}">${pct == null ? "—" : pct + "% on topic"}</span>
            <span class="seokw">${a.words} words</span>
          </div>
          <div class="seod">${esc(a.verdict)}</div>
          ${a.missing.length ? `<ul class="seomiss">${a.missing.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>` : ""}
        </div>`;
      }).join("")}</div>
    </div>`);
  }
  return out.join("\n");
}


// ---- Pre-release mobile evidence --------------------------------------------
function mobileCards(j) {
  if (j.type !== "pre-release") return "";
  const before = j.mobileBefore || [];
  const after = j.mobileAfter || [];
  if (!before.length && !after.length) return "";
  const afterBySlug = new Map(after.map((p) => [p.slug, p]));
  const summary = j.mobileSummary;
  const issueText = (p) => {
    if (!p) return "";
    if (p.error) return `<div class="moberr">${esc(p.error)}</div>`;
    const issues = p.issues || [];
    return issues.length
      ? `<ul class="mobissues">${issues.map((x) => `<li><b>${esc(x.severity || "issue")}</b> ${esc(x.description || x.kind)}${x.evidence ? `<span>${esc(x.evidence)}</span>` : ""}</li>`).join("")}</ul>`
      : `<span class="pill good">Pass</span>`;
  };
  const shot = (p, label) => p && p.screenshot
    ? `<a class="mobshot" href="${esc(p.screenshot)}" target="_blank" rel="noopener"><span>${label}</span><img src="${esc(p.screenshot)}" alt="${esc(label + " mobile screenshot for " + p.title)}" loading="lazy"></a>`
    : "";
  const rows = before.length ? before : after;
  return `<div class="card pad">
    <div class="card-h"><h2>Mobile responsiveness</h2>
      ${summary ? `<span class="right pill ${summary.pass ? "good" : "bad"}">${summary.pass ? "Passed" : "Needs review"} · ${summary.pages} pages</span>` : ""}
    </div>
    ${summary ? `<div class="mobsummary"><b>${summary.beforeIssues}</b> issue(s) before · <b>${summary.afterIssues}</b> after · <b>${summary.changedFiles}</b> file(s) changed</div>` : ""}
    <div class="moblist">${rows.map((p) => {
      const a = afterBySlug.get(p.slug);
      return `<section class="mobrow">
        <div class="mobhd"><a href="${esc(p.url)}" target="_blank" rel="noopener">/${esc(p.slug === "home" ? "" : p.slug + "/")}</a><span>${esc(p.title || p.file)}</span></div>
        <div class="mobgrid">${shot(p, "Before")}${shot(a, a && a.phase === "before" ? "Release proof" : "After")}</div>
        ${a && a !== p ? issueText(a) : issueText(p)}
      </section>`;
    }).join("")}</div>
  </div>`;
}
// Build jobs carry the target on the job record (from the HubSpot deal); edit and
// enrich jobs carry it on the payload. Read both so the value is never blank.
// A TED-started run (Onboarding QA) keeps the site it checked in siteConnection / siteFacts, not on the job.
const jobSite = (j) => (j.siteConnection && j.siteConnection.site) || {};
const jobRepo = (j) => j.repo || (j.payload && (j.payload.githubRepo || j.payload.betaSiteRepo)) || jobSite(j).repo || (j.siteFacts && j.siteFacts.repo) || null;
const jobBranch = (j) => j.branch || jobSite(j).branch || null;
const jobBeta = (j) => {
  const url = j.liveUrl || (j.payload && (j.payload.liveUrl || j.payload.betaSiteUrl));
  if (url) return url;
  const host = jobSite(j).host || (j.siteFacts && j.siteFacts.host);
  return host ? "https://" + host : null;
};

// Who this run is for, and where it builds to — the information the onboarding
// form brought in. Sits at the top so a run is identifiable at a glance.

// What a designer-upload run produced, in the three forms worth looking at.
//
// They are genuinely different things and the difference is the point: the zip
// is what the designer handed over, the version is what the tool made of it
// (flattened, images extracted and repointed), and the live site is what a
// visitor sees once the deploy has run. When they disagree, which pair
// disagrees is the whole diagnosis — that is how the "R / Unpacking..." bug was
// found, and the job page could not show it.
function artifactCard(j) {
  if (j.type === "restyle" || j.type === "build-pages") return restyleArtifactCard(j);
  if (j.type !== "enhancement") return "";
  const key = String(j.liveUrl || "").replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
  const links = [];
  if (key && j.version) {
    links.push({
      href: assembledUrl(j),
      title: "Assembled site — V" + j.version,
      sub: "What the build tool produced from the zip: pages flattened, images extracted and repointed",
      primary: true,
    });
  }
  if (j.artifactId) {
    links.push({
      href: "/preview/artifact/" + encodeURIComponent(j.artifactId) + "/home",
      title: "The uploaded zip, as it arrived",
      sub: "Byte for byte, before the tool touched it — compare against the assembled site",
    });
  }
  if (j.liveUrl) {
    links.push({ href: j.liveUrl, title: "The live beta site", sub: "What a visitor sees now", external: true });
  }
  if (!links.length) return "";
  return `<div class="card pad"><div class="card-h"><h2>What this run produced</h2></div>
    <div class="artlinks">${links.map((l) => `<a class="artlink${l.primary ? " primary" : ""}" href="${esc(l.href)}"${l.external || l.primary || l.href.indexOf("/preview/") === 0 ? ' target="_blank" rel="noopener"' : ""}>
      <span class="al-t">${esc(l.title)}</span><span class="al-s">${esc(l.sub)}</span></a>`).join("")}</div></div>`;
}


/**
 * The same card for a redesign (restyle): the preview it saved, the design it was made from, the beta.
 * Restyles never had it — the card was enhancement-only — so a TED client-approval zip run showed no
 * preview link at all (Embodied, restyle-1792416896494, 2026-10-19), although the preview was stored.
 */
function restyleArtifactCard(j) {
  const P = j.payload || {};
  const r = j.restyle || {};
  const key = String(P.clientKey || P.betaUrl || j.liveUrl || "").replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
  const beta = P.betaUrl || j.liveUrl || "";
  const links = [];
  if (key && r.version) {
    const changed = (r.pages || []).filter((x) => x.ok && !x.unchanged && !x.brandGuide).length;
    // A page build: the new page itself, not "36 pages restyled" (the pages whose menu gained the link do not ship).
    const fresh = j.type === "build-pages" ? (r.pages || []).filter((x) => x.ok && !x.menu) : null;
    const shipped = !!(j.ship && j.ship.status === "done" && j.deployConfirmed);
    links.push({
      href: "/preview/" + encodeURIComponent(key) + "/v" + r.version + "/" + (fresh && fresh[0] ? fresh[0].slug : ""),
      title: (fresh ? "Preview of the new page — V" : "Assembled preview — V") + r.version,
      sub: fresh
        ? `${fresh.map((x) => "/" + x.slug + "/").join(", ") || "the new page"} — ${shipped ? "shipped, live on the beta site" : "not on the beta site until it is shipped"}`
        : `What this redesign made${changed ? ` · ${changed} page${changed === 1 ? "" : "s"} restyled` : ""} — not on the beta site until it is shipped`,
      primary: true,
    });
  } else if (j.status === "queued" || j.status === "running") {
    links.push({ href: "", title: "Assembled preview", sub: "Saved at the last step (Save the preview) — the link appears here then" });
  }
  const ted = P.ted || {};
  if (ted.taskId) {
    links.push({
      href: "https://ted.growth99.com/dashboard/tasks/" + encodeURIComponent(ted.taskId),
      title: P.designPackage ? "The approved design (zip) in TED" : "The design request in TED",
      sub: `TED design request #${ted.requestId || "?"}${P.mode ? ` · ${P.mode === "replica" ? "exact copy" : P.mode}` : ""}`,
      external: true,
    });
  }
  if (beta) links.push({ href: beta, title: "The live beta site", sub: j.ship && j.ship.status === "done" ? "Shipped — what a visitor sees now" : "Still the old design until this is shipped", external: true });
  if (!links.length) return "";
  return `<div class="card pad"><div class="card-h"><h2>What this run produced</h2></div>
    <div class="artlinks">${links.map((l) => l.href
      ? `<a class="artlink${l.primary ? " primary" : ""}" href="${esc(l.href)}" target="_blank" rel="noopener"><span class="al-t">${esc(l.title)}</span><span class="al-s">${esc(l.sub)}</span></a>`
      : `<div class="artlink"><span class="al-t">${esc(l.title)}</span><span class="al-s">${esc(l.sub)}</span></div>`).join("")}</div></div>`;
}

/**
 * Where this run's assembled site can actually be looked at.
 *
 * job.siteUrl is "/view/<draftId>/", which serves generated/exports/<draftId>/
 * from LOCAL DISK. It answers only on the machine that ran the build and only
 * until that disk is wiped — so on any dev/ECS run, and on any run older than
 * the container, the button 404s. That is what it was doing.
 *
 * The stored version is the copy that survives: /preview/<client>/v<n>/ reads
 * the pages table. The build job stows its version number on the record as
 * _histVersion, so the link can be rebuilt from the job alone.
 */
function assembledUrl(j) {
  const version = j.version || j._histVersion;
  const key = String(j.liveUrl || "").replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
  if (version && key) return "/preview/" + encodeURIComponent(key) + "/v" + version + "/";
  // No stored version — a run that failed before its pages were written, or one
  // from before history existed. The local snapshot is all there is.
  return j.siteUrl || "";
}

function clientCard(j) {
  const repo = jobRepo(j), beta = jobBeta(j);
  const ex = j.payload && j.payload.existingWebsite;
  const ref = j.payload && j.payload.referenceWebsite;
  const when = j.receivedAt || j.createdAt;
  const row = (k, v, href) => v
    ? `<div class="kv"><span class="k">${esc(k)}</span>${href
        ? `<a class="v" href="${esc(href)}" target="_blank" rel="noopener">${esc(v)}</a>`
        : `<span class="v">${esc(v)}</span>`}</div>`
    : "";
  const body = [
    row("Client", j.businessName),
    row("Beta site", beta, beta),
    row("Repository", repo, repo ? "https://github.com/" + repo : null),
    row("Existing site", ex, ex),
    row("Reference site", ref, ref),
    row("Form received", when ? new Date(when).toLocaleString() + " · " + relTime(when) : null),
    row("Draft", j.draftId),
  ].filter(Boolean).join("");
  if (!body) return "";
  return `<div class="card pad">
    <div class="card-h"><h2>Client &amp; build target</h2>${j.source ? `<span class="right pill">${esc(j.source)}</span>` : ""}</div>
    ${body}
  </div>`;
}

// Green all-done banner with the clickable live URL (+ deep links once the
// enrichment shipped service pages and the brand guide).
// A real inline preview, not just a link — this is the assembled site
// (core pages + whatever this job added), served straight off the same
// /view/<parentDraftId>/ route the "View assembled site" button also opens.
// Blog migration: every post with what the check found; after a dry run, the button that sends it.
// Held-back posts first: they are the ones that need a look.
function blogCard(j) {
  const b = j.blog, rows = (b.rows || []).slice().sort((x, y) => Number(x.ok) - Number(y.ok));
  const ok = rows.filter((r) => r.ok), held = rows.length - ok.length;
  const betaBase = String(b.betaUrl || "").replace(/\/+$/, "");
  const push = b.dryRun && j.status === "done" && ok.length
    ? `<button type="button" class="btn primary" id="blogpush">Push ${ok.length} post${ok.length === 1 ? "" : "s"}</button>` : "";
  const words = (r) => {
    if (r.words == null) return "";
    if (!r.sourceWords) return `<span class="bw">${r.words.toLocaleString()} words</span>`;
    const d = r.words - r.sourceWords;
    const cls = d === 0 ? "same" : Math.abs(d) / r.sourceWords > 0.02 ? "off" : "";
    return `<span class="bw ${cls}" title="source ${r.sourceWords.toLocaleString()} words">${r.words.toLocaleString()}<i> / ${r.sourceWords.toLocaleString()} words</i></span>`;
  };
  // The word column already shows the counts, so a word-count problem reads as "N words short".
  const why = (r) => (r.problems || []).map((p) => /words, the source has/.test(p) && r.sourceWords && r.words != null
    ? `Held back · ${Math.abs(r.sourceWords - r.words).toLocaleString()} words ${r.words < r.sourceWords ? "short" : "over"}` : `Held back · ${p}`).join(" · ");
  return `<section class="card blogcard">
    <div class="bc-head">
      <div class="card-h"><h2>Blog posts</h2><span class="card-sub">${ok.length} ready${held ? ` · ${held} held back` : ""}</span>${push ? `<span class="right">${push}</span>` : ""}</div>
      ${b.dryRun ? `<p class="blog-hint">Converted and checked; nothing is on the beta site yet. Open a post to compare it with the original.</p>` : ""}
    </div>
    <div class="blogrows">${rows.map((r) => `<div class="brow ${r.ok ? "" : "held"}">
      <span class="bdot" title="${r.ok ? "ready" : "held back"}"></span>
      <div class="bmain">
        <a class="bt" href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.title || r.slug)}</a>
        <span class="bp">/${esc(r.slug)}/${r.from === "html" ? " · read from the page" : ""}${!b.dryRun && r.ok && betaBase ? ` · <a href="${esc(betaBase + "/" + r.slug + "/")}" target="_blank" rel="noopener">open on beta</a>` : ""}</span>
        ${r.ok ? "" : `<span class="bwhy">${esc(why(r))}</span>`}
      </div>
      ${words(r)}
    </div>`).join("")}</div>
  </section>`;
}

// Build blog page: what was built (or why nothing was), and after a dry run the button that pushes it.
function blogPageCard(j) {
  const b = j.blogPage, base = String(j.liveUrl || "").replace(/\/+$/, "");
  const push = b.dryRun && j.status === "done" && (b.changed || []).length
    ? `<button type="button" class="btn primary" id="blogpagepush">Push the blog page</button>` : "";
  const line = (k, v) => `<div class="brow"><span></span><div class="bmain"><span class="bt">${esc(k)}</span><span class="bp">${v}</span></div><span></span></div>`;
  return `<section class="card blogcard">
    <div class="bc-head">
      <div class="card-h"><h2>Blog page</h2><span class="card-sub">${b.skipped ? "nothing built" : esc(b.path) + (b.created ? " · new page" : "")}</span>${push ? `<span class="right">${push}</span>` : ""}</div>
      ${b.dryRun && !b.skipped ? `<p class="blog-hint">Built in a copy of the site's repository; nothing is on the beta site yet.</p>` : ""}
    </div>
    <div class="blogrows">
      ${b.skipped ? line("Not built", esc(b.skipped)) : [
        line("Posts", b.pro ? `Elementor Pro Posts widget — the latest posts, 12 a page, 3/2/1 columns, paginated (${b.posts} on the beta now)` : `${b.posts} static card${b.posts === 1 ? "" : "s"}, newest first, 3/2/1 columns — re-run after adding posts`),
        line("Header and footer", b.frame === "theme-builder" ? "the site's Elementor Theme Builder header/footer (default page template)" : "copied from the front page (canvas page)"),
        line("Heading", esc(b.heading) + (b.headingFrom === "fallback" ? " · the live blog page could not be read" : " · copied from the live blog page")),
        line("Files", (b.changed || []).length ? b.changed.map(esc).join("<br>") : "already up to date"),
        ...((b.navMissing || []).length ? [line("Header link", `no link to ${esc(b.path)} in the header of ${b.navMissing.length} page(s)`)] : []),
        ...(!b.dryRun && base ? [line("On the beta", `<a href="${esc(base + b.path)}" target="_blank" rel="noopener">${esc(base + b.path)}</a>`)] : []),
      ].join("")}
    </div>
  </section>`;
}

// Product migration: the counts, every product held back with its reason, and the first products as they
// will be sent (name, price, images). Converted by code, so there is no word check to show.
function productCard(j) {
  const b = j.products, rows = b.rows || [], ok = rows.filter((r) => r.ok), held = b.skipped || [];
  const push = b.dryRun && j.status === "done" && ok.length
    ? `<button type="button" class="btn primary" id="productpush">Push ${ok.length} product${ok.length === 1 ? "" : "s"}</button>` : "";
  const first = ok.slice(0, 12);
  const via = b.source === "store-api" ? "WooCommerce Store API" : b.source === "sitemap" ? "product sitemap (Store API closed)" : b.source;
  return `<section class="card blogcard">
    <div class="bc-head">
      <div class="card-h"><h2>Products</h2><span class="card-sub">${b.found} found · ${b.converted} converted · ${held.length} skipped · read from the ${esc(via)}</span>${push ? `<span class="right">${push}</span>` : ""}</div>
      ${b.dryRun ? `<p class="blog-hint">Converted; nothing is on the beta site yet. The beta site needs WooCommerce active, or every product is skipped on deploy.</p>` : ""}
    </div>
    <div class="blogrows">${held.map((r) => `<div class="brow held"><span class="bdot" title="skipped"></span><div class="bmain"><span class="bt">${esc(r.name || r.slug)}</span><span class="bwhy">Skipped · ${esc(r.reason)}</span></div><span class="bw"></span></div>`).join("")}
    ${first.map((r) => `<div class="brow"><span class="bdot" title="ready"></span><div class="bmain">
        <a class="bt" href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.name)}</a>
        <span class="bp">/${esc(r.slug)}/ · ${r.imagesWritten != null ? r.imagesWritten : r.images} image${(r.imagesWritten != null ? r.imagesWritten : r.images) === 1 ? "" : "s"}${(r.categories || []).length ? " · " + esc(r.categories.join(", ")) : ""}</span>
        ${(r.warnings || []).length ? `<span class="bwhy">${esc(r.warnings.join(" · "))}</span>` : ""}
      </div><span class="bw">${r.price ? "$" + esc(r.price) : "no price"}${r.salePrice ? `<i> / was $${esc(r.regularPrice)}</i>` : ""}</span></div>`).join("")}
    ${ok.length > first.length ? `<div class="brow"><span></span><div class="bmain"><span class="bp">and ${ok.length - first.length} more</span></div><span></span></div>` : ""}</div>
  </section>`;
}
function productBanner(j) {
  const b = j.products;
  if (b.dryRun) return `<div class="banner">${svg("check", 18)}<div style="flex:1"><div class="bt">Dry run finished — ${b.converted} of ${b.found} products ready</div><div class="bd">Nothing has been pushed.${(b.skipped || []).length ? ` ${b.skipped.length} skipped; they will not be sent.` : ""} Check the list, then press Push.</div></div></div>`;
  return `<div class="banner good">${svg("check", 18)}<div style="flex:1"><div class="bt">${b.converted} product${b.converted === 1 ? "" : "s"} sent to the beta site</div><div class="bd">${j.prUrl ? `<a href="${esc(j.prUrl)}" target="_blank" rel="noopener">pull request</a>` : ""}</div></div></div>`;
}
function productKpis(j) {
  const b = j.products;
  return `<div class="kpis">
    ${kpiTile("Ready", `${b.converted} of ${b.found}`, b.dryRun ? "dry run" : "pushed")}
    ${kpiTile("Held back", String((b.skipped || []).length), (b.skipped || []).length ? "not sent" : "none", (b.skipped || []).length ? "warn" : "")}
    ${kpiTile("Images", `${b.images.written} of ${b.images.found}`, b.images.failed ? `${b.images.failed} not reachable` : "into resources/media")}
  </div>`;
}

// Blog run banner: a dry run says what is ready, a real run where the posts went.
function blogBanner(j) {
  const b = j.blog || {}, rows = b.rows || [], ok = rows.filter((r) => r.ok).length, held = rows.length - ok;
  if (b.dryRun) return `<div class="banner">${svg("check", 18)}<div style="flex:1"><div class="bt">Dry run finished — ${ok} of ${rows.length} posts ready</div><div class="bd">Nothing has been pushed.${held ? ` ${held} held back; they will not be sent.` : ""} Check the list, then press Push.</div></div></div>`;
  const base = String(j.liveUrl || b.betaUrl || "").replace(/\/+$/, "");
  return `<div class="banner good">${svg("check", 18)}<div style="flex:1"><div class="bt">${ok} post${ok === 1 ? "" : "s"} on the beta site</div><div class="bd">${base ? `<a href="${esc(base)}/" target="_blank" rel="noopener">${esc(base.replace(/^https?:\/\//, ""))}</a>` : ""}</div></div></div>`;
}

// Blog run numbers: posts and words, not CRO.
function blogKpis(j) {
  const b = j.blog || {}, rows = b.rows || [], ok = rows.filter((r) => r.ok).length, held = rows.length - ok;
  const src = rows.reduce((n, r) => n + (r.sourceWords || 0), 0), got = rows.reduce((n, r) => n + (r.sourceWords ? r.words || 0 : 0), 0);
  const start = Date.parse(j.startedAt || j.createdAt || ""), end = j.finishedAt ? Date.parse(j.finishedAt) : Date.now();
  const mins = Number.isFinite(start) ? Math.max(0, Math.round((end - start) / 60000)) : null;
  const calls = (j.claudeCalls || []).length;
  const tile = kpiTile;
  return `<div class="kpis">
    ${tile("Ready", `${ok} of ${rows.length}`, b.dryRun ? "dry run" : "pushed")}
    ${tile("Held back", String(held), held ? "not sent" : "none", held ? "warn" : "")}
    ${tile("Words kept", src ? `${Math.round((got / src) * 1000) / 10}%` : "—", src ? `${got.toLocaleString()} of ${src.toLocaleString()}` : "")}
    ${tile("Time taken", mins == null ? "—" : mins + " min", calls ? `${calls} Claude call${calls === 1 ? "" : "s"}` : "")}
  </div>`;
}

function sitePreviewCard(j) {
  const parent = j.payload && j.payload.parentDraftId;
  if (!parent) return "";
  const url = `/view/${encodeURIComponent(parent)}/`;
  return `<div class="card">
    <div class="card-h"><h2>Preview</h2><a class="right" href="${esc(url)}" target="_blank" rel="noopener" style="font-size:12.5px;font-weight:700;display:inline-flex;align-items:center;gap:5px">Open full site${svg("ext", 13)}</a></div>
    <div style="border-radius:10px;overflow:hidden;border:1px solid var(--line)">
      <iframe src="${esc(url)}" style="width:100%;height:440px;border:0;display:block" loading="lazy" title="Assembled site preview"></iframe>
    </div>
  </div>`;
}

// A restyle saves a preview; the beta site changes only when its ship (a separate job) finishes.
// Saying "All done — the site is live" here was wrong while the ship still ran (infratest, 2026-10-13).
function restyleShipBanner(j) {
  const s = j.ship;
  const link = s && s.id ? ` · <a href="/job?id=${encodeURIComponent(s.id)}">ship job</a>` : "";
  // The banner said "Ship it" with nothing to press: shipping only worked from TED or the API (Embodied, 2026-10-19).
  const shipBtn = (label) => `<button type="button" class="btn primary" id="restyleship">${label}</button>`;
  if (!s) return `<div class="banner">${svg("warn", 18)}<div style="flex:1"><div class="bt">Preview ready — not on the beta site yet</div><div class="bd">Ship it to put it on the beta site.</div></div>${shipBtn("Ship to the beta site")}</div>`;
  if (s.status === "queued" || s.status === "running") {
    return `<div class="banner"><span class="spin"></span><div style="flex:1"><div class="bt">Shipping to the beta site — not live yet</div><div class="bd">${esc(s.detail || "Waiting to start…")}${link}</div></div></div>`;
  }
  if (s.status === "done") return successBanner(j).replace("All done — the site is live", "Shipped — live on the beta site").replace("</div></div></div>", `${link}</div></div></div>`);
  if (s.status === "error") return `<div class="banner bad">${svg("warn", 18)}<div style="flex:1;min-width:0"><div class="bt">The ship to the beta site failed — the beta site still has the old design</div><div class="bd brieftext">${esc(s.error || "")}${link}</div></div>${shipBtn("Ship again")}</div>`;
  return `<div class="banner">${svg("warn", 18)}<div style="flex:1"><div class="bt">Ship status unknown</div><div class="bd">${link.replace(" · ", "")}</div></div></div>`;
}

function successBanner(j) {
  const base = String(j.liveUrl).replace(/\/+$/, "");
  const enriched = j.type === "enrich" || (j.steps || []).some((s) => /^Service pages/.test(s.label) && s.status === "done");
  const links = [
    `<a href="${esc(base)}/" target="_blank" rel="noopener">${esc(base.replace(/^https?:\/\//, ""))}</a>`,
    enriched ? `<a href="${esc(base)}/services/" target="_blank" rel="noopener">Treatments</a>` : "",
    enriched ? `<a href="${esc(base)}/brand-guide/" target="_blank" rel="noopener">Brand guide</a>` : "",
  ].filter(Boolean).join(" · ");
  return `<div class="banner good">${svg("check", 18)}<div style="flex:1"><div class="bt">All done — the site is live</div><div class="bd">${links}</div></div></div>`;
}

// Enrich "What this adds" card: per-service rows with the grounding source and
// the AI-composed brief, plus where the design/content came from. Old runs
// without serviceDetail fall back to plain pills.
function enrichDetailCard(j) {
  const plan = j.enrichPlan || {};
  const P = j.payload || {};
  const detail = j.serviceDetail;
  const head = `<div class="card-h"><h2>What this adds</h2>${plan.truncated ? `<span class="right" style="font-size:12px;color:var(--muted)">capped at ${j.servicePages.length} of ${plan.total}</span>` : ""}</div>`;
  const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return u; } };
  const srcLine = [
    P.existingWebsite ? `content grounded in <a href="${esc(P.existingWebsite)}" target="_blank" rel="noopener">${esc(hostOf(P.existingWebsite))}</a>` : "",
    plan.mimicked ? `design structure mimicked from <a href="${esc(plan.mimicked)}" target="_blank" rel="noopener">${esc(hostOf(plan.mimicked))}</a>` : (P.referenceWebsite ? `reference ${esc(hostOf(P.referenceWebsite))}` : ""),
    plan.engine ? `generated with ${esc(plan.engine === "stitch" ? "Stitch" : "Gemini")}` : "",
  ].filter(Boolean).join(" · ");
  // live per-service status: prefer GEN_PROGRESS while generating, else the snapshot
  const live = (j.steps || [])[2] && j.steps[2].status === "running" && GENPROG.pages && Object.keys(GENPROG.pages).length;
  const ST = { queued: ["queued", "queued"], generating: ["generating…", "running"], "post-processing": ["optimising…", "running"], done: ["generated", "done"], error: ["failed", "error"] };
  const body = detail && detail.length
    ? `<div class="svc-list">${detail.map((s) => {
        const st = (live && GENPROG.pages[s.slug] ? GENPROG.pages[s.slug].status : s.status) || (j.status === "done" ? "done" : "queued");
        const [txt, cls] = ST[st] || [st, "queued"];
        const key = "brief-" + s.slug;
        return `
        <div class="svc">
          <div class="svc-hd">
            <span class="dot ${cls}"></span>
            <span class="svc-nm">${esc(s.name)}</span>
            <code class="svc-slug">/${esc(s.slug)}/</code>
            <span class="svc-st ${cls}">${esc(txt)}${s.engine ? ` · ${esc(s.engine)}` : ""}</span>
            ${s.sourceUrl ? `<a class="svc-src" href="${esc(s.sourceUrl)}" target="_blank" rel="noopener" title="${esc(s.sourceUrl)}">from ${esc(hostOf(s.sourceUrl))}${svg("ext", 11)}</a>` : `<span class="svc-src none">no source page matched</span>`}
          </div>
          ${s.brief ? `<details class="brief" data-k="${esc(key)}"${OPEN.has(key) ? " open" : ""}><summary>View the AI-composed brief (${s.brief.length} chars)</summary><div class="brieftext">${esc(s.brief)}</div></details>` : ""}
        </div>`;
      }).join("")}
        <div class="svc"><div class="svc-hd"><span class="dot ${j.status === "done" ? "done" : "queued"}"></span><span class="svc-nm">Brand guide</span><code class="svc-slug">/brand-guide/</code><span class="svc-src none">from this build's brand system</span></div></div>
      </div>`
    : `<div style="display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 4px">
        ${j.servicePages.map((s) => `<span class="pill" style="background:var(--accent-soft);color:var(--accent)">${esc(s.name)}</span>`).join("")}
        <span class="pill good">Brand guide</span>
      </div>`;
  return `<div class="card pad">${head}${body}
    <div class="meta" style="margin-top:12px">${j.servicePages.length} service page(s) under a Treatments dropdown, a services hub, and a public /brand-guide page${plan.refCount ? ` · reference site has ${plan.refCount} service pages` : ""}${srcLine ? `<br>${srcLine}` : ""}</div></div>`;
}

// Did this run's outcome actually leave the building? Two hops, each with its own dot,
// timestamp and — when it broke — the error verbatim, so "the site is live but the TED
// ticket is still open" can be diagnosed here instead of by reading Render logs that a
// redeploy has already thrown away.
function emissionCard(j) {
  // Enrich/edit runs report through the parent build's callback; say so and link there
  // rather than showing an empty audit that reads as "nothing was sent".
  if (j.type !== "build") {
    const pid = j.payload && j.payload.parentDraftId;
    if (!pid) return "";
    return `<div class="emit note">Status for this run is reported to Growth99 on
      <a href="/job?id=${encodeURIComponent(pid)}">the build run it belongs to</a>.</div>`;
  }
  const a = emitHops(j);
  if (!a) return "";
  const rows = a.hops.map((h) => {
    const bits = [
      h.at ? `<span class="et" title="${esc(h.at)}">${esc(relTime(h.at))}</span>` : "",
      h.httpStatus ? `<span class="ec">HTTP ${h.httpStatus}</span>` : "",
      h.attempts > 1 ? `<span class="ec">${h.attempts} attempts</span>` : "",
      h.events.length ? `<span class="ec" title="Ledger events written">${esc(h.events.join(", "))}</span>` : "",
    ].filter(Boolean).join("");
    return `<div class="erow ${h.state}">
      <span class="dot ${h.ui.cls}"></span>
      <div class="eb">
        <span class="en">${esc(h.name)}<span class="pill ${h.ui.pill} sm">${esc(h.ui.label)}</span></span>
        <span class="ew">${esc(h.why)}</span>
        ${bits ? `<span class="em">${bits}</span>` : ""}
        ${h.error ? `<span class="ee">${esc(h.error)}</span>` : ""}
      </div>
    </div>`;
  }).join("");
  // The tail matters when a build flaps: one 502 followed by a success is a different
  // story from four 502s, and only the per-attempt list tells them apart.
  const hist = a.history.length > 1
    ? `<details class="ehist"><summary>${a.history.length} callback attempt(s)</summary>
        <div class="ehl">${a.history.slice().reverse().map((x) => `<div class="ehr ${x.error ? "bad" : "ok"}">
          <span class="eht" title="${esc(x.at)}">${esc(relTime(x.at))}</span>
          <span class="ehs">${esc(x.status || "?")}${x.step != null ? " · step " + x.step : ""}</span>
          <span class="ehv">${x.error ? esc(x.error) : (x.events && x.events.length ? esc(x.events.join(", ")) : (x.httpStatus ? "HTTP " + x.httpStatus + " · no new event" : "sent"))}</span>
        </div>`).join("")}</div></details>`
    : "";
  // Only offered when something broke: a resend on a healthy job is a no-op that invites doubt
  // about whether the green ticks meant anything.
  const resend = a.failed
    ? `<button class="btn sm" data-act="resend" style="margin-top:10px">${svg("refresh", 14)}Resend event</button>`
    : "";
  return `<div class="emit${a.failed ? " has-error" : ""}">
    <div class="eh">Event delivery</div>${rows}${hist}${resend}</div>`;
}

// ---- summary + outputs (run-detail redesign) --------------------------------
// Everything below reads fields the job already carries; nothing here is new
// data. It exists so the answers people scroll for — how far did it get, what
// did it produce, did TED get its comments — sit at the top of the page.

// Checker warnings, per generated file. Build runs keep them on agentWarnings,
// services runs on serviceWarnings; both are "file.html: message" strings.
function jobWarnings(j) {
  const list = [].concat(j.agentWarnings || [], j.serviceWarnings || []).map(String);
  const byFile = {};
  for (const w of list) {
    const m = w.match(/^([a-z0-9_-]+\.html):\s*/i);
    const f = m ? m[1] : "(site)";
    (byFile[f] ||= []).push(m ? w.slice(m[0].length) : w);
  }
  return { list, byFile };
}

function kpiStrip(j) {
  const steps = j.steps || [];
  if (!steps.length) return "";
  const done = steps.filter((s) => s.status === "done" || s.status === "skipped").length;
  const pct = Math.round((done / steps.length) * 100);
  const w = jobWarnings(j);
  const files = Object.keys(w.byFile).length;
  const before = j.before ? j.before.overall : null, after = j.after ? j.after.overall : null;
  const start = Date.parse(j.startedAt || j.createdAt || "");
  // A finished run without finishedAt (cancelled, crashed) ends at its last
  // recorded activity — not "now", which would keep counting for days.
  const lastSeen = Math.max(0, ...(j.log || []).map((l) => l.t || 0), ...steps.map((s) => s.doneAt || s.startedAt || 0));
  const ended = ["done", "error", "cancelled"].includes(j.status);
  const end = j.finishedAt ? Date.parse(j.finishedAt) : ended ? lastSeen : Date.now();
  // No start, or a run that ended before it ever did anything: nothing to time.
  const mins = Number.isFinite(start) && end ? Math.max(0, Math.round((end - start) / 60000)) : null;
  const calls = (j.claudeCalls || []).length;
  const tile = kpiTile;
  return `<div class="kpis">
    ${tile("Run completion", `${done} of ${steps.length}`, `${pct}% completed`)}
    ${isAgentJob(j) ? tile("Changes", String(((agentBrief(j).plan || {}).changes || []).length), j.type === "content-plan" ? "in the plan" : "applied to the beta site") : tile("CRO score", `${before == null ? "—" : before} → ${after == null ? "—" : after}`,
      after != null ? (j.delta >= 0 ? `+${j.delta} after deploy` : `${j.delta} after deploy`) : before != null ? "after-audit pending" : "not audited")}
    ${tile("Warnings", String(w.list.length), w.list.length ? `across ${files} file${files === 1 ? "" : "s"}` : "none reported", w.list.length ? "warn" : "")}
    ${(() => { const tk = window.JobTimes ? JobTimes.takenTile(j) : null; return tile("Time taken", tk ? tk.value : mins == null ? "—" : mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`, `${tk && tk.sub ? tk.sub + " · " : ""}${jobCost(j)}${calls && !/Claude/.test(jobCost(j)) ? ` · ${calls} Claude call${calls === 1 ? "" : "s"}` : ""}`); })()}
  </div>`;
}

function outputsCard(j) {
  const parent = j.payload && j.payload.parentDraftId;
  const pr = j.prUrl ? (j.prUrl.match(/\/pull\/(\d+)/) || [])[1] : null;
  const item = (icon, cls, title, sub, href, label, attrs = "") => `<div class="out">
      <span class="out-ic ${cls}">${svg(icon, 16)}</span>
      <div class="out-b"><span class="out-t">${esc(title)}</span><span class="out-s">${esc(sub)}</span></div>
      ${href ? `<a class="out-a" href="${esc(href)}"${attrs}>${esc(label)}</a>` : `<span class="out-a none">${esc(label)}</span>`}
    </div>`;
  const ext = ' target="_blank" rel="noopener"';
  const rows = [];
  const view = assembledUrl(j);
  if (view) rows.push(item("globe", "good", "Assembled preview", `${Object.keys(j.pages || {}).length || ""} ${Object.keys(j.pages || {}).length ? "pages · " : ""}ready`.trim(), view, "Open preview", ext));
  if (j.prUrl) rows.push(item("code", j.pushed && j.pushed.commit ? "good" : "", pr ? `Pull request #${pr}` : "Pull request",
    j.pushed && j.pushed.commit ? `${j.pushed.noChanges ? "no changes" : "pushed"} · ${String(j.pushed.commit).slice(0, 8)}` : (j.branch || "open"), j.prUrl, "Open PR", ext));
  if (j.zipUrl) rows.push(item("download", "", "Site archive", (j.pushed && j.pushed.siteZip) ? String(j.pushed.siteZip).split("/").pop() : "zip of the assembled site", j.zipUrl, "Download", ' data-act="zip"'));
  if (j.liveUrl) {
    // A restyle goes live through its ship job, so the ship's outcome is the live state.
    const shipSt = (j.type === "restyle" || j.type === "build-pages") && j.ship ? j.ship.status : null;
    const ok = j.deployConfirmed || shipSt === "done";
    const bad = j.status === "error" || shipSt === "error";
    const live = ok ? (shipSt === "done" ? "shipped · live" : "verified live") : bad ? "not verified"
      : shipSt === "queued" || shipSt === "running" ? "shipping · not live yet" : (j.type === "restyle" || j.type === "build-pages") && !shipSt ? "not shipped yet" : "waiting for deploy";
    rows.push(item("ext", ok ? "good" : bad ? "bad" : "", "Live site", live, j.liveUrl, "Open site", ext));
  }
  if (j.servicesJobId || j.enrichJobId) rows.push(item("spark", "", "Services run", "child run", `/job?id=${encodeURIComponent(j.servicesJobId || j.enrichJobId)}`, "View run"));
  if (parent) rows.push(item("back", "", "Build run", "parent run", `/job?id=${encodeURIComponent(parent)}`, "View run"));
  if (j.reportUrl && !isAgentJob(j) && j.type !== "blog-migrate") rows.push(item("activity", "", "Comparison report", "before / after CRO", j.reportUrl, "Open report", ext));
  // Writer vs Claude copy (content.html) — only for runs that wrote a content pack.
  const cm = j.contentMode;
  if (cm && cm.mode && cm.mode !== "claude") {
    const sub = cm.mode === "writer-first"
      ? `writer first · ${(cm.writer || 0) + (cm.edited || 0)} Writer (${cm.edited || 0} aligned by Claude) / ${cm.claude || 0} fresh Claude`
      : `shadow · ${cm.sections || 0} sections compared`;
    rows.push(item("activity", "", "Content: Writer vs Claude", sub, `/content?id=${encodeURIComponent(j.draftId)}`, "Compare"));
  }

  // TED delivery — the three comments a build (or its services run) posts.
  const ted = [];
  if (j.type === "build" || j.type === "services") {
    const row = (key, flag, what) => {
      const ok = !!flag;
      const when = flag && flag.at ? relTime(flag.at) : "";
      const sub = ok ? `Comment posted${flag.pages ? ` · ${flag.pages} page${flag.pages === 1 ? "" : "s"}` : ""}${when ? " · " + when : ""}`
        : (["done", "error", "cancelled"].includes(j.status) ? "No comment recorded" : "Posts when the run finishes");
      return `<div class="ted ${ok ? "ok" : ""}"><span class="dot ${ok ? "done" : "queued"}"></span><div><code>${esc(key)}</code><span>${esc(sub)}</span></div><span class="ted-w">${esc(what)}</span></div>`;
    };
    ted.push(row("beta_site.develop", j.tedBetaCommentPosted, "beta site"));
    ted.push(row("content.create", j.tedContentCommentPosted, "page content"));
    ted.push(row("mockup.create", j.tedMockupCommentPosted, "screenshots"));
  }
  if (!rows.length && !ted.length) return "";
  return `<div class="card outputs">
    <div class="card-h pad-h"><h2>Outputs</h2><span class="card-sub">links and handoffs produced by this run</span></div>
    ${rows.length ? `<div class="outs">${rows.join("")}</div>` : ""}
    ${ted.length ? `<div class="teds"><div class="teds-h">TED delivery</div><div class="teds-g">${ted.join("")}</div></div>` : ""}
  </div>`;
}

function relatedRunCard(j) {
  const child = j.servicesJobId || j.enrichJobId;
  const parent = j.payload && j.payload.parentDraftId;
  if (!child && !parent) return "";
  const svcStep = (j.steps || []).find((s) => s.key === "service_pages" || /^Service pages/.test(s.label || ""));
  const link = child ? `/job?id=${encodeURIComponent(child)}` : `/job?id=${encodeURIComponent(parent)}`;
  return `<div class="card pad related">
    <div class="card-h"><h2>Related run</h2></div>
    <span class="card-sub" style="display:block;margin-bottom:10px">Parent and child runs stay connected</span>
    <a class="rel" href="${esc(link)}">
      <span class="rel-t">${child ? "Service pages + brand guide" : "The build run"}</span>
      <span class="rel-s">${child ? `Child of this build${svcStep ? " · " + esc(svcStep.status) : ""}` : "This run belongs to it"}</span>
      <span class="rel-a">${child ? "View service pages job" : "Back to the build run"} →</span>
    </a>
  </div>`;
}

// Ship gate (lib/qa/ship-gate.js): the live beta checked after the deploy, before "done". One row per check with
// what was measured, the repair rounds, and "Real issue / False alarm" answers that tell us which checks to trust.
function gateCard(j) {
  const g = j.gate;
  if (!g || !Array.isArray(g.checks)) return "";
  const verdict = g.verdict === "pass" ? (j.gateRepaired ? { label: `Passed after repair round ${j.gateRepaired}`, cls: "good" } : { label: "Passed", cls: "good" })
    : g.verdict === "blocked" ? { label: "Needs attention", cls: "bad" } : { label: "Could not verify", cls: "warn" };
  const icon = (c) => (c.result === "pass" ? "✓" : c.result === "skip" ? "–" : c.mode === "block" ? "✗" : "!");
  const tone = (c) => (c.result === "pass" ? "good" : c.result === "skip" ? "" : c.mode === "block" ? "bad" : "warn");
  const rows = g.checks.map((c) => `
    <tr data-gate-check="${esc(c.id)}">
      <td style="width:28px;text-align:center" aria-hidden="true">${icon(c)}</td>
      <td><b style="font-weight:500">${esc(c.name)}</b><div class="mute" style="font-size:12px">${c.mode === "block" ? "Blocks the ship" : "Warning only"}</div></td>
      <td><span class="pill ${tone(c)}">${esc(c.result === "pass" ? "Pass" : c.result === "skip" ? "Not checked" : "Fail")}</span></td>
      <td style="font-size:13px">${esc(c.detail || "")}</td>
      <td style="white-space:nowrap">${c.result === "fail" ? `<button type="button" class="btn sm" data-gate-feedback="real" data-check="${esc(c.id)}">Real issue</button> <button type="button" class="btn sm" data-gate-feedback="false_alarm" data-check="${esc(c.id)}">False alarm</button>` : ""}</td>
    </tr>`).join("");
  const rounds = (g.rounds || []).map((r) => `<li><b style="font-weight:500">Repair round ${r.round}</b> · ${r.editJobId ? `<a href="/job?id=${encodeURIComponent(r.editJobId)}">${esc(r.editJobId)}</a>` : ""} · edit ${esc(r.editStatus || "")} · gate ${esc(r.verdict)}</li>`).join("");
  const queued = (g.repairJobs || []).filter((x) => !(g.rounds || []).some((r) => r.round === x.round)).map((x) => `<li>Repair round ${x.round} ${x.jobId ? `queued: <a href="/job?id=${encodeURIComponent(x.jobId)}">${esc(x.jobId)}</a>` : `not started: ${esc(x.error || "")}`}</li>`).join("");
  return `<div class="card pad" id="shipGate">
    <div class="card-h" style="display:flex;align-items:center;gap:10px"><h2 style="margin:0">Ship gate</h2><span class="pill ${verdict.cls}">${esc(verdict.label)}</span>
      <span class="mute" style="font-size:12px;margin-left:auto">Live beta at 375 / 768 / 1440 px · ${g.at ? esc(new Date(g.at).toLocaleString()) : ""}${g.ms ? ` · ${Math.round(g.ms / 1000)} s` : ""}</span></div>
    <table class="tbl" style="width:100%;border-collapse:collapse;margin-top:8px"><tbody>${rows}</tbody></table>
    ${rounds || queued ? `<div style="margin-top:12px"><b style="font-weight:600">Repairs</b><ul style="margin:6px 0 0 18px;padding:0">${rounds}${queued}</ul></div>` : ""}
  </div>`;
}
// A person's answer on a failed check: stored with the gate's rows for the dashboard.
document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-gate-feedback]");
  if (!b || typeof JOB === "undefined" || !JOB) return;
  b.disabled = true;
  fetch("/api/ship-gate/feedback", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jobId: JOB.draftId, check: b.dataset.check, feedback: b.dataset.gateFeedback }) })
    .then((r) => { b.textContent = r.ok ? "Saved" : "Not saved"; }).catch(() => { b.textContent = "Not saved"; });
});

// ---- build quality (design ship, lib/gitops/buildQuality.js) ------------------------------------------------
// How native the shipped site is, and what a person has to finish: every HTML widget with why it is html and how
// to rebuild it, sections shown twice, the templates and where each is used, kit and responsive coverage.
function buildQualityCard(j) {
  const q = j.buildQuality || (j.ship && j.ship.buildQuality);
  if (!q) return "";
  const dup = j.buildDuplicates || (j.ship && j.ship.buildDuplicates) || [];
  const fixes = (q.html || []).filter((x) => !x.ok);
  const td = (v, warn) => `<td style="padding:7px 10px;vertical-align:top;border-top:1px solid var(--line, #eef0f6)${warn ? ";background:rgba(255,170,60,.08)" : ""}">${esc(v)}</td>`;
  const table = (head, rows) => `<div style="overflow-x:auto;margin:6px 0 16px"><table style="width:100%;border-collapse:collapse;font-size:13px">
    <tr>${head.map((h) => `<th style="text-align:left;padding:7px 10px;color:var(--muted);font-weight:600">${esc(h)}</th>`).join("")}</tr>${rows.join("")}</table></div>`;
  const tr = (cells, warn) => `<tr>${cells.map((c) => td(c, warn)).join("")}</tr>`;
  const h3 = (t) => `<h3 style="font-size:13.5px;margin:14px 0 2px">${esc(t)}</h3>`;
  const pct = (a, b) => `${a} of ${b} (${b ? Math.round((a / b) * 100) : 100}%)`;
  const whole = (q.pages || []).filter((p) => p.wholePage).map((p) => p.slug);
  return `<div class="card pad">
    <div class="card-h"><h2>Build quality</h2><span class="card-sub">${esc(q.native)}% native · ${fixes.length ? `${fixes.length} HTML widget${fixes.length === 1 ? "" : "s"} to rebuild` : "nothing to rebuild"}${dup.length ? ` · ${dup.length} page${dup.length === 1 ? "" : "s"} with a section shown twice` : ""}</span></div>
    ${whole.length ? `<p style="color:var(--bad, #c0392b);font-size:13px;margin:8px 0">Whole page as HTML: ${esc(whole.join(", "))}</p>` : ""}
    ${h3("Pages")}${table(["Page", "Kind", "Native", "HTML widgets", "To rebuild"], (q.pages || []).map((p) => tr([p.url || p.slug, p.kind, `${p.native}%`, p.html, p.needsWork], p.needsWork || p.wholePage)))}
    ${fixes.length ? h3("HTML widgets to rebuild") + table(["Where", "What", "Why it is HTML", "When it happened", "How to rebuild"], fixes.map((x) => tr([`${x.page} › ${x.section}`, x.what, x.why, x.when || "", x.fix], true))) : ""}
    ${dup.length ? h3("Sections shown twice") + table(["Page", "Remove the extra copy of"], dup.map((d) => tr([d.slug, (d.sections || []).join(", ")], true))) : ""}
    ${h3("Templates")}${table(["Template", "Kind", "Used on"], (q.templates || []).map((t) => tr([t.title, t.where, t.usedOn], t.usedOn === "not used")))}
    ${h3("Site Kit and responsive")}${table(["Check", "Result"], [
      tr(["Colours linked to the kit", pct(q.kit.coloursLinked, q.kit.colours)], q.kit.colourPct < 80),
      tr(["Fonts linked to the kit", pct(q.kit.fontsLinked, q.kit.fonts)], q.kit.fontPct < 80),
      tr(["Sections with tablet/mobile spacing", pct(q.responsive.sectionsMobile, q.responsive.sections)], q.responsive.sectionPct < 80),
      tr(["Rows that stack on mobile", pct(q.responsive.rowsMobile, q.responsive.rows)], q.responsive.rowPct < 80),
      tr(["Service pages in WP Portfolio", (q.portfolio || []).join(", ") || "none"], false)])}
  </div>`;
}

// A failed build says what went wrong and how to fix it (server: lib/build-failure.js); the raw error is under
// "Error details" for the dev team. Runs without that help show the raw error, as before.
function failureHelp(j) {
  const h = j.errorHelp;
  if (!h) return `<div class="bd brieftext">${esc(j.error || "")}</div>`;
  return `<div class="bd"><b>What went wrong:</b> ${esc(h.what)}</div>`
    + `<div class="bd"><b>How to fix:</b> ${esc(h.fix)}</div>`
    + (j.error ? `<details class="bd" style="margin-top:6px"><summary style="cursor:pointer">Error details (for the dev team)</summary><div class="brieftext">${esc(j.error)}</div></details>` : "");
}

// The readiness table a build saved (server.js reportReadiness): the same rows as the TED comment on the
// client's Beta Site Development task, so a stuck build says here what it is waiting on and who fixes it.
function readinessCard(j) {
  const r = j.readiness;
  if (j.type !== "build" || !r || !Array.isArray(r.rows) || !r.rows.length) return "";
  const icon = { ok: "✅", wait: "⏳", bad: "❌", unknown: "❔" };
  const bad = r.rows.filter((x) => x.state === "bad").length, wait = r.rows.filter((x) => x.state === "wait").length;
  const pill = bad ? `<span class="pill bad">Blocked by ${bad}</span>` : wait ? `<span class="pill warn">Waiting on ${wait}</span>` : `<span class="pill good">Ready</span>`;
  const ted = r.ted && r.ted.taskUrl ? `<a class="right" href="${esc(r.ted.taskUrl)}" target="_blank" rel="noopener">Open in TED${svg("ext", 12)}</a>` : "";
  const rows = r.rows.map((x) => `<tr class="rdy-${esc(x.state)}"><td>${esc(x.check)}</td><td>${icon[x.state] || ""} ${esc(x.status)}</td>`
    + `<td>${x.action ? esc(x.action) : "—"}</td><td>${x.who ? esc(x.who) : "—"}</td></tr>`).join("");
  return `<div class="card rdy">
    <div class="card-h"><h2>Readiness</h2>${pill}<span class="card-sub">checked ${esc(relTime(r.at))}</span>${ted}</div>
    <table><thead><tr><th>Check</th><th>Status</th><th>Action needed</th><th>Who</th></tr></thead><tbody>${rows}</tbody></table>
    ${r.ted && r.ted.ok === false && r.ted.error ? `<div class="card-sub" style="margin-top:8px">Not posted to TED: ${esc(r.ted.error)}</div>` : ""}
  </div>`;
}

function render() {
  const j = JOB;
  // A finished restyle is not the end: its ship decides what the title chip says.
  const ship = (j.type === "restyle" || j.type === "build-pages") && j.status === "done" ? j.ship : null;
  const st = !ship ? jobState(j)
    : ship.status === "done" ? { key: "done", label: "Shipped", cls: "good" }
    : ship.status === "error" ? { key: "error", label: "Ship failed", cls: "bad" }
    : ship.status === "queued" || ship.status === "running" ? { key: "running", label: "Shipping", cls: "accent" }
    : { key: "preview", label: "Preview ready", cls: "warn" };
  const isEdit = j.type === "edit";
  const isEnrich = j.type === "enrich";
  const site = (j.payload && j.payload.siteId) || null;
  const c = j.cost || {};

  $("wrap").innerHTML = `
    <a class="back" href="${site ? "/site?id=" + encodeURIComponent(site) : "/jobs"}">${svg("back", 14, 2.2)}${site ? "Back to site" : "All activity"}</a>

    <div class="hero">
      <div class="hero-top">
        <span class="ava lg" style="width:44px;height:44px;border-radius:50%;font-size:15px;font-weight:600;background:${pastelOf(j.businessName)[0]};color:${pastelOf(j.businessName)[1]}">${esc(initials(j.businessName))}</span>
        <div style="min-width:0;flex:1">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <h1>${esc(isAgentJob(j) ? agentTitle(j) : j.editSummary || (isEdit ? "Website edit" : isEnrich ? "Service pages + brand guide" : j.type === "services" ? "Service pages — " + j.businessName : j.type === "seo" ? "SEO — " + j.businessName : j.type === "pre-release" ? "Pre-release — " + j.businessName : j.type === "blog-migrate" ? (j.blog && j.blog.dryRun ? "Blog dry run — " : "Blog migration — ") + j.businessName : j.type === "blog-page" ? ((j.payload || {}).dryRun ? "Blog page dry run — " : "Blog page — ") + j.businessName : j.type === "product-migrate" ? (j.products && j.products.dryRun ? "Products dry run — " : "Product migration — ") + j.businessName : "Build " + j.businessName))}</h1>
            <span class="pill ${st.cls}">${esc(st.label)}</span>
          </div>
          <div class="meta">${isAgentJob(j) ? "Content Agent" : TYPE_LABEL[j.type] || "Build"} · ${esc(j.businessName)} · ${esc(window.JobTimes ? JobTimes.headerTime(j, relTime) : "started " + relTime(j.startedAt || j.createdAt))}${j.aiServedBy ? ` · AI: <b title="${esc(j.aiFallback || "")}">${esc(j.aiServedBy === "claude" ? "Claude" : j.aiServedBy === "gemini" ? "Gemini" : j.aiServedBy)}</b>${j.aiFallback ? " (fallback)" : ""}` : ""} · ${c.gemini || 0} AI planning · ${c.stitch || 0} generation calls · ${esc(jobCost(j))} est.</div>
        </div>
      </div>
      <div class="acts">${actions(j)}</div>
    </div>

    ${j.awaitingApproval && !j.approved ? `<div class="banner">${svg("warn", 18)}<div style="flex:1"><div class="bt">Paused for your approval${j.verification ? ` — ${j.verification.done} of ${j.verification.total} item(s) done` : ""}</div><div class="bd">${j.verification && j.verification.missed ? `${j.verification.missed} requested item(s) could not be found in the changes — listed above.` : "The change is written and the pull request is open — it merges only once you approve."}</div></div></div>` : ""}
    ${j.status === "paused" ? pausedBanner(j) : ""}
    ${j.status === "queued" && j.waitReason ? `<div class="banner">${svg("refresh", 18)}<div style="flex:1"><div class="bt">Queued</div><div class="bd">${esc(j.waitReason[0].toUpperCase() + j.waitReason.slice(1))}</div></div></div>` : ""}
    ${j.status === "error" ? `<div class="banner bad errbanner">${svg("warn", 18)}<div style="flex:1;min-width:0"><div class="bt">This run failed</div>${failureHelp(j)}</div><button class="copybtn errcopy" data-copy="error" title="Copy the error">${svg("copy", 13)} Copy</button></div>` : ""}
    ${j.type === "blog-page" ? "" : j.type === "blog-migrate" ? (j.status === "done" ? blogBanner(j) : "") : j.type === "product-migrate" ? (j.status === "done" && j.products ? productBanner(j) : "") : j.type === "restyle" ? (j.status === "done" ? restyleShipBanner(j) : "") : j.type === "build-pages" ? (j.status === "error" ? "" : j.status === "done" || j.ship ? restyleShipBanner(j) : "") : j.status === "done" && j.liveUrl ? successBanner(j) : ""}

    ${readinessCard(j)}

    ${j.type === "blog-page" ? "" : j.type === "blog-migrate" && j.blog ? blogKpis(j) : j.type === "product-migrate" ? (j.products ? productKpis(j) : "") : kpiStrip(j)}

    <div class="jd-grid">
    <div class="jd-main">

    ${j.type === "blog-migrate" && j.blog ? blogCard(j) : ""}${j.type === "blog-page" && j.blogPage ? blogPageCard(j) : ""}
    ${j.type === "product-migrate" && j.products ? productCard(j) : ""}

    ${j.type === "blog-page" || (j.type === "blog-migrate" && (!j.blog || j.blog.dryRun)) || (j.type === "product-migrate" && (!j.products || j.products.dryRun)) ? "" : outputsCard(j)}

    ${j.type === "services" && j.status === "done" ? sitePreviewCard(j) : ""}

    ${artifactCard(j)}
    ${gateCard(j)}
    ${buildQualityCard(j)}

    ${isEnrich && j.servicePages ? enrichDetailCard(j) : ""}

    ${seoCards(j)}
    ${mobileCards(j)}

    ${isAgentJob(j) ? agentCard(j) : ""}
    ${isEdit && j.payload && j.payload.prompt ? `<div class="card pad"><div class="card-h"><h2>${isAgentJob(j) ? "The work order" : "The request"}</h2></div>${isAgentJob(j) ? "" : `<p class="req">${esc(j.payload.prompt)}</p>`}${workOrder(j)}</div>` : ""}

    <div class="card pad">
      <div class="card-h"><h2>Progress</h2><span class="card-sub">${(j.steps || []).length} steps</span>${j.prUrl ? `<a class="right linkbtn" href="${esc(j.prUrl)}" target="_blank" rel="noopener">Pull request${svg("ext", 13)}</a>` : ""}</div>
      <div style="padding-top:10px">${stepper(j)}</div>
      ${emissionCard(j)}
      ${j.editPlan && j.editPlan.length ? `<div class="filebox"><div class="fhead">${j.editPlan.length} file${j.editPlan.length > 1 ? "s" : ""} changed</div>${j.editPlan.map((f) => `<div class="frow"><span class="fop ${esc((f.op || "edit").toLowerCase())}">${esc(f.op || "edit")}</span><span class="fpath">${esc(f.path)}</span></div>`).join("")}</div>` : ""}
      ${(assembledUrl(j) || j.reportUrl || j.enrichJobId || (j.payload && j.payload.parentDraftId)) ? `<div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:14px;align-items:center">
        ${assembledUrl(j) ? `<a class="linkbtn" href="${esc(assembledUrl(j))}" target="_blank" rel="noopener">Assembled site${svg("ext", 13)}</a>` : ""}
        ${j.reportUrl && !isAgentJob(j) ? `<a class="linkbtn" href="${esc(j.reportUrl)}" target="_blank" rel="noopener">Comparison report${svg("ext", 13)}</a>` : ""}
        ${j.enrichJobId ? `<a class="btn sm" href="/job?id=${encodeURIComponent(j.enrichJobId)}">${svg("spark", 14)}View service pages run</a>` : ""}
        ${(j.payload && j.payload.parentDraftId) ? `<a class="btn sm" href="/job?id=${encodeURIComponent(j.payload.parentDraftId)}">${svg("back", 14)}Back to the build run</a>` : ""}
      </div>` : ""}
    </div>

    ${serviceAnswersCard(j)}

    ${sourcesCard(j)}

    ${techCard(j)}

    </div>
    <aside class="jd-side">
      ${clientCard(j)}
      ${scoresCard(j)}
      ${relatedRunCard(j)}
    </aside>
    </div>`;

  $("techBtn").onclick = () => {
    TECH_OPEN = !TECH_OPEN;
    $("tech").classList.toggle("open", TECH_OPEN);
    $("techBtn").setAttribute("aria-expanded", String(TECH_OPEN));
    if (TECH_OPEN) loadDiff();
  };
  // remember which briefs are open so the 3s re-render doesn't collapse them
  document.querySelectorAll("details[data-k]").forEach((d) => {
    d.addEventListener("toggle", () => { if (d.open) OPEN.add(d.dataset.k); else OPEN.delete(d.dataset.k); });
  });
  document.querySelectorAll("[data-act]").forEach((b) => {
    b.onclick = (e) => {
      if (b.dataset.act === "edit-job") { e.stopPropagation(); closeJobMenu(); openDrawer(); return; }
      if (b.dataset.act === "stitch-key") { e.stopPropagation(); closeJobMenu(); openKeyModal(); return; }
      if (b.dataset.act === "zip") { e.preventDefault(); downloadZip(b.getAttribute("href"), b); return; }
      if (b.dataset.act === "logs") { e.stopPropagation(); openLogDrawer(); return; }
      act(b.dataset.act, b, b.dataset.step);
    };
  });
  const dotsBtn = $("dotsBtn"), jobMenu = $("jobMenu");
  if (dotsBtn && jobMenu) {
    dotsBtn.onclick = (e) => { e.stopPropagation(); jobMenu.classList.toggle("open"); };
    document.addEventListener("click", closeJobMenu, { once: true });
  }
  document.querySelectorAll("[data-copy]").forEach((b) => {
    b.onclick = async (e) => {
      // Inside a <summary>-less <details> body, but still guard: a click must not toggle it.
      e.preventDefault(); e.stopPropagation();
      const text = (b.parentElement.querySelector(".brieftext") || {}).textContent || "";
      try {
        await navigator.clipboard.writeText(text);
      } catch (err) {
        // clipboard API needs a secure context; fall back to a hidden textarea + execCommand
        const ta = document.createElement("textarea");
        ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        try { document.execCommand("copy"); } catch (e2) { toast("could not copy", true); }
        ta.remove();
      }
      b.classList.add("copied");
      b.innerHTML = svg("check", 13) + " Copied";
      setTimeout(() => { b.classList.remove("copied"); b.innerHTML = svg("copy", 13) + " Copy"; }, 1600);
    };
  });
  if (TECH_OPEN) loadDiff();
  linkTed();
}

// The ZIP lives behind the admin-key gate, so it has to be fetched (header) and
// handed to the browser as a blob rather than linked to directly.
async function downloadZip(url, btn) {
  const label = btn ? btn.innerHTML : "";
  if (btn) { btn.style.pointerEvents = "none"; btn.innerHTML = `<span class="spin"></span>Zipping…`; }
  try {
    const r = await fetch(url, { headers: authHeaders() });
    if (!r.ok) {
      // The server explains itself in JSON ("nothing to export at …", "unauthorized").
      let why = `download failed (${r.status})`;
      try { const j = await r.json(); if (j && j.error) why = j.error; } catch (e) { /* not JSON */ }
      throw new Error(why);
    }
    const blob = await r.blob();
    const name = (/filename="([^"]+)"/.exec(r.headers.get("content-disposition") || "") || [, "site.zip"])[1];
    const href = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    // Revoke only after the browser has taken the blob, or the download aborts.
    setTimeout(() => URL.revokeObjectURL(href), 30000);
  } catch (e) {
    toast(e.message || "download failed");
  } finally {
    if (btn) { btn.style.pointerEvents = ""; btn.innerHTML = label; }
  }
}

async function act(kind, btn, step) {
  // Edit jobs carry the target repo on their payload; build jobs don't, so the
  // row is omitted rather than filled with a placeholder.
  const repo = (JOB.payload && JOB.payload.githubRepo) || null;
  const withRepo = (d) => (repo ? { ...d, Repository: repo } : d);
  const ASK = {
    approve: {
      title: "Approve and merge?",
      body: "This merges the pull request and ships the change to the live site. It can only be undone with another change.",
      details: withRepo({ Site: JOB.businessName, ...(JOB.prUrl ? { "Pull request": JOB.prUrl } : {}) }),
      confirmLabel: "Approve & ship",
    },
    cancel: {
      title: "Cancel this run?",
      body: "The run stops at the next step boundary. Work already pushed stays on its branch — nothing is rolled back.",
      details: { Site: JOB.businessName, Run: JOB.draftId },
      confirmLabel: "Cancel run", tone: "danger",
    },
    resend: {
      title: "Resend this event?",
      body: "Posts this run's final status to Growth99 again. The receiver is idempotent, so nothing is duplicated — it only fills in the event that never arrived.",
      details: { Site: JOB.businessName, Run: JOB.draftId },
      confirmLabel: "Resend",
    },
    retry: {
      title: "Run this again?",
      body: JOB.type === "build"
        ? "Starts a fresh build: audit, brand, page generation, theme and deploy. Takes several minutes and spends AI credits."
        : "Starts a fresh edit run with the same request, opening a new pull request.",
      details: withRepo({ Site: JOB.businessName }),
      confirmLabel: "Run again",
    },
    resume: {
      title: "Resume this build?",
      body: "Reads the client's GitHub repo and beta site URL from TED again and starts the build there. If either is still missing it stays paused and says which.",
      details: { Site: JOB.businessName, Run: JOB.draftId },
      confirmLabel: "Check & resume",
    },
    "retry-step": {
      title: "Retry the theme-activation wait?",
      body: "Re-checks whether the mu-plugin has switched the live theme, then re-runs the after-audit and service-page enrichment. Does NOT re-run Stitch, the pull request, or CI — those are assumed already done.",
      details: withRepo({ Site: JOB.businessName, "Live URL": JOB.liveUrl }),
      confirmLabel: "Retry step",
    },
  }[kind];

  // A build paused for the client's existing site resumes only with a reference site to build from.
  let referenceUrl = "";
  if (kind === "resume" && JOB.paused && /^existing_site_/.test(JOB.paused.reason || "")) {
    referenceUrl = (window.prompt("Reference site to build from instead of the client's existing site (this build only):", "") || "").trim();
    if (!referenceUrl) return;
    ASK.body = `Builds from the onboarding answers with the layout and palette of ${referenceUrl}. The client's existing site is skipped for this build.`;
  }
  if (!(await window.G99.confirm(ASK))) return;

  const cfg = {
    approve: ["/api/job-approve", "Approved — merging…"],
    cancel: ["/api/job-cancel", "Cancelling…"],
    retry: ["/api/job-retry", "Retrying — new run started…"],
    resume: ["/api/job-resume", "Resumed — the build is queued…"],
    "retry-step": ["/api/job-retry-step", "Retrying theme activation…"],
    resend: ["/api/job-emit-resend", "Resending — watch the delivery panel…"],
  }[kind];
  btn.disabled = true;
  try {
    const d = await postJSON(cfg[0], { id: ID, ...(step ? { step } : {}), ...(referenceUrl ? { referenceUrl } : {}) });
    toast(cfg[1]);
    if (d.jobId) setTimeout(() => { location.href = "/job?id=" + encodeURIComponent(d.jobId); }, 700);
    else {
      // A step retry flips this same job back to "running" server-side, but the
      // poll loop may have already stopped (it clears itself once a job settles
      // into error/done) — restart it so progress shows up without a manual reload.
      if (kind === "retry-step" || kind === "resume") { clearInterval(timer); timer = setInterval(load, 3000); }
      load();
    }
  } catch (e) { toast("Failed: " + e.message); btn.disabled = false; }
}

async function loadDiff() {
  if (diffLoaded || !JOB || !JOB.prUrl || !$("diffBox")) return;
  diffLoaded = true;
  try {
    const d = await getJSON("/api/pr-diff?prUrl=" + encodeURIComponent(JOB.prUrl));
    $("diffBox").innerHTML = esc(d.diff || "(empty diff)").split("\n").map((l) =>
      l.startsWith("+") && !l.startsWith("+++") ? `<span class="a">${l}</span>` :
      l.startsWith("-") && !l.startsWith("---") ? `<span class="d">${l}</span>` : l).join("\n");
  } catch (e) {
    diffLoaded = false;
    if ($("diffBox")) $("diffBox").textContent = "Could not load diff: " + e.message;
  }
}

async function load() {
  try {
    JOB = await getJSON("/api/job?id=" + encodeURIComponent(ID));
  } catch (e) {
    // Only a real 404 means the run is gone; anything else (401, network, 5xx) must say so rather
    // than blaming "cleared" state — that mis-diagnosis sent us hunting for lost jobs that existed.
    const msg = e && e.status === 404
      ? `Run <b>${esc(ID)}</b> not found — it may have been cleared.`
      : e && e.status === 401
        ? `Unauthorized — reload the page and enter the admin password.`
        : `Could not load run <b>${esc(ID)}</b>: ${esc(e && e.message ? e.message : "request failed")}`;
    $("wrap").innerHTML = `<p class="empty">${msg} <a href="/jobs">← all activity</a></p>`;
    clearInterval(timer);
    return;
  }
  // While pages are being generated, pull the live per-page progress too.
  const genStep = (JOB.steps || [])[2];
  if (JOB.type !== "edit" && genStep && genStep.status === "running") {
    try { GENPROG = await getJSON("/api/generate-progress"); } catch (e) { /* keep last */ }
  }
  document.title = "Growth99 · " + JOB.businessName;
  // Top-bar breadcrumb, as in the mockup: "Activity / Build job". Display only.
  const ttl = document.querySelector(".g99head .ttl");
  if (ttl) ttl.textContent = `Activity / ${isAgentJob(JOB) ? "Content Agent" : TYPE_LABEL[JOB.type] || "Build"} job`;
  render();
  renderLogDrawer(JOB);
  // Keep polling while anything can still change. A build can be "done" while its
  // enrichment run is still going (that step mirrors it), so don't stop on status
  // alone — otherwise the page goes stale and needs a manual refresh.
  const settled = ["done", "error", "cancelled"].includes(JOB.status);
  const childRunning = (JOB.steps || []).some((s) => s.status === "running" || s.status === "pending");
  if (settled && !childRunning) clearInterval(timer);
}

function closeJobMenu() { const m = $("jobMenu"); if (m) m.classList.remove("open"); }

// ---- Edit drawer ------------------------------------------------------------
const ONBOARDING_FIELDS = [
  { key: "business_name",        label: "Business name",       type: "input" },
  { key: "primary_contact",      label: "Primary contact",     type: "input" },
  { key: "phone_for_website",    label: "Phone",               type: "input" },
  { key: "location",             label: "Location",            type: "input" },
  { key: "services_offered",     label: "Services offered",    type: "chips" },
  { key: "revenue_services",     label: "Revenue services",    type: "chips" },
  { key: "team_members",         label: "Team members (JSON)", type: "textarea" },
  { key: "booking_platform",     label: "Booking platform",    type: "input" },
  { key: "booking_platform_url", label: "Booking URL",         type: "input" },
  { key: "featured_review",      label: "Featured review",     type: "textarea" },
  { key: "site_love_1_url",      label: "Reference site URL",  type: "input" },
];

// Parse a value that may be a JSON array string or plain comma-list into string[]
function parseChips(raw) {
  if (!raw) return [];
  try { const p = JSON.parse(raw); if (Array.isArray(p)) return p.map(String); } catch (e) { /* not json */ }
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

function chipsHtml(key, chips) {
  const chipsMarkup = chips.map((c, i) =>
    `<span class="chip" data-chip-key="${esc(key)}" data-idx="${i}">${esc(c)}<button type="button" class="chip-rm" aria-label="Remove ${esc(c)}">&#10005;</button></span>`
  ).join("");
  return `<div class="chips-wrap" id="chips_${esc(key)}">${chipsMarkup}</div>
    <div class="chip-add-row">
      <input class="chip-input" id="chipinput_${esc(key)}" type="text" placeholder="Add service…">
      <button type="button" class="btn sm chip-add-btn" data-chip-target="${esc(key)}">Add</button>
    </div>`;
}

function injectDrawer() {
  if ($("jobDrawer")) return;
  const el = document.createElement("div");
  el.innerHTML = `
    <div class="drawer-overlay" id="drawerOverlay"></div>
    <div class="drawer" id="jobDrawer" role="dialog" aria-modal="true" aria-label="Edit job data">
      <div class="drawer-head">
        <h2>Edit job data</h2>
        <button id="drawerClose" title="Close">&#10005;</button>
      </div>
      <div class="drawer-body" id="drawerBody"></div>
      <div class="drawer-foot">
        <button class="btn" id="drawerCancel">Cancel</button>
        <button class="btn" id="drawerSave">Save changes</button>
        <button class="btn primary" id="drawerSaveRun" style="display:${JOB && JOB.type === "build" ? "inline-flex" : "none"}">Save &amp; Run</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  $("drawerOverlay").onclick = closeDrawer;
  $("drawerClose").onclick = closeDrawer;
  $("drawerCancel").onclick = closeDrawer;
  $("drawerSave").onclick = () => saveDrawer(false);
  $("drawerSaveRun").onclick = () => saveDrawer(true);
}

// Live log popover — a side panel reading job.log (appended in jobStep() on the
// server, one entry per step-detail change). Reuses the drawer's CSS so it looks
// native, but is a second, independent panel: opening it must not interfere with
// the edit-job drawer, and it has to re-render on every 3s poll tick while open,
// not just once on click, or it goes stale exactly like the steps view used to.
let LOG_OPEN = false;
function injectLogDrawer() {
  if ($("logDrawer")) return;
  const el = document.createElement("div");
  el.innerHTML = `
    <div class="drawer-overlay" id="logOverlay"></div>
    <div class="drawer" id="logDrawer" role="dialog" aria-modal="true" aria-label="Job logs">
      <div class="drawer-head">
        <h2>Logs</h2>
        <button id="logClose" title="Close">&#10005;</button>
      </div>
      <div class="drawer-body" id="logBody" style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;gap:2px"></div>
    </div>`;
  document.body.appendChild(el);
  $("logOverlay").onclick = closeLogDrawer;
  $("logClose").onclick = closeLogDrawer;
}
function openLogDrawer() {
  injectLogDrawer();
  LOG_OPEN = true;
  $("logOverlay").classList.add("open");
  $("logDrawer").classList.add("open");
  renderLogDrawer(JOB);
}
function closeLogDrawer() {
  LOG_OPEN = false;
  const ov = $("logOverlay"), dr = $("logDrawer");
  if (ov) ov.classList.remove("open");
  if (dr) dr.classList.remove("open");
}
function renderLogDrawer(j) {
  if (!LOG_OPEN) return;
  const body = $("logBody");
  if (!body) return;
  const lines = j.log || [];
  const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
  body.innerHTML = lines.length
    ? lines.map((l) => `<div style="white-space:pre-wrap;word-break:break-word;padding:3px 0;border-bottom:1px solid var(--line-2)">`
        + `<span style="color:var(--muted)">${new Date(l.t).toLocaleTimeString()}</span> `
        + `<span style="font-weight:700">${esc(l.label || "")}</span> — ${esc(l.detail || "")}</div>`).join("")
    : `<p class="empty">No log lines yet.</p>`;
  if (atBottom) body.scrollTop = body.scrollHeight;   // stick to the tail unless the user scrolled up to read something
}

// Server-side (mapG99Answers, runJob) stores answers as a plain object keyed by
// question key — {business_name: "...", services_offered: [...]}. Old job records
// (or a hand-pasted array) may still carry the webhook's original wire shape,
// [{key, value}], so tolerate both rather than assuming one.
function toAnswersObject(answers) {
  if (Array.isArray(answers)) {
    const o = {};
    for (const a of answers) { if (a && a.key) o[a.key] = a.value; }
    return o;
  }
  return (answers && typeof answers === "object") ? answers : {};
}
function getAnswer(answers, key) {
  const v = toAnswersObject(answers)[key];
  return v == null ? "" : (Array.isArray(v) ? JSON.stringify(v) : String(v));
}

let drawerTab = "fields";

function openDrawer() {
  injectDrawer();
  const j = JOB;
  const answers = toAnswersObject(j.payload && j.payload.answers);
  drawerTab = "fields";
  renderDrawerBody(j, answers);
  $("drawerOverlay").classList.add("open");
  $("jobDrawer").classList.add("open");
}

function renderDrawerBody(j, answers) {
  const fieldsHtml = ONBOARDING_FIELDS.map(({ key, label, type }) => {
    const raw = getAnswer(answers, key);
    if (type === "chips") {
      const chips = parseChips(raw);
      return `<div class="dfield">
        <label>${esc(label)}</label>
        ${chipsHtml(key, chips)}
      </div>`;
    }
    const val = esc(raw);
    return `<div class="dfield">
      <label for="df_${esc(key)}">${esc(label)}</label>
      ${type === "textarea"
        ? `<textarea id="df_${esc(key)}" data-akey="${esc(key)}" rows="3">${val}</textarea>`
        : `<input id="df_${esc(key)}" data-akey="${esc(key)}" type="text" value="${val}">`}
    </div>`;
  }).join("");

  const rawJson = esc(JSON.stringify(answers, null, 2));

  $("drawerBody").innerHTML = `
    <div class="drawer-section">
      <div class="drawer-section-title">Build targets</div>
      <div class="dfield">
        <label for="df_repo">Git repository (owner/repo)</label>
        <input id="df_repo" type="text" value="${esc(j.repo || "")}" placeholder="e.g. growth99/client-site">
        <span class="hint">Used for edits, PR creation, and deploys</span>
      </div>
      <div class="dfield">
        <label for="df_liveUrl">Beta / live site URL</label>
        <input id="df_liveUrl" type="text" value="${esc(j.liveUrl || "")}" placeholder="https://...">
      </div>
      <div class="dfield">
        <label for="df_existingUrl">Existing site URL</label>
        <input id="df_existingUrl" type="text" value="${esc((j.payload && j.payload.existingWebsite) || "")}" placeholder="https://...">
        <span class="hint">Used for content grounding and SEO enrichment</span>
      </div>
    </div>
    <div class="drawer-section">
      <div class="drawer-section-title">Onboarding answers</div>
      <div class="drawer-tabs">
        <button id="tabFields" class="${drawerTab === "fields" ? "active" : ""}">Fields</button>
        <button id="tabJson" class="${drawerTab === "json" ? "active" : ""}">Raw JSON</button>
      </div>
      <div id="tabFieldsPane" style="display:${drawerTab === "fields" ? "flex" : "none"};flex-direction:column;gap:10px">${fieldsHtml}</div>
      <div id="tabJsonPane" style="display:${drawerTab === "json" ? "block" : "none"}">
        <div class="dfield">
          <label>Full answers object (JSON)</label>
          <textarea id="df_rawJson" rows="18" style="font-family:var(--mono);font-size:11.5px">${rawJson}</textarea>
          <span class="hint">Edit individual keys above or paste the whole object here</span>
        </div>
      </div>
    </div>`;

  $("tabFields").onclick = () => { drawerTab = "fields"; syncJsonToFields(); renderDrawerBody(j, currentAnswers()); };
  $("tabJson").onclick  = () => { drawerTab = "json";   syncFieldsToJson();  renderDrawerBody(j, currentAnswers()); };
  wireChips();
}

// ── Stitch key modal ─────────────────────────────────────────────────────────
function injectKeyModal() {
  if ($("keyModalOverlay")) return;
  const el = document.createElement("div");
  el.innerHTML = `
    <div id="keyModalOverlay" class="drawer-overlay"></div>
    <div id="keyModal" class="drawer" style="max-width:460px">
      <div class="drawer-head">
        <span>Stitch API key</span>
        <button onclick="closeKeyModal()" style="background:none;border:none;cursor:pointer;font-size:18px;line-height:1">&#x2715;</button>
      </div>
      <div class="drawer-body" id="keyModalBody" style="gap:14px">
        <p style="margin:0;font-size:13px;color:var(--text-2)">Select which key to use for the next run. <strong>Auto</strong> lets the server rotate through all env keys normally.</p>
        <div class="dfield">
          <label for="km_sel">Key</label>
          <select id="km_sel">
            <option value="">Auto (use env keys)</option>
          </select>
        </div>
        <div id="km_customWrap" style="display:none;flex-direction:column;gap:8px">
          <div class="dfield">
            <label for="km_customKey">Custom key</label>
            <input id="km_customKey" type="text" placeholder="Paste your Stitch API key…">
          </div>
          <div style="display:flex;align-items:center;gap:8px">
            <button id="km_validateBtn" style="padding:5px 12px;cursor:pointer;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text)">Validate</button>
            <span id="km_status" style="font-size:12px"></span>
          </div>
        </div>
      </div>
      <div class="drawer-foot">
        <button onclick="closeKeyModal()" style="padding:7px 16px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text);cursor:pointer">Cancel</button>
        <button id="km_saveBtn" style="padding:7px 16px;border:none;border-radius:6px;background:var(--accent,#6366f1);color:#fff;cursor:pointer;font-weight:600">Save &amp; re-run</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  $("keyModalOverlay").onclick = closeKeyModal;
}

async function openKeyModal() {
  injectKeyModal();
  const j = JOB;
  const savedOverride = (j.payload && j.payload.stitchKeyOverride) || "";
  const sel = $("km_sel");
  const customWrap = $("km_customWrap");

  // Clear and reload key options each open (server may have changed)
  while (sel.options.length > 1) sel.remove(1);
  let pooledKeys = [];
  try {
    const data = await (await fetch("/api/stitch-keys", { headers: { "x-admin-key": localStorage.getItem("g99AdminKey") || "" } })).json();
    pooledKeys = data.keys || [];
    pooledKeys.forEach(({ label, masked, key }) => {
      const opt = document.createElement("option");
      opt.value = key;
      opt.textContent = `${label} · ${masked}`;
      sel.appendChild(opt);
    });
  } catch (e) { /* non-fatal */ }
  const customOpt = document.createElement("option");
  customOpt.value = "__custom__";
  customOpt.textContent = "Custom key…";
  sel.appendChild(customOpt);

  // Restore saved override
  if (savedOverride) {
    const match = pooledKeys.find(k => k.key === savedOverride);
    if (match) {
      sel.value = savedOverride;
    } else {
      sel.value = "__custom__";
      customWrap.style.display = "flex";
      $("km_customKey").value = savedOverride;
    }
  } else {
    sel.value = "";
    customWrap.style.display = "none";
  }
  $("km_status").textContent = "";

  sel.onchange = () => {
    customWrap.style.display = sel.value === "__custom__" ? "flex" : "none";
    $("km_status").textContent = "";
  };

  $("km_validateBtn").onclick = async () => {
    const key = $("km_customKey").value.trim();
    if (!key) return;
    const btn = $("km_validateBtn"), st = $("km_status");
    btn.disabled = true; st.textContent = "Checking…"; st.style.color = "var(--text-2)";
    try {
      const r = await postJSON("/api/stitch-key-validate", { key });
      st.textContent = r.valid ? "✓ Valid" : ("✗ Invalid" + (r.error ? ` (${r.error})` : ""));
      st.style.color = r.valid ? "#22c55e" : "#ef4444";
    } catch (e) { st.textContent = "Error: " + e.message; st.style.color = "#ef4444"; }
    finally { btn.disabled = false; }
  };

  $("km_saveBtn").onclick = saveKeyAndRerun;

  $("keyModalOverlay").classList.add("open");
  $("keyModal").classList.add("open");
}

function closeKeyModal() {
  $("keyModalOverlay") && $("keyModalOverlay").classList.remove("open");
  $("keyModal") && $("keyModal").classList.remove("open");
}

async function saveKeyAndRerun() {
  const sel = $("km_sel");
  let override = null;
  if (sel.value === "__custom__") {
    override = $("km_customKey").value.trim() || null;
  } else if (sel.value !== "") {
    override = sel.value; // full key from pooled option
  }
  // Auto (sel.value === "") → override stays null → server uses env rotation

  const btn = $("km_saveBtn");
  btn.disabled = true; btn.textContent = "Saving…";
  try {
    await postJSON("/api/job-update", { id: ID, stitchKeyOverride: override });
    toast("Key saved — starting new run…");
    closeKeyModal();
    const d = await postJSON("/api/job-retry", { id: ID });
    if (d.jobId) setTimeout(() => { location.href = "/job?id=" + encodeURIComponent(d.jobId); }, 500);
    else load();
  } catch (e) {
    toast("Failed: " + e.message, true);
    btn.disabled = false; btn.textContent = "Save & re-run";
  }
}

function wireChips() {
  // Remove chip on × click
  document.querySelectorAll(".chip-rm").forEach((btn) => {
    btn.onclick = () => {
      btn.closest(".chip").remove();
    };
  });
  // Add chip on button click or Enter in input
  document.querySelectorAll(".chip-add-btn").forEach((btn) => {
    const key = btn.dataset.chipTarget;
    const inp = $("chipinput_" + key);
    const addChip = () => {
      const val = inp ? inp.value.trim() : "";
      if (!val) return;
      const wrap = $("chips_" + key);
      if (!wrap) return;
      const span = document.createElement("span");
      span.className = "chip";
      span.dataset.chipKey = key;
      span.innerHTML = `${esc(val)}<button type="button" class="chip-rm" aria-label="Remove ${esc(val)}">&#10005;</button>`;
      span.querySelector(".chip-rm").onclick = () => span.remove();
      wrap.appendChild(span);
      if (inp) inp.value = "";
    };
    btn.onclick = addChip;
    if (inp) inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); addChip(); } };
  });
}

function currentAnswers() {
  const raw = $("df_rawJson");
  if (raw) { try { return toAnswersObject(JSON.parse(raw.value)); } catch (e) { return toAnswersObject(JOB.payload && JOB.payload.answers); } }
  return buildAnswersFromFields();
}

function buildAnswersFromFields() {
  const base = { ...toAnswersObject(JOB.payload && JOB.payload.answers) };
  // regular inputs / textareas
  document.querySelectorAll("[data-akey]").forEach((el) => {
    base[el.dataset.akey] = el.value;
  });
  // chip fields — collect text from each .chip span (exclude the × button text)
  ONBOARDING_FIELDS.filter((f) => f.type === "chips").forEach(({ key }) => {
    const wrap = $("chips_" + key);
    if (!wrap) return;
    const chips = [...wrap.querySelectorAll(".chip")].map((s) => {
      const clone = s.cloneNode(true);
      clone.querySelector(".chip-rm") && clone.querySelector(".chip-rm").remove();
      return clone.textContent.trim();
    }).filter(Boolean);
    base[key] = chips;
  });
  return base;
}

function syncFieldsToJson() {
  const answers = buildAnswersFromFields();
  const raw = $("df_rawJson");
  if (raw) raw.value = JSON.stringify(answers, null, 2);
}

function syncJsonToFields() {
  // next renderDrawerBody call will re-read currentAnswers() from the textarea before re-render
}

function closeDrawer() {
  $("drawerOverlay") && $("drawerOverlay").classList.remove("open");
  $("jobDrawer") && $("jobDrawer").classList.remove("open");
}

async function saveDrawer(andRerun) {
  // Both buttons drive the SAME collection logic — the raw-JSON tab (whichever tab is
  // active when clicked) is the one source of truth that actually reaches the server;
  // there is no separate/second JSON box, this textarea IS what a rerun uses.
  const btn = andRerun ? $("drawerSaveRun") : $("drawerSave");
  const otherBtn = andRerun ? $("drawerSave") : $("drawerSaveRun");
  const label = andRerun ? "Save & Run" : "Save changes";
  btn.disabled = true; otherBtn.disabled = true; btn.textContent = andRerun ? "Starting run…" : "Saving…";
  try {
    let answers;
    if (drawerTab === "json") {
      try { answers = toAnswersObject(JSON.parse($("df_rawJson").value)); }
      catch (e) { toast("Invalid JSON — fix it and try again", true); btn.disabled = false; otherBtn.disabled = false; btn.textContent = label; return; }
    } else {
      answers = buildAnswersFromFields();
    }
    const d = await postJSON("/api/job-update", {
      id: ID,
      repo:            $("df_repo").value.trim() || null,
      liveUrl:         $("df_liveUrl").value.trim() || null,
      existingWebsite: $("df_existingUrl").value.trim() || null,
      answers,
      andRerun: !!andRerun,
    });
    if (andRerun && d.jobId) {
      toast("Saved — starting new run…");
      setTimeout(() => { location.href = "/job?id=" + encodeURIComponent(d.jobId); }, 500);
      return;
    }
    toast("Saved ✓");
    closeDrawer();
    load();
  } catch (e) {
    toast("Save failed: " + e.message, true);
    btn.disabled = false; otherBtn.disabled = false; btn.textContent = label;
  }
}

ensureAuth().then((ok) => {
  if (!ok) { $("wrap").innerHTML = '<p class="empty">Unauthorized — reload and enter the admin password.</p>'; return; }
  if (!ID) { $("wrap").innerHTML = '<p class="empty">No run id. <a href="/jobs">← all activity</a></p>'; return; }
  load();
  timer = setInterval(load, 3000);
});

// Blog dry run → Push: sends the posts that passed the check. One listener; the page re-renders while polling.
document.addEventListener("click", async (e) => {
  const b = e.target.closest && e.target.closest("#blogpush");
  if (!b || b.disabled) return;
  b.disabled = true; b.textContent = "Starting the push…";
  try {
    const r = await postJSON("/api/blog-migrate/push", { jobId: ID });
    location.href = r.jobUrl;
  } catch (err) { b.disabled = false; b.textContent = "Push to the beta site"; toast(err.message || "could not start the push", true); }
});

// Blog page dry run → Push: sends exactly the files the dry run wrote.
document.addEventListener("click", async (e) => {
  const b = e.target.closest && e.target.closest("#blogpagepush");
  if (!b || b.disabled) return;
  b.disabled = true; b.textContent = "Starting the push…";
  try {
    const r = await postJSON("/api/blog-page/push", { jobId: ID });
    location.href = r.jobUrl;
  } catch (err) { b.disabled = false; b.textContent = "Push the blog page"; toast(err.message || "could not start the push", true); }
});

// Restyle preview → Ship: the same as TED's Approve, from this page (/api/restyle/ship).
document.addEventListener("click", async (e) => {
  const b = e.target.closest && e.target.closest("#restyleship");
  if (!b || b.disabled) return;
  const label = b.textContent;
  b.disabled = true; b.textContent = "Starting the ship…";
  try {
    const r = await postJSON("/api/restyle/ship", { jobId: ID });
    location.href = r.jobUrl;
  } catch (err) { b.disabled = false; b.textContent = label; toast(err.message || "could not start the ship", true); }
});

// Product dry run → Push: the same, for /api/product-migrate/push.
document.addEventListener("click", async (e) => {
  const b = e.target.closest && e.target.closest("#productpush");
  if (!b || b.disabled) return;
  b.disabled = true; b.textContent = "Starting the push…";
  try {
    const r = await postJSON("/api/product-migrate/push", { jobId: ID });
    location.href = r.jobUrl;
  } catch (err) { b.disabled = false; b.textContent = "Push to the beta site"; toast(err.message || "could not start the push", true); }
});

// A summary card: tinted icon tile, label, mono number, one line under it (the look the Clients and
// Activity screens use). The icon follows the label so both KPI rows above share one helper.
function kpiTile(k, v, sub, cls = "") {
  const LOOK = {
    "Run completion": ["check", "kt-indigo"], Changes: ["edit", "kt-violet"], "CRO score": ["chart", "kt-green"],
    Warnings: ["warn", "kt-amber"], "Time taken / cost": ["clock", "kt-grey"], Ready: ["check", "kt-green"],
    "Held back": ["warn", "kt-amber"], "Words kept": ["file", "kt-violet"], "Time taken": ["clock", "kt-grey"],
  };
  const [icon, tint] = LOOK[k] || ["activity", "kt-grey"];
  return `<div class="kpi ${cls}"><div class="ktop"><span class="ktile ${tint}">${window.G99.svg(icon, 18)}</span><span class="kk">${esc(k)}</span></div><b class="kv2">${v}</b><span class="ks">${esc(sub)}</span></div>`;
}

// Light pastel monogram, the same as the Clients and Activity screens.
function pastelOf(name) {
  const M = [["#eef0ff", "#4338ca"], ["#e6f6f3", "#0f766e"], ["#f3efff", "#6d28d9"], ["#fff3e8", "#c2410c"], ["#fdeef5", "#be185d"], ["#e8f4fd", "#0369a1"]];
  let h = 0; for (const c of String(name || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return M[h % M.length];
}
