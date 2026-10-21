"use strict";
// What an apply really did, change by change, for the report TED shows.
//
// The edit job's work order is built 1:1 from the approved plan (applyPayload), and
// verifyWork returns one result per work-order change, in order. So result i is plan
// change i. Before this, "done" carried the whole approved plan whatever the check
// found, so a change the job missed still read as made in TED and people asked again.

function describe(c) {
  const where = [c.page, c.section].filter(Boolean).join(" · ");
  const what = c.action === "remove" ? `remove "${c.before}"`
    : c.action === "add" ? `add "${String(c.after || "").slice(0, 160)}"`
    : `"${String(c.before || "").slice(0, 80)}" → "${String(c.after || "").slice(0, 80)}"`;
  return `${where}: ${what}`;
}

/**
 * @param {{changes?: object[], notApplied?: string[]}} plan  the approved plan
 * @param {{results?: {done: boolean|null, how?: string}[]}|null} verification  job.verification
 * @returns {{made: object[], missed: object[], unchecked: object[], notApplied: string[], summaryPrefix: string, allMissed: boolean}}
 */
function applyOutcome(plan, verification) {
  const changes = (plan && plan.changes) || [];
  const results = (verification && verification.results) || [];
  const made = [], missed = [], unchecked = [];
  changes.forEach((c, i) => {
    const r = results[i];
    if (r && r.done === true) made.push(c);
    else if (r && r.done === false) missed.push(c);
    else unchecked.push(c);
  });
  // The changes that failed come first, and the plan's own notes ("already on the page") are
  // labelled apart: listed first under "not made (listed below)" they read as failures (#56).
  const notApplied = [
    ...missed.map((c) => `Not made: ${describe(c)}. Ask again to retry this change.`),
    ...((plan && plan.notApplied) || []).map((n) => (!missed.length || /^(Not made|Left as is):/i.test(n) ? n : `Left as is: ${n}`)),
  ];
  const total = changes.length;
  const summaryPrefix = missed.length
    ? `Partly done: ${total - missed.length} of ${total} change${total === 1 ? "" : "s"} made, ${missed.length} not made (listed below). `
    : "";
  return { made, missed, unchecked, notApplied, summaryPrefix, allMissed: total > 0 && missed.length === total };
}

/**
 * The result summary TED shows, honest about what is known (QA audit 2026-10-21): "done" was shown
 * when nothing changed (the page already said it) and when no change was checked at all.
 * @param {object} plan  the approved plan
 * @param {ReturnType<applyOutcome>} outcome
 * @param {{noChange?: boolean, rehearsal?: boolean, editSummary?: string}} job
 */
function resultSummary(plan, outcome, job = {}) {
  const base = (plan && plan.summary) || job.editSummary || "The changes are on the beta site.";
  const lead = job.rehearsal ? "Local rehearsal, nothing published. " : "";
  if (job.noChange) return lead + "Nothing needed changing: the page already says this. " + base;
  const checked = outcome.made.length + outcome.missed.length;
  const notChecked = !checked && outcome.unchecked.length
    ? "Saved, but not checked yet: open the page to confirm it shows the change. " : "";
  return lead + outcome.summaryPrefix + notChecked + base;
}

module.exports = { applyOutcome, describe, resultSummary };
