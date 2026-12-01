"use strict";
/**
 * The pre-release and onboarding QA runs on the parent TED task (user, 29 Oct 2026):
 *   - one comment the moment a run is picked up: the job page and how long such
 *     a run usually takes, as the revision runs already do;
 *   - when a run cannot start, or stops partway, why - in plain words - and what
 *     to do about it. Never "CI", "clone" or "rest_no_route": the technical error
 *     stays on the job page.
 *
 * pickedUpComment({ kind, business, jobUrl, eta }) -> html
 * fromConnection(conn, { repo, branch }) -> reason      the site-connection check's answer
 * fromError(message, facts) -> reason                    any error a run throws
 * reasonFor(code, facts) -> reason
 * notRunComment({ kind, business, reason, jobUrl, stopped, when }) -> html
 * stoppedText(reason) -> plain text for the end of the pre-release index comment
 *   reason = { code, why, fix }
 */

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// What each run is called, how it is started again, and where its results go.
const KINDS = {
  "perform-pr": {
    title: "pre-release checks", plural: true,
    again: "mark this task Completed again to re-run the checks",
    results: "Each check will post its result on its own subtask. No action needed from you.",
  },
  "onboarding-qa": {
    title: "onboarding QA", plural: false,
    // An older "QA Onboarding" task: moving it no longer starts QA (user, 2026-12-01).
    again: "move a QA subtask to In Progress to run that check again",
    results: "The results will be posted here and on each QA subtask. No action needed from you.",
  },
  // Onboarding QA on the pre-release task, right after the pre-release run (user, 2026-11-30).
  "pre-release-qa": {
    title: "onboarding QA", plural: false,
    again: "move a QA subtask to In Progress to run that check again, or mark this task Completed to run pre-release and QA again",
    results: "Each QA check will post its result on its own QA subtask under this task, then a table of all of them here. No action needed from you.",
  },
};
const kindOf = (k) => KINDS[k] || KINDS["perform-pr"];
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function pickedUpComment({ kind, business, jobUrl, eta } = {}) {
  const k = kindOf(kind);
  const who = business ? ` for <strong>${esc(business)}</strong>` : "";
  const watch = jobUrl ? ` Watch the progress here: <a href="${esc(jobUrl)}">Open job</a>` : "";
  return [
    `<p>Hi, the ${k.title}${who} ${k.plural ? "have" : "has"} been picked up by Growth99 Studio.${watch}</p>`,
    `<p>${esc(k.results)}</p>`,
    eta ? `<p>Estimated time: ${esc(eta)}, depending on the queue. Please check back after some time.</p>` : "",
  ].join("");
}

const hostOf = (url) => { try { return new URL(/^https?:/i.test(url) ? url : `https://${url}`).host; } catch (_) { return String(url || ""); } };

