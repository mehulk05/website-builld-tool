"use strict";
// The beta-site readiness table: every check a build waits on, in one TED comment on the client's
// Beta Site Development task, so people see all of it at once instead of one pause at a time.
//
// TED task comments render HTML (tables, <b>, <br>), not Markdown or plain line breaks (checked on
// Beauty Co, task 62644, 2026-12-10). The comment is edited in place as rows change, never re-posted.
//
// Pure: server.js runs the checks and posts the comment; this file only turns their results into rows
// and the rows into HTML.

const TITLE = "Beta site build: readiness check";

const ICON = { ok: "✅", wait: "⏳", bad: "❌", unknown: "❔" };

function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function row(check, state, status, action = "", who = "") {
  return { check, state, status, action, who };
}

/** A plugin or theme as WordPress last reported it (lib/gitops/sitePrereqs checkPrereqs). */
function pluginRow(name, state, { switchedOnByBuild = false } = {}) {
  if (state === "active") return row(name, "ok", "Installed and on");
  if (state === "inactive") {
    return switchedOnByBuild
      ? row(name, "ok", "Installed (the build switches it on)")
      : row(name, "bad", "Installed but switched off", "Switch it on", "Infra");
  }
  if (state === "missing") return row(name, "bad", "Not installed", "Install and switch it on", "Infra");
  return row(name, "unknown", "Could not be read", "", "");
}

/**
 * Check results -> table rows.
 * target:   { ok, missing: ["repo"|"betaUrl"] }               (server.js resolveBuildTarget)
 * liveSite: null (fine or not checked) | { ok, reason, siteTried } (lib/live-site-gate checkLiveSite)
 * koc:      null (TED has no KOC step for this client) | { kocDone, done, startedBy } | { error }
 * prereqs:  { elementor, elementorPro, portfolio, hello } | null (no repo to read them from)
 */
function readinessRows({ target, liveSite, koc, prereqs } = {}) {
  const rows = [];

  const missing = (target && target.missing) || [];
  if (target && target.ok) rows.push(row("Repo and beta URL", "ok", "Ready"));
  else {
    const what = missing.map((m) => (m === "repo" ? "GitHub repo" : m === "betaUrl" ? "beta URL" : m)).join(" and ") || "repo and beta URL";
    rows.push(row("Repo and beta URL", "bad", `No ${what}`, `Add the ${what} to the client in TED`, "Infra"));
  }

  if (!liveSite || liveSite.ok) rows.push(row("Client's website", "ok", "Readable"));
  else if (liveSite.reason === "existing_site_missing") {
    rows.push(row("Client's website", "wait", "No website given",
      "Pick a reference site, or \"build without a site\", on this task", "Onboarding"));
  } else {
    rows.push(row("Client's website", "bad", `Can't be read${liveSite.siteTried ? ": " + liveSite.siteTried : ""}`,
      "Pick a reference site, or \"build without a site\", on this task", "Onboarding"));
  }

  if (koc && koc.error) {
    rows.push(row("KOC call", "unknown", "Could not be checked in TED"));
  } else if (koc) {
    rows.push(koc.kocDone ? row("KOC call", "ok", "Done") : row("KOC call", "wait", "Not done yet", "Complete the KOC task", "Onboarding"));
    rows.push(koc.done
      ? row("Start beta site creation", "ok", koc.startedBy ? `Started by ${koc.startedBy}` : "Started")
      : row("Start beta site creation", "wait", "Not pressed yet", "Press \"Start beta site creation\" in TED", "Onboarding"));
  }

  const p = prereqs || {};
  rows.push(pluginRow("Elementor", prereqs ? p.elementor : "unknown"));
  rows.push(pluginRow("Elementor Pro", prereqs ? p.elementorPro : "unknown"));
  rows.push(pluginRow("WP Portfolio", prereqs ? p.portfolio : "unknown"));
  rows.push(pluginRow("Hello Elementor theme", prereqs ? p.hello : "unknown", { switchedOnByBuild: true }));
  return rows;
}

