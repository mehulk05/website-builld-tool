"use strict";

// Text from a request, an AI plan or a client's answers must reach git and gh as data, never as shell
// syntax (CWE-78). Each payload below would run a command or write a marker file if it were
// interpolated into a shell string.

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const S = require("./server.js");

const hostile = [
  `Acme "Spa"; node -e "require('fs').writeFileSync(process.env.MARK,'x')"; echo "`,
  "Client's $(node -e \"require('fs').writeFileSync(process.env.MARK,'x')\") `node -e 1`",
  "line one\nline two && echo pwned",
];

(async () => {
  let pass = 0, fail = 0;
  const t = async (name, fn) => {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
  };

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "g99-argv-"));
  const marker = path.join(dir, "marker.txt");
  process.env.MARK = marker;
  try {
    await t("an argument list reaches the program as one literal argument", async () => {
      for (const value of hostile) {
        const r = await S.sh([process.execPath, "-e", "process.stdout.write(process.argv[1])", value]);
        assert.strictEqual(r.code, 0, r.stderr);
        assert.strictEqual(r.stdout, value);
      }
      assert.strictEqual(fs.existsSync(marker), false, "a payload ran as shell syntax");
    });

    await t("a commit message with shell syntax is stored verbatim and runs nothing", async () => {
      const repo = path.join(dir, "repo");
      fs.mkdirSync(repo);
      execFileSync("git", ["init", "-q", repo]);
      fs.writeFileSync(path.join(repo, "page.txt"), "updated\n");
      await S.sh(["git", "add", "-A", "--", "page.txt"], repo);
      for (const value of hostile) {
        const r = await S.sh(["git", "-c", "user.email=tools@growth99.com", "-c", "user.name=Growth99 Bot", "commit", "-m", `Edit ${value}`], repo);
        assert.strictEqual(r.code, 0, r.stderr);
        assert.strictEqual(execFileSync("git", ["log", "-1", "--format=%B"], { cwd: repo, encoding: "utf8" }).trim(), `Edit ${value}`);
        fs.writeFileSync(path.join(repo, "page.txt"), `${Math.random()}\n`);
        await S.sh(["git", "add", "-A", "--", "page.txt"], repo);
      }
      assert.strictEqual(fs.existsSync(marker), false, "a commit message ran as shell syntax");
    });

    await t("a PR body with shell syntax reaches the program byte for byte, as one argument", async () => {
      const body = hostile.join(String.fromCharCode(10) + String.fromCharCode(10)) + String.fromCharCode(10);
      const r = await S.sh([process.execPath, "-e", "process.stdout.write(process.argv[1])", body]);
      assert.strictEqual(r.code, 0, r.stderr);
      assert.strictEqual(r.stdout, body);
      assert.strictEqual(fs.existsSync(marker), false, "a body ran as shell syntax");
    });

    await t("no call site builds a shell string from a template with values in it", async () => {
      // A fixed string command is fine; `${...}` inside one is how the injection came in.
      const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
      const hits = src.match(/\b(?:sh|run|runG|runRetry|retry)\(\s*`[^`]*\$\{[^`]*`/g) || [];
      assert.deepStrictEqual(hits, []);
    });

    await t("a string command still runs through the shell", async () => {
      const r = await S.sh(`${JSON.stringify(process.execPath)} -e "process.stdout.write('ok')"`, dir);
      assert.strictEqual(r.stdout, "ok");
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
