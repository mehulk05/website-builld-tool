"use strict";
// Pending requests for the Run Automation page (/revision-tracker), from clients'
// TED Chat (TED calls it "campfire": GET /api/clients/<id>/campfire).
//
// The account team hands beta-site changes to the developers in each client's
// chat: "Please work on these changes … https://ted.growth99.com/dashboard/tasks/
// 92810?tab=details&comment=63927" (Jefferson, Fresh Faces RX, 9 Nov). Those
// messages are the queue: a requester's message with a TED task link, pointing
// into a beta-site task. The team's own messages ("This task is completed: …")
// say a request was answered. (User, 12 Nov 2026; survey of 39 clients: 611
// links, 83% into the two beta-site parent tasks - PLAN-pending-requests.md.)
//
// This file only decides, from what TED returns. It reads and writes nothing:
// server.js fetches, lib/ted/pending-store.js keeps the list. Nothing here is
// ever posted to TED - a comment on a revision-cycle task advances the
// client's workflow there.

const { parseTedRunLink } = require("./run-link");

const MARK = "[automated: Growth99 Studio]";

// The requesters the first version starts with: the people who handed the team
// beta changes in the chats surveyed on 12 Nov. The page keeps the real list.
const DEFAULT_REQUESTERS = [
  ["Lovelei Olivar", "lovelei.olivar@growth99.com"], ["Jobby Cristan Simeon", "jobby.simeon@growth99.com"],
  ["Joanna San Miguel", "josanmiguel@growth99.com"], ["Krissy Aren Inocencio", "krissy.inocencio@growth99.com"],
  ["Rica Guzman", "rica.guzman@growth99.com"], ["Belen Garrido", "belen.garrido@growth99.com"],
  ["Jefferson San Miguel", "jefferson.miguel@growth99.com"], ["Mark Buscayno", "mark.buscayno@growth99.com"],
  ["Michael Alameda", "michael.alameda@growth99.com"],
].map(([name, email]) => ({ name, email }));

// TED workflow templates. A link into one of the two beta-site parent tasks is a
// beta-site change; into any other known step (SEO, QA, mockup, release…) it is
// not; anything else (a task with no parent, or a template not listed) is shown
// with a flag for a person to check.
const BETA_TEMPLATES = ["beta_site.develop", "beta_site.revision_cycle"];
const BLOCKED_TEMPLATE = /^(?:mockup|release|seo|gbp|koc|content|blog|cs|access|analytics|tracking|onboarding|basecamp|business)\.|^beta_site\.(?:release_approval|env)$/;

const usable = (s) => (s && String(s).trim() && String(s).trim() !== "[]" ? String(s).trim() : "");
const isRealTask = (t) => !!t && /^\d+$/.test(String(t.id || ""));
const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();

function plain(html) {
  return String(html || "")
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h\d)>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|[﻿​]/gi, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#0?39;|&rsquo;/g, "'")
    .replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
const imageCount = (html) => (String(html || "").match(/<img\b/gi) || []).length;

/** "Name <email>, Name <email>" (TED_REQUESTERS) -> [{name, email}]. */
function parseRequesters(raw) {
  return String(raw || "").split(/[,;\n]/).map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = s.match(/^(.*?)\s*<\s*([^>\s]+@[^>\s]+)\s*>$/);
    return m ? { name: m[1].trim(), email: m[2].toLowerCase() } : /@/.test(s) ? { name: "", email: s.toLowerCase() } : { name: s, email: "" };
  }).filter((r) => r.name || r.email);
}

/**
 * The requester who wrote a chat message, or null. The email is the key - a
 * name can change in TED; the name is the fallback for a list entry without one.
 */
function requesterOf(msg, requesters) {
  if (!msg) return null;
  const email = norm(msg.authorEmail), name = norm(msg.authorName);
  return (requesters || []).find((r) => r && r.active !== false && ((r.email && norm(r.email) === email) || (!r.email && r.name && norm(r.name) === name))) || null;
}

