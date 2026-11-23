"use strict";
// Error text people see in TED and on the build tool's job screens. Raw tool output (GitHub GraphQL, TED's
// HTTP answers) is turned into what happened and what to do; anything not recognised is passed through.

/** A failed `gh pr merge`, after the retries the caller already made. */
function mergeError(raw) {
  const t = String(raw || "").trim();
  if (/base branch was modified/i.test(t)) {
    return "merge failed: another change reached the site's branch at the same moment, and retrying did not get in — start it again in a minute";
  }
  return "merge failed: " + t.slice(-300);
}

/**
 * The build tool could not read a sync back from TED. A 401/403 is the build tool's own TED token (TED_API_TOKEN),
 * not the person's TED login, even though TED's answer says "Your session has expired. Sign in again."
 */
function tedConfirmError(message) {
  const m = String(message || "");
  if (/^HTTP 40[13]\b|unauthenticated|session has expired|got the TED web app/i.test(m)) {
    return "The build tool could not sign in to TED (its TED token is expired or wrong), so nothing was synced — tell the dev team";
  }
  return "could not confirm the sync with TED: " + m;
}

module.exports = { mergeError, tedConfirmError };
