// Design pictures the old uploader never shipped: SVGs, and pictures the CSS draws (url(...)).
// White Orchid / Magnolia, 9 Nov 2026: orchid marks, the "W" watermark, marble, dark and silk textures missing.
"use strict";
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const M = require("./lib/artifact/media");
let pass = 0, fail = 0;
async function t(name, fn) { try { await fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.stack); } }

(async () => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), "g99-dmedia-"));
  fs.mkdirSync(path.join(site, "assets"), { recursive: true });
  fs.writeFileSync(path.join(site, "assets", "mark.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="18" fill="#B4996A"/></svg>');
  const png = await require("sharp")({ create: { width: 8, height: 8, channels: 3, background: "#eee" } }).png().toBuffer();
  fs.writeFileSync(path.join(site, "assets", "silk.png"), png);
  fs.writeFileSync(path.join(site, "index.html"), `<html><head><style>.sec{background:url("assets/silk.png")}.ft::after{background:url(assets/mark.svg) no-repeat}.x{background:url(https://cdn.example.com/a.png)}.y{background:url(data:image/png;base64,AAA)}</style></head>
<body><img class="mark" src="assets/mark.svg" alt=""><div style="background-image:url('./assets/silk.png')"></div></body></html>`);
  const r = await M.localiseArtifactImages(site, [{ file: "index.html", slug: "home" }], { businessName: "Orchid" });
  const out = fs.readFileSync(path.join(site, "index.html"), "utf8");

  await t("an SVG is shipped as a WebP with its transparency", async () => {
    const svg = r.media.find((m) => m.src === "assets/mark.svg");
    assert.ok(svg, "the svg was uploaded: " + r.skipped.join("; "));
    const meta = await require("sharp")(svg.buf).metadata();
    assert.strictEqual(meta.format, "webp");
    assert.ok(meta.hasAlpha);
  });
  await t("pictures the CSS draws are uploaded and the CSS points at them (style blocks and style attributes)", () => {
    assert.strictEqual(r.media.length, 2, r.media.map((m) => m.src).join(", "));
    assert.ok(!/url\(\s*['"]?(?:\.\/)?assets\//.test(out), out);
    assert.strictEqual((out.match(/url\(["']?\{\{SITE_URL\}\}\/wp-content\/uploads\//g) || []).length, 3);
  });
  await t("addresses that already resolve are left alone", () => {
    assert.ok(out.includes("url(https://cdn.example.com/a.png)") && out.includes("url(data:image/png;base64,AAA)"));
  });
  await t("the <img> of the SVG points at the upload too", () => {
    assert.ok(/<img class="mark" src="\{\{SITE_URL\}\}\/wp-content\/uploads\/[^"]+\.webp"/.test(out), out);
  });
  fs.rmSync(site, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