/** Every TED task link in a chat message, once each: [{taskId, commentId, url}]. */
function linksIn(html) {
  const s = String(html || "").replace(/&amp;|&#0*38;/gi, "&");
  const out = [], seen = new Set();
  for (const m of s.matchAll(/https?:\/\/ted\.growth99\.com\/[^\s"'<>]*?\/tasks\/[^\s"'<>]+/gi)) {
    const url = m[0].replace(/[).,;:!]+$/, "");
    const link = parseTedRunLink(url);
    if (link.error) continue;
    const key = link.taskId + ":" + (link.commentId || "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ taskId: link.taskId, commentId: link.commentId || null, url });
  }
  return out;
}

/**
 * Whether a linked task is a beta-site change, by its own template or its parent's.
 * @returns {{kind: "beta"|"flag"|"block", template: string|null, why: string}}
 */
function classifyTask(task, parent) {
  const own = task && task.automation && task.automation.templateKey;
  const up = parent && parent.automation && parent.automation.templateKey;
  const template = own || up || null;
  if (template && BETA_TEMPLATES.includes(template)) return { kind: "beta", template, why: "" };
  if (template && BLOCKED_TEMPLATE.test(template)) return { kind: "block", template, why: `in a ${template} task, not a beta-site change` };
  if (!template && !(task && task.parentId)) return { kind: "flag", template: null, why: "Not in a beta task - a task on its own" };
  return { kind: "flag", template, why: "Not in a beta task" + (template ? ` (${template})` : "") };
}

const fromPerson = (c) => c && !c.aiGenerated && !String(c.text || c.html || "").includes(MARK);

/**
 * What a link asks for. With a comment id, that comment. A link to the task alone
 * means the requester's latest comment on it up to the chat message, else the
 * latest comment by a person, else the task's own description.
 * @returns {{commentId, from, html, author, at} | {error}}
 */
function resolveRequest({ task, comments = [], link, chatMessage }) {
  const at = String((chatMessage && chatMessage.createdAt) || "9999");
  if (link.commentId) {
    const c = comments.find((x) => String(x.id) === String(link.commentId));
    if (!c) return { error: `comment ${link.commentId} is not on task ${link.taskId} (deleted?)` };
    if (!fromPerson(c)) return { error: `comment ${link.commentId} was posted by an automation` };
    return { commentId: String(c.id), from: "comment", html: c.html, author: c.authorName || "", at: c.createdAt || "" };
  }
  const before = comments.filter((c) => fromPerson(c) && String(c.createdAt || "") <= at)
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  const mine = before.find((c) => norm(c.authorName) === norm(chatMessage && chatMessage.authorName));
  const c = mine || before[0];
  if (c) return { commentId: String(c.id), from: mine ? "latest-comment" : "latest-person-comment", html: c.html, author: c.authorName || "", at: c.createdAt || "" };
  if (plain(task && task.description)) return { commentId: null, from: "description", html: String(task.description), author: usable(task.reporterName), at: "" };
  return { error: `task ${link.taskId} has no comments or description yet` };
}

// The team saying a request is finished: "This task is completed : <link>".
const TEAM_DONE = /\b(?:completed?|done|fixed|updated|resolved|implemented)\b/i;
/**
 * The later chat message in which someone not on the requester list says the
 * linked task is done, if any. Same task, and the same comment when the request
 * names one... except the team links its own reply comment, so the task is enough.
 */
function answeredInChat(row, messages, requesters) {
  const after = String(row.chatAt || "");
  for (const m of [...(messages || [])].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))) {
    if (String(m.createdAt || "") <= after || requesterOf(m, requesters)) continue;
    if (!TEAM_DONE.test(plain(m.message))) continue;
    if (linksIn(m.message).some((l) => l.taskId === String(row.taskId))) return { id: String(m.id), author: m.authorName || "", at: m.createdAt || "" };
  }
  return null;
}

/**
 * What has to be set up in TED before a request for this client can run, when no
 * beta site was found for it: the client's TED record (`/api/clients/<id>/info`,
 * null when unreadable) and the site lookup's error, if it gave one. The request
 * is still listed, with this instead of a Run button (user, 17 Nov 2026: Syracuse
 * Medical Aesthetics' requests were dropped silently - TED had neither field).
 */
function siteSetupNeeded(info, lookupError) {
  const beta = !!usable(info && info.betaSiteUrl), repo = !!usable(info && info.githubRepo);
  const where = "to the client in TED to run the automation";
  const many = /matches \d+ sites/.test(String(lookupError || ""));
  if (!beta && !repo) return `No beta site or GitHub repo in TED - add the Beta Site URL and the repo ${where}`;
  if (!beta) return `No beta site in TED - add the Beta Site URL ${where}`;
  if (!repo) return `No GitHub repo in TED - add the repo ${where}`;
  // Both are filled in, and still no site: the repo is not one the tool can use.
  return many ? `More than one site matches this client - check the GitHub repo and Beta Site URL in TED`
    : `The GitHub repo in TED (${usable(info.githubRepo)}) is not one the tool can open - check it in TED to run the automation`;
}

/** Things a person should look at before running it. */
function flagsFor(text, classification) {
  const t = String(text || "");
  const out = [];
  if (classification && classification.kind === "flag") out.push(classification.why);
  if (/\blive\s+(?:site|website|web)\b|\bon\s+(?:the\s+)?live\b/i.test(t)) out.push("Mentions the live site - runs change the beta site");
  if (/figma\.com|docs\.google\.com|drive\.google\.com|canva\.com|loom\.com/i.test(t)) out.push("Points to Figma/Docs - the run cannot read them");
  return out;
}

/**
 * The (message, link) pairs in one client's chat worth reading in TED: by a
 * requester, inside the window, with a task link.
 */
function chatCandidates({ messages = [], requesters = [], since = "" }) {
  const out = [];
  for (const m of messages) {
    if (!m || (since && String(m.createdAt || "") < since)) continue;
    const who = requesterOf(m, requesters);
    if (!who) continue;
    for (const link of linksIn(m.message)) out.push({ message: m, requester: who, link });
  }
  return out;
}

/** The pending row for one resolved link. */
function buildRow({ client, message, link, task, parent, classification, request, setup = null }) {
  const text = plain(request.html).slice(0, 4000);
  return {
    id: requestId(link.taskId, request.commentId),
    taskId: String(link.taskId), commentId: request.commentId || null, kind: request.commentId ? "comment" : "task",
    parentId: task.parentId ? String(task.parentId) : null,
    clientId: String((client && client.id) || task.clientId || (parent && parent.clientId) || "") || null,
    clientName: usable(client && client.name) || usable(task.clientName) || usable(parent && parent.clientName) || null,
    threadTitle: String(task.title || "").trim() || null,
    author: request.author || null, text, images: imageCount(request.html), requestedAt: request.at || message.createdAt || null,
    chatMessageId: String(message.id), chatAuthor: message.authorName || null, chatAt: message.createdAt || null,
    chatText: plain(message.message).slice(0, 600),
    resolvedFrom: request.from, template: classification.template, flags: flagsFor(text, classification),
    // Set: the client is missing something in TED, and the request cannot run until it is added.
    setup: setup || null,
  };
}

/** The TED link a request opens, and the Run Automation page runs. */
function tedLink(taskId, commentId) {
  return "https://ted.growth99.com/v2/dashboard/tasks/" + encodeURIComponent(taskId) + (commentId ? "?comment=" + encodeURIComponent(commentId) : "");
}
const chatLink = (clientId) => "https://ted.growth99.com/v2/dashboard/clients/" + encodeURIComponent(clientId) + "?tab=chat";
/** The pending-store id of the request a run is for. */
const requestId = (taskId, commentId) => String(taskId) + ":" + (commentId ? String(commentId) : "task");

module.exports = {
  DEFAULT_REQUESTERS, BETA_TEMPLATES, BLOCKED_TEMPLATE,
  plain, isRealTask, parseRequesters, requesterOf, linksIn, classifyTask, resolveRequest,
  answeredInChat, siteSetupNeeded, flagsFor, chatCandidates, buildRow, tedLink, chatLink, requestId,
};
