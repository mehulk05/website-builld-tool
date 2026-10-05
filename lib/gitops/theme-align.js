// Which theme resources/site.json should name, given what the live page loads.
//
// The g99-control plugin rejects a deploy whose site.json names a theme WordPress does not have
// ("active theme 'twentytwentyfive' is not installed": Sweetgrass, Contour). The one-time import
// had written the default theme while the site ran hello-elementor. When the live page plainly
// runs one other theme, that is the answer; with several (a child theme loads its parent's
// assets too) or none, nothing is guessed.

/** The theme to write into site.json, or "" to leave it as it is. */
function alignedTheme(repoTheme, liveThemes) {
  const repo = String(repoTheme || "").trim().toLowerCase();
  const live = [...new Set((liveThemes || []).map((t) => String(t || "").trim().toLowerCase()).filter(Boolean))];
  if (!repo || live.length !== 1 || live[0] === repo) return "";
  // site.json naming a child of the theme on the page (hello-elementor-child vs hello-elementor)
  // is right: a child that enqueues no CSS of its own only shows its parent's assets.
  if (repo.startsWith(live[0] + "-") || live[0].startsWith(repo + "-")) return "";
  return live[0];
}

/** Every theme slug the page's HTML loads assets from. */
function themesInHtml(html) {
  return [...new Set([...String(html || "").matchAll(/wp-content\/themes\/([a-z0-9_-]+)\//gi)].map((m) => m[1].toLowerCase()))];
}

module.exports = { alignedTheme, themesInHtml };
