// The two TED comments a checklist run posts, as HTML for TED's comment body.
//
//   1. the plan, as soon as the request is understood — before anything is
//      changed — so the thread shows what the tool is about to do and what it
//      is leaving for people, while there is still time to say otherwise;
//   2. the outcome, item by item: done (and whether a screenshot confirmed
//      it), not done and why, and what still needs a person.
//
// Anything a person must act on tags the task's assignee, the Onboarding
// Engineer, using the same mention markup TED's own editor writes. A tag is
// the only part of a comment TED notifies anyone about; an untagged "needs a
// person" is a line nobody reads.
//
// Pure: the caller passes in the mention (or null) and the links.
"use strict";

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const OWNER_LABEL = {
  engineer: "Onboarding Engineer", content: "Content team", design: "Design team",
  client: "Client (via account manager)", team: "Team",
};

// TED's mention markup, exactly as its editor produces it.
function mentionHtml(m) {
  if (!m || !m.id) return m && m.name ? `@${esc(m.name)}` : "";
  return `<span data-member-id="${esc(m.id)}" data-email="${esc(m.email || "")}" class="comment-mention" contenteditable="false"><span>@${esc(m.name)}</span></span>`;
}

function pagesText(it, liveUrl, max = 4) {
  const ps = it.pages || [];
  if (!ps.length) return "";
  const named = ps.slice(0, max).map((p) => p === "header" || p === "footer" ? `site ${p}` : p);
  return ps.length > max ? `${named.join(", ")} and ${ps.length - max} more` : named.join(", ");
}

const li = (s) => `<li>${s}</li>`;
const prNumber = (url) => { const m = String(url || "").match(/\/pull\/(\d+)/); return m ? ` #${m[1]}` : ""; };
const section = (heading, rows) => rows.length ? `<p><strong>${heading}</strong></p><ul>${rows.join("")}</ul>` : "";

/**
 * The plan comment.
 * @param {object} checklist  from understand.normalize
 * @param {object} ctx  { jobId, businessName, liveUrl, mention, imageCount }
 */
// Which screens an item is for (or was shown on), so the team sees how it was read.
const SCREEN_WORD = { mobile: "phone", tablet: "tablet", desktop: "desktop" };
const screensText = (i) => (i.devices && i.devices.length ? ` - <strong>${esc(i.devices.map((d) => SCREEN_WORD[d] || d).join(" and "))} only</strong>`
  : i.seenOn && i.seenOn.some((d) => d !== "desktop") ? ` - screenshot shows the ${esc(i.seenOn.map((d) => SCREEN_WORD[d] || d).join("/"))} view; changed for every screen` : "");

function planComment(checklist, ctx) {
  const items = checklist.items || [];
  // A "do" item already known to be impossible — the text to replace is not on
  // the page — is not promised; it is shown as what it is.
  const blocked = items.filter((i) => i.action === "do" && i.result && i.result.status === "not_done");
  const doing = items.filter((i) => i.action === "do" && !blocked.includes(i));
  const people = items.filter((i) => i.action === "person");
  const questions = items.filter((i) => i.action === "question");
  const tag = (people.length || questions.length || blocked.length) && ctx.mention ? " " + mentionHtml(ctx.mention) : "";
  return [
    `<p><strong>Growth99 Studio has read this request</strong> - ${esc(ctx.businessName || "site")}<br>`,
    `Studio job: ${esc(ctx.jobId)}${ctx.imageCount ? ` - read the text and ${ctx.imageCount} screenshot${ctx.imageCount === 1 ? "" : "s"}` : ""}</p>`,
    checklist.summary ? `<p>${esc(checklist.summary)}</p>` : "",
    doing.length ? `<p>Starting now on ${doing.length} change${doing.length === 1 ? "" : "s"}. I will report back on each one here.</p>` : `<p>There is nothing here the tool can change by itself.</p>`,
    section(`I will do (${doing.length})`, doing.map((i) => li(`${i.n}. ${esc(i.title)}${pagesText(i) ? ` <em>(${esc(pagesText(i))})</em>` : ""}${screensText(i)}${i.assumption ? `<br>Assumed: ${esc(i.assumption)}` : ""}`))),
    section(`Cannot do as asked (${blocked.length})${tag}`, blocked.map((i) => li(`${i.n}. ${esc(i.title)} - ${esc(i.result.note)}`))),
    section(`Needs a person (${people.length})${blocked.length ? "" : tag}`, people.map((i) => li(`${i.n}. ${esc(i.title)} - <strong>${esc(OWNER_LABEL[i.owner] || "Team")}</strong>: ${esc(i.reason)}`))),
    section(`Questions (${questions.length})${people.length || blocked.length ? "" : tag}`, questions.map((i) => li(`${i.n}. ${esc(i.question)} - <strong>${esc(OWNER_LABEL[i.owner] || "Team")}</strong>`))),
    (checklist.notes || []).length ? section("Notes", checklist.notes.map((n) => li(esc(n)))) : "",
    `<p>[automated: Growth99 Studio]</p>`,
  ].filter(Boolean).join("");
}

