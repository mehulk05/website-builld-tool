// Undo of a change that created a page: the revert alone removes the page's files,
// and g99-control never unpublishes a page whose files are gone - the page stayed
// live (prodteam /membership-plans/, 2026-10-12). The undo puts the files back with
// status "draft" instead, so the site takes the page off.
// Run: node test-undo-draft.js
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execSync, execFileSync } = require("child_process");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

// The function as server.js has it (server.js starts the app when required).
const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
const body = src.match(/async function undoDraftCreatedPages\([\s\S]*?\n}\r?\n/)[0];
const undoDraftCreatedPages = new Function("fs", "path", `return (${body});`)(fs, path);

const run = async (cmd, cwd) => {
  // The server passes an argument list for git (no shell); a string still goes through the shell.
  const opts = { cwd, stdio: ["ignore", "pipe", "pipe"] };
  try { return { code: 0, stdout: (Array.isArray(cmd) ? execFileSync(cmd[0], cmd.slice(1), opts) : execSync(cmd, opts)).toString() }; }
  catch (e) { return { code: e.status || 1, stdout: String(e.stdout || ""), stderr: String(e.stderr || "") }; }
};
const git = (cwd, cmd) => execSync(`git -c user.name=t -c user.email=t@t -c core.autocrlf=false ${cmd}`, { cwd, stdio: "pipe" }).toString().trim();
const put = (root, rel, obj) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(obj, null, 4) + "\n"); };

function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "g99-undo-"));
  git(root, "init -q -b beta");
  put(root, "resources/pages/home/resource.json", { title: "Home", status: "publish" });
  git(root, "add -A"); git(root, "commit -q -m base");
  // The change being undone: a new page, and an edit to Home.
  put(root, "resources/pages/membership-plans/resource.json", { title: "Membership Plans", status: "publish", slug: "membership-plans" });
  put(root, "resources/pages/membership-plans/elementor.json", { elements: [] });
  put(root, "resources/pages/home/resource.json", { title: "Home!", status: "publish" });
  git(root, "add -A"); git(root, "commit -q -m change");
  return { root, full: git(root, "rev-parse HEAD") };
}

t("undo: a page the change created comes back as a draft; other files are just reverted", async () => {
  const { root, full } = repo();
  git(root, `revert --no-commit ${full}`);
  assert.ok(!fs.existsSync(path.join(root, "resources/pages/membership-plans")), "the revert alone deletes the page's files");
  const drafted = await undoDraftCreatedPages(root, full, "resources", run);
  assert.deepStrictEqual(drafted, [{ dir: "resources/pages/membership-plans", title: "Membership Plans", path: "/membership-plans/" }]);
  const res = JSON.parse(fs.readFileSync(path.join(root, "resources/pages/membership-plans/resource.json"), "utf8"));
  assert.strictEqual(res.status, "draft");
  assert.ok(fs.existsSync(path.join(root, "resources/pages/membership-plans/elementor.json")));
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(root, "resources/pages/home/resource.json"), "utf8")).title, "Home", "Home's edit is undone");
  assert.ok(git(root, "diff --cached --name-only").includes("resources/pages/membership-plans/resource.json"), "staged for the undo commit");
});
t("undo: a change that created no page drafts nothing", async () => {
  const { root } = repo();
  put(root, "resources/pages/home/resource.json", { title: "Home?", status: "publish" });
  git(root, "add -A"); git(root, "commit -q -m edit");
  const full = git(root, "rev-parse HEAD");
  git(root, `revert --no-commit ${full}`);
  assert.deepStrictEqual(await undoDraftCreatedPages(root, full, "resources", run), []);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${String(e.message).slice(0, 600)}`); fail++; }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
