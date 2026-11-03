// The two TED comments a revision run posts, as HTML for TED's comment body.
//
//   1. picked up: the request is being worked on, where to watch it, and how
//      long it usually takes;
//   2. the result: how many of the requested changes were completed, what needs
//      clarification and what the tool cannot do, and the undo link.
//
// User, 28 Oct 2026: the "this is what I understood" plan comment in between
// was noise, and the result should read in plain words, not as a report. The
// details (how each change was checked, the pull request) stay on the job page.
//
// The person who created the task is greeted and asked the questions; the
// person it is assigned to is tagged on what the tool cannot do. A tag is the
// only part of a comment TED notifies anyone about.
//
// Pure: the caller passes in the mentions (or null) and the links.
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

const li = (s) => `<li>${s}</li>`;
const section = (heading, rows, tag = "") => rows.length ? `<p><strong>${heading}</strong>${tag ? " " + tag : ""}</p><ul>${rows.join("")}</ul>` : "";

/**
 * The picked-up comment.
 * @param {object} ctx { jobUrl, eta }   eta in words ("10 to 25 mins"), or empty to leave the line out
 */
function pickedUpComment(ctx) {
  const watch = ctx.jobUrl ? ` Watch the progress here: <a href="${esc(ctx.jobUrl)}">Open job</a>` : "";
  return [
    `<p>Hi, your request has been picked up by Growth99 Studio.${watch}</p>`,
    `<p>The results will be posted here soon. No action needed from you.</p>`,
    ctx.eta ? `<p>Estimated time: ${esc(ctx.eta)}, depending on the number of changes and the queue. Please check back after some time.</p>` : "",
  ].join("");
}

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
// Margins and padding are four sides: said as the sides that are set ("top
// 30px"), one number when all four match - never "set → set" (TED 94697).
const sidesVal = (v) => {
  const u = v.unit && v.unit !== "custom" ? v.unit : "";
  const sides = ["top", "right", "bottom", "left"].filter((s) => v[s] !== undefined && v[s] !== "");
  if (!sides.length) return "not set";
  const vals = sides.map((s) => String(v[s]));
  if (sides.length === 4 && vals.every((x) => x === vals[0])) return `${vals[0]}${u}`;
  const shown = sides.filter((s) => Number(v[s]) !== 0);
  return shown.length ? shown.map((s) => `${s} ${v[s]}${u}`).join(", ") : `0${u}`;
};
const styleVal = (v) => (v && typeof v === "object" && "size" in v ? `${v.size}${v.unit && v.unit !== "custom" ? v.unit : ""}`
  : v && typeof v === "object" && ["top", "right", "bottom", "left"].some((s) => s in v) ? sidesVal(v)
    : v == null ? "not set" : typeof v === "object" ? "set"
      // Elementor's switches: "" is off and "yes" is on ("autoplay set to off", TED 94709).
      : v === "" ? "off" : v === "yes" ? "on" : String(v));
