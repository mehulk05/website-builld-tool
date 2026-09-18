// Checks for the designgen output QC passes. Pure, offline, no keys.
// Run: node test-designgen-qc.js
//
// These two defects came back run after run no matter what the prompt asked for,
// which is why they are enforced in code. The tests use real page shapes, so a
// regression shows up as the actual symptom (unreadable button, empty frame)
// rather than as an abstract assertion.
"use strict";

const assert = require("assert");
const { enforceContrast, collapseBrokenImageFrames, contrastRatio } = require("./lib/designgen");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log("  ok   " + name); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

// A light brand (the case that broke): white text on it is 1.69:1.
const LIGHT = { onBrand: "#1e2b27", ink: "#000000", brand: "#c0ccaa" };
// A dark brand: white text is correct there, so the pass must leave it alone.
const DARK = { onBrand: "#ffffff", ink: "#1b1b1f", brand: "#243b2f" };

const page = (css) => `<!doctype html><html><head><style>${css}</style></head><body></body></html>`;

console.log("\ncontrastRatio");

t("matches known WCAG values", () => {
  assert.strictEqual(contrastRatio([255, 255, 255], [0, 0, 0]).toFixed(0), "21");
  // The exact pair from the broken button.
  assert.strictEqual(contrastRatio([255, 255, 255], [192, 204, 170]).toFixed(2), "1.69");
});

console.log("\nenforceContrast");