/**
 * The outcome comment. Each "do" item carries `result`:
 *   { status: "done"|"already"|"checked"|"not_done"|"unsure", how: "browser"|"screenshot"|"diff"|"", note }
 * "already": the exact new wording was on the page before the run, so nothing
 * needed changing - counted as done, listed on its own.
 * "checked": the tool looked at the site and the request did not fit it (what
 * it says is not so, or no setting does it without changing other things), so
 * it changed nothing and says what it found - a person decides.
 * @param {object} checklist
 * @param {object} ctx { jobId, businessName, liveUrl, mention, prUrl, undoUrl, error, deployUnconfirmed }
 */
// Which pictures changed, by file name, so a person can check them.
const imagedText = (i) => {
  if (!i.imaged || !i.imaged.length) return "";
  const to = [...new Set(i.imaged.map((x) => x.to))];
  // An attached photo is said with what was done to it, so nobody has to open
  // the media library to see it went up within the SOP (150 KB, .webp).
  const photos = (i.photosPrepared || []).filter((p) => p.optimised)
    .map((p) => `attached photo ${p.n} optimised: ${p.fromKb} KB to ${p.kb} KB .webp${p.width ? `, ${p.width} x ${p.height} px` : ""}${p.over ? " - still over 150 KB, check it" : ""}`);
  return ` - ${i.imaged.length} picture${i.imaged.length === 1 ? "" : "s"} changed (${esc(to.slice(0, 3).join(", "))}${to.length > 3 ? "…" : ""})${photos.length ? ` - ${esc(photos.join("; "))}` : ""}`;
};

// Where changed links now go, so the person reading can check the target.
// A new page is reported by its address, so the team can open it from the task.
// A new page's screen check (phones, tablets, computers) said with it, done or not.
const screenText = (i) => { const n = String((i.newPageUrl && i.result && i.result.note) || ""); const k = n.indexOf("Screen check:"); return k >= 0 ? ` - ${esc(n.slice(k))}` : ""; };
const newPageText = (i) => (i.newPageUrl ? ` - new page: <a href="${esc(i.newPageUrl)}">${esc(i.newPageUrl)}</a>` : "");
const linkedText = (i) => {
  if (!i.linked || !i.linked.length) return "";
  const to = [...new Set(i.linked.map((x) => x.to))];
  return ` - ${i.linked.length} link${i.linked.length === 1 ? "" : "s"} now ${to.length === 1 ? `go${i.linked.length === 1 ? "es" : ""} to ${esc(to[0])}` : "changed"}`;
};

