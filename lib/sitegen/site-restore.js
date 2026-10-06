// A finished build's site folder, put back from the history database.
//
// The services job adds pages beside the core build's own pages (exports/<build>/site), but that folder
// lives on the container's disk and every deploy wipes it: building the rest of a client's services a
// few days later found nothing to build on. The pages are in the history database (one row per slug and
// version); the design tokens (fonts, colours, photo pool) were only ever written beside them, so a
// build saves them on its record now, and older builds get them back from the home page itself — the
// agent writes every token into :root as a CSS variable and every photo as an absolute URL.

const fs = require("fs");
const path = require("path");

/** The tokens the services agent needs, read off pages the agent wrote. */
function tokensFromPages(pages) {
  const home = (pages.find((p) => p.slug === "home") || pages[0] || {}).html || "";
  const v = (name) => {
    const m = home.match(new RegExp(`--${name}\\s*:\\s*([^;}]+)`));
    return m ? m[1].trim() : "";
  };
  const family = (name) => (v(name).match(/"([^"]+)"|'([^']+)'|^([^,]+)/) || []).slice(1).find(Boolean) || "";
  const images = new Set();
  for (const p of pages) {
    for (const m of String(p.html || "").matchAll(/https?:\/\/[^"'()\s]+?\.(?:jpe?g|png|webp|avif)(?:\?[^"'()\s]*)?/gi)) images.add(m[0]);
  }
  return {
    colors: { brand: v("brand"), ink: v("ink"), cream: v("cream"), bg: v("bg"), inkBand: v("band") || v("ink-band") },
    fonts: { display: family("display"), body: family("body") },
    images: [...images],
    stockPhotos: false,
    restoredFrom: "home page",
  };
}

/**
 * Write a site folder from stored pages: home -> index.html, everything else -> <slug>.html, plus
 * the vendored site.js the pages load. Returns the number of pages written.
 */
function restoreSiteDir(siteDir, pages, siteJs) {
  fs.mkdirSync(path.join(siteDir, "assets"), { recursive: true });
  let n = 0;
  for (const p of pages) {
    // A slug becomes a filename; one that ever held a slash or dots would write outside the folder.
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(String(p.slug)) || !p.html) continue;
    fs.writeFileSync(path.join(siteDir, p.slug === "home" ? "index.html" : `${p.slug}.html`), p.html);
    n++;
  }
  if (siteJs) fs.writeFileSync(path.join(siteDir, "assets", "site.js"), siteJs);
  return n;
}

module.exports = { tokensFromPages, restoreSiteDir };
