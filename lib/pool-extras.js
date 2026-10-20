"use strict";
// What the Clients screen shows beside each pool row, beyond the row itself:
//   - the client's current site (its old site, live today) — the source a beta build is made from,
//     so a client without one will fail its beta build;
//   - when the client arrived (its first successful beta build, not its newest run);
//   - its newest run, by category;
// and, for the whole screen, runs and failures per category over the last 30 days.
// Pure functions plus a small cache, so the rules can be tested without TED or a database.

const CATEGORY_LABEL = { beta: "Beta site", "service-pages": "Service pages", content: "Content", revision: "Revisions", redesign: "Redesign" };
const STAT_CATEGORIES = ["beta", "service-pages", "content", "revision", "redesign"];

// The Content Agent applies its changes as an edit run; it counts as content (see record.js).
// Pre-release and Onboarding QA have their own Activity tabs, but the pool's
// figures keep counting them under Revisions, as they always did.
const POOL_AS_REVISION = new Set(["pre-release", "onboarding-qa"]);
function categoryFor(type, source, categoryOf) {
  if (type === "edit" && source === "ted-content") return "content";
  const c = categoryOf(type);
  return POOL_AS_REVISION.has(c) ? "revision" : c;
}

/** Rows of jobTypeStats() -> one entry per category the screen shows, in a fixed order. */
function summarizeTypeStats(rows, categoryOf) {
  const by = new Map(STAT_CATEGORIES.map((id) => [id, { id, label: CATEGORY_LABEL[id], runs: 0, failed: 0 }]));
  for (const r of rows || []) {
    const s = by.get(categoryFor(r.type, r.source, categoryOf));
    if (!s) continue;
    s.runs += Number(r.n) || 0;
    s.failed += Number(r.failed) || 0;
  }
  return [...by.values()].map((s) => ({ ...s, failedPct: s.runs ? Math.round((s.failed / s.runs) * 100) : 0 }));
}

/** A client's newest run, as the row shows it, or null when none is stored. */
function lastJobView(extra, categoryOf) {
  if (!extra || !extra.lastType) return null;
  const category = categoryFor(extra.lastType, extra.lastSource, categoryOf);
  return {
    type: extra.lastType, category,
    label: CATEGORY_LABEL[category] || "Other",
    status: extra.lastStatus || null,
    at: extra.lastAt ? new Date(extra.lastAt).toISOString() : null,
  };
}

/**
 * TED client id -> current site URL, cached. Asking TED once per client on every page load would be
 * seventy calls; this keeps answers for `ttlMs`, asks at most `concurrency` at a time, and gives up
 * waiting after `budgetMs` so a slow TED never holds the screen — the missing ones fill in next load.
 * An answer of "" (TED has no current site) is cached like any other: that is a real answer.
 */
function createSiteCache({ fetchInfo, ttlMs = 10 * 60 * 1000, concurrency = 6, now = () => Date.now() }) {
  const known = new Map();      // id -> { url, at }
  const inFlight = new Map();   // id -> promise
  const fresh = (id) => { const k = known.get(id); return k && now() - k.at < ttlMs ? k : null; };
  function load(id) {
    if (inFlight.has(id)) return inFlight.get(id);
    const p = (async () => {
      try {
        const info = await fetchInfo(id);
        // null means TED did not answer (or cannot see the client): not cached, so it is asked again.
        if (info) known.set(id, { url: String(info.liveSiteUrl || "").trim(), at: now() });
      } catch (_) { /* asked again next time */ }
      finally { inFlight.delete(id); }
    })();
    inFlight.set(id, p);
    return p;
  }
  async function get(ids, budgetMs = 3000) {
    const want = [...new Set((ids || []).map(Number).filter((n) => n > 0))];
    const missing = want.filter((id) => !fresh(id));
    if (missing.length) {
      const queue = missing.slice();
      const worker = async () => { while (queue.length) await load(queue.shift()); };
      const all = Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
      await Promise.race([all, new Promise((r) => setTimeout(r, budgetMs))]);
    }
    const out = new Map();
    for (const id of want) { const k = known.get(id); if (k) out.set(id, k.url); }
    return out;
  }
  return { get, _known: known };
}

module.exports = { summarizeTypeStats, lastJobView, createSiteCache, categoryFor, CATEGORY_LABEL };