// Which Style settings changed, from what to what, so a person can see the size.
const styleVal = (v) => (v && typeof v === "object" && "size" in v ? `${v.size}${v.unit && v.unit !== "custom" ? v.unit : ""}` : v == null ? "not set" : typeof v === "object" ? "set" : String(v));
// Font weights in the words a person uses ("700" is "bold").
const WEIGHT_WORDS = { 100: "thin", 200: "extra light", 300: "light", 400: "normal", normal: "normal", 500: "medium", 600: "semi-bold", 700: "bold", bold: "bold", 800: "extra bold", 900: "black" };
const styleWords = (key, v) => (/font_weight$/.test(key) && WEIGHT_WORDS[String(v).toLowerCase()]) || styleVal(v);
// One phrase per change: "font weight now bold (was the site's default)",
// "font size 11.5px → 14px", "colour back to the site's default (was #ffffff)".
const stylePhrase = (x) => {
  const name = x.key.replace(/^(menu_)?typography_/, "").replace(/_/g, " ");
  if (x.from == null) return /font_weight$/.test(x.key) ? `now ${styleWords(x.key, x.to)} (was the site's default)` : `${name} set to ${styleWords(x.key, x.to)} (was the site's default)`;
  if (x.to == null) return `${name} back to the site's default (was ${styleWords(x.key, x.from)})`;
  return `${name} ${styleWords(x.key, x.from)} → ${styleWords(x.key, x.to)}`;
};
// The same change on several elements is said once, with the words of each
// element it touched, so "the plan names" read as the three headings they are.
const styledText = (i) => {
  const shown = (i.styled || []).filter((x) => !/_typography$/.test(x.key));
  if (!shown.length) return "";
  const groups = new Map();
  for (const x of shown) {
    const p = stylePhrase(x);
    if (!groups.has(p)) groups.set(p, { texts: [], ids: new Set() });
    const g = groups.get(p);
    g.ids.add(x.id);
    if (x.text && !g.texts.includes(x.text)) g.texts.push(x.text);
  }
  const said = [...groups].map(([p, g]) => {
    const on = g.texts.length ? `: ${g.texts.slice(0, 3).map((t) => `"${t}"`).join(", ")}${g.texts.length > 3 ? ` and ${g.texts.length - 3} more` : ""}`
      : g.ids.size > 1 ? ` on ${g.ids.size} elements` : "";
    return esc(p + on);
  });
  return ` - ${said.slice(0, 4).join("; ")}${said.length > 4 ? ` and ${said.length - 4} more` : ""}`;
};

// What a removal took out, in the words a visitor saw.
const removedText = (i) => (i.removed && i.removed.length
  ? ` - removed: ${i.removed.slice(0, 3).map((x) => `"${esc(x)}"`).join(", ")}${i.removed.length > 3 ? ` and ${i.removed.length - 3} more` : ""}` : "");

