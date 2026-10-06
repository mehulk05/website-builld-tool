// Putting a build's site folder back from the history database (lib/sitegen/site-restore.js).
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const R = require("./lib/sitegen/site-restore");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

// The :root block the agent writes (prodteam.gogroth.com v10, trimmed).
const HOME = `<html><head><style>:root{--brand:#e8ca88;--brand-deep:#8f6e2f;--ink:#4a323d;--cream:#fcf9f2;--bg:#fffefd;--band:#35242c;
--display:"Noto Serif Display",Georgia,serif;--body:"Outfit",system-ui,sans-serif}</style></head>
<body><img src="https://cdn.x.com/a.jpg"><div style="background:url(https://cdn.x.com/b.webp?w=800)"></div></body></html>`;

t("tokens come back from the home page's CSS variables and photos", () => {
  const tok = R.tokensFromPages([{ slug: "home", html: HOME }, { slug: "about", html: '<img src="https://cdn.x.com/c.png">' }]);
  assert.deepStrictEqual(tok.colors, { brand: "#e8ca88", ink: "#4a323d", cream: "#fcf9f2", bg: "#fffefd", inkBand: "#35242c" });
  assert.deepStrictEqual(tok.fonts, { display: "Noto Serif Display", body: "Outfit" });
  assert.deepStrictEqual(tok.images.sort(), ["https://cdn.x.com/a.jpg", "https://cdn.x.com/b.webp?w=800", "https://cdn.x.com/c.png"]);
});

t("the folder is written with home as index.html, and a bad slug never leaves it", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "restore-"));
  const n = R.restoreSiteDir(dir, [{ slug: "home", html: HOME }, { slug: "botox", html: "<p>b</p>" }, { slug: "../evil", html: "x" }], "/*js*/");
  assert.strictEqual(n, 2);
  assert.ok(fs.existsSync(path.join(dir, "index.html")) && fs.existsSync(path.join(dir, "botox.html")));
  assert.strictEqual(fs.readFileSync(path.join(dir, "assets", "site.js"), "utf8"), "/*js*/");
  assert.ok(!fs.existsSync(path.join(dir, "..", "evil.html")));
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); pass++; console.log("  ok  ", name); }
    catch (e) { fail++; console.log("  FAIL", name, "\n      ", e.message); }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
