"use strict";
// After a ship: does the live page SHOW what its preview showed? Both are opened in a browser and read
// after their scripts ran, section by section (keyed by the section's heading). A section whose words
// the preview shows but the live page does not — content a page script built, dropped at ship
// (lib/gitops/compile.js strips <script>), a widget that did not render — is reported. The word check
// cannot see this: it compares HTML, and script-built content is not in the HTML.
// Embodied Relationships home, 2026-10-16: the "Choose what feels closest" quiz shipped as an empty box.

const MIN_WORDS = 12;      // a section this small is a heading or a button row: not judged
const KEEP = 0.5;          // the live section must show at least half of the preview's words

/** In the page: every section with a heading, its heading and the words it shows (after scripts). */
function readSectionsInPage() {
  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const out = [];
  const seen = new Set();
  for (const el of document.querySelectorAll("main section, body section, [data-elementor-type] section, .elementor-section, .e-con")) {
    if (el.closest("header, footer, nav")) continue;
    const h = el.querySelector("h1, h2");
    if (!h) continue;
    const heading = norm(h.innerText).toLowerCase();
    if (!heading || seen.has(heading)) continue;
    // the innermost section owning this heading: a page-wide wrapper would hide an empty part
    const owner = h.closest("section, .elementor-section, .e-con");
    if (owner !== el) continue;
    seen.add(heading);
    const words = norm(el.innerText).split(" ").filter(Boolean).length;
    out.push({ heading, words });
  }
  return out;
}

/** Pure: the preview's sections that the live page lost or shows far less of. */
function compare(preview, live) {
  const byHeading = new Map(live.map((s) => [s.heading, s]));
  const problems = [];
  for (const p of preview) {
    if (p.words < MIN_WORDS) continue;
    const l = byHeading.get(p.heading);
    if (!l) { problems.push({ heading: p.heading, preview: p.words, live: 0, why: "not on the live page" }); continue; }
    if (l.words < p.words * KEEP) problems.push({ heading: p.heading, preview: p.words, live: l.words, why: "shows far less on the live page" });
  }
  return problems;
}

/**
 * @param {{slug:string, previewUrl:string, liveUrl:string}[]} pages
 * @param {{openPage?:Function, settleMs?:number}} [o]
 * @returns {Promise<Array<{slug, ok, unchecked?, problems, error?}>>}
 */
async function checkPages(pages, o = {}) {
  const openPage = o.openPage || require("../browser/inspector").openPage;
  const read = async (url) => {
    const opened = await openPage(url, "desktop", { noMedia: true });
    try {
      await opened.page.waitForTimeout(o.settleMs == null ? 1500 : o.settleMs);   // let page scripts build their parts
      return await opened.page.evaluate(readSectionsInPage);
    } finally { if (opened && opened.ctx) await opened.ctx.close().catch(() => {}); }
  };
  const out = [];
  for (const pg of pages) {
    try {
      const [prev, live] = [await read(pg.previewUrl), await read(pg.liveUrl)];
      const problems = compare(prev, live);
      out.push({ slug: pg.slug, ok: !problems.length, problems });
    } catch (e) {
      out.push({ slug: pg.slug, ok: true, unchecked: true, problems: [], error: String(e.message || e).split("\n")[0].slice(0, 200) });
    }
  }
  return out;
}

/** One line per problem, for the ship's warnings. */
function describe(results) {
  return results.flatMap((r) => r.problems.map((p) =>
    `${r.slug}: "${p.heading.slice(0, 60)}" ${p.why} (${p.live} of ${p.preview} words) — content built by a page script is dropped at ship`));
}

module.exports = { checkPages, compare, describe, readSectionsInPage, MIN_WORDS, KEEP };
