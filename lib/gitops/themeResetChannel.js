// Hello Elementor's reset.css off on pages built from an approved mockup.
//
// A page shipped from a mockup carries its own complete stylesheet (the hidden data-g99-css block in its
// html widget). Hello's reset.css then still styles every <button>: 1px #c36 pink border, pink
// background on hover. Embodied (2026-10-19): the mockup's "Our Services / Workshops / Resources"
// dropdown buttons set no border of their own, so the theme's pink one showed on home and about; with
// reset.css off the page matched its preview exactly. Native Elementor pages keep the theme style.
//
// Same self-healing pattern as motionChannel.js: feature-detect the target repo's g99-control, patch it
// in the same PR when the hook is missing, bump the version so MuPluginUpdater promotes it. A no-op once
// the canonical plugin has the hook.
const fs = require("fs");
const path = require("path");
const { PLUGIN_REL } = require("./motionChannel");

const MARKER = "g99-mockup-theme-reset";
const HOOK = `
// [g99 build-tool] ${MARKER}: a page built from an approved mockup carries its own stylesheet
// (data-g99-css); Hello Elementor's reset.css would still paint its buttons (#c36 border, pink hover).
// Leave reset.css off on those pages only.
add_action('wp_enqueue_scripts', static function (): void {
    if (is_admin() || !is_singular()) {
        return;
    }
    $g99_id = (int) get_queried_object_id();
    if ($g99_id <= 0) {
        return;
    }
    $g99_data = (string) get_post_meta($g99_id, '_elementor_data', true);
    if (strpos($g99_data, 'data-g99-css') !== false) {
        wp_dequeue_style('hello-elementor');
    }
}, 20);
`;

function bumpPatch(ver) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(ver);
  return m ? `${m[1]}.${m[2]}.${+m[3] + 1}` : ver;
}

/**
 * @param {string} repoDir  the cloned target repo
 * @returns {{ready:boolean, patched:boolean, changedFiles:string[], notes:string[]}}
 */
function ensureMockupThemeReset(repoDir) {
  const out = { ready: false, patched: false, changedFiles: [], notes: [] };
  const mainPath = path.join(repoDir, PLUGIN_REL, "g99-control.php");
  if (!fs.existsSync(mainPath)) { out.notes.push("g99-control plugin not found — theme reset left on"); return out; }
  let main = fs.readFileSync(mainPath, "utf8");
  if (main.includes(MARKER)) { out.ready = true; out.notes.push("plugin already leaves Hello's reset.css off on mockup pages"); return out; }

  if (/Bootstrap::init\(\);/.test(main)) main = main.replace(/Bootstrap::init\(\);/, HOOK.trim() + "\n\nBootstrap::init();");
  else main = main.replace(/\?>\s*$/, "") + "\n" + HOOK.trim() + "\n";

  const cur = (main.match(/G99_CONTROL_VERSION',\s*'(\d+\.\d+\.\d+)/) || main.match(/\*\s*Version:\s*(\d+\.\d+\.\d+)/) || [, "1.0.0"])[1];
  const next = bumpPatch(cur);
  // Each version is bumped on its own: G99_GITOPS_VERSION is the gitops module's, not the plugin's.
  main = main
    .replace(/(\*\s*Version:\s*)\d+\.\d+\.\d+/, `$1${next}`)
    .replace(/(G99_CONTROL_VERSION',\s*')\d+\.\d+\.\d+/, `$1${next}`);
  fs.writeFileSync(mainPath, main);
  out.changedFiles.push(path.relative(repoDir, mainPath).replace(/\\/g, "/"));
  out.notes.push(`added the ${MARKER} hook; bumped g99-control ${cur} → ${next}`);
  out.patched = true;
  out.ready = true;
  return out;
}

module.exports = { ensureMockupThemeReset, MARKER };
