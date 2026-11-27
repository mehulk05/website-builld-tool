"use strict";
// The environment for every process this app starts on an AI agent's behalf: the Claude CLI, and every
// command the agent runs through its Bash tool (node, curl). The one-shot agent reads HTML from client and
// reference websites, so anything it can see in its environment is reachable by text on those sites.
//
// An allow-list, not a copy of process.env. The server environment holds deploy and service secrets
// (ADMIN_PASSWORD, GH_TOKEN, NOCODB_TOKEN, the database URLs, webhook secrets, the Gemini and writer keys,
// the GitHub App key). None of them is needed to run the CLI or a build script.
//
// Matching is case-insensitive: Windows keeps the key as "Path" while the code asks for PATH.
// Adding a variable here is a deliberate decision — a CLI or build step that stops working after a change
// is most likely a variable missing from this list.

// Never passed on, even when allowed by a prefix below. Credentials are added per call by claude-call.js,
// and only in the branch that needs them.
const NEVER = new Set(["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"]);

const NAMES = new Set([
  // Locating programs and files (Windows and POSIX).
  "PATH", "PATHEXT", "HOME", "HOMEDRIVE", "HOMEPATH", "USERPROFILE", "USER", "USERNAME", "LOGNAME", "SHELL",
  "COMSPEC", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "TEMP", "TMP", "TMPDIR", "APPDATA", "LOCALAPPDATA",
  "PROGRAMDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "COMPUTERNAME", "OS",
  "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "PROCESSOR_IDENTIFIER", "PROCESSOR_LEVEL", "PROCESSOR_REVISION",
  // Locale and terminal.
  "LANG", "LANGUAGE", "TZ", "TERM",
  // Node and shared libraries that Chromium (Playwright) may need.
  "NODE_OPTIONS", "NODE_PATH", "NODE_ENV", "NODE_EXTRA_CA_CERTS", "NODE_TLS_REJECT_UNAUTHORIZED", "LD_LIBRARY_PATH",
  // Network: proxies and certificate bundles. The CLI reaches the Claude API through these where a network needs them.
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY",
  "SSL_CERT_FILE", "SSL_CERT_DIR", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE",
  // Where the CLI sends requests, when a deployment sets it (a gateway, not a credential).
  "ANTHROPIC_BASE_URL",
]);

// Families: Playwright browser paths, Claude Code's own settings (CLAUDE_CODE_GIT_BASH_PATH and similar),
// the CLI's switches (DISABLE_*), XDG directories, locale and Git Bash on Windows.
const PREFIXES = ["LC_", "XDG_", "PLAYWRIGHT_", "CLAUDE_CODE_", "DISABLE_", "MSYS"];

const upper = (s) => String(s).toUpperCase();
const NAMES_UP = new Set([...NAMES].map(upper));
const NEVER_UP = new Set([...NEVER].map(upper));
const PREFIXES_UP = PREFIXES.map(upper);

/** True when a variable name may be passed to an agent's process. */
function allowed(name) {
  const u = upper(name);
  if (NEVER_UP.has(u)) return false;
  return NAMES_UP.has(u) || PREFIXES_UP.some((p) => u.startsWith(p));
}

/**
 * A copy of the environment holding only what the agent's processes need.
 * @param {object} source defaults to process.env
 * @returns {object} env for child_process (keys keep their original case)
 */
function safeEnv(source = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(source)) {
    if (v !== undefined && allowed(k)) out[k] = v;
  }
  return out;
}

module.exports = { safeEnv, allowed, NAMES, PREFIXES };