// Font weights in the words a person uses ("700" is "bold").
const WEIGHT_WORDS = { 100: "thin", 200: "extra light", 300: "light", 400: "normal", normal: "normal", 500: "medium", 600: "semi-bold", 700: "bold", bold: "bold", 800: "extra bold", 900: "black" };
const styleWords = (key, v) => (/font_weight$/.test(key) && WEIGHT_WORDS[String(v).toLowerCase()]) || styleVal(v);
// One phrase per change: "font weight now bold (was the site's default)",
// "font size 11.5px → 14px", "colour back to the site's default (was #ffffff)".
const stylePhrase = (x) => {
  const name = x.key.replace(/^(menu_)?typography_/, "").replace(/_/g, " ").trim();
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

/**
 * The result comment. Each "do" item carries `result`:
 *   { status: "done"|"already"|"checked"|"not_done"|"unsure", how, note }
 * Counted as:
 *   Completed            done, and already in place (nothing needed changing)
 *   Needs clarification  questions, changes the page could not confirm ("unsure"),
 *                        and requests that did not fit the site ("checked")
 *   Out of my capability not done, and items that need a person
 * Listed to check, not counted ("Please check", tagging the creator): completed
 * changes the guardrails flag (item.flag - a phone number, the logo, a price;
 * lib/ted/guardrails.js) and pages changed without being asked (ctx.collateral).
 * @param {object} checklist
 * @param {object} ctx { creator, assignee, undoUrl, error, deployUnconfirmed, collateral }
 */
function outcomeComment(checklist, ctx) {
  const items = checklist.items || [];
  const r = (i) => {
    const result = i.result || { status: ctx.error ? "not_done" : "unsure", note: ctx.error ? "The run stopped before this was finished." : "" };
    if (ctx.error && result.status === "done") return ctx.prUrl
      ? { status: "unsure", note: "Made, but the run stopped; please check it on the site." }
      : { status: "not_done", note: "Made, but the run stopped before it went live." };
    return result;
  };
  const doing = items.filter((i) => i.action === "do");
  const completed = doing.filter((i) => ["done", "already"].includes(r(i).status));
  const unclear = [
    ...items.filter((i) => i.action === "question").map((i) => esc(i.question || i.title)),
    ...doing.filter((i) => ["unsure", "checked"].includes(r(i).status)).map((i) => `${esc(i.title)}${r(i).note ? ` - ${esc(r(i).note)}` : ""}`),
  ];
  const cannot = [
    ...doing.filter((i) => r(i).status === "not_done").map((i) => `${esc(i.title)}${r(i).note ? ` - ${esc(r(i).note)}` : ""}`),
    ...items.filter((i) => i.action === "person").map((i) => `${esc(i.title)}${i.reason ? ` - ${esc(i.reason)}` : ""}${i.owner && OWNER_LABEL[i.owner] ? ` (${esc(OWNER_LABEL[i.owner])})` : ""}`),
  ];
  const collateral = ctx.collateral || [];
  const total = completed.length + unclear.length + cannot.length;
  const creator = mentionHtml(ctx.creator);
  const head = ctx.error || !completed.length
    ? `your requested changes could not be completed.`
    : `your requested changes have been completed.`;
  const counts = [
    `Requested changes: ${total}`,
    `Completed: ${completed.length}`,
    unclear.length ? `Needs clarification: ${unclear.length}` : "",
    cannot.length ? `Out of my capability: ${cannot.length}` : "",
  ].filter(Boolean);
  // One short line: what was asked, and what changed where a person checks it
  // (the new page, the link target, the photo, the setting). How it was checked
  // stays on the job page.
  const doneLine = (i) => `${esc(i.title)}${r(i).status === "already" ? " (already in place)" : ""}${newPageText(i)}${screenText(i)}${removedText(i)}${linkedText(i)}${imagedText(i)}${styledText(i)}`;
  return [
    `<p>Hey${creator ? " " + creator : ""}, ${head}</p>`,
    ctx.error ? `<p>The run stopped: ${esc(String(ctx.error).slice(0, 300))}</p>` : "",
    ctx.deployUnconfirmed ? `<p>The site update could not be confirmed. Please check the beta site.</p>` : "",
    `<p>${counts.join("<br>")}</p>`,
    section("Completed", completed.map((i) => li(doneLine(i)))),
    section("Needs clarification", unclear.map(li), creator),
    section("Out of my capability", cannot.map(li), mentionHtml(ctx.assignee)),
    section("Please check", [
      ...completed.filter((i) => i.flag).map((i) => li(`${esc(i.title)} - ${esc(i.flag)}`)),
      ...collateral.map((c) => li(`Changed on the page without being asked - ${esc(c.what)}: "${esc(c.text)}"${c.url ? ` - ${esc(c.url)}` : ""}`)),
    ], creator),
    // A link as words, not the address: an undo URL carries a signed token and
    // ran to six lines in TED, burying the comment it belonged to.
    ctx.undoUrl ? `<p><a href="${esc(ctx.undoUrl)}">Undo here</a> - reverses everything this run changed.</p>` : "",
  ].filter(Boolean).join("");
}

module.exports = { pickedUpComment, outcomeComment, mentionHtml, OWNER_LABEL };