function outcomeComment(checklist, ctx) {
  const items = checklist.items || [];
  const doing = items.filter((i) => i.action === "do");
  const r = (i) => {
    const result = i.result || { status: ctx.error ? "not_done" : "unsure", note: ctx.error ? "The run stopped before this was finished." : "" };
    if (ctx.error && result.status === "done") return ctx.prUrl
      ? { status: "unsure", note: "Checked locally, but the run stopped; confirm the change on the live site." }
      : { status: "not_done", note: "Checked locally, but no pull request was opened or deployed." };
    return result;
  };
  const done = doing.filter((i) => r(i).status === "done");
  const already = doing.filter((i) => r(i).status === "already");
  const unsure = doing.filter((i) => r(i).status === "unsure");
  const notDone = doing.filter((i) => r(i).status === "not_done");
  const checked = doing.filter((i) => r(i).status === "checked");
  const people = items.filter((i) => i.action === "person");
  const questions = items.filter((i) => i.action === "question");
  // Changes on the checked pages that nobody asked for (lib/browser/verify.js collateral).
  const collateral = ctx.collateral || [];
  const needsPerson = notDone.length || unsure.length || checked.length || people.length || questions.length || collateral.length;
  const tag = needsPerson && ctx.mention ? " " + mentionHtml(ctx.mention) : "";

  const head = ctx.error
    ? `Changes could not be completed`
    : already.length && !done.length && already.length === doing.length
      ? `${doing.length === 1 ? "Already in place" : `All ${doing.length} changes already in place`} - nothing needed changing`
      : `${done.length + already.length} of ${doing.length} change${doing.length === 1 ? "" : "s"} done${already.length ? ` (${already.length} already in place)` : ""}${checked.length ? ` - ${checked.length} checked and left for you` : ""}${ctx.deployUnconfirmed ? " - deploy not confirmed" : ""}`;
  return [
    `<p><strong>${esc(head)}</strong> - ${esc(ctx.businessName || "site")}<br>Studio job: ${esc(ctx.jobId)}${ctx.liveUrl ? `<br><a href="${esc(ctx.liveUrl)}">${esc(ctx.liveUrl)}</a>` : ""}</p>`,
    ctx.error ? `<p>The run stopped: ${esc(String(ctx.error).slice(0, 300))}</p>` : "",
    section(`Done (${done.length})`, done.map((i) => li(`${i.n}. ${esc(i.title)}${pagesText(i) ? ` <em>(${esc(pagesText(i))})</em>` : ""}${newPageText(i)}${screenText(i)}${removedText(i)}${linkedText(i)}${imagedText(i)}${styledText(i)}${(i.checked || []).length ? ` - also found: ${esc(i.checked.join(" "))}` : ""}${r(i).how === "screenshot" ? " - checked on the live page" : r(i).how === "browser" && r(i).note ? ` - ${esc(r(i).note)}` : ""}`))),
    section(`Already in place (${already.length})`, already.map((i) => li(`${i.n}. ${esc(i.title)} - ${esc(r(i).note || "already on the page - nothing needed changing")}`))),
    section(`Checked - not changed (${checked.length})`, checked.map((i) => li(`${i.n}. ${esc(i.title)} - ${esc(r(i).note)}`))),
    section(`Please check (${unsure.length})`, unsure.map((i) => li(`${i.n}. ${esc(i.title)} - ${esc(r(i).note || "made, but it could not be confirmed on the page")}`))),
    section(`Not done (${notDone.length})`, notDone.map((i) => li(`${i.n}. ${esc(i.title)} - ${esc(r(i).note || "not found in the change")}`))),
    section(`Needs a person (${people.length})`, people.map((i) => li(`${i.n}. ${esc(i.title)} - <strong>${esc(OWNER_LABEL[i.owner] || "Team")}</strong>: ${esc(i.reason)}`))),
    section(`Questions (${questions.length})`, questions.map((i) => li(`${i.n}. ${esc(i.question)} - <strong>${esc(OWNER_LABEL[i.owner] || "Team")}</strong>`))),
    section(`Please check - changed on the page without being asked (${collateral.length})`, collateral.map((c) => li(`${esc(c.what)}: "${esc(c.text)}" - ${esc(c.url || "")} (${esc((c.viewports || []).join(", "))})`))),
    tag ? `<p>Over to you${tag} for the items above that are not done.</p>` : "",
    // Links as words, not addresses: an undo URL carries a signed token and
    // ran to six lines in TED, burying the comment it belonged to.
    ctx.prUrl ? `<p><a href="${esc(ctx.prUrl)}">Pull request${prNumber(ctx.prUrl)}</a></p>` : "",
    ctx.undoUrl ? `<p><a href="${esc(ctx.undoUrl)}">Undo here</a> - reverses everything this run changed.</p>` : "",
    `<p>[automated: Growth99 Studio]</p>`,
  ].filter(Boolean).join("");
}

module.exports = { planComment, outcomeComment, mentionHtml, OWNER_LABEL };
