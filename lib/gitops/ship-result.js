// What a ship really did, page by page. A ship used to end "done" and tell TED "shipped" whatever the push
// replaced: Contour Medical Aesthetics, 13 Nov 2026 (restyle-ship-1794555874790) kept all five pages as
// "revised by the team", changed no page, and TED showed the new design as live. The warnings a ship
// collects never reached TED either (White Orchid, 9 Nov: 17 of them on a ship marked done).
"use strict";

/**
 * @param {object} o
 * @param {{slug:string, wpSlug?:string}[]} o.pages          the pages this ship set out to replace
 * @param {{slug:string, lastCommit?:string}[]} [o.skippedRevised]   kept: changed since our last push
 * @param {{slug:string}[]} [o.skippedApproved]              kept: approved in TED
 * @returns {{requested:string[], replaced:string[], kept:{slug:string, why:string}[], outcome:"shipped"|"partly"|"nothing"}}
 */
function shipResult({ pages, skippedRevised = [], skippedApproved = [] }) {
  const why = new Map();
  for (const x of skippedRevised || []) why.set(String(x.slug), `changed on the site since the last build${x.lastCommit ? ` ("${String(x.lastCommit).slice(0, 80)}")` : ""}`);
  for (const x of skippedApproved || []) if (!why.has(String(x.slug))) why.set(String(x.slug), "approved in TED");
  const requested = [], replaced = [], kept = [];
  for (const pg of pages || []) {
    const slug = String(pg.slug);
    requested.push(slug);
    const w = why.get(slug) || (pg.wpSlug ? why.get(String(pg.wpSlug)) : null);
    if (w) kept.push({ slug, why: w }); else replaced.push(slug);
  }
  const outcome = !kept.length ? "shipped" : replaced.length ? "partly" : "nothing";
  return { requested, replaced, kept, outcome };
}

/** One sentence for the job and for TED; "" when every page was replaced. */
function line(r) {
  if (!r || r.outcome === "shipped") return "";
  const kept = r.kept.map((k) => `${k.slug} (${k.why})`).join("; ");
  const how = 'Ship again with "overwrite revised pages" to replace them, or unapprove them in TED.';
  return r.outcome === "nothing"
    ? `Nothing was shipped: none of the ${r.requested.length} page(s) was replaced — ${kept}. ${how}`
    : `Partly shipped: ${r.replaced.length} of ${r.requested.length} page(s) replaced (${r.replaced.join(", ")}). Not replaced: ${kept}. ${how}`;
}

// A warning a person has to act on before the site is right, as opposed to a note about what was done.
const ACTION_RE = /design check|not replaced|kept the old design|not on the live page|shows far less|no growth99 form|phone not checked|placeholder text|pages the site does not have|templates not made|site kit not written|could not move|not checked|check failed|unreadable|no live site|live site not read|words lost/i;

/** The ship's warnings for TED: those that need a person first, each cut to a readable length. */
function warningsFor(job, max = 30) {
  const all = [...new Set((job && job.agentWarnings) || [])].map((w) => String(w).replace(/\s+/g, " ").trim()).filter(Boolean);
  const action = all.filter((w) => ACTION_RE.test(w)), info = all.filter((w) => !ACTION_RE.test(w));
  return { action: action.slice(0, max).map((w) => w.slice(0, 400)), info: info.slice(0, max).map((w) => w.slice(0, 400)), total: all.length };
}

module.exports = { shipResult, line, warningsFor, ACTION_RE };
