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

module.exports = { hostOf, wrongSite };
