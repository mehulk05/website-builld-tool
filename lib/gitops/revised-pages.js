"use strict";
// A push of generated pages must not erase revisions made after the last push.
//
// NUVO (tedtest.gogroth.com), Oct 7-8 2026: the Content Agent's edits landed on
// /laser-hair-removal ("Edit ..." commits ebea5ed3, 47a878fd), and each was wiped
// within the hour by a "GitOps: ... generated pages" push that rebuilt the page from
// the original generated site. The team saw "done" in TED, then not on the page.
//
// The rule: a page whose LAST commit is not one of our generated-pages pushes was
// changed afterwards (the Content Agent, an edit run, or a person). Leave it alone
// unless the caller explicitly asks to overwrite revised pages.

/** Subject line every generated-pages push commits with (server.js /api/push-wordpress). */
const GENERATED_RE = /^GitOps: .+ generated pages\b/;

function isGeneratedPush(subject) {
  return GENERATED_RE.test(String(subject || "").trim());
}

/**
 * @param {object} o
 * @param {string[]} o.slugs           pages this push would rewrite
 * @param {(rel: string) => Promise<string|null>} o.lastSubject
 *        subject of the last commit touching that repo path on the deploy branch;
 *        null when the path has no history (a new page)
 * @param {(rel: string) => Promise<boolean>} [o.sameAsGenerated]
 *        true when the file on the deploy branch still holds what our last generated-pages push wrote
 * @returns {Promise<{revised: {slug: string, lastCommit: string}[], unknown: string[]}>}
 *        unknown = pages whose history could not be read (treated as revised: refuse to guess)
 */
async function findRevisedPages({ slugs, lastSubject, sameAsGenerated = null }) {
  const revised = [];
  const unknown = [];
  for (const slug of slugs || []) {
    const rel = `resources/pages/${slug}/elementor.json`;
    let subject;
    try {
      subject = await lastSubject(rel);
    } catch (e) {
      unknown.push(slug);
      revised.push({ slug, lastCommit: `history unavailable (${String(e.message || e).slice(0, 80)})` });
      continue;
    }
    if (subject == null) continue;              // new page: nothing to protect
    if (isGeneratedPush(subject)) continue;     // still exactly what we generated last time
    // A later commit that left the page as we generated it is not a revision: the control plugin's
    // "one-time import" re-saves every page (only escapes change), and a revert puts our page back.
    // Contour, 13 Nov 2026: that import made all five pages "revised" and the ship replaced none.
    if (sameAsGenerated) {
      let same = false;
      try { same = await sameAsGenerated(rel); } catch (e) { same = false; }   // cannot tell: protect it
      if (same) continue;
    }
    revised.push({ slug, lastCommit: String(subject).split("\n")[0].slice(0, 140) });
  }
  return { revised, unknown };
}

/**
 * GitHub REST lookup for findRevisedPages: last commit on `branch` touching `rel`.
 * @param {{repo: string, branch: string, token: string, fetchImpl?: Function}} o
 */
function githubLastSubject({ repo, branch, token, fetchImpl = fetch }) {
  return async (rel) => {
    const url = `https://api.github.com/repos/${repo}/commits?path=${encodeURIComponent(rel)}&sha=${encodeURIComponent(branch)}&per_page=1`;
    const r = await fetchImpl(url, {
      headers: { Accept: "application/vnd.github+json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    if (!r.ok) throw new Error(`GitHub ${r.status} reading history of ${rel}`);
    const list = await r.json();
    return Array.isArray(list) && list.length ? String((list[0].commit || {}).message || "") : null;
  };
}

/** JSON text in one canonical form (keys sorted, escapes resolved), so a re-save compares equal; null if not JSON. */
function canonicalJson(text) {
  const sort = (v) => Array.isArray(v) ? v.map(sort)
    : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v;
  try { return JSON.stringify(sort(JSON.parse(String(text)))); } catch (e) { return null; }
}

/**
 * GitHub REST lookup for findRevisedPages' sameAsGenerated: the file at the branch tip against the file as
 * our last generated-pages push left it (found in the path's last 30 commits). No such push, or a file
 * that is not JSON, is "not the same".
 * @param {{repo: string, branch: string, token: string, fetchImpl?: Function}} o
 */
function githubSameAsGenerated({ repo, branch, token, fetchImpl = fetch }) {
  const auth = token ? { Authorization: `Bearer ${token}` } : {};
  const fileAt = async (rel, ref) => {
    const r = await fetchImpl(`https://api.github.com/repos/${repo}/contents/${rel.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(ref)}`,
      { headers: { Accept: "application/vnd.github.raw+json", ...auth } });
    if (!r.ok) throw new Error(`GitHub ${r.status} reading ${rel}@${ref}`);
    return r.text();
  };
  return async (rel) => {
    const r = await fetchImpl(`https://api.github.com/repos/${repo}/commits?path=${encodeURIComponent(rel)}&sha=${encodeURIComponent(branch)}&per_page=30`,
      { headers: { Accept: "application/vnd.github+json", ...auth } });
    if (!r.ok) throw new Error(`GitHub ${r.status} reading history of ${rel}`);
    const list = await r.json();
    const ours = (Array.isArray(list) ? list : []).find((c) => isGeneratedPush((c.commit || {}).message));
    if (!ours) return false;
    const [now, then] = [canonicalJson(await fileAt(rel, branch)), canonicalJson(await fileAt(rel, ours.sha))];
    return now != null && now === then;
  };
}

// A page the content team approved in TED is locked the same way.
//
// NUVO (tedtest.gogroth.com), Oct 9 2026: the team approved home, services, about
// and contact in TED; the next rebuild pushed all four over the approved copy, a
// Content Agent edit changed /about/, and every approval reset. A wholly approved
// page is kept as it is in the repo unless the caller explicitly asks to overwrite
// approved pages (body.overwriteApproved). A partly approved page is still pushed:
// the build agent is handed its approved sections to keep word for word.

/** The registry calls the home page "home"; a push or a URL may say "index" or "/". */
function pageKey(s) {
  const x = String(s || "").replace(/^https?:\/\/[^/]+/i, "").split(/[?#]/)[0].toLowerCase().replace(/^\/+|\/+$/g, "");
  return x === "" || x === "index" ? "home" : x;
}

/**
 * @param {object} o
 * @param {string[]} o.slugs     pages this push would rewrite
 * @param {{slug: string, whole: boolean}[]} o.locked  registry.lockedSlugs(clientKey, slugs)
 * @param {boolean} [o.overwrite]  body.overwriteApproved
 * @returns {{slug: string, lastCommit: string}[]} pages to keep, same shape as findRevisedPages' revised
 */
function approvedToKeep({ slugs, locked, overwrite }) {
  if (overwrite) return [];
  const whole = new Set((locked || []).filter((l) => l && l.whole).map((l) => pageKey(l.slug)));
  return (slugs || []).filter((s) => whole.has(pageKey(s))).map((slug) => ({ slug, lastCommit: "approved in TED" }));
}

module.exports = { isGeneratedPush, findRevisedPages, githubLastSubject, githubSameAsGenerated, canonicalJson, approvedToKeep, pageKey };
