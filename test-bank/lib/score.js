// Grades one understanding run against a hand-labelled case.
//
// A case lists what a person would take out of the request: each item's words,
// who should act (the tool, a person, or a question back), the pages it touches,
// and the capability it needs. The model's checklist is matched to those items
// by the words they share, one-to-one, best match first; then each matched pair
// is graded. Nothing here calls a model.
"use strict";

const STOP = new Set(("a an and are as at be but by can for from has have i if in into is it its of on or our please "
  + "should so that the their them then there these they this to up us we what when where which with would you your "
  + "also add all any change make need needs page pages section site here like same just more less new below above "
  + "under both locations location homepage home").split(" "));

function tokens(s) {
  return new Set(String(s || "").toLowerCase().replace(/[^a-z0-9+$#.]+/g, " ").split(" ")
    .map((w) => w.replace(/^[.]+|[.]+$/g, "")).filter((w) => w.length > 1 && !STOP.has(w)));
}
function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n / (a.size + b.size - n);
}
// Containment as well as overlap: a label's quote is often a short phrase from
// a much longer model quote, and plain Jaccard punishes the length difference.
function similarity(expected, got) {
  const e = tokens(expected.quote + " " + (expected.hint || ""));
  const g = tokens((got.quote || "") + " " + (got.title || "") + " " + (got.instruction || "").slice(0, 300));
  if (!e.size || !g.size) return 0;
  let n = 0;
  for (const x of e) if (g.has(x)) n++;
  return Math.max(jaccard(e, g), 0.8 * (n / e.size) * Math.min(1, 6 / Math.max(6, g.size / 3)));
}

const MATCH_AT = 0.3;

function matchItems(expected, got) {
  const pairs = [];
  expected.forEach((e, i) => got.forEach((g, j) => { const s = similarity(e, g); if (s >= MATCH_AT) pairs.push({ i, j, s }); }));
  pairs.sort((a, b) => b.s - a.s);
  const usedE = new Set(), usedG = new Set(), matches = [];
  for (const p of pairs) {
    if (usedE.has(p.i) || usedG.has(p.j)) continue;
    usedE.add(p.i); usedG.add(p.j);
    matches.push({ expected: expected[p.i], got: got[p.j], similarity: Number(p.s.toFixed(2)) });
  }
  return {
    matches,
    missed: expected.filter((_, i) => !usedE.has(i)),
    extra: got.filter((_, j) => !usedG.has(j)),
  };
}

const normPage = (p) => {
  const s = String(p || "").trim().toLowerCase();
  if (s === "header" || s === "footer") return s;
  let q = s.replace(/^https?:\/\/[^/]+/, "");
  if (!q.startsWith("/")) q = "/" + q;
  if (!q.endsWith("/")) q += "/";
  return q.replace(/\/\/+/g, "/");
};
function pageScore(expectedPages, gotPages) {
  if (!Array.isArray(expectedPages)) return null;          // not labelled: not scored
  const e = new Set(expectedPages.map(normPage)), g = new Set((gotPages || []).map(normPage));
  let hit = 0;
  for (const x of g) if (e.has(x)) hit++;
  return { precision: g.size ? hit / g.size : (e.size ? 0 : 1), recall: e.size ? hit / e.size : 1, expected: [...e], got: [...g] };
}

function gradeCase(kase, checklist) {
  const got = (checklist && checklist.items) || [];
  const { matches, missed, extra } = matchItems(kase.items, got);
  const graded = matches.map((m) => {
    const ok = (m.expected.acceptActions || [m.expected.expect.action]);
    return {
      id: m.expected.id, quote: m.expected.quote, capability: m.expected.capability, needsImage: !!m.expected.needsImage,
      similarity: m.similarity,
      action: { expected: m.expected.expect.action, accepted: ok, got: m.got.action, ok: ok.includes(m.got.action) },
      pages: pageScore(m.expected.expect.pages, m.got.pages),
      gotTitle: m.got.title,
    };
  });
  return {
    caseId: kase.id,
    expected: kase.items.length,
    found: matches.length,
    missed: missed.map((e) => ({ id: e.id, quote: e.quote, capability: e.capability, needsImage: !!e.needsImage })),
    extra: extra.map((g) => ({ title: g.title, action: g.action, quote: String(g.quote || "").slice(0, 160) })),
    items: graded,
  };
}

// Totals across cases, overall and for items that do / do not depend on a
// screenshot the run could not see.
function summarize(results) {
  const all = results.flatMap((r) => r.items);
  const bucket = (items, missed) => {
    const withPages = items.filter((i) => i.pages);
    const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
    return {
      expected: items.length + missed,
      found: items.length,
      recall: items.length + missed ? items.length / (items.length + missed) : null,
      actionAccuracy: items.length ? items.filter((i) => i.action.ok).length / items.length : null,
      pagePrecision: avg(withPages.map((i) => i.pages.precision)),
      pageRecall: avg(withPages.map((i) => i.pages.recall)),
    };
  };
  const missedAll = results.flatMap((r) => r.missed);
  return {
    overall: { ...bucket(all, missedAll.length), extra: results.reduce((n, r) => n + r.extra.length, 0) },
    textOnly: bucket(all.filter((i) => !i.needsImage), missedAll.filter((m) => !m.needsImage).length),
    needsImage: bucket(all.filter((i) => i.needsImage), missedAll.filter((m) => m.needsImage).length),
  };
}

module.exports = { tokens, similarity, matchItems, pageScore, gradeCase, summarize, MATCH_AT, normPage };
