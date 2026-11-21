// The pages a Content Agent request names, read off the beta site for the planner (lib/ted/content-agent/live-pages.js).
// Contour re-test (2026-11-21): /sciton-bbl/ redirects to /portfolio/sciton-bbl/ and the files hold both copies; the
// agent could not tell which one visitors see. No network: fetch is a stand-in.
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { readLivePages, writeLiveFolder } = require("./lib/ted/content-agent/live-pages");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack}`); fail++; }
};

const BETA = "https://contour.gogroth.example/";
const page = (h1, p) => `<html><head><title>${h1} | Contour</title></head><body><main><h1>${h1}</h1><p>${p}</p></main></body></html>`;
const res = (status, { location, html } = {}) => ({
  status, ok: status >= 200 && status < 300,
  headers: { get: (k) => (k.toLowerCase() === "location" ? location || null : null) },
  text: async () => html || "",
});
/** A fake site: path -> response. Records every URL asked for. */
function site(routes) {
  const asked = [];
  const fetchImpl = async (url, init) => {
    asked.push({ url, init });
    const u = new URL(url);
    const r = routes[u.pathname];
    if (!r) return res(404);
    return typeof r === "function" ? r() : r;
  };
  return { fetchImpl, asked };
}

(async () => {
  console.log("live pages");

  await t("a page that redirects is read at the address visitors end on", async () => {
    const s = site({
      "/sciton-bbl/": res(301, { location: "/portfolio/sciton-bbl/" }),
      "/portfolio/sciton-bbl/": res(200, { html: page("Sciton BBL in Virginia Beach", "Light-based skin rejuvenation.") }),
    });
    const [p] = await readLivePages([BETA + "sciton-bbl/"], { betaSiteUrl: BETA, fetchImpl: s.fetchImpl });
    assert.strictEqual(p.status, 200);
    assert.strictEqual(p.finalUrl, BETA + "portfolio/sciton-bbl/");
    assert.strictEqual(p.sections.find((x) => x.kind === "H1").text, "Sciton BBL in Virginia Beach");
    // Redirects are followed one hop at a time (each checked), never handed to fetch to follow blindly.
    assert.ok(s.asked.every((a) => a.init.redirect === "manual"));
    assert.ok(s.asked.every((a) => a.init.signal), "every read has a timeout");
  });

  await t("a URL that is not on the beta site is not read", async () => {
    const s = site({});
    const [p] = await readLivePages(["http://169.254.169.254/latest/meta-data/"], { betaSiteUrl: BETA, fetchImpl: s.fetchImpl });
    assert.strictEqual(s.asked.length, 0, "nothing was fetched");
    assert.strictEqual(p.status, 0);
    assert.match(p.note, /not on the beta site/);
  });

  await t("a redirect that leaves the beta site is not followed", async () => {
    const s = site({ "/go/": res(302, { location: "https://elsewhere.example/x" }) });
    const [p] = await readLivePages([BETA + "go/"], { betaSiteUrl: BETA, fetchImpl: s.fetchImpl });
    assert.strictEqual(s.asked.length, 1);
    assert.strictEqual(p.status, 0);
    assert.match(p.note, /redirects off the beta site/);
  });

  await t("a page that fails or errors is reported, the rest are still read", async () => {
    const s = site({
      "/gone/": res(404),
      "/boom/": () => { throw new Error("socket hang up"); },
      "/about/": res(200, { html: page("About Contour", "Laura&rsquo;s transition.") }),
    });
    const out = await readLivePages([BETA + "gone/", BETA + "boom/", BETA + "about/", BETA + "about/"], { betaSiteUrl: BETA, fetchImpl: s.fetchImpl });
    assert.deepStrictEqual(out.map((p) => p.status), [404, 0, 200], "each page once, in order");
    assert.match(out[1].note, /socket hang up/);
    assert.strictEqual(out[2].sections.find((x) => x.kind === "BODY").text, "Laura’s transition.");
  });

  await t("without a beta site or a fetch, nothing is read", async () => {
    assert.deepStrictEqual(await readLivePages([BETA + "x/"], { betaSiteUrl: "", fetchImpl: async () => res(200) }), []);
    assert.deepStrictEqual(await readLivePages([BETA + "x/"], { betaSiteUrl: BETA }), []);
  });

  await t("live/INDEX.md names the address visitors see and the redirect; each read page gets a text file", async () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "live-pages-"));
    try {
      const read = writeLiveFolder(work, [
        { url: BETA + "sciton-bbl/", finalUrl: BETA + "portfolio/sciton-bbl/", status: 200, note: "",
          sections: [{ kind: "H1", text: "Sciton BBL in Virginia Beach" }, { kind: "BODY", text: "Light-based skin rejuvenation." }] },
        { url: BETA + "gone/", finalUrl: BETA + "gone/", status: 404, note: "HTTP 404", sections: [] },
      ]);
      assert.strictEqual(read, 1);
      const index = fs.readFileSync(path.join(work, "live", "INDEX.md"), "utf8");
      assert.ok(index.includes("| /sciton-bbl/ | /portfolio/sciton-bbl/ | 200 | 01-portfolio-sciton-bbl.txt |"), index);
      assert.ok(index.includes("| /gone/ | /gone/ | 404 (HTTP 404) | — |"), index);
      assert.ok(index.includes("- /sciton-bbl/ is redirected to /portfolio/sciton-bbl/: the copy at /portfolio/sciton-bbl/ is the one visitors see."), index);
      assert.strictEqual(fs.readFileSync(path.join(work, "live", "01-portfolio-sciton-bbl.txt"), "utf8"),
        "H1: Sciton BBL in Virginia Beach\nLight-based skin rejuvenation.\n");
      assert.strictEqual(writeLiveFolder(work, []), 0, "no pages, no folder change");
    } finally { fs.rmSync(work, { recursive: true, force: true }); }
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
