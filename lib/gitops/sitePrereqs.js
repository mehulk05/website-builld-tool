// What every beta site must run before a build writes to it (Yashwant, 23 Nov 2026; Elementor added 10 Dec):
// Elementor, Elementor Pro, the WP Portfolio plugin (service pages are Portfolio items) and the Hello Elementor theme.
//
// The environment setup installs them. The build checks the repo's resources/extensions.json (what the
// site's WordPress last reported) before it writes anything:
//   - not installed            → the build stops: nothing here installs code.
//   - installed, not active    → plugins: the build stops (blockingReason says why for each).
//                                Hello: switched on in the same push (resources/site.json "active_theme";
//                                the deploy switches themes from it), only when known to be installed.
// The WP Portfolio activator hook (ensureRequiredPlugins) still ships: it helps where the site has MU self-update on.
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
    // Every page is an Elementor document and the header is Pro's Nav Menu widget (oneshot/PROMPT.md). Without
    // them the pages ship empty (Drip Docx, KNOWLEDGE.md) — found only at push time, after ~17 min of
    // generation. Nothing here switches either on, so "inactive" stops the build too.
    elementor: stateOf(extensions ? ext.plugins || [] : null, (p) => p && (p.file === "elementor/elementor.php" || p.slug === "elementor")),
    elementorPro: stateOf(extensions ? ext.plugins || [] : null, (p) => p && (p.file === "elementor-pro/elementor-pro.php" || p.slug === "elementor-pro")),
  };
}

/** The reason a build must stop, or "" when it may go ahead. "unknown" never blocks (old repos, GitHub down). */
function blockingReason(state) {
  const missing = [], off = [];
  if (state.elementor === "missing") missing.push("Elementor");
  if (state.elementorPro === "missing") missing.push("Elementor Pro");
  if (state.portfolio === "missing") missing.push("the WP Portfolio plugin (astra-portfolio)");
  if (state.hello === "missing") missing.push("the Hello Elementor theme");
  // Only Hello is switched on by the push when off (site.json; every deploy applies the theme). Elementor and Pro
  // are never switched on. WP Portfolio's activator lives in g99-control, which a deploy installs only where the
  // site has MU self-update on (off by default: DeployRunner, G99_CONTROL_MU_SELF_UPDATE) — so on most sites
  // Portfolio stayed off and service pages shipped as Pages. Off stops the build like missing does.
  if (state.elementor === "inactive") off.push("Elementor");
  if (state.elementorPro === "inactive") off.push("Elementor Pro");
  if (state.portfolio === "inactive") off.push("the WP Portfolio plugin (astra-portfolio)");
  if (!missing.length && !off.length) return "";
  return [
    "The beta site is not ready — nothing was built or pushed.",
    missing.length ? `Not installed: ${missing.join(", ")}.` : "",
    off.length ? `Installed but switched off: ${off.join(", ")}.` : "",
    "Every beta site needs Elementor, Elementor Pro, WP Portfolio and Hello Elementor before a build.",
    `Ask infra to ${missing.length && off.length ? "install them and switch them on" : missing.length ? "install them" : "switch them on"}, then run the build again.`,
  ].filter(Boolean).join(" ");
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
 * does not render.
 * The theme is switched only when opts.helloInstalled is true: a deploy naming a theme the site does not
 * have is rejected and rolled back whole. It used to be switched whenever extensions.json could not be read.
 * @returns {{changed: boolean, theme: "switched"|"kept"|"skipped"}} skipped = Hello not known to be installed
 */
function ensureHelloTheme(repoDir, opts = {}) {
  const f = path.join(repoDir, "resources", "site.json");
  let site = {}; try { site = JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { /* none yet */ }
  const types = Array.isArray(site.elementor_post_types) ? site.elementor_post_types : ["page", "post"];
  const themeOk = String(site.active_theme || "").startsWith(HELLO);
  const typesOk = Array.isArray(site.elementor_post_types) && types.includes(PORTFOLIO_TYPE);
  const switchTheme = !themeOk && opts.helloInstalled === true;
  const theme = themeOk ? "kept" : switchTheme ? "switched" : "skipped";
  if (!switchTheme && typesOk) return { changed: false, theme };
  if (switchTheme) site.active_theme = HELLO;
  if (!typesOk) site.elementor_post_types = [...types, PORTFOLIO_TYPE];
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(site, null, 4) + "\n");
  return { changed: true, theme };
}

module.exports = { checkPrereqs, blockingReason, ensureRequiredPlugins, ensureHelloTheme, ACTIVATOR_PHP, MARKER, PLUGIN_DIR, PORTFOLIO_FILE, HELLO };
