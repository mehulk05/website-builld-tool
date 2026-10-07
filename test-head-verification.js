"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const HEAD = require("./lib/gitops/head-verification");
const TED_INTAKE = require("./lib/ted/intake");

const token = "jYPZU6kJIvBy3m2CW93ZkaEDUD5OXs1Fo2o5IzJ83wE";
const tag = `<meta name="google-site-verification" content="${token}" />`;

assert.equal(HEAD.extractGoogleTag(`Add this to WPCode Header: ${tag}`), tag);
assert.equal(HEAD.extractGoogleTag(`&lt;meta name=&quot;google-site-verification&quot; content=&quot;${token}&quot; /&gt;`), tag);
assert.equal(HEAD.extractGoogleTag(TED_INTAKE.parseTedHtml(`<p>Put this in the Header field:</p><div>&lt;meta name=&quot;google-site-verification&quot; content=&quot;${token}&quot; /&gt;</div>`).text), tag);
assert.equal(HEAD.extractGoogleTag(`<script>alert(1)</script>`), null);
assert.equal(HEAD.extractGoogleTag(`<meta name="google-site-verification" content="bad\" onload=\"x" />`), null);
assert.equal(HEAD.extractGoogleTag(`${tag}${tag}`), null, "ambiguous duplicate tags are refused");
assert.equal(HEAD.isHeadVerificationItem({ title: "Add Google verification tag via WPCode Header" }), true);
assert.equal(HEAD.isHeadVerificationItem({ title: "Change the visible site header color" }), false);

// TED 86584: the understanding model asked "which page?" for a site-wide head tag.
// It must reach the deterministic handler even when the model did not mark it "do".
const questioned = [{
  n: 1, action: "question", kind: "other", owner: "engineer", pages: [],
  title: "Add Google site verification meta tag to <head>",
  quote: "Add the required Google Site Verification HTML meta tag to Elementor Custom Code on <head>.",
  question: "Which page should this change be made on?",
}];
const quotedRequest = `Add Google verification tag to Elementor custom code\n\nHere is the verification code\n\n"${tag}"`;
assert.equal(typeof HEAD.promoteTedItems, "function", "the TED routing guard is available");
assert.equal(HEAD.promoteTedItems(quotedRequest, questioned), 1);
assert.equal(questioned[0].action, "do");
assert.equal(questioned[0].question, "");
assert.equal(questioned[0].owner, "");
assert.equal(HEAD.promoteTedItems(quotedRequest, questioned), 0, "retry does not change an already actionable item");
const unrelated = [{ action: "question", title: "Change the header color", question: "Which page?" }];
assert.equal(HEAD.promoteTedItems(quotedRequest, unrelated), 0);
assert.equal(unrelated[0].action, "question");
const noTag = [{ action: "question", title: questioned[0].title, question: "Which page?" }];
assert.equal(HEAD.promoteTedItems("Add a Google verification tag", noTag), 0);
assert.equal(noTag[0].action, "question");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "g99-head-verification-"));
try {
  const first = HEAD.upsertGoogleSnippet(root, tag);
  assert.equal(first.changed, true);
  assert.equal(first.path, "resources/cpt/elementor_snippet/g99-google-site-verification/cpt.json");
  const file = path.join(root, ...first.path.split("/"));
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(saved.meta._elementor_code, tag);
  assert.equal(saved.meta._elementor_location, "elementor_head");
  assert.deepEqual(saved.meta._elementor_conditions, ["include/general"]);
  assert.equal(saved.status, "publish");
  assert.equal(HEAD.upsertGoogleSnippet(root, tag).changed, false, "retry is idempotent");
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), saved);
  const next = `<meta name="google-site-verification" content="${"B".repeat(43)}" />`;
  assert.equal(HEAD.upsertGoogleSnippet(root, next).changed, true);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).git_id, saved.git_id);

  const items = [
    { n: 1, title: "Add Google verification tag via WPCode Header", instruction: "Put it inside the document head" },
    { n: 2, title: "Change the homepage heading", instruction: "Change visible copy" },
  ];
  const routed = HEAD.applyTedItems(root, `Place ${tag} in WPCode Header`, items);
  assert.deepEqual([...routed.handled], [1]);
  assert.equal(routed.swaps.length, 1);
  assert.equal(routed.swaps[0].files[0].rel, first.path);
  assert.equal(items[0].headVerificationTag, tag);
  assert.equal(items[1].headVerificationTag, undefined);
  const fromQuestion = HEAD.applyTedItems(root, quotedRequest, questioned.filter((item) => item.action === "do"));
  assert.deepEqual([...fromQuestion.handled], [1]);
  assert.equal(questioned[0].result.status, "checked", "the already-written snippet is recognized after promotion");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

assert.equal(HEAD.verifyHeadTag(`<!doctype html><html><head>${tag}</head><body></body></html>`, tag).ok, true);
assert.equal(HEAD.verifyHeadTag(`<!doctype html><html><head></head><body>${tag}</body></html>`, tag).ok, false);
assert.equal(HEAD.verifyHeadTag(`<!doctype html><html><head>${tag}${tag}</head><body></body></html>`, tag).ok, false);

(async () => {
  const html = (headTag) => `<!doctype html><html><head>${headTag}</head><body></body></html>`;
  const response = (body, status = 200) => ({ ok: status === 200, status, text: async () => body });
  const good = await HEAD.verifyLiveGoogleTag("https://example.test/", tag, async () => response(html(tag)));
  assert.equal(good.status, "done");
  const missing = await HEAD.verifyLiveGoogleTag("https://example.test/", tag, async (url) =>
    response(html(url.endsWith("contact-us/") ? "" : tag)));
  assert.equal(missing.status, "not_done", "an inner page missing the site-wide tag must fail");
  const offline = await HEAD.verifyLiveGoogleTag("https://example.test/", tag, async () => { throw new Error("offline"); });
  assert.equal(offline.status, "unsure", "a network error cannot be reported as done");
  console.log("head verification tests passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
