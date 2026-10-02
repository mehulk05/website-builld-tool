"use strict";
// Claude as an EDITOR of the Writer's copy, not a writer (PLAN.md rows 22-25).
//
// The Writer's draft is the content. Claude may only bring it inside the rules:
// cut to the word limit using the draft's own words, reorder, fix or remove a
// detail the facts contradict or do not contain, apply AP style and compliance
// swaps. It may not add a sentence, idea or claim the draft does not have. The
// one exception: a field whose draft is unusable (site menu text, empty) gets
// the shortest fact-based value — recorded so the page can show it.

const { claudeCallJSON } = require("../llm/claude-call.js");
const { factsText } = require("./facts.js");
const { jsonSchemaFor, textsOf } = require("./pack-schema.js");

function problemsOf(g) {
  const out = [];
  for (const p of g.overLimit) out.push(`${p}: over its word limit — cut it down using the draft's own words`);
  for (const d of g.madeUp) out.push(`contains ${d.kind} "${d.value}", which is not in the facts — remove it, or replace it with the real value from the facts`);
  for (const m of g.missingMentions) out.push(`does not mention "${m}" — work it into the existing wording`);
  if (g.fieldsFilled < g.fieldsTotal) out.push("some fields are empty — fill them from the draft's other fields or, only if nothing fits, from the facts");
  for (const p of g.echoed || []) out.push(`${p}: contains our instruction text — delete it`);
  for (const p of g.duplicates || []) out.push(`${p}: repeats an earlier item — make it a different point the draft or the facts support`);
  for (const p of g.notQuestions || []) out.push(`${p}: is not a question — make it one, ending in "?"`);
  for (const p of g.stuffed || []) out.push(`${p}: reads like a page title (bars, phone number, keyword list) — make it a plain heading`);
  if ((g.offTopic || []).length) out.push("intro: is not about the service — refocus it on the service using the draft's own words");
  // A draft that passed every check still gets read: the checks are mechanical, and copy that
  // passed them had been cut off mid-sentence ("…including Botox"), had lower-case keyword
  // headings ("Nuvo aesthetics clinic lehi ut…"), website menu text, or a claim like "free".
  if (!out.length) out.push("no rule check failed — review it: finish anything cut off mid-sentence, turn keyword-list headings into plain headings, remove website menu text, and remove any claim the facts do not support");
  return out;
}

async function claudeEdit(section, facts, draft, writerGate, opts = {}) {
  const fields = textsOf(section, draft).map(([p, t, max]) => `${p} (max ${max} words): ${t || "(empty)"}`);
  const prompt = [
    factsText(facts),
    "",
    `=== DRAFT: ${section.purpose} for ${facts.businessName}'s website (written by our content model) ===`,
    ...fields,
    "",
    "=== WHAT IS WRONG WITH THE DRAFT ===",
    ...problemsOf(writerGate).map((p) => "- " + p),
    "",
    "=== YOUR JOB: EDIT, DO NOT REWRITE ===",
    "Return the same fields, edited only as far as needed to follow the rules and the guidelines above.",
    "- Keep the draft's own words and phrasing wherever you can. Prefer deleting words over writing new ones.",
    "- To shorten, keep the draft's strongest phrase and cut the rest. Do not paraphrase it into your own sentence.",
    "- Remove or correct any detail the facts do not support. Use the real value from the facts when one exists.",
    "- Apply AP style and the compliance rules.",
    "- Do NOT add any new sentence, idea, benefit, claim or statistic that is not already in the draft.",
    "- If a field's draft is unusable (website menu text, empty, or about something else), write the shortest",
    "  correct value from the facts for that field only.",
    "Every word limit is a hard limit.",
  ].join("\n");
  const started = Date.now();
  const content = await claudeCallJSON([{ text: prompt }], jsonSchemaFor(section), { model: opts.model });
  return { content, parseOk: true, ms: Date.now() - started };
}

module.exports = { claudeEdit, problemsOf };