t("repairs white-on-light-brand, the defect that shipped", () => {
  const r = enforceContrast(page(`.c-btn{background:#c0ccaa;color:#ffffff;font-size:.8125rem}`), LIGHT);
  assert.strictEqual(r.fixed, 1);
  assert.ok(/color:\s*var\(--on-brand\)/.test(r.html), "did not swap in the token: " + r.html);
  assert.ok(!/color:\s*#ffffff/.test(r.html), "left the unreadable literal behind");
});

t("leaves a readable pair untouched", () => {
  const r = enforceContrast(page(`.c-btn{background:#243b2f;color:#ffffff;font-size:.9rem}`), DARK);
  assert.strictEqual(r.fixed, 0);
  assert.ok(/color:#ffffff/.test(r.html), "rewrote a pair that already passed");
});

t("honours the large-text threshold (3:1, not 4.5:1)", () => {
  // white on #909090 is 3.19:1 — fails body copy (4.5), passes large text (3).
  const css = (size, weight) => `.h{background:#909090;color:#ffffff;font-size:${size};font-weight:${weight}}`;
  assert.strictEqual(enforceContrast(page(css("1rem", "400")), LIGHT).fixed, 1, "should fail at 16px");
  assert.strictEqual(enforceContrast(page(css("2rem", "400")), LIGHT).fixed, 0, "should pass at 32px");
  assert.strictEqual(enforceContrast(page(css("1.25rem", "700")), LIGHT).fixed, 0, "should pass at 20px bold");
});

t("prefers the token over a higher-scoring literal", () => {
  // black on #c0ccaa is 12.46:1 and the token is 8.71:1 — both pass, but only the
  // token is the same value on all four pages, which is the consistency half of
  // the bug. A raw literal here would fix contrast and keep the inconsistency.
  const r = enforceContrast(page(`.c-btn{background:#c0ccaa;color:#ffffff;font-size:.8rem}`), LIGHT);
  assert.ok(/color:\s*var\(--on-brand\)/.test(r.html), "chose a literal over the token: " + r.html);
  assert.ok(!/color:\s*#000000/.test(r.html), "substituted raw black");
});

t("skips translucent backgrounds it cannot composite", () => {
  // White on rgba(255,255,255,.05) over a dark footer is fine, but the stylesheet
  // alone cannot say what is behind it — guessing there would break the footer.
  const r = enforceContrast(page(`.i{background:rgba(255,255,255,0.05);color:#ffffff;font-size:.8rem}`), LIGHT);
  assert.strictEqual(r.fixed, 0);
});

t("never rewrites the vendored blocks", () => {
  const html = `<!doctype html><html><head><style data-dg="system">.c-btn{background:#c0ccaa;color:#ffffff}</style></head><body></body></html>`;
  const r = enforceContrast(html, LIGHT);
  assert.strictEqual(r.fixed, 0, "touched a data-dg block");
});

t("works for a dark brand too — picks whatever reads, not always the token", () => {
  // Black text on a dark brand: the token (#ffffff here) is the readable choice.
  const r = enforceContrast(page(`.c-btn{background:#243b2f;color:#111111;font-size:.8rem}`), DARK);
  assert.strictEqual(r.fixed, 1);
  assert.ok(/color:\s*var\(--on-brand\)/.test(r.html), r.html);
});

t("leaves a rule alone when nothing available is readable", () => {
  // Mid-grey background: neither the token, ink, nor white clears 4.5:1.
  const r = enforceContrast(page(`.x{background:#8a8a8a;color:#909090;font-size:.8rem}`), { onBrand: "#8f8f8f", ink: "#8b8b8b" });
  assert.strictEqual(r.fixed, 0, "invented a colour that still fails");
});

t("resolves design tokens, so it catches the defect where it is authored", () => {
  // On the home page the rule is still `background: var(--brand)`; the literals
  // only appear after unifyChrome runs resolveVars and copies chrome to the other
  // pages. A literal-only check would miss home and fix only the copies.
  const r = enforceContrast(page(`.c-foot__submit{background:var(--brand);color:#ffffff;font-size:.75rem}`),
    { ...LIGHT, brand: "#c0ccaa" });
  assert.strictEqual(r.fixed, 1, "did not resolve var(--brand)");
  assert.ok(/color:\s*var\(--on-brand\)/.test(r.html), r.html);
});

t("resolves page-invented custom properties, not just the six design tokens", () => {
  // Observed live: `.c-newsletter{background-color:var(--brand);color:var(--white)}`
  // slipped through because --white is the page's own property. Refusing to guess
  // was right; the answer is to read the page's declarations instead.
  const html = `<!doctype html><html><head><style>:root{--white:#ffffff;--sage:#c0ccaa}
    .c-newsletter{background-color:var(--sage);color:var(--white);font-size:.9rem}</style></head><body></body></html>`;
  const r = enforceContrast(html, LIGHT);
  assert.strictEqual(r.fixed, 1, "did not resolve a page-local custom property");
  assert.ok(/color:\s*var\(--on-brand\)/.test(r.html), r.html);
});

t("still refuses to act on a token it cannot resolve", () => {
  // No declaration anywhere for --mystery: guessing would be worse than leaving it.
  const r = enforceContrast(page(`.x{background:var(--brand);color:var(--mystery);font-size:.9rem}`),
    { ...LIGHT, brand: "#c0ccaa" });
  assert.strictEqual(r.fixed, 0);
});

t("processes the propagated chrome only when asked", () => {
  // unifyChrome appends home's resolved rules into the data-dg="tokens" block,
  // after a marker comment. The :root lock above the marker must stay untouched.
  const css = `:root{--brand:#c0ccaa;--on-brand:#000000}\n`
    + `/* g99 canonical chrome styles (from home) */\n`
    + `.c-foot__submit{background:#c0ccaa;color:#ffffff;font-size:.75rem}`;
  const html = `<!doctype html><html><head><style data-dg="tokens">${css}</style></head><body></body></html>`;
  assert.strictEqual(enforceContrast(html, LIGHT, {}).fixed, 0, "touched chrome without opt-in");
  const on = enforceContrast(html, LIGHT, { includeResolvedChrome: true });
  assert.strictEqual(on.fixed, 1, "did not repair the propagated chrome");
  assert.ok(/:root\{--brand:#c0ccaa;--on-brand:#000000\}/.test(on.html), "mangled the :root token lock");
});

console.log("\npickReadable (rendered-contrast colour choice)");

const { pickReadable } = require("./lib/designgen");
const hexOf = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");

t("keeps the author's hue rather than jumping to black", () => {
  // Gold #b69c76 text on white fails at 2.62:1. The fix should be a DARKER GOLD,
  // not black — the page's design intent survives.
  const c = pickReadable([182, 156, 118], [255, 255, 255], LIGHT, 4.5);
  assert.ok(c, "no colour found");
  assert.ok(contrastRatio(c, [255, 255, 255]) >= 4.5, "still fails: " + hexOf(c));
  // still recognisably gold: red channel stays ahead of blue
  assert.ok(c[0] > c[2], "lost the hue, went grey/black: " + hexOf(c));
});

t("flips to dark text on a mid-luminance brand", () => {
  // White on #b69c76 is 2.62:1 and no amount of darkening white keeps it white —
  // the answer there is dark text on the gold button.
  const c = pickReadable([255, 255, 255], [182, 156, 118], LIGHT, 4.5);
  assert.ok(c && contrastRatio(c, [182, 156, 118]) >= 4.5, "unreadable: " + (c && hexOf(c)));
  assert.ok(contrastRatio(c, [182, 156, 118]) > contrastRatio([255, 255, 255], [182, 156, 118]));
});

t("handles the nav case: light-header grey on a dark nav", () => {
  // The actual job-217 defect: #3a3a3a on #000000 at 1.85:1.
  const c = pickReadable([58, 58, 58], [0, 0, 0], LIGHT, 4.5);
  assert.ok(c && contrastRatio(c, [0, 0, 0]) >= 4.5, "nav still unreadable: " + (c && hexOf(c)));
});

t("honours the large-text threshold", () => {
  const strict = pickReadable([182, 156, 118], [255, 255, 255], LIGHT, 4.5);
  const loose = pickReadable([182, 156, 118], [255, 255, 255], LIGHT, 3);
  // A 3:1 requirement should permit a lighter (less altered) shade than 4.5:1.
  assert.ok(contrastRatio(loose, [255, 255, 255]) < contrastRatio(strict, [255, 255, 255]) + 0.01);
});

t("gives up rather than inventing something unreadable", () => {
  // Mid-grey background with a mid-grey token set: nothing clears 4.5:1, and
  // returning null leaves the author's colour instead of a worse guess.
  const c = pickReadable([137, 137, 137], [138, 138, 138], { onBrand: "#8f8f8f", ink: "#8b8b8b" }, 21);
  assert.strictEqual(c, null);
});

console.log("\ncollapseBrokenImageFrames");

t("collapses the wrapper, not just the image", () => {
  const html = `<div class="c-frame-accent__img"><img src="x.webp" onerror="this.style.display='none'"></div>`;
  const r = collapseBrokenImageFrames(html);
  assert.strictEqual(r.fixed, 1);
  assert.ok(/parentElement/.test(r.html), "still only hides the img: " + r.html);
  assert.ok(!/onerror="this\.style\.display='none'"/.test(r.html), "left the original handler");
});

t("stops climbing at a wrapper that has siblings", () => {
  // The guard is children.length===1, so a card with text beside the image keeps
  // its text — only the empty media slot disappears.
  const r = collapseBrokenImageFrames(`<img onerror="this.style.display='none'">`);
  assert.ok(/children\.length===1/.test(r.html), "no single-child guard: " + r.html);
});

t("is a no-op on pages with no such handler", () => {
  const r = collapseBrokenImageFrames(`<div><img src="a.webp"></div>`);
  assert.strictEqual(r.fixed, 0);
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
