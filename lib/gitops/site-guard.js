"use strict";
// Is TED's website for this client the same business the build tool knows? Contour Medical Aesthetics, Nov 2026:
// TED's Client_Website was contour-med-aesthetics.com, a med spa in New York; the build tool's record (from the
// onboarding run) was contourmedicalaesthetics.com in Virginia Beach. The ship took the menu, the link targets
// (/fillers/, a 404), the SEO title ("Luxury MedSpa in Scarsdale & Bronxville") and the phone from the wrong one.
// A ship stops on it (Mehul, 17 Nov 2026: a wrong business site is one of the three reasons a ship may stop).

/** "https://www.Example.com/x" -> "example.com"; "" when it is not a site address. */
function hostOf(u) {
  const s = String(u || "").trim();
  if (!s) return "";
  try { return new URL(/^https?:\/\//i.test(s) ? s : "https://" + s).hostname.toLowerCase().replace(/^www\./, ""); }
  catch (e) { return ""; }
}

/**
 * @param {string} tedSite     TED's liveSiteUrl for the client
 * @param {string} storedSite  the build tool's existing_site for the client
 * @returns {string|null} why the ship must stop, or null when they agree (or one of them is unknown)
 */
function wrongSite(tedSite, storedSite) {
  const a = hostOf(tedSite), b = hostOf(storedSite);
  if (!a || !b || a === b) return null;
  return `TED's website for this client (${a}) is not the site the build tool has for it (${b}) — nothing was pushed. `
    + "Correct the client's website in TED (Client Website), then ship again.";
}

/**
 * Was the beta's WordPress reinstalled since the repo last saw it? The repo's resources/extensions.json lists Elementor
 * Pro active, the site answers without it. Contour, 12-13 Nov 2026: three ships went out to a freshly installed
 * WordPress (default theme, no Pro); each failed to deploy, and the pages that did land showed a menu widget that
 * needs Pro. A ship stops on it instead of adapting the repo to a broken site.
 * @param {object|null} extensions  resources/extensions.json, or null when it could not be read
 * @param {boolean|null} livePro    the beta answers Elementor Pro's REST namespace (null: the site did not answer)
 * @returns {string|null}
 */
function siteReinstalled(extensions, livePro) {
  if (livePro !== false || !extensions || !Array.isArray(extensions.plugins)) return null;
  const pro = extensions.plugins.find((x) => x && (x.slug === "elementor-pro" || /^elementor-pro\//.test(String(x.file || ""))));
  if (!pro || pro.status !== "active") return null;
  return "The beta site no longer has Elementor Pro, which its repository says is active: the site looks reinstalled — nothing was pushed. "
    + "Put Elementor Pro back (and the site's theme), then ship again.";
}

module.exports = { hostOf, wrongSite, siteReinstalled };
