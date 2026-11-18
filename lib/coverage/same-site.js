// "whiteorchidspa.info" and "www.whiteorchidspa.info" are one site. The scan's live URL is typed by a
// person (or copied from TED) with or without www, while the site's own links all use one of them;
// comparing origins exactly dropped every sitemap URL and post, and the scan saw 4 pages, no posts.

const bare = (host) => String(host || "").toLowerCase().replace(/^www\./, "");

/** True when url is on the same site as origin, ignoring http/https and a leading "www.". */
function sameSite(url, origin) {
  try { return bare(new URL(url).hostname) === bare(new URL(origin).hostname); } catch (e) { return false; }
}

module.exports = { sameSite };
