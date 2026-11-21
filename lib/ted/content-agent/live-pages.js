"use strict";
// The pages a Content Agent request names, as the beta site shows them right now.
//
// The planner works from the site's repository files, and those can hold more than one copy of a page:
// Contour (re-test 2026-11-21) has a WordPress page AND an Astra Portfolio item for six services, and
// /sciton-bbl/ redirects to /portfolio/sciton-bbl/. With only the files, the agent could not tell which copy
// visitors see, so it stopped to ask, and it could not check the live wording at all ("can't open the live
// beta page"). This reads each named page from the beta site once, follows its redirects, and hands the
// planner the address it ends on plus its text.
//
// Only the beta site itself is read: page URLs come from a person's comment, so a URL on any other host,
// or a redirect that leaves the beta site, is not followed.

const fs = require("fs");
const path = require("path");
const { extractSections } = require("../../content/registry");

const MAX_PAGES = 8;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 15000;
const MAX_HTML_CHARS = 3000000;
const HEADERS = { "user-agent": "Mozilla/5.0 (compatible; G99-ContentAgent/1.0)", accept: "text/html" };

function originOf(u) {
  try {
    const x = new URL(u);
    return /^https?:$/.test(x.protocol) ? x.origin : null;
  } catch { return null; }
}

/** The address a person reads: no cache-buster, no trailing query. */
const shown = (u) => String(u || "").replace(/[?#].*$/, "");

/**
 * Reads each page (at most MAX_PAGES, each once) from the beta site.
 * Returns [{url, finalUrl, status, sections, note}]; status 0 means it could not be read (note says why).
 * Never throws: a page that cannot be read only means the plan is made from the files, as before.
 */
async function readLivePages(urls, { betaSiteUrl, fetchImpl, timeoutMs = TIMEOUT_MS }) {
  const origin = originOf(betaSiteUrl);
  if (!origin || typeof fetchImpl !== "function") return [];
  const out = [];
  for (const url of [...new Set((urls || []).map(String))].slice(0, MAX_PAGES)) {
    if (originOf(url) !== origin) { out.push({ url, finalUrl: null, status: 0, sections: [], note: "not on the beta site, not read" }); continue; }
    let at = url;
    try {
      let res = null;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const bust = at + (at.includes("?") ? "&" : "?") + "g99nocache=" + Date.now();
        res = await fetchImpl(bust, { redirect: "manual", headers: HEADERS, signal: AbortSignal.timeout(timeoutMs) });
        if (res.status < 300 || res.status >= 400) break;
        const next = res.headers.get("location");
        if (!next) break;
        const to = new URL(next, at).toString();
        if (originOf(to) !== origin) throw new Error(`redirects off the beta site (${shown(to)})`);
        at = to.replace(/([?&])g99nocache=\d+&?/, "$1").replace(/[?&]$/, "");
        if (hop === MAX_REDIRECTS) throw new Error("too many redirects");
      }
      if (!res.ok) { out.push({ url, finalUrl: shown(at), status: res.status, sections: [], note: `HTTP ${res.status}` }); continue; }
      const html = (await res.text()).slice(0, MAX_HTML_CHARS);
      out.push({ url, finalUrl: shown(at), status: res.status, sections: extractSections(html), note: "" });
    } catch (e) {
      out.push({ url, finalUrl: null, status: 0, sections: [], note: String(e.message || e).slice(0, 160) });
    }
  }
  return out;
}

const pathOf = (u) => { try { return new URL(u).pathname; } catch { return String(u || ""); } };

/**
 * Writes live/INDEX.md and one text file per page that was read. Returns how many pages were read.
 * Nothing is written when there is nothing to show.
 */
function writeLiveFolder(work, pages) {
  if (!pages || !pages.length) return 0;
  const dir = path.join(work, "live");
  fs.mkdirSync(dir, { recursive: true });
  const index = ["# The beta site as visitors see it now", "",
    "Read when this plan started. The address a page ends on after redirects is the copy visitors see.", "",
    "| page asked for | address shown to visitors | status | text |", "|---|---|---|---|"];
  const moved = [];
  let read = 0;
  pages.forEach((p, n) => {
    let file = "—";
    if (p.status >= 200 && p.status < 300) {
      file = `${String(n + 1).padStart(2, "0")}-${pathOf(p.finalUrl).replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "home"}.txt`;
      fs.writeFileSync(path.join(dir, file), p.sections.map((s) => (s.kind === "BODY" ? s.text : `${s.kind}: ${s.text}`)).join("\n") + "\n");
      read++;
    }
    index.push(`| ${pathOf(p.url)} | ${p.finalUrl ? pathOf(p.finalUrl) : "—"} | ${p.status || "not read"}${p.note ? ` (${p.note})` : ""} | ${file} |`);
    if (p.finalUrl && pathOf(p.finalUrl) !== pathOf(p.url)) moved.push(`- ${pathOf(p.url)} is redirected to ${pathOf(p.finalUrl)}: the copy at ${pathOf(p.finalUrl)} is the one visitors see.`);
  });
  if (moved.length) index.push("", "## Redirects", "", ...moved);
  fs.writeFileSync(path.join(dir, "INDEX.md"), index.join("\n") + "\n");
  return read;
}

module.exports = { readLivePages, writeLiveFolder, MAX_PAGES };
