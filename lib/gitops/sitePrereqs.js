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
const ACTIVATOR_REL = "web/app/mu-plugins/g99-required-plugins.php";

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

const ACTIVATOR_PHP = `<?php
/**
 * Growth99: plugins every beta site must run (written by the build tool).
 *
 * WP Portfolio holds the site's service pages (post type astra-portfolio). When it is
 * installed but switched off, this switches it on before plugins load, so the same
 * request (and the deploy that imports the service pages) already has the post type.
 * It never installs anything and never switches anything off. To stop it, delete this file.
 */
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

/** Writes the activator into the cloned site repo (idempotent). Returns the repo-relative path. */
function ensureRequiredPlugins(repoDir) {
  const to = path.join(repoDir, ACTIVATOR_REL);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  let had = null; try { had = fs.readFileSync(to, "utf8"); } catch (e) { /* new */ }
  if (had !== ACTIVATOR_PHP) fs.writeFileSync(to, ACTIVATOR_PHP);
  return ACTIVATOR_REL;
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

module.exports = { checkPrereqs, blockingReason, ensureRequiredPlugins, ensureHelloTheme, ACTIVATOR_PHP, ACTIVATOR_REL, PORTFOLIO_FILE, HELLO };
