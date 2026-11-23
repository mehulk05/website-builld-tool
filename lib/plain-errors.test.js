"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { mergeError, tedConfirmError } = require("./plain-errors");
const { applyCard } = require("./gitops/page-links");

test("a merge GitHub refused because the base moved says what happened and what to do", () => {
  const m = mergeError("GraphQL: Base branch was modified. Review and try the merge again. (mergePullRequest)\n");
  assert.match(m, /another change reached the site's branch at the same moment/);
  assert.match(m, /start it again/);
  assert.doesNotMatch(m, /GraphQL/);
});

test("any other merge failure keeps GitHub's words", () => {
  assert.strictEqual(mergeError("GraphQL: Pull Request has merge conflicts (mergePullRequest)\n"),
    "merge failed: GraphQL: Pull Request has merge conflicts (mergePullRequest)");
});

test("TED refusing the build tool's token is not the person's session", () => {
  const raw = 'HTTP 401: {"error":"unauthenticated","message":"Your session has expired. Sign in again."}';
  const m = tedConfirmError(raw);
  assert.match(m, /build tool could not sign in to TED/);
  assert.match(m, /nothing was synced/);
  assert.doesNotMatch(m, /Sign in again/);
  assert.match(tedConfirmError("HTTP 403: forbidden"), /could not sign in to TED/);
  assert.match(tedConfirmError("got the TED web app, not the API (route missing or not permitted)"), /could not sign in to TED/);
});

test("other TED read-back failures keep their reason", () => {
  assert.strictEqual(tedConfirmError("HTTP 500: boom"), "could not confirm the sync with TED: HTTP 500: boom");
  assert.strictEqual(tedConfirmError("fetch failed"), "could not confirm the sync with TED: fetch failed");
});

test("a card answer that names no card says so instead of a blank name", () => {
  const doc = { elements: [{ id: "a1", elType: "container", elements: [] }] };
  assert.throws(() => applyCard(doc, "botox", { cloneOf: "" }), /Claude did not say which card to copy/);
  assert.throws(() => applyCard(doc, "botox", {}), /Claude did not say which card to copy/);
  assert.throws(() => applyCard(doc, "botox", { cloneOf: "zz9" }), /the card Claude picked to copy \(zz9\) is not on the page/);
});
