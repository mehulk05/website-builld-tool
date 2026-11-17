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

// TED's per-token rate limit (client 2326, 2026-10-28: six rebuilds failed on the first 429).
test("download waits out TED's 429 (Retry-After) and finishes the design", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dz-"));
  const calls = {};
  const waits = [];
  const r = await PKG.download([{ path: "index.html", url: url(1) }, { path: "assets/a.jpg", url: url(2) }], dir, async (u) => {
    calls[u] = (calls[u] || 0) + 1;
    if (u === url(2) && calls[u] <= 2) return { status: 429, body: Buffer.from(""), retryAfter: "3" };
    return { status: 200, body: Buffer.from(u === url(1) ? "<h1>Home</h1>" : "IMG") };
  }, { sleep: async (ms) => { waits.push(ms); } });
  assert.deepStrictEqual(r.written, ["index.html", "assets/a.jpg"]);
  assert.strictEqual(calls[url(2)], 3);
  assert.deepStrictEqual(waits, [3000, 3000]);
});

test("download gives up with a clear message once the wait budget is spent", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dz-"));
  let asked = 0;
  await assert.rejects(PKG.download([{ path: "index.html", url: url(1) }], dir, async () => {
    asked++;
    return { status: 429, body: Buffer.from(""), retryAfter: null };
  }, { maxRateWaitMs: 12000, sleep: async () => {} }), /kept answering HTTP 429.*index\.html/);
  assert.strictEqual(asked, 3); // 5 s + 5 s fit in 12 s; a third wait would not
});

test("other errors still stop at once (no retry on 404)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dz-"));
  let asked = 0;
  await assert.rejects(PKG.download([{ path: "index.html", url: url(1) }], dir, async () => { asked++; return { status: 404, body: Buffer.from("") }; },
    { sleep: async () => { throw new Error("should not wait"); } }), /HTTP 404 for index\.html/);
  assert.strictEqual(asked, 1);
});

test("fetchVideos also waits out a 429", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dz-"));
  let n = 0;
  const got = await PKG.fetchVideos([{ path: "v/intro.mp4", url: url(9), size: 10 }], dir, async () => (++n === 1
    ? { status: 429, body: Buffer.from(""), retryAfter: "1" } : { status: 200, body: Buffer.from("MP4") }), ["v/intro.mp4"], undefined, { sleep: async () => {} });
  assert.deepStrictEqual(got.written, ["v/intro.mp4"]);
  assert.strictEqual(n, 2);
});

const RL = require("./lib/ted/rate-limit");
const res = (status, retryAfter) => ({ status, headers: { get: (h) => (h.toLowerCase() === "retry-after" ? retryAfter : null) } });

test("TED calls (client info, work) wait out a 429 and return the real answer", async () => {
  const answers = [res(429, "2"), res(429, null), res(200, null)];
  const waits = [];
  const r = await RL.withRetry(async () => answers.shift(), { sleep: async (ms) => { waits.push(ms); } });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(waits, [2000, RL.DEFAULT_RETRY_MS]);
});

test("TED calls stop waiting when the budget is spent and hand back the 429", async () => {
  let n = 0;
  const r = await RL.withRetry(async () => { n++; return res(429, "30"); }, { maxWaitMs: 45000, sleep: async () => {} });
  assert.strictEqual(r.status, 429);
  assert.strictEqual(n, 2); // one 30 s wait fits in 45 s, a second does not
});

test("server.js: every TED call waits out a 429 (one global wrapper); lookups name a 429 they could not outwait", () => {
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  const top = src.indexOf("installFetchRetry([TED_BASE");
  assert.ok(top > 0 && top < src.indexOf("const TED_API_TOKEN"), "installFetchRetry must run right where TED_BASE is defined");
  const info = src.slice(src.indexOf("async function tedGetClientInfo"), src.indexOf("// Stand-in site when a client has no beta URL"));
  assert.ok(/status === 429\) throw new Error\(RL\.RATE_LIMITED\)/.test(info), "the client lookup must not turn a 429 into 'no client'");
  const form = src.slice(src.indexOf("async function tedG99Form"), src.indexOf("/** Each shipped page"));
  assert.ok(/status === 429\) throw new Error/.test(form), "the Growth99 form lookup must name a 429");
});

// Elevate's ship, 2026-10-29: the Growth99 form lookup (its own fetch) got a 429 and failed the ship.
const fakeTarget = (answers) => {
  const seen = [];
  return { seen, target: { fetch: async (u) => { seen.push(String(u)); return answers.length ? answers.shift() : res(200, null); } } };
};

test("installFetchRetry: a TED call that gets 429 waits and is sent again, from any call site", async () => {
  const { seen, target } = fakeTarget([res(429, "1"), res(429, "2")]);
  const waits = [];
  RL.installFetchRetry(["https://ted.growth99.com"], { target, sleep: async (ms) => { waits.push(ms); } });
  const r = await target.fetch("https://ted.growth99.com/api/clients/2326/g99-form", { headers: {} });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(seen.length, 3);
  assert.deepStrictEqual(waits, [1000, 2000]);
});

test("installFetchRetry: other sites are not retried, and a POST to TED is resent after its 429", async () => {
  const other = fakeTarget([res(429, "1")]);
  RL.installFetchRetry(["https://ted.growth99.com"], { target: other.target, sleep: async () => { throw new Error("must not wait"); } });
  assert.strictEqual((await other.target.fetch("https://api.github.com/x")).status, 429);
  assert.strictEqual((await other.target.fetch("https://ted.growth99.com.evil.example/api")).status, 200);
  assert.strictEqual(other.seen.length, 2);
  const post = fakeTarget([res(429, "1")]);
  RL.installFetchRetry(["https://ted.growth99.com/"], { target: post.target, sleep: async () => {} });
  const r = await post.target.fetch("https://ted.growth99.com/api/tasks/1/comments", { method: "POST", body: "{}" });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(post.seen.length, 2);
});

test("installFetchRetry: installing twice does not wrap twice", async () => {
  const { seen, target } = fakeTarget([res(429, "1")]);
  RL.installFetchRetry(["https://ted.growth99.com"], { target, sleep: async () => {} });
  RL.installFetchRetry(["https://ted.growth99.com"], { target, sleep: async () => {} });
  await target.fetch("https://ted.growth99.com/api/x");
  assert.strictEqual(seen.length, 2);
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
  // A live block that holds several of the preview's sections answers for each of their headings.
  assert.deepStrictEqual(compare([{ heading: "our team", words: 60 }], [{ heading: "about us", also: ["our team"], words: 200 }]), []);
});

test("parity: the line says what was measured and guesses no cause", () => {
  const { describe } = require("./lib/qa/rendered-parity");
  assert.deepStrictEqual(describe([{ slug: "contact", problems: [{ heading: "have any questions?", preview: 63, live: 0, why: "not on the live page" }] }]),
    ['contact: "have any questions?" not on the live page (0 of 63 words)']);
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