// Each reason: why it did not run, and what a person does about it. `again` is
// how this kind of run is started again ("move this task to In Progress again").
const REASONS = {
  "ted-missing": (f) => {
    const what = (f.missing || []).filter((m) => m !== "client");
    const list = what.join(" and ") || "details";
    return { why: `The client's TED profile has no ${list}.`, fix: `Add the ${list} to the client in TED, then ${f.again}.` };
  },
  "ted-client": (f) => ({ why: "This task's client could not be read from TED.", fix: `Check the task belongs to the right client in TED, then ${f.again}.` }),
  "no-plugin": (f) => ({
    why: `The beta site${f.host ? ` (${f.host})` : ""} doesn't have the Growth99 plugin installed, so we can't tell which code it runs.`,
    fix: `Install and connect the Growth99 plugin on the beta site, or correct the beta site URL in TED, then ${f.again}.`,
  }),
  "other-repo": (f) => ({
    why: `The beta site in TED${f.host ? ` (${f.host})` : ""} runs code from a different repo${f.siteRepo ? ` (${f.siteRepo})` : ""}, not this client's${f.repo ? ` (${f.repo})` : ""}.`,
    fix: `Correct the beta site URL in TED, or connect the beta site to ${f.repo || "the client's repo"}, then ${f.again}.`,
  }),
  "no-beta-branch": (f) => ({
    why: `The repo${f.repo ? ` (${f.repo})` : ""} has no beta branch, but the beta site deploys from one.`,
    fix: `Create the beta branch in the repo, then ${f.again}.`,
  }),
  "wrong-branch": (f) => ({
    why: `The beta site${f.host ? ` (${f.host})` : ""} deploys the ${f.siteBranch || "wrong"} branch, not ${f.branch || "beta"}.`,
    fix: `Set the beta site to deploy the ${f.branch || "beta"} branch in the Growth99 plugin settings, then ${f.again}.`,
  }),
  "team-repo": (f) => ({
    why: `The GitHub repo in TED${f.repo ? ` (${f.repo})` : ""} is the team's test site, not this client's.`,
    fix: `Add the client's own GitHub repo in TED, then ${f.again}.`,
  }),
  "no-site-json": (f) => ({
    why: `The repo${f.repo ? ` (${f.repo})` : ""} isn't set up for the tool yet: it has no site.json file.`,
    fix: `Ask the dev team to set up the repo (resources/site.json), then ${f.again}.`,
  }),
  "no-pages": (f) => ({
    why: `No published pages were found in the repo${f.repo ? ` (${f.repo})` : ""}.`,
    fix: `Check the site's pages are saved to the repo, then ${f.again}.`,
  }),
  "repo-unreadable": (f) => ({
    why: `We can't open the GitHub repo${f.repo ? ` (${f.repo})` : ""}.`,
    fix: `Check the repo name in TED is right and that Growth99 has access to it, then ${f.again}.`,
  }),
  "no-browser": (f) => ({
    why: "The browser on our server could not start, so no page was opened and nothing was checked.",
    fix: `This is on our side: the team needs to fix the server. Once it is fixed, ${f.again}.`,
  }),
  "site-down": (f) => ({
    why: `The beta site${f.host ? ` (${f.host})` : ""} didn't load. It may be down or password-protected.`,
    fix: `Check the beta site opens in a browser, then ${f.again}.`,
  }),
  "checks-failed": () => ({
    why: "The checks ran, but the fixes couldn't be merged: the repo's automatic tests failed on them.",
    fix: "A developer needs to look at the failed tests. The job page has the details.",
  }),
  "merge-conflict": (f) => ({
    why: "The checks ran, but the fixes couldn't be merged because the repo changed at the same time.",
    fix: `${cap(f.again)}. If it happens again, a developer needs to merge the fixes by hand.`,
  }),
  "push-failed": (f) => ({
    why: "The checks ran, but the fixes couldn't be saved to the repo (GitHub refused them).",
    fix: `Check Growth99 can write to the repo, then ${f.again}.`,
  }),
  "deploy-rejected": (f) => ({
    why: `The fixes were merged, but the beta site refused the update${f.detail ? ` (${f.detail})` : ""}, so none of them are live yet.`,
    fix: "A developer needs to look at the failed update on the beta site. This task stays open until then.",
  }),
  "not-deployed": (f) => ({
    why: "The fixes were merged, but the beta site didn't pick them up.",
    fix: `Check the Growth99 plugin on the beta site is syncing, then ${f.again}.`,
  }),
  "prerelease-open": (f) => ({
    why: f.total ? `${f.open} of ${f.total} pre-release tasks are not Completed yet.` : "Pre-release has not run for this client yet.",
    fix: `Mark every pre-release task Completed, then ${f.again}.`,
  }),
  unknown: (f) => ({
    why: `Something went wrong on our side${f.detail ? `: ${f.detail}` : "."}`,
    fix: `Try once more: ${f.again}. If it fails again, the team will look at it. The job page has the details.`,
  }),
};

function reasonFor(code, facts = {}) {
  const f = { again: KINDS["perform-pr"].again, ...facts };
  const make = REASONS[code] || REASONS.unknown;
  return { code: REASONS[code] ? code : "unknown", ...make(f) };
}

// The site-connection check (server.js checkSiteConnection) in plain words.
function fromConnection(conn, facts = {}) {
  const site = (conn && conn.site) || {};
  const f = { ...facts, host: site.host || facts.host };
  if (site.state === "none") return reasonFor("no-plugin", f);
  if (site.state === "connected" && f.repo && site.repo && site.repo.toLowerCase() !== String(f.repo).toLowerCase()) {
    return reasonFor("other-repo", { ...f, siteRepo: site.repo });
  }
  if (site.state === "connected" && site.branch && f.branch && site.branch !== f.branch) {
    // The repo has no beta branch (so changes go to main) while the site deploys beta.
    if (site.branch === "beta" && f.branch === "main") return reasonFor("no-beta-branch", f);
    return reasonFor("wrong-branch", { ...f, siteBranch: site.branch });
  }
  return fromError((conn && conn.why) || "", f);
}

