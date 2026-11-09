"use strict";
// GitHub pull-request links, and the names taken from them, checked before any gh call or GitHub API path
// is built from them (H-01, scan 2026-10-13: CWE-78 / A03:2021).
//
// A PR link only counts when it is an http(s) link to github.com whose path is /<owner>/<repo>/pull/<n>.
// The owner and repo must be plain name characters, so nothing from a request can carry a flag, a
// query string or an extra path segment into a command or an API URL. Anything else is null, and the
// caller refuses the request. There is no fallback repository: a link that does not parse must never
// send a PR number to some other repository.

const NAME = /^[A-Za-z0-9_.][A-Za-z0-9._-]{0,99}$/;
const BRANCH = /^[A-Za-z0-9._\/-]{1,250}$/;
const REPO_PATH = /^[A-Za-z0-9._\/-]{1,500}$/;

/** An owner or repository name: plain characters, not "." or "..", no leading "-". */
function validName(s) {
  return typeof s === "string" && NAME.test(s) && s !== "." && s !== "..";
}

/** A git branch name taken from GitHub or a request: plain characters, no "..", no empty or dotted segments. */
function validBranch(s) {
  if (typeof s !== "string" || !BRANCH.test(s)) return false;
  if (s.includes("..") || s.includes("//") || s.startsWith("/") || s.startsWith("-") || s.endsWith("/")) return false;
  return !s.split("/").some((seg) => seg === "" || seg === "." || seg.endsWith(".lock"));
}

/** A file path inside a repository (from a tree listing or a CI log): plain characters, no traversal. */
function validRepoPath(s) {
  if (typeof s !== "string" || !REPO_PATH.test(s)) return false;
  if (s.startsWith("/") || s.endsWith("/")) return false;
  return !s.split("/").some((seg) => seg === "" || seg === "." || seg === "..");
}

/**
 * A PR link -> { owner, name, repo: "owner/name", number }, or null when it is not a github.com PR link.
 * A link with no scheme ("github.com/o/r/pull/1") is read as https.
 */
function parsePrUrl(prUrl) {
  let s = String(prUrl || "").trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = "https://" + s;
  let u;
  try { u = new URL(s); } catch (e) { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password) return null;
  if (u.hostname !== "github.com" && u.hostname !== "www.github.com") return null;
  const m = u.pathname.match(/^\/([^/]+)\/([^/]+)\/pull\/(\d{1,9})(?:\/|$)/);
  if (!m) return null;
  const [owner, name] = [m[1], m[2]];
  if (!validName(owner) || !validName(name)) return null;
  const number = Number(m[3]);
  if (!(number > 0)) return null;
  return { owner, name, repo: `${owner}/${name}`, number };
}

module.exports = { parsePrUrl, validName, validBranch, validRepoPath };
