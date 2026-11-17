"use strict";
// Put the g99-read abilities (g99-read-abilities.php) on a site through its
// Novamira, and keep them current.
//
// Novamira's sandbox loads every *.php in wp-content/novamira-sandbox/ on every
// request, and one file that fails puts them all in safe mode. So the file goes
// up under a .txt name, its checksum and PHP syntax are checked on the site, and
// only then is it copied to its .php name. The PHP sent here is fixed: the only
// value in it is the checksum, computed here from the file itself.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { NovamiraError } = require("./client");

const SOURCE = path.join(__dirname, "g99-read-abilities.php");
const TMP_PATH = "wp-content/novamira-sandbox/tmp/g99-read-abilities.php.txt";
const FILE_NAME = "g99-read-abilities.php";
const NEEDS = ["novamira/execute-php", "novamira/create-upload-link"];

function localSource() {
  const src = fs.readFileSync(SOURCE);
  const m = /define\('G99_READ_ABILITIES_VERSION',\s*'([^']+)'\)/.exec(src.toString("utf8"));
  if (!m) throw new Error("g99-read-abilities.php has no G99_READ_ABILITIES_VERSION");
  return { src, version: m[1], md5: crypto.createHash("md5").update(src).digest("hex") };
}

// "1.10.0" > "1.9.2"
function newer(a, b) {
  const x = String(a || "0").split(".").map(Number), y = String(b || "0").split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
  return false;
}

/** The installed version: a string, "1.0.0" for the first copy (it did not report one), or null when not installed. */
async function installedVersion(session) {
  try {
    const d = await session.ability("g99-read/deploy-status", {});
    return (d && d.abilities_version) || "1.0.0";
  } catch (e) {
    if (e instanceof NovamiraError && e.code === "ability_error") return null;  // not registered (or not allowed)
    throw e;
  }
}

const installPhp = (md5) => `
$sb = WP_CONTENT_DIR . '/novamira-sandbox/';
$tmp = $sb . 'tmp/g99-read-abilities.php.txt';
$dest = $sb . '${FILE_NAME}';
if (file_exists($sb . '.crashed')) { @unlink($tmp); return ['ok' => false, 'error' => 'Novamira is in safe mode (a sandbox file crashed): fix that on the site first.']; }
$src = @file_get_contents($tmp);
if ($src === false) return ['ok' => false, 'error' => 'the uploaded file is not on the site'];
if (md5($src) !== '${md5}') { @unlink($tmp); return ['ok' => false, 'error' => 'the uploaded file does not match (checksum)']; }
try { token_get_all($src, TOKEN_PARSE); } catch (\\Throwable $e) { @unlink($tmp); return ['ok' => false, 'error' => 'PHP syntax: ' . $e->getMessage() . ' (line ' . $e->getLine() . ')']; }
if (!@copy($tmp, $dest)) { @unlink($tmp); return ['ok' => false, 'error' => 'could not write ' . $dest]; }
@unlink($tmp);
if (function_exists('opcache_invalidate')) { @opcache_invalidate($dest, true); }
return ['ok' => true, 'md5' => md5_file($dest)];
`;

const CRASH_CHECK = "return ['crashed' => file_exists(WP_CONTENT_DIR . '/novamira-sandbox/.crashed')];";

/**
 * Make sure the site has the current g99-read abilities.
 * @param {import('./client').Session} session
 * @param {{force?: boolean, fetch?: Function}} [o]
 * @returns {Promise<{action: 'none'|'installed'|'upgraded', version: string, previous: string|null}>}
 */
async function ensureAbilities(session, { force = false, fetch: fetchImpl = globalThis.fetch, settleTries = 5, settleMs = 1500 } = {}) {
  const local = localSource();
  const previous = await installedVersion(session);
  if (previous && !force && !newer(local.version, previous)) return { action: "none", version: previous, previous };

  const names = await session.abilityNames();
  const missing = NEEDS.filter((n) => !names.includes(n));
  if (missing.length) {
    throw new NovamiraError("ability_error", `This connection cannot install files (${missing.join(", ")} not available). Novamira may be in read mode: install ${FILE_NAME} once with full access, after that read mode is enough.`);
  }

  // 1. upload under a name the sandbox does not load
  const link = await session.ability("novamira/create-upload-link", { path: TMP_PATH, expires_in: 300, overwrite: true, max_bytes: 400000 });
  if (!link || !link.upload_url || !link.upload_token) throw new NovamiraError("bad_response", "Novamira did not return an upload link");
  let up;
  try {
    up = await fetchImpl(link.upload_url, {
      method: "PUT",
      headers: { [link.token_header || "X-Novamira-Upload-Token"]: link.upload_token, "Content-Type": "application/octet-stream" },
      body: local.src, signal: AbortSignal.timeout(60000),
    });
  } catch (e) { throw new NovamiraError("unreachable", `upload failed: ${e.message}`); }
  const upBody = await up.text();
  if (!up.ok) throw new NovamiraError("bad_response", `upload failed (HTTP ${up.status}): ${upBody.slice(0, 200)}`);

  // 2. check it on the site, then give it its .php name
  const r = await session.php(installPhp(local.md5));
  if (!r || r.ok !== true) throw new NovamiraError("ability_error", `install refused: ${(r && r.error) || "no answer"}`);
  if (r.md5 !== local.md5) throw new NovamiraError("ability_error", "installed file does not match the source (checksum)");

  // 3. the next request loads it: it must answer, and the sandbox must not have crashed
  const crash = await session.php(CRASH_CHECK);
  if (crash && crash.crashed) throw new NovamiraError("ability_error", "Novamira's sandbox went into safe mode after the install: check wp-content/novamira-sandbox/.crashed on the site");
  // PHP's opcache may serve the old copy for a moment (revalidate_freq, 2 s on
  // Gentle Giant: the first real install read 1.0.0 straight after writing 1.1.0).
  let now = null;
  for (let i = 0; i < settleTries; i++) {
    now = await installedVersion(session);
    if (now === local.version) break;
    if (i < settleTries - 1) await new Promise((r) => setTimeout(r, settleMs));
  }
  if (now !== local.version) throw new NovamiraError("ability_error", `installed, but the site still reports version ${now || "none"} instead of ${local.version} after ${Math.round((settleTries - 1) * settleMs / 1000)} s`);
  return { action: !previous ? "installed" : previous === now ? "reinstalled" : "upgraded", version: now, previous };
}

module.exports = { ensureAbilities, installedVersion, localSource, newer, TMP_PATH, FILE_NAME };
