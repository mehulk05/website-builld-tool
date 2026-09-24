"use strict";
// The Claude CLI's credential store — written before each call, read back after.
//
// Why a whole grant and not CLAUDE_CODE_OAUTH_TOKEN
// -------------------------------------------------
// That variable carries one access token and nothing else. An access token
// expires, and with no refresh token beside it the CLI has nothing to expire
// *into* — so when it dies it stays dead, and every call after that fails with
// "401 OAuth access token is invalid" until a human pastes a new one. On a build
// queue that is not an error anybody sees; it is builds quietly stopping.
//
// The credentials file carries the whole grant — accessToken, refreshToken,
// expiresAt — and the CLI refreshes itself from it.
//
// Why it has to be read back
// --------------------------
// Refresh tokens are single-use: refreshing consumes the old one and issues a
// new one. If the CLI refreshes inside a container we then throw away, we have
// destroyed the only credential that could refresh next time, and the grant is
// bricked in a way that looks exactly like the problem this exists to fix. So
// whatever the CLI leaves behind is persisted back to durable storage. That is
// not bookkeeping; it is the half that makes the other half survivable.
//
// Adapted from g99-desk's ClaudeCredentialFile, which learned all of the above
// the expensive way.

const fs = require("fs");
const path = require("path");

/** The name the CLI looks for inside CLAUDE_CONFIG_DIR. */
const FILE_NAME = ".credentials.json";

/** The object the CLI's own store wraps everything in. */
const ROOT = "claudeAiOauth";

// ---- durable storage --------------------------------------------------------
// Two backends because the two environments genuinely differ. Locally a file is
// correct and needs no setup. On ECS the filesystem dies with the task, so the
// grant has to live in NocoDB — the same store the tool already trusts to
// survive redeploys. Whichever is configured, the rest of this module does not
// care.

const NOCODB_BASE = (process.env.NOCODB_BASE || "https://app.nocodb.com").replace(/\/$/, "");
const NOCODB_TOKEN = process.env.NOCODB_TOKEN || "";
const SETTINGS_TABLE = process.env.NOCODB_SETTINGS_TABLE || "";
const SETTING_KEY = "llm.claude.credential";
const GRANT_FILE = process.env.CLAUDE_GRANT_FILE || path.join(__dirname, "..", "..", ".claude-grant.json");

// The .env file this tool already loads at boot. Rotation writes back into it,
// which is the only way an env-var credential can survive its own refresh.
const ENV_FILE = process.env.CLAUDE_ENV_FILE || path.join(__dirname, "..", "..", ".env");
const ENV_KEY = "CLAUDE_CREDENTIAL";

function usingNocodb() {
  return Boolean(SETTINGS_TABLE && NOCODB_TOKEN);
}

/**
 * Whether the grant is coming from the environment.
 *
 * Checked against process.env rather than the file, because a platform-set
 * variable (ECS, Render dashboard) looks identical here and is the case that
 * cannot be written back — see writeEnvFile.
 */
function usingEnv() {
  return !usingNocodb() && Boolean(process.env[ENV_KEY]);
}

/**
 * Replaces the credential line in .env, in place.
 *
 * An env var cannot be rewritten by the process that reads it in any way that
 * outlives it, so the file behind it is the thing that has to change. Works on a
 * developer machine and on any deploy that ships a writable .env; on a platform
 * where the variable comes from a dashboard there is no file, and the rotation
 * is lost. That is not silent — see the warning in saveGrant — and it is the
 * reason NOCODB_SETTINGS_TABLE exists for production.
 *
 * @returns true when the file was actually updated
 */
function writeEnvFile(grantJson) {
  try {
    if (!fs.existsSync(ENV_FILE)) return false;
    const lines = fs.readFileSync(ENV_FILE, "utf8").split("\n");
    let found = false;
    for (let i = 0; i < lines.length; i++) {
      if (new RegExp(`^\\s*${ENV_KEY}\\s*=`).test(lines[i])) { lines[i] = `${ENV_KEY}=${grantJson}`; found = true; break; }
    }
    if (!found) return false;
    fs.writeFileSync(ENV_FILE, lines.join("\n"), "utf8");
    return true;
  } catch (e) {
    console.warn("claude: could not update the credential in .env:", e.message);
    return false;
  }
}

