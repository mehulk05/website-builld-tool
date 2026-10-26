// Can an undo link find the commit it is meant to reverse?
//
// Every undo link answered "Its pull request could not be read on GitHub":
// the route asked gh for a field named mergeCommitSha, which gh does not have
// ("Unknown JSON field"), so the lookup failed before anything was reverted.
// Found on Sage and Silence, edit-1790314124969 / PR #1.

process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";

const assert = require("assert");
const fs = require("fs");
const S = require("./server.js");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

console.log("\nreading a pull request for an undo");

// Exactly what `gh pr view 1 --repo G99agency/sageandsilence.com --json mergeCommit,state,title` printed.
const REAL = '{"mergeCommit":{"oid":"dc84407ebb483886b76b8e969203e20fcc4ca1e5"},"state":"MERGED","title":"Edit Sage and Silence: Remove the Blog link from the site\'s main navigation menu."}';

t("a merged pull request gives its merge commit, state and title", () => {
  const pr = S.prMergeInfo(REAL);
  assert.strictEqual(pr.mergeCommitSha, "dc84407ebb483886b76b8e969203e20fcc4ca1e5");
  assert.strictEqual(pr.state, "MERGED");
  assert.match(pr.title, /Remove the Blog link/);
});
t("an open pull request has no merge commit yet", () => {
  const pr = S.prMergeInfo('{"mergeCommit":null,"state":"OPEN","title":"x"}');
  assert.strictEqual(pr.mergeCommitSha, "");
  assert.strictEqual(pr.state, "OPEN");
});
t("gh's error text is not mistaken for an answer", () => {
  assert.strictEqual(S.prMergeInfo('Unknown JSON field: "mergeCommitSha"\nAvailable fields:\n  additions'), null);
  assert.strictEqual(S.prMergeInfo(""), null);
});
t("the undo route asks gh for the field gh has", () => {
  const src = fs.readFileSync(require.resolve("./server.js"), "utf8");
  const call = src.match(/"gh", "pr", "view", String\(d\.pr\), "--repo", d\.repo, "--json", "([a-zA-Z,]+)"/);
  assert.ok(call, "undo lookup not found");
  assert.ok(call[1].split(",").includes("mergeCommit"), `asks for ${call[1]}`);
  assert.ok(!call[1].split(",").includes("mergeCommitSha"), "mergeCommitSha is not a gh field");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
