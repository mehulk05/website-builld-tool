// Can a build survive a wobbly Gemini? Pure, offline, no keys.
// Run: node test-designgen-resilience.js
//
// Both behaviours here were written against a real failure. On 2026-09-18 a dev
// build died at "Generate pages" with `Gemini failed on every model/key — last:
// gemini-3.6-flash → 503`, having already spent ~20 minutes on the scrape,
// screenshots and design brief. Gemini was healthy minutes later: 503 is
// "model overloaded", a transient condition the retry loop treated as fatal.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log("  ok   " + name); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const DG = fs.readFileSync(path.join(__dirname, "lib", "designgen", "index.js"), "utf8");
const SRV = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");

console.log("\nretry policy (lib/designgen)");

t("separates retryable statuses from permanent ones", () => {
  const m = /const RETRYABLE = new Set\(\[([^\]]*)\]\)/.exec(DG);
  assert.ok(m, "no RETRYABLE set");
  const codes = m[1].split(",").map((s) => Number(s.trim()));
  for (const c of [429, 500, 502, 503, 504]) assert.ok(codes.includes(c), `${c} should be retryable`);
  // A bad request or bad key fails identically everywhere; retrying it is what
  // burned the budget and made a real overload look exhausted in seconds.
  for (const c of [400, 401, 403, 404]) assert.ok(!codes.includes(c), `${c} must NOT be retryable`);
});

t("waits longer each wave instead of a flat delay", () => {
  assert.ok(/Math\.pow\(2, wave - 1\)/.test(DG), "no exponential backoff");
  assert.ok(/WAVE_MAX_MS/.test(DG), "no ceiling on the backoff");
  assert.ok(/0\.75 \+ Math\.random\(\) \* 0\.5/.test(DG), "no jitter — parallel pages would retry in lockstep");
});

t("stops early when nothing is worth retrying", () => {
  // All-permanent failures should not sleep through the remaining waves.
  assert.ok(/if \(transient === 0 && permanent > 0\) break;/.test(DG), "no early exit on permanent-only failure");
});

t("tells the caller whether the failure was transient", () => {
  // The fallback decision depends on this: a provider wobble is worth switching
  // engines over, a malformed request is not.
  assert.ok(/err\.transient = transient > 0;/.test(DG), "error does not carry .transient");
});

t("gives the last page attempt a real retry budget", () => {
  // It used to be waves:1 — no time-based retry at all on the attempt that
  // decides whether the build lives.
  assert.ok(/waves: attempt < 3 \? 2 : 3/.test(DG), "final attempt still has no waves");
  assert.ok(!/waves: attempt < 3 \? 2 : 1/.test(DG), "final attempt still waves:1");
});

console.log("\nengine fallback (server.js)");

t("designgen failure falls back to webgen instead of killing the build", () => {
  assert.ok(/designgenFellBack = true/.test(SRV), "no fallback flag");
    assert.ok(/await runWebgenEngine\(\{ fallbackFrom: "designgen" \}\)/.test(SRV),
    "does not actually run webgen on failure");
});

t("a missing reference still fails loudly — that is misconfiguration, not an outage", () => {
  // Falling back here would hide a caller mistake behind a worse-looking site.
  const i = SRV.indexOf("designgen engine: a referenceWebsite");
  assert.ok(i > 0, "precondition check gone");
  const before = SRV.slice(Math.max(0, i - 400), i);
  assert.ok(/throw new Error/.test(SRV.slice(i - 40, i + 10)) || /if \(!referenceUrl\) throw/.test(before + SRV.slice(i, i + 80)),
    "missing reference no longer throws");
});

