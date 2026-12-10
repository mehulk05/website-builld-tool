// A failed job (any type; first the initial build), said simply: what went wrong and how to fix it, for the person who runs it — not
// the raw error, which only a developer can act on ("clone failed: …", "claude exited 1: …"). Shown on the job
// page, in Slack, to TED and in the failure email (Yashwant, 10 Dec 2026). The raw error stays in job.error.
//
// Rules are checked in order; the first match wins. Unknown errors fall back to a generic "run again, then send
// the job link to the dev team".

const RULES = [
  // The pre-build check (lib/gitops/sitePrereqs.js blockingReason): its message already names what is missing.
  { test: /^The beta site is not ready/i,
    what: (m) => ["The beta site is missing plugins or a theme the build needs.",
      ...(m.match(/Not installed: [^.]*\.|Installed but switched off: [^.]*\./g) || [])].join(" "),
    fix: (m) => `Ask infra to ${/Not installed/.test(m) && /switched off/.test(m) ? "install them and switch them on" : /switched off/.test(m) ? "switch them on" : "install them"}, then press Run again.` },
  { test: /Elementor is not installed/i,
    what: "Elementor is not installed or not switched on on the beta site.",
    fix: "Ask infra to install and switch on Elementor and Elementor Pro on the beta site, then press Run again." },
  { test: /no site could be read for palette and layout/i,
    what: "The tool could not open the client's website, or any of the layout example sites.",
    fix: "Check the client's website address in TED. If it is right, press Run again in a few minutes." },
  { test: /hit your limit|usage limit|rate.?limit|\b429\b|overloaded|credit balance|billing|quota/i,
    what: "The AI service hit its usage limit.",
    fix: "Wait about an hour, then press Run again. If it keeps happening, tell the dev team." },
  { test: /clone failed|repository not found|could not read from remote|permission denied \(publickey\)|bad credentials|resource not accessible/i,
    what: "The tool could not open the site's GitHub repository.",
    fix: "Check the repository name in TED and that the tool has access to it, then press Run again." },
  { test: /no PR URL returned/i,
    what: "The pages were pushed, but no pull request was created.",
    fix: "Press Run again. If it fails again, send this job link to the dev team." },
  { test: /CI still failing|auto-fix could not resolve CI/i,
    what: "The pull request's automatic checks failed and could not be fixed automatically.",
    fix: "Send this job link and the pull request link to the dev team." },
  { test: /CI watch timed out/i,
    what: "The pull request was not merged within 40 minutes.",
    fix: "Open the pull request and check why it is waiting. Then press Run again." },
  { test: /WordPress did not deploy it|not detected on live within/i,
    what: "The pages were merged, but the beta site did not apply them in time.",
    fix: "Open the beta site's G99 Control → Deployments page and check the last deploy. Then use \"Retry this step\" on the job page." },
  { test: /claude exited|timed out|timeout|ETIMEDOUT|ECONNRESET|socket hang up|fetch failed/i,
    what: "A step took too long or lost its connection.",
    fix: "Press Run again. If it fails again, send this job link to the dev team." },
  { test: /ENOSPC|out of memory|heap|ENOMEM/i,
    what: "The build server ran out of disk space or memory.",
    fix: "Tell the dev team. Run again only after they confirm the server is fixed." },
];

/**
 * @param {string} message  the raw error (job.error)
 * @param {{step?: string}} [o]  the label of the step it failed at
 * @returns {{what: string, fix: string, known: boolean}}
 */
function explainFailure(message, o = {}) {
  const m = String(message || "").trim();
  for (const r of RULES) {
    if (r.test.test(m)) {
      const pick = (x) => (typeof x === "function" ? x(m) : x);
      return { what: pick(r.what), fix: pick(r.fix), known: true };
    }
  }
  return {
    what: `Unexpected error${o.step ? ` at "${o.step}"` : ""}.`,
    fix: "Press Run again. If it fails again, send this job link to the dev team.",
    known: false,
  };
}

// What each job type is called in the alert ("Build failed: …", "Blog migration failed: …").
const JOB_LABELS = {
  build: "Build", services: "Service pages", "build-pages": "Page build", "batch-pages": "Batch page build",
  restyle: "Restyle", "restyle-ship": "Restyle ship", enhancement: "Enhancement", edit: "Site edit",
  "perform-pr": "Change request", restore: "Restore", "header-repair": "Header repair", "content-plan": "Content plan",
  enrich: "Brand guide + TED handover", seo: "SEO", "blog-migrate": "Blog migration", "blog-page": "Blog page",
  "product-migrate": "Product migration", "pre-release": "Pre-release check", "pre-release-videos": "Pre-release videos",
  "onboarding-qa": "Onboarding QA", "wireframe-audit": "Wireframe audit", "mockup-capture": "Mockup capture",
};
/** "Build", "Blog migration"…; an unknown type shows as itself. */
function jobLabel(type) {
  return JOB_LABELS[type || "build"] || String(type || "Job");
}

/** One line for Slack and TED: "What went wrong. How to fix: …" */
function failureLine(help) {
  return `${help.what} How to fix: ${help.fix}`;
}