// A one-line version of an error nobody planned for: no tokens, paths or stack.
function plainDetail(message) {
  let s = String(message || "").split("\n")[0]
    .replace(/https?:\/\/(?:[^\s@/]*@)?([^\s/]+)\S*/g, "$1")    // a web address: its site only, never a token
    .replace(/x-access-token:[^@\s]+@?/g, "")
    .replace(/(?:[A-Za-z]:)?[\\/](?:[\w.-]+[\\/])+[\w.-]*/g, "")
    .replace(/\s+/g, " ").trim();
  const first = s.match(/^(.{20,}?[.!?])\s/);
  if (first) s = first[1];
  if (s.length > 160) s = s.slice(0, 157).replace(/\s+\S*$/, "") + "...";
  return s.replace(/[.!?]+$/, "");
}

// Any error a run throws, by what it says. Order matters: repo problems before
// network ones, since a GitHub outage reads like a site outage.
const RULES = [
  [/browser could not start|Executable doesn't exist|browserType\.launch/i, "no-browser"],
  [/team's own beta site/i, "team-repo"],
  [/has no G99 GitOps plugin|is not connected to Git/i, "no-plugin"],
  [/deploys from \S+, not /i, "other-repo"],
  [/deploys the \S+ branch of/i, "wrong-branch"],
  [/has no beta site URL|has no GitHub repository set|TED is missing/i, "ted-missing"],
  [/task \S+ has no client|client could not be read|TED has no client/i, "ted-client"],
  [/Couldn't determine which theme|resources\/ not found|theme not found|no resources\/site\.json|neither a GitOps tree/i, "no-site-json"],
  [/no published pages found|no registered pages found/i, "no-pages"],
  [/could not read \S+ branches|clone of \S+ failed|Repository not found|GitHub 40[134]|not usable|could not read from remote/i, "repo-unreadable"],
  [/CI still failing|could not resolve CI|failed git diff check/i, "checks-failed"],
  [/conflict|not mergeable|merge failed/i, "merge-conflict"],
  [/^(?:push|commit) failed|PR create failed/i, "push-failed"],
  [/control plugin rejected|refused the update/i, "deploy-rejected"],
  [/did not expose release marker|did not report \S+ deployed|not this site's deploy branch/i, "not-deployed"],
  [/Pre-Release tasks are not Completed|pre-release has not run/i, "prerelease-open"],
  [/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|net::ERR_|could not be opened|HTTP (?:40[13]|5\d\d)|password/i, "site-down"],
];

function fromError(message, facts = {}) {
  const m = String(message || "").replace(/^Stopped before checking:\s*/i, "");
  for (const [re, code] of RULES) {
    if (!re.test(m)) continue;
    const f = { ...facts };
    if (code === "ted-missing" && !(f.missing || []).length) {
      f.missing = [...(/GitHub repo/i.test(m) ? ["GitHub repo"] : []), ...(/beta site URL/i.test(m) ? ["beta site URL"] : [])];
    }
    if (code === "deploy-rejected") f.detail = plainDetail(m.replace(/^.*?rejected [0-9a-f]+:\s*/i, ""));
    if (code === "other-repo" && !f.siteRepo) f.siteRepo = (m.match(/deploys from (\S+?), not/i) || [])[1];
    if (code === "wrong-branch" && !f.siteBranch) f.siteBranch = (m.match(/deploys the (\S+) branch/i) || [])[1];
    return reasonFor(code, f);
  }
  return reasonFor("unknown", { ...facts, detail: plainDetail(m) });
}

function notRunComment({ kind, business, reason, jobUrl, stopped = false, when } = {}) {
  const k = kindOf(kind);
  const r = reason || reasonFor("unknown", { again: k.again });
  const who = business ? ` for ${esc(business)}` : "";
  const head = `${cap(k.title)}${who} ${stopped ? "stopped before finishing" : "did not run"}.`;
  // A dated line where there is no job to link: TED drops a comment identical to one already there.
  const tail = jobUrl ? `<p>Details: <a href="${esc(jobUrl)}">Open job</a></p>`
    : `<p>Checked ${(when || new Date()).toISOString().replace("T", " ").slice(0, 16)} UTC</p>`;
  return `<p><strong>${head}</strong></p><p><strong>Why:</strong> ${esc(r.why)}</p><p><strong>To fix:</strong> ${esc(r.fix)}</p>${tail}`;
}

// For the end of the pre-release index comment, which is plain text.
const stoppedText = (r) => `Why it stopped: ${r.why}\nTo fix: ${r.fix}`;

module.exports = { KINDS, pickedUpComment, reasonFor, fromConnection, fromError, plainDetail, notRunComment, stoppedText, hostOf };