t("the half-written designgen site is removed before webgen runs", () => {
  // Otherwise webgen's output mixes with whatever designgen managed to write.
  const i = SRV.indexOf("designgenFellBack = true");
  const after = SRV.slice(i, i + 500);
  assert.ok(/fs\.rmSync\(siteDir/.test(after), "stale designgen output not cleared");
});

t("Stitch cannot regenerate over the fallback's output", () => {
  // useDesigngen is cleared by the fallback and useWebgen was never set for a
  // designgen run, so without designgenFellBack this guard opens and Stitch
  // overwrites the site webgen just built.
  assert.ok(/!useWebgen && !useDesigngen && !designgenFellBack/.test(SRV),
    "Stitch fallthrough does not exclude the fallback");
});

t("the job records that it fell back, rather than posing as designgen", () => {
  assert.ok(/fallbackFrom \? \{ fallbackFrom \} : \{\}/.test(SRV), "brandKit does not carry fallbackFrom");
  assert.ok(/job\.designgenError = /.test(SRV), "the designgen error is not kept on the job");
  assert.ok(/fallback from \$\{fallbackFrom\}/.test(SRV), "the step detail does not say it fell back");
});

console.log("\nlogo provenance (lib/designgen)");

t("keeps the reference's logo only when the reference is the client's own site", () => {
  const i = DG.indexOf("Whose logo is that?");
  assert.ok(i > 0, "provenance check missing");
  const block = DG.slice(i, i + 1800);
  assert.ok(/logoHost === clientHost \|\| logoHost\.endsWith\("\." \+ clientHost\)/.test(block),
    "does not compare the logo host against the client's");
  assert.ok(/s\.logo = o\.clientLogoUrl/.test(block), "does not fall back to the client's own logo");
  assert.ok(/s\.logo = ""/.test(block), "does not drop a third-party logo");
});

t("warns when it drops someone else's logo, rather than doing it silently", () => {
  const i = DG.indexOf("Whose logo is that?");
  const block = DG.slice(i, i + 1800);
  assert.ok(/warnings\.push\(/.test(block), "no warning recorded for a dropped logo");
});

t("server hands designgen the client identity it needs to decide", () => {
  assert.ok(/existingUrl: \(job\.payload && job\.payload\.existingWebsite\)/.test(SRV),
    "client's own site not passed");
  assert.ok(/clientLogoUrl: onb\.logoUrl/.test(SRV), "client's logo not passed");
});

console.log("\nheader rendering (lib/designgen)");

const { logoInkLuminance } = require("./lib/designgen");

t("moves the background outward instead of resizing the header", () => {
  const i = DG.indexOf("async function auditHeaderRendering");
  const block = DG.slice(i, i + 6000);
  assert.ok(/background:transparent;border-bottom:0/.test(block), "inner element not cleared");
  assert.ok(/\$\{r\.bleed\.outer\}\{background:/.test(block), "background not moved to the full-width ancestor");
  // Resizing would shift the layout; only the paint should move.
  assert.ok(!/width:\s*100vw/.test(block), "resorts to 100vw instead of relocating the paint");
});

t("only acts when the bar is meaningfully short", () => {
  const i = DG.indexOf("async function auditHeaderRendering");
  const block = DG.slice(i, i + 6000);
  assert.ok(/shortBy > 8/.test(block), "no tolerance — would fire on sub-pixel rounding");
});

t("picks the filter from the bar's own luminance", () => {
  const i = DG.indexOf("async function auditHeaderRendering");
  const block = DG.slice(i, i + 6000);
  assert.ok(/bgL > 0\.5 \? "brightness\(0\)" : "brightness\(0\) invert\(1\)"/.test(block),
    "does not choose dark-on-light vs light-on-dark");
});

(async () => {
  // SVG ink parsing, functionally.
  const realFetch = global.fetch;
  const svg = (fill) => `<svg xmlns="http://www.w3.org/2000/svg"><path fill="${fill}" d="M0 0h10v10H0z"/></svg>`;
  const stub = (body) => { global.fetch = async () => ({ ok: true, arrayBuffer: async () => Buffer.from(body) }); };
  try {
    stub(svg("#ffffff"));
    const white = await logoInkLuminance("https://x.test/logo.svg");
    assert.ok(white !== null && white > 0.9, "white SVG not read as light: " + white);
    stub(svg("#000000"));
    const black = await logoInkLuminance("https://x.test/logo.svg");
    assert.ok(black !== null && black < 0.1, "black SVG not read as dark: " + black);
    stub(svg("none"));
    const none = await logoInkLuminance("https://x.test/logo.svg");
    assert.strictEqual(none, null, "fill:none should be unjudgeable, not 0");
    console.log("  ok   reads a white SVG's ink as light and a black one as dark (functional)");
    pass++;
  } catch (e) {
    console.log("  FAIL reads a white SVG's ink as light and a black one as dark (functional)\n       " + e.message);
    fail++;
  } finally { global.fetch = realFetch; }

  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
