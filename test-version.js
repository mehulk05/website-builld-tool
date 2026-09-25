// Does /version report the build that is actually running?
//
// Features "vanished" from the live tool twice when another branch was deployed
// over main, and the only way to tell was guessing from which pages 404'd.
// /version reports the commit and branch: from the pipeline's build args when
// present, else from .git (a real directory in the image, a pointer file in a
// worktree). No network.

process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";
delete process.env.GIT_COMMIT; delete process.env.GIT_BRANCH; delete process.env.BUILD_NUMBER; delete process.env.BUILT_AT;

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const S = require("./server.js");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};
const SHA = "6c2bae6d03858a8f1f7ff4e699692c295e746119";
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "ver-"));

console.log("\nwhich build is running");

t("a normal clone: branch and commit from .git", () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, ".git", "refs", "heads"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".git", "HEAD"), "ref: refs/heads/main\n");
  fs.writeFileSync(path.join(dir, ".git", "refs", "heads", "main"), SHA + "\n");
  const b = S.readBuildInfo(dir);
  assert.strictEqual(b.commit, SHA);
  assert.strictEqual(b.branch, "main");
  assert.strictEqual(b.source, "git");
});
t("a detached checkout (how a pipeline clones): the commit is HEAD itself", () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".git", "HEAD"), SHA + "\n");
  assert.strictEqual(S.readBuildInfo(dir).commit, SHA);
});
t("a ref only in packed-refs is still found", () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".git", "HEAD"), "ref: refs/heads/main\n");
  fs.writeFileSync(path.join(dir, ".git", "packed-refs"), `# pack-refs with: peeled fully-peeled sorted\n${SHA} refs/heads/main\n`);
  assert.strictEqual(S.readBuildInfo(dir).commit, SHA);
});
t("a worktree: .git is a pointer file, refs live in the common dir", () => {
  const dir = tmp(), common = tmp();
  const wt = path.join(common, "worktrees", "x");
  fs.mkdirSync(path.join(common, "refs", "heads", "feat"), { recursive: true });
  fs.mkdirSync(wt, { recursive: true });
  fs.writeFileSync(path.join(dir, ".git"), `gitdir: ${wt}\n`);
  fs.writeFileSync(path.join(wt, "HEAD"), "ref: refs/heads/feat/version\n");
  fs.writeFileSync(path.join(wt, "commondir"), "../..\n");
  fs.writeFileSync(path.join(common, "refs", "heads", "feat", "version"), SHA + "\n");
  const b = S.readBuildInfo(dir);
  assert.strictEqual(b.commit, SHA);
  assert.strictEqual(b.branch, "feat/version");
});
t("the pipeline's build args win over .git", () => {
  process.env.GIT_COMMIT = "abc123"; process.env.GIT_BRANCH = "main"; process.env.BUILD_NUMBER = "57";
  try {
    const b = S.readBuildInfo(tmp());
    assert.deepStrictEqual([b.commit, b.branch, b.build, b.source], ["abc123", "main", "57", "build"]);
  } finally { delete process.env.GIT_COMMIT; delete process.env.GIT_BRANCH; delete process.env.BUILD_NUMBER; }
});
t("no .git and no build args: says unknown, does not throw", () => {
  const b = S.readBuildInfo(tmp());
  assert.strictEqual(b.commit, "");
  assert.strictEqual(b.source, "unknown");
});
t("the pipeline passes the build args, and the image keeps them", () => {
  const yml = fs.readFileSync(path.join(__dirname, "bitbucket-pipelines.yml"), "utf8");
  for (const a of ["GIT_COMMIT=\"$BITBUCKET_COMMIT\"", "GIT_BRANCH=\"$BITBUCKET_BRANCH\"", "BUILD_NUMBER=\"$BITBUCKET_BUILD_NUMBER\""]) assert.ok(yml.includes("--build-arg " + a), a);
  const df = fs.readFileSync(path.join(__dirname, "Dockerfile"), "utf8");
  assert.match(df, /ENV GIT_COMMIT=\$GIT_COMMIT GIT_BRANCH=\$GIT_BRANCH BUILD_NUMBER=\$BUILD_NUMBER/);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
