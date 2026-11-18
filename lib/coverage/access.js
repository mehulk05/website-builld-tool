// Was a live-site read refused? One answer for every place the build tool reads a client's own site
// (coverage scan, blog migration, the build's crawl), so a Cloudflare challenge is never taken for a
// real page or an empty sitemap. Cloudflare often answers a challenge with HTTP 200 or 403 and a
// "Just a moment..." page; the only reliable signs are its header and the page's own markers.

const CHALLENGE_MARKERS = [
  /<title>\s*just a moment/i,
  /<title>\s*attention required!?\s*\|\s*cloudflare/i,
  /cf_chl_|challenge-platform|cf-challenge|__cf_chl/i,
  /enable javascript and cookies to continue/i,
];

/** True when the body is a bot-check page, not the site's content. */
function isChallengeBody(body) {
  const head = String(body || "").slice(0, 20000);
  return CHALLENGE_MARKERS.some((re) => re.test(head));
}

/**
 * Classify one response. headers: a fetch Headers object, a plain object, or null.
 * Returns { blocked: boolean, reason: "challenge"|"forbidden"|"rate-limited"|"unavailable"|"" }.
 */
function classify(status, headers, body) {
  const h = (k) => (headers && typeof headers.get === "function" ? headers.get(k) : headers && (headers[k] || headers[k.toLowerCase()])) || "";
  if (/challenge/i.test(h("cf-mitigated"))) return { blocked: true, reason: "challenge" };
  if (isChallengeBody(body)) return { blocked: true, reason: "challenge" };
  if (status === 403) return { blocked: true, reason: "forbidden" };
  if (status === 429) return { blocked: true, reason: "rate-limited" };
  if (status === 503) return { blocked: true, reason: "unavailable" };
  return { blocked: false, reason: "" };
}

/** Pick the most telling reason from many refusals ("challenge" beats "forbidden" beats the rest). */
function worstReason(reasons) {
  const order = ["challenge", "forbidden", "rate-limited", "unavailable", "timeout", "error"];
  const set = new Set(reasons.filter(Boolean));
  return order.find((r) => set.has(r)) || [...set][0] || "";
}

/** Plain-English line for the UI, plus what the site owner can do about it. */
function explain(reason) {
  switch (reason) {
    case "challenge": return { title: "Live site blocked by Cloudflare", why: "The site answers our server with a Cloudflare \"verify you are human\" page, so its pages and blog posts can't be read.", fix: "Ask the site owner to add a Cloudflare WAF rule that skips the challenge for the build tool's server IP, or only for /wp-json/*, /wp-sitemap*.xml, /sitemap*.xml and /blog/*. Or upload the site's WordPress export (Tools → Export → Posts)." };
    case "forbidden": return { title: "Live site refused our server (HTTP 403)", why: "A firewall or security plugin on the site refuses requests from our server.", fix: "Ask the site owner to allow the build tool's server IP in their firewall / security plugin, or upload the site's WordPress export (Tools → Export → Posts)." };
    case "rate-limited": return { title: "Live site is rate-limiting us (HTTP 429)", why: "The site answered \"too many requests\".", fix: "Wait a few minutes and rescan." };
    case "timeout": return { title: "Live site did not answer in time", why: "Requests to the site timed out.", fix: "Check the site is up and rescan." };
    default: return { title: "Live site could not be read", why: "Some requests to the site failed.", fix: "Rescan; if it keeps failing, upload the site's WordPress export (Tools → Export → Posts)." };
  }
}

module.exports = { isChallengeBody, classify, worstReason, explain };
