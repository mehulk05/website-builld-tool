// What every beta site must run before a build writes to it (Yashwant, 23 Nov 2026): the WP Portfolio
// plugin (service pages are Portfolio items) and the Hello Elementor theme.
//
// The environment setup installs both. The build checks the repo's resources/extensions.json (what the
// site's WordPress last reported) before it writes anything:
//   - not installed            → the build stops: nothing here installs code.
//   - installed, not active    → the build switches it on in the same push:
//       theme  → resources/site.json "active_theme" (the deploy switches themes from it);
//       plugin → a must-use plugin that activates WP Portfolio once. The deploy itself never activates
//                plugins (ExtensionsConfig: "a person decides"); this file is that decision, for this one plugin.
const fs = require("fs");
const path = require("path");

const PORTFOLIO_FILE = "astra-portfolio/astra-portfolio.php";
const HELLO = "hello-elementor";
const PORTFOLIO_TYPE = "astra-portfolio";
const PLUGIN_DIR = "web/app/mu-plugins/g99-control";

/** "active" | "inactive" | "missing" for one row list; "unknown" when the file could not be read. */
function stateOf(rows, match) {
  if (!Array.isArray(rows)) return "unknown";
  const row = rows.find(match);
  if (!row) return "missing";
  return /active/.test(String(row.status || "")) && !/inactive/.test(String(row.status || "")) ? "active" : "inactive";
}

/** { portfolio, hello } states from resources/extensions.json (null → both "unknown"). */
function checkPrereqs(extensions) {
  const ext = extensions && typeof extensions === "object" ? extensions : {};
  const themes = extensions ? ext.themes || [] : null;
  let hello = stateOf(themes, (t) => t && (t.stylesheet === HELLO || t.slug === HELLO));
  // A Hello child theme that is active counts as Hello running.
  if (hello === "inactive" && themes.some((t) => t && t.parent === HELLO && stateOf([t], () => true) === "active")) hello = "active";
  return {
    portfolio: stateOf(extensions ? ext.plugins || [] : null, (p) => p && (p.file === PORTFOLIO_FILE || p.slug === "astra-portfolio")),
    hello,
    // Permalink Manager gives service items their /services/<slug>/ address (resources/permalinks.json). Not a
    // build blocker: without it the items work at /portfolio/<slug>/ (servicePortfolio.decidePortfolio).
    permalinkManager: stateOf(extensions ? ext.plugins || [] : null, (p) => p && /^permalink-manager(-pro)?\//.test(String(p.file || ""))),
  };
}

/** The reason a build must stop, or "" when it may go ahead. "unknown" never blocks (old repos, GitHub down). */
function blockingReason(state) {
  const missing = [];
  if (state.portfolio === "missing") missing.push("the WP Portfolio plugin (astra-portfolio)");
  if (state.hello === "missing") missing.push("the Hello Elementor theme");
  if (!missing.length) return "";
  return `The beta site does not have ${missing.join(" or ")} installed — nothing was built or pushed. ` +
    "Every beta site needs both before a build (service pages are Portfolio items). Ask infra to install them, then run the build again.";
}

// A hook in the site's g99-control plugin, not a file of its own: site repos track only g99-control under
// web/app/mu-plugins/ (.gitignore: web/app/mu-plugins/*), so a separate file never reached the site
// (found on mcptest3, 23 Nov 2026). Same self-healing pattern as motionChannel.js / themeResetChannel.js.
const MARKER = "g99-required-plugins";
const ACTIVATOR_PHP = `
// [g99 build-tool] ${MARKER}: WP Portfolio holds the site's service pages (post type astra-portfolio).
// Installed but switched off -> switch it on before plugins load, so this request (and the deploy that
// imports the service pages) already has the post type. Never installs, never switches anything off.
add_action('muplugins_loaded', static function (): void {
    $plugin = '${PORTFOLIO_FILE}';
    if (!file_exists(WP_PLUGIN_DIR . '/' . $plugin)) {
        return;
    }
    $active = (array) get_option('active_plugins', []);
    if (in_array($plugin, $active, true)) {
        return;
    }
    require_once ABSPATH . 'wp-admin/includes/plugin.php';
    $result = activate_plugin($plugin, '', false, true);
    if (is_wp_error($result)) {
        error_log('g99-required-plugins: could not activate ' . $plugin . ': ' . $result->get_error_message());
    }
});
`;

const bumpPatch = (v) => { const x = /^(\d+)\.(\d+)\.(\d+)/.exec(v); return x ? `${x[1]}.${x[2]}.${+x[3] + 1}` : v; };

/**
 * Adds the activator hook to the cloned repo's g99-control.php (idempotent; version bumped so the site's
 * MuPluginUpdater takes it). Returns { patched, rel } — rel is the plugin folder to stage, "" when unchanged.
 */
function ensureRequiredPlugins(repoDir) {
  const mainPath = path.join(repoDir, PLUGIN_DIR, "g99-control.php");
  if (!fs.existsSync(mainPath)) return { patched: false, rel: "", note: "g99-control not found — WP Portfolio not switched on by the build" };
  let main = fs.readFileSync(mainPath, "utf8");
  if (main.includes(MARKER)) return { patched: false, rel: "", note: "g99-control already switches WP Portfolio on" };
  if (/Bootstrap::init\(\);/.test(main)) main = main.replace(/Bootstrap::init\(\);/, ACTIVATOR_PHP.trim() + "\n\nBootstrap::init();");
  else main = main.replace(/\?>\s*$/, "") + "\n" + ACTIVATOR_PHP.trim() + "\n";
  const cur = (main.match(/G99_CONTROL_VERSION',\s*'(\d+\.\d+\.\d+)/) || main.match(/\*\s*Version:\s*(\d+\.\d+\.\d+)/) || [, "1.0.0"])[1];
  const next = bumpPatch(cur);
  main = main.replace(/(\*\s*Version:\s*)\d+\.\d+\.\d+/, `$1${next}`).replace(/(G99_CONTROL_VERSION',\s*')\d+\.\d+\.\d+/, `$1${next}`);
  fs.writeFileSync(mainPath, main);
  return { patched: true, rel: PLUGIN_DIR, note: `added the ${MARKER} hook; bumped g99-control ${cur} → ${next}` };
}

/**
 * resources/site.json: Hello Elementor as the active theme (a Hello child theme is kept), and Elementor
 * switched on for Portfolio items (elementor_post_types) — without it a service page's Elementor design
 * does not render. Returns true when the file changed.
 */
function ensureHelloTheme(repoDir) {
  const f = path.join(repoDir, "resources", "site.json");
  let site = {}; try { site = JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { /* none yet */ }
  const types = Array.isArray(site.elementor_post_types) ? site.elementor_post_types : ["page", "post"];
  const themeOk = String(site.active_theme || "").startsWith(HELLO);
  const typesOk = Array.isArray(site.elementor_post_types) && types.includes(PORTFOLIO_TYPE);
  if (themeOk && typesOk) return false;
  if (!themeOk) site.active_theme = HELLO;
  if (!typesOk) site.elementor_post_types = [...types, PORTFOLIO_TYPE];
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(site, null, 4) + "\n");
  return true;
}

module.exports = { checkPrereqs, blockingReason, ensureRequiredPlugins, ensureHelloTheme, ACTIVATOR_PHP, MARKER, PLUGIN_DIR, PORTFOLIO_FILE, HELLO };
