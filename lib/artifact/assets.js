// Point an artifact's own asset references at somewhere that can actually
// serve them.
//
// A designer's zip carries its images next to its pages, as `assets/hero.jpg`.
// That relative path resolves nowhere the artifact is ever displayed:
//
//   - the PREVIEW resolves any non-slug path to the home page, so an <img>
//     asking for a JPEG is handed the HTML of index.html;
//   - the LIVE page is an Elementor html widget on a WordPress site at a
//     different origin, so `assets/hero.jpg` is looked for under the page's own
//     URL and 404s. compileGitops cannot fix it either — the format header says
//     the reconciler only resolves media refs in structured fields, so an <img>
//     inside a widget must already carry "its absolute source URL — a hotlink".
//
// So both callers rewrite to /artifact-assets/<id>/..., which the build tool
// serves: the preview with a root-relative path, the shipped page with an
// absolute one, because the shipped page is read from another domain.
"use strict";

// Schemes and shapes that are already resolvable and must be left alone.
// blob: is included deliberately: it is broken, but rewriting it would bury a
// defect the validator exists to report.
const ABSOLUTE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;

/** Is this reference something we should re-point at the asset route? */
function isLocalAsset(ref) {
  const u = String(ref || "").trim();
  if (!u || ABSOLUTE.test(u)) return false;
  // Pages are nav, not assets — rewriteNav owns those, and sending index.html
  // through the asset route would break every link in the header.
  if (/\.html?(?:[?#]|$)/i.test(u)) return false;
  return true;
}

/**
 * Rewrite every local asset reference in one page.
 *
 * @param {string} html
 * @param {string} base  what to prefix with, e.g. "/artifact-assets/16" or
 *                       "https://buildtool.gogroth.com/artifact-assets/16"
 * @returns {{html: string, rewritten: number}}
 */
function rewriteAssets(html, base) {
  const root = String(base || "").replace(/\/+$/, "");
  let n = 0;
  // Decode before encoding, or a filename that already arrived percent-encoded
  // is encoded twice: "my%20file.png" would become "my%2520file.png" and the
  // route would look for a file with a literal "%20" in its name.
  const once = (seg) => {
    let s = seg;
    try { s = decodeURIComponent(seg); } catch (e) { /* malformed — encode as-is */ }
    return encodeURIComponent(s);
  };
  const point = (ref) => {
    const clean = String(ref).trim().replace(/^\.\//, "").replace(/^\//, "");
    n++;
    return root + "/" + clean.split("/").map(once).join("/");
  };

  let out = String(html);

  // src / href, and the same attributes lazy loaders use before they swap them in.
  out = out.replace(/\b(src|href|data-src|poster)\s*=\s*(["'])([^"']*)\2/gi,
    (m, attr, q, ref) => (isLocalAsset(ref) ? `${attr}=${q}${point(ref)}${q}` : m));

  // srcset / data-srcset: a comma-separated list of "url descriptor" pairs.
  out = out.replace(/\b(srcset|data-srcset)\s*=\s*(["'])([^"']*)\2/gi, (m, attr, q, list) => {
    const parts = list.split(",").map((one) => {
      const bits = one.trim().split(/\s+/);
      if (!bits[0] || !isLocalAsset(bits[0])) return one.trim();
      bits[0] = point(bits[0]);
      return bits.join(" ");
    });
    return `${attr}=${q}${parts.join(", ")}${q}`;
  });

  // CSS url(), in <style> blocks and in style="" alike — one pass covers both,
  // because the pattern is the same and neither is nested inside the other.
  out = out.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi,
    (m, q, ref) => (isLocalAsset(ref) ? `url(${q}${point(ref)}${q})` : m));

  return { html: out, rewritten: n };
}

/** Where this artifact's files are served from, as a root-relative path. */
function assetBase(artifactId) { return "/artifact-assets/" + Number(artifactId); }

module.exports = { rewriteAssets, assetBase, isLocalAsset };