async function noco(method, query = "", body = null) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  let r;
  try {
    r = await fetch(`${NOCODB_BASE}/api/v2/tables/${SETTINGS_TABLE}/records${query}`, {
      method, signal: ctl.signal,
      headers: { "xc-token": NOCODB_TOKEN, accept: "application/json", "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
  } finally { clearTimeout(timer); }
  if (!r.ok) throw new Error(`NocoDB ${r.status}: ${(await r.text()).slice(0, 160)}`);
  return r.json();
}

/** The stored grant, or "" when there is none. Never throws: no credential is a valid state. */
async function loadGrant() {
  try {
    // NocoDB first when configured: it is the only store that survives a
    // redeploy, so a deployment that has one should never silently prefer
    // something more fragile.
    if (usingNocodb()) {
      const d = await noco("GET", `?where=${encodeURIComponent(`(key,eq,${SETTING_KEY})`)}&limit=1`);
      const row = (d && d.list && d.list[0]) || null;
      return row && row.value ? String(row.value) : "";
    }
    if (process.env[ENV_KEY]) return String(process.env[ENV_KEY]).trim();
    return fs.existsSync(GRANT_FILE) ? fs.readFileSync(GRANT_FILE, "utf8").trim() : "";
  } catch (e) {
    console.warn("claude: could not load the stored credential:", e.message);
    return "";
  }
}

/** Persists a grant. Failure is warned about, not thrown: losing a rotation is survivable, failing a build over it is not. */
async function saveGrant(grantJson) {
  try {
    if (usingNocodb()) {
      const d = await noco("GET", `?where=${encodeURIComponent(`(key,eq,${SETTING_KEY})`)}&limit=1`);
      const row = (d && d.list && d.list[0]) || null;
      if (row) await noco("PATCH", "", [{ Id: row.Id, value: grantJson }]);
      else await noco("POST", "", [{ key: SETTING_KEY, value: grantJson }]);
    } else if (usingEnv()) {
      // Update the live process first: later calls in this process must use the
      // fresh grant even if the file write fails, because the one we just
      // replaced has had its single-use refresh token spent.
      process.env[ENV_KEY] = grantJson;
      if (!writeEnvFile(grantJson)) {
        console.warn(
          "claude: the credential refreshed, but there is no writable CLAUDE_CREDENTIAL line in .env to store it in. "
          + "This process will keep working; the next restart will fall back to the old grant, whose refresh token is now spent. "
          + "Set NOCODB_SETTINGS_TABLE to store it durably.");
      }
    } else {
      fs.writeFileSync(GRANT_FILE, grantJson, "utf8");
      try { fs.chmodSync(GRANT_FILE, 0o600); } catch { /* not all filesystems have modes */ }
    }
    return true;
  } catch (e) {
    console.warn("claude: could not persist the rotated credential:", e.message);
    return false;
  }
}

// ---- grant shape ------------------------------------------------------------

/**
 * Whether what was stored is a whole grant rather than a single token.
 *
 * A question about the string, not about a setting. The box takes three
 * different things — a Console key, a bare setup-token, a credentials blob — and
 * each is unmistakable on sight. Asking an operator to also declare which one
 * they pasted adds a way to be wrong without adding information.
 */
function isWholeGrant(credential) {
  if (!credential) return false;
  const value = String(credential).trim();
  if (!value.startsWith("{")) return false;
  try {
    const node = JSON.parse(value);
    return typeof (node[ROOT] && node[ROOT].accessToken) === "string";
  } catch {
    return false;
  }
}

/** expiresAt in epoch millis, or 0 when it cannot be read. */
function expiryOf(grantJson) {
  try {
    const root = JSON.parse(grantJson)[ROOT] || {};
    return Number(root.expiresAt) || 0;
  } catch {
    return 0;
  }
}

// ---- the file the CLI reads -------------------------------------------------

/** Writes the grant where the CLI will find it, as privately as the OS allows. */
function writeCredentialFile(configDir, grantJson) {
  fs.mkdirSync(configDir, { recursive: true });
  const file = path.join(configDir, FILE_NAME);
  fs.writeFileSync(file, String(grantJson).trim(), "utf8");
  // Best-effort by design: on a filesystem without modes the write still has to
  // happen. Refusing would turn a hardening step into an outage on Windows.
  try { fs.chmodSync(file, 0o600); } catch { /* ignore */ }
  return file;
}

/**
 * What the CLI left behind, if it is newer than what we gave it.
 *
 * "Newer", not "different". Two jobs can run Claude at once and both may
 * refresh. Persisting on any difference means the slower one's write lands last
 * and stores a grant that has already been superseded — its single-use refresh
 * token is spent, so the next call fails and the grant is gone. Comparing
 * expiresAt makes the later grant win regardless of which job finishes second.
 *
 * @returns the rotated grant to persist, or null when there is nothing new
 */
function rotatedGrant(configDir, grantWeWrote) {
  const file = path.join(configDir, FILE_NAME);
  try {
    if (!fs.existsSync(file)) return null;
    const current = fs.readFileSync(file, "utf8").trim();
    if (!current || current === String(grantWeWrote).trim()) return null;
    return expiryOf(current) > expiryOf(grantWeWrote) ? current : null;
  } catch (e) {
    console.warn("claude: could not read back the credential file:", e.message);
    return null;
  }
}

// ---- rotation serialisation -------------------------------------------------
// The expiresAt comparison above narrows the race; this closes it for the case
// that actually occurs here, which is two jobs in ONE process. A promise chain
// is enough for that and costs nothing. Two separate instances refreshing in the
// same moment would still need a real lock — worth doing if it ever bites, and
// loud plus recoverable by re-pasting if it does.
let chain = Promise.resolve();
function serialise(fn) {
  const next = chain.then(fn, fn);
  // Keep the chain alive after a rejection, or one failure blocks every later call.
  chain = next.then(() => {}, () => {});
  return next;
}

module.exports = {
  FILE_NAME, ROOT, GRANT_FILE,
  usingNocodb, usingEnv, loadGrant, saveGrant, ENV_KEY, ENV_FILE,
  isWholeGrant, expiryOf,
  writeCredentialFile, rotatedGrant,
  serialise,
};
