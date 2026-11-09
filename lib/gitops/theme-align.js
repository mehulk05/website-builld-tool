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

/** WordPress's bundled default themes: twentytwentyfive, twentytwentyfour, … */
function isDefaultTheme(theme) {
  return /^twenty[a-z]+$/.test(String(theme || "").trim().toLowerCase());
}

// An Elementor site still naming a default theme ran that theme only because the one-time import
// caught it mid-setup (Magnolia, 9 Nov 2026: site.json said twentytwentyfive since the 23 Sep import,
// so every ship switched the site back to it from Hello and broke the header and page widths). The
// theme is installed, so alignedTheme has nothing to say; Hello being installed too is the answer.
/** "hello-elementor" when an Elementor site names a default theme and has Hello installed, else "". */
function elementorTheme(theme, { elementor, helloInstalled } = {}) {
  return elementor && helloInstalled && isDefaultTheme(theme) ? "hello-elementor" : "";
}

/** Whether the site at `origin` has the theme installed: its style.css answers. */
async function hasTheme(origin, slug, fetchFn = fetch) {
  try {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 10000);
    const r = await fetchFn(`${String(origin).replace(/\/+$/, "")}/wp-content/themes/${slug}/style.css`, { redirect: "follow", signal: ctl.signal, headers: { "User-Agent": "Mozilla/5.0 G99Bot" } });
    clearTimeout(timer);
    return r.ok && /Theme Name:/i.test(await r.text());
  } catch (e) { return false; }
}

/** Every theme slug the page's HTML loads assets from. */
function themesInHtml(html) {
  return [...new Set([...String(html || "").matchAll(/wp-content\/themes\/([a-z0-9_-]+)\//gi)].map((m) => m[1].toLowerCase()))];
}

module.exports = { alignedTheme, themesInHtml, isDefaultTheme, elementorTheme, hasTheme };
