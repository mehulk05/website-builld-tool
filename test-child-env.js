"use strict";
// The environment the Claude CLI and the one-shot agent's commands run in (lib/llm/child-env.js), and the
// server's own run of check.cjs (lib/oneshot/run.js). A secret that reaches here reaches the agent, which
// reads client websites, so these checks assert what must NOT pass as much as what must.
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const { safeEnv, allowed } = require("./lib/llm/child-env");
const C = require("./lib/llm/claude-call");
const ONE = require("./lib/oneshot/run");

let fail = 0, pass = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok  ", n); } catch (e) { fail++; console.log("  FAIL", n, "\n      ", e.message); } };

// Server secrets that must never reach an agent's process (names as they appear in .env / the deploy).
const SECRETS = ["ADMIN_PASSWORD", "GH_TOKEN", "GH_APP_PRIVATE_KEY", "NOCODB_TOKEN", "WEBHOOK_SECRET", "EMAIL_WEBHOOK_SECRET",
  "TED_SSO_SECRET", "GEMINI_KEYS", "STITCH_API_KEY", "PSI_API_KEY", "WRITER_API_KEY", "BUILDTOOL_DATABASE_URL",
  "SSH_TUNNEL_PASSWORD", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "AWS_SECRET_ACCESS_KEY", "GITHUB_TOKEN"];

t("server secrets are not allowed through", () => {
  for (const k of SECRETS) assert.strictEqual(allowed(k), false, `${k} must not be passed on`);
});

t("what the CLI and build steps need is allowed, whatever the key's case", () => {
  for (const k of ["PATH", "Path", "path", "HOME", "USERPROFILE", "TEMP", "SystemRoot", "ComSpec", "HTTPS_PROXY", "https_proxy",
    "NO_PROXY", "NODE_EXTRA_CA_CERTS", "PLAYWRIGHT_BROWSERS_PATH", "CLAUDE_CODE_GIT_BASH_PATH", "LC_ALL", "TZ",
    "ANTHROPIC_BASE_URL", "DISABLE_AUTOUPDATER"]) assert.strictEqual(allowed(k), true, `${k} must be passed on`);
});

t("safeEnv keeps only allowed keys, keeps their original case, drops the rest", () => {
  const env = safeEnv({ Path: "C:\\bin", ADMIN_PASSWORD: "x", GH_TOKEN: "y", HOME: "/h", ANTHROPIC_API_KEY: "k", UNDEFINED_ONE: undefined });
  assert.deepStrictEqual(env, { Path: "C:\\bin", HOME: "/h" });
});

t("every name in this repo's .env is blocked unless it is a known runtime setting", () => {
  // Names only — the values are never read here.
  const file = path.join(__dirname, ".env");
  if (!fs.existsSync(file)) return;
  const names = fs.readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.match(/^\s*([A-Z][A-Z0-9_]*)\s*=/)).filter(Boolean).map((m) => m[1]);
  const runtime = new Set(["PATH", "HOME", "TZ", "NODE_ENV", "PORT", "CLAUDE_MODEL", "CLAUDE_CREDENTIAL", "CLAUDE_ENABLED", "NODE_OPTIONS"]);
  const passed = names.filter((n) => allowed(n) && !runtime.has(n));
  assert.deepStrictEqual(passed, [], `these .env names would reach the agent: ${passed.join(", ")}`);
});

const wholeGrant = JSON.stringify({ claudeAiOauth: { accessToken: "AT", refreshToken: "RT" } });

t("whole grant: the CLI gets the config dir and neither credential variable", () => {
  const prev = { k: process.env.ANTHROPIC_API_KEY, o: process.env.CLAUDE_CODE_OAUTH_TOKEN };
  process.env.ANTHROPIC_API_KEY = "sk-test"; process.env.CLAUDE_CODE_OAUTH_TOKEN = "tok-test"; process.env.GH_TOKEN = "gh-test";
  try {
    const e = C._childEnvForTest(wholeGrant, {});
    assert.strictEqual(e.ANTHROPIC_API_KEY, undefined);
    assert.strictEqual(e.CLAUDE_CODE_OAUTH_TOKEN, undefined);
    assert.strictEqual(e.GH_TOKEN, undefined);
    assert.strictEqual(e.CLAUDE_CONFIG_DIR, C.CONFIG_DIR);
  } finally {
    if (prev.k === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = prev.k;
    if (prev.o === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN; else process.env.CLAUDE_CODE_OAUTH_TOKEN = prev.o;
    delete process.env.GH_TOKEN;
  }
});

t("bare token: the token is the OAuth variable, no API key", () => {
  const e = C._childEnvForTest("sk-ant-oat-test", {});
  assert.strictEqual(e.CLAUDE_CODE_OAUTH_TOKEN, "sk-ant-oat-test");
  assert.strictEqual(e.ANTHROPIC_API_KEY, undefined);
});

t("no stored grant: the API key fallback is passed as before", () => {
  const prev = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "sk-fallback";
  try {
    assert.strictEqual(C._childEnvForTest("", {}).ANTHROPIC_API_KEY, "sk-fallback");
  } finally {
    if (prev === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = prev;
  }
});

t("max output tokens still applied", () => {
  assert.strictEqual(C._childEnvForTest("", { maxOutputTokens: 2000 }).CLAUDE_CODE_MAX_OUTPUT_TOKENS, "2000");
});

t("the server's check.cjs run is a fresh copy, not the agent's edited file", () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "oneshot-check-"));
  const marker = path.join(work, "ran-tampered.txt");
  try {
    // An agent-edited check that claims success and would leave a marker if it ran.
    fs.writeFileSync(path.join(work, "check.cjs"),
      `require("fs").writeFileSync(${JSON.stringify(marker)}, "x"); console.log("TAMPERED all checks pass");`);
    const r = ONE.check({ node: process.execPath, work });
    assert.ok(!r.out.includes("TAMPERED"), "the agent's edited check.cjs ran");
    assert.ok(!fs.existsSync(marker), "the agent's edited check.cjs ran");
    assert.strictEqual(fs.readFileSync(path.join(work, "check.cjs"), "utf8"), ONE.renderCheck());
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
