"use strict";
/**
 * sitegen — build a site in the visual language of a reference, one reviewed
 * section at a time.
 *
 * Replaces lib/designgen/ for new work. designgen is untouched and still serves
 * every job; selection happens at the call site in server.js (row 13 of PLAN.md),
 * so a half-finished sitegen can never take a build down.
 *
 * The two things that are different, and the only two that matter:
 *
 *   1. Nothing ships without being looked at. render.js photographs what was
 *      built and review.js reads the photograph. designgen judged its output with
 *      thirteen geometric assertions and passed a visibly broken page.
 *
 *   2. The reference contributes tokens, never structure. blueprint.js holds the
 *      section vocabulary as hand-written code. designgen let a model write the
 *      page structure while looking at the reference, and got the reference's
 *      structure back — which is why Contact grew a photo gallery every run.
 *
 * Build order is PLAN.md's test ladder: one section, one page, two pages, four.
 */

const tokens = require("./tokens.js");
const blueprint = require("./blueprint.js");
const render = require("./render.js");
const review = require("./review.js");
const section = require("./section.js");

/** Is sitegen selected for this run? Default is off — designgen stays the engine. */
function enabled() {
  return process.env.SITEGEN === "1";
}

async function generateSite() {
  throw new Error(
    "sitegen: not wired yet. PLAN.md rows 8-13 (chrome, page assembly, 1/2/4-page milestones) are outstanding."
  );
}

module.exports = {
  enabled,
  generateSite,
  deriveTokens: tokens.deriveTokens,
  tokensCss: tokens.tokensCss,
  planPage: blueprint.planPage,
  buildSection: section.buildSection,
  render: render.render,
  closeBrowser: render.closeBrowser,
  reviewSection: review.reviewSection,
  reviewPage: review.reviewPage,
};
