// Inline <svg> → image files before the Elementor conversion (lib/gitops/svgAssets.js). Twin Cities Periodontics,
// Dec 2026: 33 graphics shipped as html widgets (heading curves, card icons, quote marks).
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { extractSvgs, extractSiteSvgs } = require("./lib/gitops/svgAssets");

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); console.log(`  ok   ${name}`); pass++; } catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; } };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "svg-"));
const fileOf = (site, html) => fs.readFileSync(path.join(site, html.match(/src="([^"]+\.svg)"/)[1]), "utf8");

t("inline-styled export: currentColor takes the parent's inline colour; the img keeps class, style and size", () => {
  const site = tmp();
  const html = `<html><body><div style="background: rgb(232, 65, 63); color: rgb(255, 255, 255);"><svg class="ic" style="display:block" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M1 1h22"/></svg></div></body></html>`;
  const r = extractSvgs(html, { pageDir: site, siteDir: site });
  assert.strictEqual(r.replaced, 1);
  assert.ok(!/<svg/.test(r.html), "no inline svg left");
  assert.ok(/<img src="assets\/g99-svg\/[0-9a-f]{10}\.svg" alt="" class="ic" style="display:block" width="20" height="20" data-g99-svg="1">/.test(r.html), r.html);
  const svg = fileOf(site, r.html);
  assert.ok(/stroke="rgb\(255, 255, 255\)"/.test(svg) && !/currentColor/i.test(svg), svg);
  assert.ok(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(svg) && !/class=/.test(svg));
});

t("stylesheet paint: a rule on the svg or its paths, var() resolved, from a linked stylesheet", () => {
  const site = tmp();
  fs.mkdirSync(path.join(site, "assets"));
  fs.writeFileSync(path.join(site, "assets", "s.css"), ":root{--red:#E8413F;--gold:#B8945A}.swoosh path{stroke:var(--red)}.ico{color:var(--gold)}.ico:hover{color:#000}@media (max-width:600px){.ico{color:#111}}");
  const html = `<html><head><link rel="stylesheet" href="assets/s.css"></head><body><h2>Title</h2><svg class="swoosh" width="110" height="32" viewBox="0 0 55 16"><path d="M0 8Q27 16 55 8" fill="none"/></svg><span class="ico"><svg viewBox="0 0 24 24" width="24" height="24"><circle r="4" fill="currentColor"/></svg></span></body></html>`;
  const r = extractSvgs(html, { pageDir: site, siteDir: site });
  assert.strictEqual(r.replaced, 2);
  const [a, b] = [...r.html.matchAll(/src="([^"]+)"/g)].map((m) => fs.readFileSync(path.join(site, m[1]), "utf8"));
  assert.ok(/stroke="#E8413F"/.test(a), a);
  assert.ok(/fill="#B8945A"/.test(b), "the resting colour: not :hover, not the phone variant — " + b);
});

t("the same graphic twice is one file; sprites and animated svgs stay inline and are reported", () => {
  const site = tmp();
  const icon = '<svg viewBox="0 0 10 10" width="10" height="10"><path d="M0 0h10" stroke="#000"/></svg>';
  const html = `<html><body>${icon}<p>x</p>${icon}<svg><use href="#i"/></svg><svg viewBox="0 0 1 1"><circle r="1"><animate attributeName="r"/></circle></svg></body></html>`;
  const r = extractSvgs(html, { pageDir: site, siteDir: site });
  assert.strictEqual(r.replaced, 2);
  assert.strictEqual(r.files.length, 1);
  assert.strictEqual(r.keptInline.length, 2);
  assert.strictEqual((r.html.match(/<svg/g) || []).length, 2);
});

t("currentColor with no colour anywhere stays inline (reported), the rest of the page is untouched byte for byte", () => {
  const site = tmp();
  const head = `<html><head><style>p{margin:0}</style></head><body><p data-x='a "b"'>Text &amp; more</p>`;
  const html = `${head}<svg viewBox="0 0 1 1"><path fill="currentColor"/></svg></body></html>`;
  const r = extractSvgs(html, { pageDir: site, siteDir: site });
  assert.strictEqual(r.replaced, 0);
  assert.strictEqual(r.html, html);
  assert.ok(/could not be worked out/.test(r.keptInline[0]));
});

t("a page in a subfolder points at the shared folder; the site run rewrites pages and says what it did", () => {
  const site = tmp();
  fs.mkdirSync(path.join(site, "services"));
  fs.writeFileSync(path.join(site, "services", "a.html"), '<html><body><svg width="8" height="8" viewBox="0 0 8 8"><path stroke="#123456"/></svg></body></html>');
  const r = extractSiteSvgs(site, [{ slug: "a", file: "services/a.html" }]);
  const out = fs.readFileSync(path.join(site, "services", "a.html"), "utf8");
  assert.ok(/src="\.\.\/assets\/g99-svg\/[0-9a-f]{10}\.svg"/.test(out), out);
  assert.strictEqual(r.replaced, 1);
  assert.ok(/1 inline graphic/.test(r.notes[0]));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