/** One line for the top of the comment: blocked, waiting or ready. */
function summary(rows) {
  const bad = rows.filter((r) => r.state === "bad").length;
  const wait = rows.filter((r) => r.state === "wait").length;
  if (bad) return `⛔ <b>Blocked by ${bad} item${bad === 1 ? "" : "s"}</b>${wait ? ` · waiting on ${wait} more` : ""}`;
  if (wait) return `⏳ <b>Waiting on ${wait} item${wait === 1 ? "" : "s"}</b>`;
  return "✅ <b>Ready to build</b>";
}

function when(date) {
  const d = date instanceof Date ? date : new Date(date || Date.now());
  return d.toLocaleString("en-US", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "UTC" }) + " UTC";
}

/** The comment's HTML. The row that needs someone is bold, so it stands out in a long table. */
function readinessHtml({ businessName, rows, updatedAt, jobUrl, mark } = {}) {
  const cells = (r) => {
    const b = (s) => (r.state === "bad" ? `<b>${s}</b>` : s);
    return `<tr><td>${b(esc(r.check))}</td><td>${ICON[r.state] || ""} ${b(esc(r.status))}</td>`
      + `<td>${r.action ? b(esc(r.action)) : "—"}</td><td>${r.who ? b(esc(r.who)) : "—"}</td></tr>`;
  };
  return `<b>${TITLE} for ${esc(businessName || "this client")}</b><br>`
    + `Status: ${summary(rows)} · updated ${esc(when(updatedAt))}<br><br>`
    + `<table border="1" cellpadding="6" style="border-collapse:collapse">`
    + `<tr><th align="left">Check</th><th align="left">Status</th><th align="left">Action needed</th><th align="left">Who</th></tr>`
    + rows.map(cells).join("")
    + `</table><br>`
    + `The build starts by itself when every row is ✅.`
    + (jobUrl ? `<br><a href="${esc(jobUrl)}">Open the build job</a>` : "")
    + (mark ? `<br><small>${esc(mark)}</small>` : "");
}

/** Is this TED comment our readiness table (so it is edited, not posted again)? */
function isReadinessComment(text, mark) {
  const t = String(text || "");
  return t.includes(TITLE) && (!mark || t.includes(mark));
}

// ---- Google Chat ("Build Tool" group) --------------------------------------------------------------
// Only a row that has just turned ❌ is sent, once: a ❌ that stays is not repeated on the next update,
// and ⏳ rows (waiting on a normal next step) are never sent, so the group stays quiet.

/** The ❌ rows in `rows` that were not ❌ in `prevRows` (the last table this build reported). */
function newProblems(prevRows, rows) {
  const before = new Set((prevRows || []).filter((r) => r && r.state === "bad").map((r) => r.check));
  return (rows || []).filter((r) => r.state === "bad" && !before.has(r.check));
}

/** Chat text for new ❌ rows. Chat uses *bold* and <url|text> links. */
function chatBlockedText({ businessName, problems, taskUrl } = {}) {
  return [
    `⚠️ *Beta site blocked: ${businessName || "a client"}*`,
    ...problems.map((r) => `❌ *${r.check}:* ${r.status}${r.action ? ` → *${r.who || "Team"}:* ${r.action}` : ""}`),
    ...(taskUrl ? [`<${taskUrl}|Open the Beta Site Development task>`] : []),
  ].join("\n");
}

function chatStartedText({ businessName, jobUrl } = {}) {
  return [`✅ *Ready, build started: ${businessName || "a client"}*`, ...(jobUrl ? [`<${jobUrl}|Open the build job>`] : [])].join("\n");
}

module.exports = { TITLE, readinessRows, readinessHtml, isReadinessComment, summary, newProblems, chatBlockedText, chatStartedText };
