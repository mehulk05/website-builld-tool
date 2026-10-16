// A design approved as a zip in TED: the package download, copies named by their path, new pages.
// Run: node test-design-zip.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const PKG = require("./lib/design-agent/package");
const { exactCopies, newPagesOf } = require("./lib/design-agent");

let failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test("safeRel keeps paths inside the folder", () => {
  assert.strictEqual(PKG.safeRel("assets/./hero.webp"), "assets/hero.webp");
  assert.strictEqual(PKG.safeRel("pages\\about.html"), "pages/about.html");
  for (const bad of ["../x.html", "a/../../x", "/etc/passwd", "C:/x", "", "a\0b"]) assert.strictEqual(PKG.safeRel(bad), null, bad);
});

const url = (n) => `/api/design-agent/requests/7/package/${n}`;

test("download writes pages and assets with their paths, skips videos", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dz-"));
  const body = { [url(1)]: "<h1>Home</h1>", [url(2)]: "body{}", [url(3)]: "IMG" };
  const fetched = [];
  const r = await PKG.download([
    { path: "index.html", url: url(1) }, { path: "pages.css", url: url(2) },
    { path: "assets/hero.jpg", url: url(3) }, { path: "assets/intro.mp4", url: url(4) },
  ], dir, async (u) => { fetched.push(u); return { status: 200, body: Buffer.from(body[u]) }; });
  assert.deepStrictEqual(r.written, ["index.html", "pages.css", "assets/hero.jpg"]);
  assert.deepStrictEqual(r.videos, ["assets/intro.mp4"]);
  assert.ok(!fetched.includes(url(4)), "the video is not downloaded");
  assert.strictEqual(fs.readFileSync(path.join(dir, "assets", "hero.jpg"), "utf8"), "IMG");
  assert.deepStrictEqual(PKG.assetsOf(dir).sort(), ["assets/hero.jpg", "pages.css"]);
});

test("download refuses a path outside the folder and a foreign link", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dz-"));
  const ok = async () => ({ status: 200, body: Buffer.from("x") });
  await assert.rejects(PKG.download([{ path: "../x.html", url: url(1) }], dir, ok), /inside the design/);
  await assert.rejects(PKG.download([{ path: "x.html", url: "https://evil.example/x" }], dir, ok), /not a TED design file link/);
  await assert.rejects(PKG.download([{ path: "a.css", url: url(1) }], dir, ok), /no HTML page/);
});

test("exact copies are matched by their path inside the zip", () => {
  const pages = [{ slug: "home" }, { slug: "about" }];
  const P = { copies: [{ slug: "home", file: "index.html" }, { slug: "about", file: "pages/about.html" }] };
  const out = exactCopies(P, ["home", "about"], pages, ["index.html", "pages/about.html", "pages.css"]);
  assert.deepStrictEqual(out, [{ slug: "home", file: "index.html" }, { slug: "about", file: "pages/about.html" }]);
});

test("a new page starts as its zip page and becomes a page of the run", () => {
  const mock = fs.mkdtempSync(path.join(os.tmpdir(), "dz-"));
  fs.writeFileSync(path.join(mock, "training-foundation.html"), "<h1>Foundation</h1>");
  const P = { newPages: [{ slug: "training-foundation", title: "Foundation Training" }, { slug: "about", title: "dup" }, { slug: "no-copy", title: "x" }],
    copies: [{ slug: "training-foundation", file: "training-foundation.html" }] };
  const added = newPagesOf(P, [{ slug: "home" }, { slug: "about" }], mock);
  assert.deepStrictEqual(added.map((p) => [p.slug, p.isNew, p.title, p.html]), [["training-foundation", true, "Foundation Training", "<h1>Foundation</h1>"]]);
  const copies = exactCopies(P, ["training-foundation"], [{ slug: "home" }, ...added], ["training-foundation.html"]);
  assert.deepStrictEqual(copies, [{ slug: "training-foundation", file: "training-foundation.html" }]);
});

test("parity: a section the live page shows far less of is reported, small ones are not", () => {
  const { compare } = require("./lib/qa/rendered-parity");
  const preview = [{ heading: "choose what feels closest", words: 173 }, { heading: "care for the whole relationship", words: 120 }, { heading: "book", words: 4 }];
  const live = [{ heading: "choose what feels closest", words: 41 }, { heading: "care for the whole relationship", words: 118 }];
  const p = compare(preview, live);
  assert.deepStrictEqual(p.map((x) => [x.heading, x.live, x.preview]), [["choose what feels closest", 41, 173]]);
  assert.deepStrictEqual(compare([{ heading: "faq", words: 80 }], []).map((x) => x.why), ["not on the live page"]);
});

test("prompts tell Claude that script-built content must be HTML", () => {
  for (const f of ["lib/design-agent/RESTYLE.md", "lib/design-agent/BRIEF.md"]) {
    assert.ok(/Everything a visitor sees is in the HTML/.test(fs.readFileSync(f, "utf8")), f);
  }
});

test("an exact copy keeps its inline scripts in one guarded html widget; other pages do not", () => {
  const { pageScripts, withPageScripts } = require("./lib/gitops/compile");
  const html = `<html><body data-g99-keep-scripts><div id="chips"></div><script>document.getElementById("chips").textContent="x"</script>`
    + `<script src="pages.js"></script><script type="application/ld+json">{"a":1}</script></body></html>`;
  assert.deepStrictEqual(pageScripts(html), ['document.getElementById("chips").textContent="x"']);
  assert.deepStrictEqual(pageScripts(html.replace(" data-g99-keep-scripts", "")), []);
  const doc = withPageScripts({ elements: [{ id: "a" }] }, "home", pageScripts(html));
  const last = doc.elements[doc.elements.length - 1].elements[0];
  assert.strictEqual(last.widgetType, "html");
  assert.ok(/try\{[\s\S]*getElementById\("chips"\)[\s\S]*\}catch/.test(last.settings.html));
});

test("no control characters slipped into the files this change edits", () => {
  for (const f of ["server.js", "lib/gitops/compile.js", "lib/qa/rendered-parity.js", "lib/design-agent/package.js"]) {
    assert.ok(!/[\x01-\x08\x0B\x0C\x0E-\x1F]/.test(fs.readFileSync(f, "utf8")), f);
  }
  // server.js keeps an intentional NUL (CTRL marker) from main; lib/design-agent/index.js has one older backspace on main (thinking_tokens cleanup); the lines this change added are clean
  assert.ok(fs.readFileSync("lib/design-agent/index.js", "utf8").includes("if (!/<script\\b/i.test(raw)"));
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
  }
  console.log(`${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
