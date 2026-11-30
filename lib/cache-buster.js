"use strict";
// The g99nocache query parameter that makes a beta-site read skip page caches, added and taken off by URL parsing.
// A regex written into server.js lost its backslash ("=d+" for "=\d+") and stripped nothing (PR #336 review, Dec 2026).

const PARAM = "g99nocache";

/** `url` with a fresh cache-buster (any earlier one replaced). */
function withCacheBuster(url, now = Date.now()) {
  const u = new URL(url);
  u.searchParams.set(PARAM, String(now));
  return u.toString();
}

/** `url` without the cache-buster; other query parameters and the path are kept. A value that is not a URL is returned as is. */
function withoutCacheBuster(url) {
  try {
    const u = new URL(url);
    u.searchParams.delete(PARAM);
    return u.toString();
  } catch {
    return String(url || "");
  }
}

module.exports = { withCacheBuster, withoutCacheBuster, PARAM };
