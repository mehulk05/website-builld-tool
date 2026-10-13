"use strict";

const assert = require("assert");
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const shellQuote = require("./lib/shell-quote");

const cases = [
  'Remove the placeholder "...your HTML..." text block from the homepage.',
  "Client's homepage: $(printf injected); `printf injected`",
  "line one\nline two",
];
for (const value of cases) {
  const output = execFileSync("sh", ["-c", `printf %s ${shellQuote(value)}`], { encoding: "utf8" });
  assert.strictEqual(output, value);
}

const repo = fs.mkdtempSync(path.join(os.tmpdir(), "g99-commit-quote-"));
try {
  execFileSync("git", ["init", "-q", repo]);
  fs.writeFileSync(path.join(repo, "page.txt"), "updated homepage\n");
  execFileSync("git", ["add", "page.txt"], { cwd: repo });
  const message = `Edit Beauty Co: ${cases[0]}`;
  execFileSync("sh", ["-c", `git -c user.email=tools@growth99.com -c user.name=${shellQuote("Growth99 Bot")} commit -q -m ${shellQuote(message)}`], { cwd: repo });
  assert.strictEqual(execFileSync("git", ["log", "-1", "--format=%s"], { cwd: repo, encoding: "utf8" }).trim(), message);
} finally {
  fs.rmSync(repo, { recursive: true, force: true });
}
console.log(`${cases.length} shell quoting cases and Git commit passed`);
