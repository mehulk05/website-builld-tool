// Whether a beta-site build may start from the client's existing website — checked BEFORE anything
// is generated, so a build with nothing real to build from pauses and TED shows it on the Beta site
// task instead of quietly producing a site from a stand-in.
//
// Why: Sweetgrass (2026-10-01) had a site with broken HTTPS. The build failed at page generation
// and TED never heard of it. PR #67 then made such a build carry on with a default layout reference
// (lib/sitegen/live-site.js), which no longer fails but still tells nobody. Now it pauses with a
// reason, and a person gives a reference site on the TED task; the resumed build uses that site for
// layout and palette, with the copy from the onboarding answers, for that build only.
//
// Pure apart from the fetch and DNS lookup it is handed (both injectable), so it is testable offline.

const dns = require("dns");
const net = require("net");

const LIVE_SITE_REASONS = ["existing_site_missing", "existing_site_unreadable"];
/** How long reading a site may take before it counts as unreadable (a stalled host otherwise waits minutes). */
const READ_TIMEOUT_MS = 90000;

function isLiveSiteReason(reason) {
  return LIVE_SITE_REASONS.includes(reason);
}

/** "sweetgrassandsoul.ca" → "https://sweetgrassandsoul.ca"; "" stays "". */
function siteUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  return /^https?:\/\//i.test(s) ? s : `https://${s}`;
}

/** Visible words in an HTML page: scripts, styles and tags removed. */
function visibleWords(html) {
  const text = String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&[a-z]+;|&#\d+;/gi, "");
  return text.split(/\s+/).filter((w) => /[a-z]/i.test(w)).length;
}

/**
 * @param {string} existingWebsite  the client's existing site from the onboarding payload
 * @param {{fetchHtml: (url: string) => Promise<{html: string}>, minWords?: number}} deps
 *        fetchHtml is lib/designgen fetchReferenceHtml in the server: plain fetch, Browserless,
 *        then a local browser — the same reader page generation uses, so "readable here" means
 *        "readable there".
 * @returns {Promise<{ok: true, url: string} | {ok: false, reason: string, siteTried: string, error: string}>}
 */
async function checkLiveSite(existingWebsite, { fetchHtml, minWords = 5, timeoutMs = READ_TIMEOUT_MS } = {}) {
  const url = siteUrl(existingWebsite);
  if (!url) return { ok: false, reason: "existing_site_missing", siteTried: "", error: "no existing website was given" };
  let html = "", via = "";
  try {
    const r = await withTimeout(fetchHtml(url), timeoutMs, `it did not answer within ${Math.round(timeoutMs / 1000)}s`);
    html = r && typeof r === "object" ? r.html : r;
    via = r && typeof r === "object" ? String(r.via || "") : "";
  } catch (e) {
    return { ok: false, reason: "existing_site_unreadable", siteTried: url, error: oneLine(e && e.message ? e.message : e) };
  }
  // Only a RENDERED page is judged by its text. A plain fetch returns raw HTML, and a site built
  // in JavaScript has next to no text in it while reading fine in a browser — pausing those would
  // block real clients. Page generation's own check (lib/sitegen/live-site.js) still covers them.
  if (via === "fetch") return { ok: true, url };
  const words = visibleWords(html);
  if (words < minWords) {
    return { ok: false, reason: "existing_site_unreadable", siteTried: url,
      error: words ? `it has almost no text (${words} words)` : "it has no text at all" };
  }
  return { ok: true, url };
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

/** Loopback, private, link-local, CGNAT, benchmark and unspecified addresses — never fetched for a reference. */
function isPrivateAddress(ip) {
  const a = String(ip || "").toLowerCase();
  if (net.isIPv4(a)) {
    const [p, q] = a.split(".").map(Number);
    return p === 0 || p === 10 || p === 127 || (p === 169 && q === 254) || (p === 172 && q >= 16 && q <= 31)
      || (p === 192 && q === 168) || (p === 100 && q >= 64 && q <= 127) || (p === 198 && (q === 18 || q === 19)) || p >= 224;
  }
  if (net.isIPv6(a)) {
    if (a === "::" || a === "::1") return true;
    const mapped = a.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^f[cd]/.test(a) || /^fe[89ab]/.test(a);
  }
  return true;
}

/**
 * Whether a reference site a person typed in TED may be fetched and built from: an http(s) URL with no
 * credentials, whose host resolves only to public addresses, and that actually reads. TED checks the
 * obvious cases; this is the check that resolves the name, since the build tool is what fetches it.
 *
 * @returns {Promise<{ok: true, url: string} | {ok: false, error: string}>}
 */
async function checkReference(raw, { fetchHtml, lookup = dns.promises.lookup, timeoutMs = 45000 } = {}) {
  const url = siteUrl(raw);
  let u;
  try { u = new URL(url); } catch (e) { return { ok: false, error: "it is not a valid URL" }; }
  if (!/^https?:$/.test(u.protocol)) return { ok: false, error: "only http(s) sites can be used" };
  if (u.username || u.password) return { ok: false, error: "the URL must not contain a user name or password" };
  const host = u.hostname.replace(/\.$/, "").replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return { ok: false, error: "that is not a public website" };
  }
  let addrs;
  try { addrs = net.isIP(host) ? [{ address: host }] : await lookup(host, { all: true }); }
  catch (e) { return { ok: false, error: `${host} does not resolve` }; }
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) return { ok: false, error: "that is not a public website" };
  const read = await checkLiveSite(url, { fetchHtml, timeoutMs });
  return read.ok ? { ok: true, url } : { ok: false, error: `it could not be read (${read.error})` };
}

/** The first line of an error, capped — TED shows it on the task. */
function oneLine(v) {
  return String(v || "unknown error").split("\n")[0].replace(/\s+/g, " ").trim().slice(0, 400);
}

/** The words the pause message uses. */
function liveSiteText(reason, siteTried) {
  return reason === "existing_site_missing"
    ? "no existing website was given"
    : `the existing website${siteTried ? " " + siteTried : ""} could not be read`;
}

module.exports = { LIVE_SITE_REASONS, READ_TIMEOUT_MS, isLiveSiteReason, siteUrl, visibleWords, checkLiveSite,
  checkReference, isPrivateAddress, liveSiteText };
