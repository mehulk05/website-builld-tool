"use strict";

// H-01 (scan 2026-10-13, CWE-78): a PR link, and the repo, branch and file path taken from it or from GitHub,
// must be plain names before any gh call or GitHub API path is built from them. A link that does not parse is
// refused, and never falls back to another repository (the old fallback sent the PR number to WP_REPO).

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const PR = require("./lib/pr-url");

(async () => {
  let pass = 0, fail = 0;
  const t = (name, fn) => {
    try { fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
  };

  t("a github.com PR link gives owner, repo and number", () => {
    assert.deepStrictEqual(PR.parsePrUrl("https://github.com/G99agency/btyco.com/pull/12"),
      { owner: "G99agency", name: "btyco.com", repo: "G99agency/btyco.com", number: 12 });
  });

  t("trailing path (/files, /checks) and a query string are accepted", () => {
    assert.strictEqual(PR.parsePrUrl("https://github.com/a/b/pull/12/files").number, 12);
    assert.strictEqual(PR.parsePrUrl("https://github.com/a/b/pull/12/checks?x=1").repo, "a/b");
  });

  t("a link with no scheme is read as https (stored links from older records)", () => {
    assert.strictEqual(PR.parsePrUrl("github.com/a/b/pull/7").number, 7);
    assert.strictEqual(PR.parsePrUrl("http://www.github.com/a/b/pull/3/").repo, "a/b");
  });

  const refused = [
    ["empty", ""],
    ["missing", undefined],
    ["not a PR path", "https://github.com/a/b/pulls/1"],
    ["no number", "https://github.com/a/b/pull/"],
    ["non-digit number", "https://github.com/a/b/pull/1x"],
    ["zero", "https://github.com/a/b/pull/0"],
    ["other host", "https://evil.com/github.com/a/b/pull/1"],
    ["host suffix", "https://github.com.evil.com/a/b/pull/1"],
    ["userinfo host trick", "https://github.com@evil.com/a/b/pull/1"],
    ["ftp scheme", "ftp://github.com/a/b/pull/1"],
    ["owner starts with a flag", "https://github.com/-x/y/pull/1"],
    ["dot-dot owner", "https://github.com/../b/pull/1"],
    ["dot-dot repo", "https://github.com/a/../pull/1"],
    ["shell metacharacters in repo", "https://github.com/a/b;rm/pull/1"],
    ["encoded slash smuggles a repo", "https://github.com/a%2Fb/c/pull/1"],
    ["space in name", "https://github.com/a/b c/pull/1"],
  ];
  for (const [label, url] of refused) {
    t(`refuses ${label}`, () => assert.strictEqual(PR.parsePrUrl(url), null));
  }

  t("branch names: normal git branches pass", () => {
    for (const b of ["main", "beta", "feature/x-1", "g99/beta-theme-acme-1730-ab12", "fix.v2_final"]) assert.ok(PR.validBranch(b), b);
  });

  t("branch names: flags, queries, traversal and empty segments refused", () => {
    for (const b of ["-x", "a..b", "a//b", "/a", "a/", "a/./b", "a/../b", "x.lock", "feat?ref=1", "a&b", "a#b", "a b", "a\nb", "a;b", "", "a".repeat(251)]) {
      assert.strictEqual(PR.validBranch(b), false, JSON.stringify(b));
    }
    assert.strictEqual(PR.validBranch(undefined), false);
  });

  t("repo file paths: normal paths pass", () => {
    for (const p of ["web/app/Http/Controller.php", "config/app.php", "a-b_c.d/e.php"]) assert.ok(PR.validRepoPath(p), p);
  });

  t("repo file paths: traversal, absolute, empty segments and query characters refused", () => {
    for (const p of ["../x.php", "web/../../etc/passwd", "a/./b", "/abs.php", "dir/", "a//b.php", "a?ref=1.php", "a&b.php", "a b.php", "", "a\b.php"]) {
      assert.strictEqual(PR.validRepoPath(p), false, JSON.stringify(p));
    }
  });

  // The handlers in server.js must go through the parser. Guard against the old unanchored regex and the
  // WP_REPO fallback coming back. (server.js cannot be required here; it starts a server.)
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  t("server.js no longer has repoFromPrUrl or a WP_REPO fallback for PR links", () => {
    assert.ok(!src.includes("repoFromPrUrl"), "repoFromPrUrl is back");
    assert.ok(!/match\(\/github\\.com[^\n]*pull[^\n]*WP_REPO/.test(src), "unanchored PR regex with WP_REPO fallback is back");
  });
  t("every PR endpoint reads its link through lib/pr-url.js", () => {
    const n = src.split("PR_URL.parsePrUrl(").length - 1;
    assert.ok(n >= 6, `expected >= 6 parsePrUrl calls, found ${n}`);
    assert.ok(src.includes('require("./lib/pr-url")'));
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