/**
 * The failure email, through a Google Apps Script web app (tools/apps-script/build-failure-email.gs), which sends
 * it from the Growth99 account that deployed it. Off unless BUILD_FAILURE_EMAIL_URL is set. Recipients:
 * BUILD_FAILURE_EMAIL_TO (comma-separated). Fail-soft: never throws, resolves to {sent, error}.
 * @param {{businessName, jobUrl, step, help, error, betaUrl}} f
 */
async function emailFailure(f, env = process.env, fetchFn = fetch) {
  const url = String(env.BUILD_FAILURE_EMAIL_URL || "").trim();
  const to = String(env.BUILD_FAILURE_EMAIL_TO || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!url || !to.length) return { sent: false, error: !url ? "BUILD_FAILURE_EMAIL_URL not set" : "BUILD_FAILURE_EMAIL_TO not set" };
  const name = f.businessName || "a client";
  const lines = [
    `${f.kind && f.kind !== "Build" ? `The ${f.kind.toLowerCase()} job` : "The initial beta-site build"} for ${name} failed.`, "",
    `What went wrong: ${f.help.what}`,
    `How to fix: ${f.help.fix}`, "",
    ...(f.step ? [`Step: ${f.step}`] : []),
    ...(f.betaUrl ? [`Beta site: ${f.betaUrl}`] : []),
    ...(f.jobUrl ? [`Job: ${f.jobUrl}`] : []),
    "", `Error details (for the dev team): ${String(f.error || "").slice(0, 1500)}`,
  ];
  try {
    const r = await fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },   // Apps Script reads e.postData.contents
      body: JSON.stringify({ secret: env.BUILD_FAILURE_EMAIL_SECRET || "", to, subject: `${f.kind || "Build"} failed: ${name}`, body: lines.join("\n") }),
      redirect: "follow",
      signal: AbortSignal.timeout(20000),
    });
    const text = await r.text().catch(() => "");
    let ok = false; try { ok = JSON.parse(text).ok === true; } catch (e) { /* not JSON */ }
    return ok ? { sent: true, error: "" } : { sent: false, error: `Apps Script answered ${r.status}: ${text.slice(0, 160)}` };
  } catch (e) {
    return { sent: false, error: String(e.message || e).slice(0, 160) };
  }
}

// The "Build Tool" Google Chat space's incoming webhook ("Build Tool - Failed"; Space → Apps & integrations →
// Webhooks). In the code on purpose (Yashwant, 10 Dec 2026): nobody who runs builds can set the server's
// environment. Anyone who can read this repo can post to that space, and nothing more. If it leaks, delete the
// webhook in the space, add a new one and put its URL here. BUILD_FAILURE_CHAT_URL overrides it; "off" stops it.
const DEFAULT_CHAT_URL = "https://chat.googleapis.com/v1/spaces/AAQAw2FniDw/messages?key=AIzaSyDdI0hCZtE6vySjMm-WEfRq3CPzqKqqsHI&token=-7S6vM9pTeLcl2hujgWAl3-O1NprpdX3kcLWF74x2fM";

/**
 * The failure message in the team's Google Chat space, through the space's incoming webhook. Fail-soft: never
 * throws, resolves to {sent, error}.
 * @param {{businessName, jobUrl, step, help, betaUrl}} f
 */
async function chatFailure(f, env = process.env, fetchFn = fetch) {
  const raw = env.BUILD_FAILURE_CHAT_URL;
  const url = raw === undefined ? DEFAULT_CHAT_URL : String(raw).trim();
  if (!url || /^(off|0|false|no)$/i.test(url)) return { sent: false, error: "BUILD_FAILURE_CHAT_URL not set" };
  const text = [
    `❌ *${f.kind || "Build"} failed: ${f.businessName || "a client"}*`,
    `*What went wrong:* ${f.help.what}`,
    `*How to fix:* ${f.help.fix}`,
    ...(f.step ? [`Step: ${f.step}`] : []),
    ...(f.betaUrl ? [`Beta site: ${f.betaUrl}`] : []),
    ...(f.jobUrl ? [`<${f.jobUrl}|Open the job>`] : []),
  ].join("\n");
  return chatSend(text, env, fetchFn);
}

/** Any message to the "Build Tool" Google Chat group (same address and off switch as the failure alerts). */
async function chatSend(text, env = process.env, fetchFn = fetch) {
  const raw = env.BUILD_FAILURE_CHAT_URL;
  const url = raw === undefined ? DEFAULT_CHAT_URL : String(raw).trim();
  if (!url || /^(off|0|false|no)$/i.test(url)) return { sent: false, error: "BUILD_FAILURE_CHAT_URL not set" };
  try {
    const r = await fetchFn(url, { method: "POST", headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ text }), signal: AbortSignal.timeout(20000) });
    if (r.ok) return { sent: true, error: "" };
    return { sent: false, error: `Google Chat answered ${r.status}: ${(await r.text().catch(() => "")).slice(0, 160)}` };
  } catch (e) {
    return { sent: false, error: String(e.message || e).slice(0, 160) };
  }
}

module.exports = { explainFailure, failureLine, emailFailure, chatFailure, chatSend, jobLabel, JOB_LABELS, RULES };
