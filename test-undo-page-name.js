// A Content Agent undo link names the page that changed (QA audit 2026-10-21: the token's path
// defaulted to "/", so the confirmation always said "the home page"). The token functions and the
// Content Agent's undoUrl are read from server.js itself.
"use strict";
const assert = require("assert");
const crypto = require("crypto");
const src = require("fs").readFileSync(__dirname + "/server.js", "utf8");
const fn = (name) => {
  const i = src.indexOf(`function ${name}(`);
  let d = 0;
  for (let k = src.indexOf(") {", i) + 2; k < src.length; k++) {
    if (src[k] === "{") d++;
    else if (src[k] === "}" && --d === 0) return src.slice(i, k + 1);
  }
  throw new Error("not found " + name);
};
const { mintUndoToken, verifyUndoToken } = new Function("crypto", [
  'const REVIEW_SECRET = "test-secret";',
  'const reviewSign = (body) => crypto.createHmac("sha256", REVIEW_SECRET).update(body).digest("base64url");',
  fn("mintUndoToken"), fn("verifyUndoToken"), "return { mintUndoToken, verifyUndoToken };"].join("\n"))(crypto);

// The Content Agent's undoUrl, exactly as server.js has it.
const at = src.indexOf("    undoUrl: (job) => {");
const end = src.indexOf("\n    },\n", at);
const undoUrl = new Function("mintUndoToken", "G99_TOOL_PUBLIC_URL", "return ({" + src.slice(at, end + 7) + "}).undoUrl;")(mintUndoToken, "https://tool.example");

const job = { draftId: "edit-cagent-65-1", prUrl: "https://github.com/G99agency/elevatefunctionalmed.com/pull/42",
  payload: { githubRepo: "G99agency/elevatefunctionalmed.com", contentAgent: { taskId: 65230, plan: {
    summary: "6 location fixes on /aesthetics", changes: [{ page: "/aesthetics", before: "Zionsville, Indiana", after: "Carmel, Indiana" }] } } } };
const url = undoUrl(job);
const d = verifyUndoToken(new URL(url).searchParams.get("t"));
assert.strictEqual(d.path, "/aesthetics", "the undo page names /aesthetics, not the home page");
assert.strictEqual(d.summary, "6 location fixes on /aesthetics");
const page = d.path && d.path !== "/" ? d.path : "the home page";   // the /undo page's own wording rule
assert.strictEqual(page, "/aesthetics");
console.log("ok test-undo-page-name (3 checks)");
