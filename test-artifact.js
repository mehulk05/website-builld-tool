// Can a designer's zip be trusted enough to write to disk and ship to a client?
//
// This is the only place in the tool that takes a file from outside and writes
// it, and whatever survives here gets converted to Elementor and pushed to a
// client's repository. So the tests are mostly adversarial: the zips a hostile
// or careless upload would contain, and the artifacts that would break quietly
// rather than loudly.
//
// Zips are built by hand here rather than shelled out to a zip tool, because
// the interesting cases (an entry named "../../server.js", a symlink, a bomb)
// are exactly the ones a normal zip tool will not produce.

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { unpack, judgeName, LIMITS } = require("./lib/artifact/unpack");
const { validate } = require("./lib/artifact/validate");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "artifact-test-"));
let n = 0;
const freshDir = () => path.join(TMP, "out" + (++n));

// ---------------------------------------------------------------- zip writer
// Minimal writer: local headers, then a central directory, then the EOCD.
// `unixMode` lets a test claim an entry is a symlink; `store` skips deflate so
// a bomb's ratio can be forced.
function zip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data || "", "utf8");
    const deflated = e.store ? raw : zlib.deflateRawSync(raw, { level: 9 });
    const crc = 0; // never verified by the reader under test

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(e.store ? 0 : 8, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(deflated.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    locals.push(lh, nameBuf, deflated);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(e.store ? 0 : 8, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(deflated.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(((e.unixMode || 0o100644) << 16) >>> 0, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);

    offset += lh.length + nameBuf.length + deflated.length;
  }

  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([Buffer.concat(locals), cdBuf, eocd]);
}

const page = (title, extra = "") => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title></head>
<body><h1>${title}</h1>
<p>${"Real page content. ".repeat(120)}</p>
${extra}
</body></html>`;

const goodSite = (prefix = "") => [
  { name: prefix + "index.html", data: page("Home") },
  { name: prefix + "services.html", data: page("Services") },
  { name: prefix + "about.html", data: page("About") },
  { name: prefix + "contact.html", data: page("Contact") },
  { name: prefix + "assets/site.css", data: "body{margin:0}" },
];

const threw = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };

console.log("\nrefusing hostile entry names");

t("zip slip: ../../server.js is refused and nothing is written", () => {
  const dir = freshDir();
  const msg = threw(() => unpack(zip([...goodSite(), { name: "../../server.js", data: "pwned" }]), dir));
  assert.ok(msg, "the zip was accepted");
  assert.match(msg, /climbs out of the folder/);
  // The whole point of judging before writing: a refusal leaves no partial site.
  assert.ok(!fs.existsSync(dir) || fs.readdirSync(dir).length === 0, "files were written despite the refusal");
});

t("a backslash path climbs out too", () => {
  const msg = threw(() => unpack(zip([...goodSite(), { name: "..\\..\\server.js", data: "x" }]), freshDir()));
  assert.match(String(msg), /climbs out of the folder/);
});

t("absolute and drive paths are refused", () => {
  assert.match(String(threw(() => unpack(zip([...goodSite(), { name: "/etc/passwd", data: "x" }]), freshDir()))), /absolute path/);
  assert.match(String(threw(() => unpack(zip([...goodSite(), { name: "C:/Windows/x.html", data: "x" }]), freshDir()))), /drive path/);
});

t("a symlink entry is refused, never created", () => {
  // 0o120000 is S_IFLNK. An extractor that ignores the mode writes a regular
  // file holding "/etc/passwd", and a later read follows it.
  const msg = threw(() => unpack(zip([...goodSite(), { name: "link.html", data: "/etc/passwd", unixMode: 0o120777 }]), freshDir()));
  assert.match(String(msg), /symbolic link/);
});

t("judgeName is the same rule, callable on its own", () => {
  assert.ok(judgeName("../x"));
  assert.ok(judgeName("/x"));
  assert.ok(judgeName("D:/x"));
  assert.strictEqual(judgeName("assets/img/hero.webp"), null);
});

console.log("\nrefusing bombs and junk");

t("a high expansion ratio is refused", () => {
  // 8MB of zeros deflates to almost nothing — ratio far past the limit.
  const msg = threw(() => unpack(zip([...goodSite(), { name: "bomb.txt", data: Buffer.alloc(8 * 1024 * 1024, 0) }]), freshDir()));
  assert.match(String(msg), /decompression bomb/);
});

t("a non-website file is refused by name, not silently dropped", () => {
  const msg = threw(() => unpack(zip([...goodSite(), { name: "design.psd", data: "x" }]), freshDir()));
  assert.match(String(msg), /not a website file/);
});

t("mac and windows packaging junk is skipped, not refused", () => {
  const dir = freshDir();
  const out = unpack(zip([
    ...goodSite(),
    { name: "__MACOSX/._index.html", data: "junk" },
    { name: ".DS_Store", data: "junk" },
    { name: "Thumbs.db", data: "junk" },
  ]), dir);
  assert.ok(out.skipped.length >= 3, "junk should be reported as skipped: " + JSON.stringify(out.skipped));
  assert.ok(!fs.existsSync(path.join(dir, ".DS_Store")));
});

t("a file that is not a zip says so plainly", () => {
  assert.match(String(threw(() => unpack(Buffer.from("just some text"), freshDir()))), /not a zip archive/);
  assert.match(String(threw(() => unpack(Buffer.alloc(0), freshDir()))), /empty/);
});

console.log("\nunpacking a real zip");

t("a good zip round-trips byte for byte", () => {
  const dir = freshDir();
  const out = unpack(zip(goodSite()), dir);
  assert.strictEqual(out.files.length, 5);
  assert.strictEqual(fs.readFileSync(path.join(dir, "index.html"), "utf8"), page("Home"));
  assert.strictEqual(fs.readFileSync(path.join(dir, "assets/site.css"), "utf8"), "body{margin:0}");
});

t("a single wrapper folder is flattened", () => {
  // Designers zip the folder, not its contents. Without this, every real
  // upload would fail validation for having no top-level index.html.
  const dir = freshDir();
  unpack(zip(goodSite("my-beta-site/")), dir);
  assert.ok(fs.existsSync(path.join(dir, "index.html")), "the wrapper folder was not stripped");
  assert.ok(!fs.existsSync(path.join(dir, "my-beta-site")));
});

t("two top-level folders are NOT flattened", () => {
  // Stripping here would merge two different trees into one.
  const dir = freshDir();
  unpack(zip([...goodSite("site/"), { name: "extra/notes.txt", data: "hello" }]), dir);
  assert.ok(fs.existsSync(path.join(dir, "site", "index.html")));
  assert.ok(fs.existsSync(path.join(dir, "extra", "notes.txt")));
});

console.log("\nvalidation");

t("a good artifact validates clean", () => {
  const dir = freshDir();
  unpack(zip(goodSite()), dir);
  const r = validate(dir);
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.pages.length, 4);
  assert.ok(r.pages.some((p) => p.slug === "home"), "index.html must map to the home slug");
});

t("a missing page is an error", () => {
  const dir = freshDir();
  unpack(zip(goodSite().filter((e) => !e.name.startsWith("about"))), dir);
  const r = validate(dir);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((e) => /about\.html is missing/.test(e)), JSON.stringify(r.errors));
});

t("a page in a subfolder says where it actually is", () => {
  const dir = freshDir();
  unpack(zip([
    ...goodSite().filter((e) => !e.name.startsWith("about")),
    { name: "pages/about.html", data: page("About") },
  ]), dir);
  const r = validate(dir);
  assert.ok(r.errors.some((e) => /must sit at the top level.*pages\/about\.html/.test(e)), JSON.stringify(r.errors));
});

t("a path to the designer's own machine is an error", () => {
  // The failure that survives review: it renders perfectly on their laptop.
  const dir = freshDir();
  unpack(zip([
    ...goodSite().filter((e) => !e.name.startsWith("index")),
    { name: "index.html", data: page("Home", '<img src="D:/work/hero.jpg" alt="hero">') },
  ]), dir);
  const r = validate(dir);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((e) => /local machine/.test(e)), JSON.stringify(r.errors));
});

t("localhost is an error too", () => {
  const dir = freshDir();
  unpack(zip([
    ...goodSite().filter((e) => !e.name.startsWith("index")),
    { name: "index.html", data: page("Home", '<script src="http://localhost:3000/app.js"></script>') },
  ]), dir);
  assert.ok(validate(dir).errors.some((e) => /localhost/.test(e)));
});

t("a referenced file that is not in the zip is an error", () => {
  const dir = freshDir();
  unpack(zip([
    ...goodSite().filter((e) => !e.name.startsWith("index")),
    { name: "index.html", data: page("Home", '<img src="assets/hero-that-was-forgotten.webp" alt="">') },
  ]), dir);
  const r = validate(dir);
  assert.ok(r.errors.some((e) => /not in the zip/.test(e)), JSON.stringify(r.errors));
});

t("nav links between the four pages are not mistaken for missing assets", () => {
  const dir = freshDir();
  unpack(zip([
    ...goodSite().filter((e) => !e.name.startsWith("index")),
    { name: "index.html", data: page("Home", '<a href="/services/">Services</a><a href="about.html">About</a>') },
  ]), dir);
  assert.deepStrictEqual(validate(dir).errors, []);
});

t("a truncated page is an error", () => {
  const dir = freshDir();
  unpack(zip([
    ...goodSite().filter((e) => !e.name.startsWith("index")),
    { name: "index.html", data: "<!doctype html><html><body><h1>cut off" + " x".repeat(1200) },
  ]), dir);
  assert.ok(validate(dir).errors.some((e) => /no closing <\/html>/.test(e)));
});

t("a stub page is an error", () => {
  const dir = freshDir();
  unpack(zip([
    ...goodSite().filter((e) => !e.name.startsWith("index")),
    { name: "index.html", data: "<!doctype html><html><body>tiny</body></html>" },
  ]), dir);
  assert.ok(validate(dir).errors.some((e) => /stub rather than a page/.test(e)));
});

t("external scripts and missing alts warn, but do not block", () => {
  const dir = freshDir();
  unpack(zip([
    ...goodSite().filter((e) => !e.name.startsWith("index")),
    { name: "index.html", data: page("Home", '<script src="https://cdn.example.com/x.js"></script><img src="assets/site.css">') },
  ]), dir);
  const r = validate(dir);
  assert.strictEqual(r.ok, true, "warnings must not block: " + JSON.stringify(r.errors));
  assert.ok(r.warnings.some((w) => /cdn\.example\.com/.test(w)), JSON.stringify(r.warnings));
  assert.ok(r.warnings.some((w) => /alt text/.test(w)), JSON.stringify(r.warnings));
});

t("an empty folder is an error, not a pass", () => {
  const dir = freshDir();
  fs.mkdirSync(dir, { recursive: true });
  const r = validate(dir);
  assert.strictEqual(r.ok, false);
});



// ---- a link is not a missing file ----------------------------------------
// A real contact page carrying <a href="sms:6478044843"> was told its phone
// number was a file it had forgotten to include, and that single false error
// blocked the whole upload. The skip list was a list of schemes somebody had
// thought of; anything newer failed the same way.

t("a link with any URI scheme is not reported as a missing asset", () => {
  const dir = freshDir();
  fs.mkdirSync(dir, { recursive: true });
  const links = ['<a href="sms:6478044843">Text us</a>',
    '<a href="whatsapp://send?phone=1">WhatsApp</a>',
    '<a href="geo:43.6,-79.3">Directions</a>',
    '<a href="tel:+16478044843">Call</a>',
    '<a href="mailto:hi@example.com">Email</a>'].join("");
  for (const f of ["index.html", "services.html", "about.html", "contact.html"]) {
    fs.writeFileSync(path.join(dir, f), page(f, f === "contact.html" ? links : ""));
  }
  const r = validate(dir);
  assert.deepStrictEqual(r.errors, [], "a scheme'd link was mistaken for a file: " + r.errors.join(" | "));
  assert.strictEqual(r.ok, true);
});

t("a blob: url IS still an error — it dies with the tab that made it", () => {
  // The one scheme that must not be skipped. HTML carrying a blob: URL was
  // snapshotted from a running page, and its images resolve nowhere else —
  // which is exactly what a self-extracting bundled export produces.
  const dir = freshDir();
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ["index.html", "services.html", "about.html", "contact.html"]) {
    fs.writeFileSync(path.join(dir, f), page(f,
      f === "index.html" ? '<img src="blob:http://127.0.0.1:8802/7fbe6601-dc4e-428e">' : ""));
  }
  const r = validate(dir);
  assert.strictEqual(r.ok, false, "a blob: url was accepted");
  assert.ok(r.errors.some((e) => /blob:/.test(e)), "the blob url was not named: " + r.errors.join(" | "));
});

// ---- shipping the artifact as a job ---------------------------------------
// The designer's approval used to convert, push and answer inline, so the
// person who clicked was told "pushed for review" and had no way to see whether
// the site ever changed. It is an enhancement JOB now, and these guard the
// shape of it — the source is read rather than the runner executed, because
// running it needs a repo, a GitHub App and a live WordPress site.

const SERVER = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");

t("the enhancement job's steps are in the order the run needs", () => {
  const m = /const ENHANCEMENT_STEPS = \[([\s\S]*?)\];/.exec(SERVER);
  assert.ok(m, "ENHANCEMENT_STEPS is missing");
  const steps = [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
  assert.strictEqual(steps.length, 8, "expected 8 steps, got " + steps.length + ": " + steps.join(" | "));
  // Order is the correctness property here. Re-validating AFTER staging would
  // write a client's repo from an artifact nobody checked; auditing BEFORE the
  // deploy would score the old site and report it as the new one.
  const i = (frag) => steps.findIndex((s) => s.toLowerCase().includes(frag));
  assert.ok(i("re-validate") === 0, "re-validation must be first");
  assert.ok(i("beta site now") < i("stage"), "the before-audit must precede staging");
  assert.ok(i("stage") < i("elementor") || i("stage") < i("convert"), "staging must precede conversion");
  assert.ok(i("merge") < i("deployment"), "the merge must precede the deployment watch");
  assert.ok(i("after-audit") === steps.length - 1, "the after-audit must be last");
});

t("every step has a stable machine key", () => {
  const s = /const ENHANCEMENT_STEPS = \[([\s\S]*?)\];/.exec(SERVER);
  const k = /const ENHANCEMENT_STEP_KEYS = \[([\s\S]*?)\];/.exec(SERVER);
  assert.ok(k, "ENHANCEMENT_STEP_KEYS is missing");
  const steps = [...s[1].matchAll(/"([^"]+)"/g)].length;
  const keys = [...k[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
  // Positionally paired, like JOB_STEP_KEYS. A mismatch would label the wrong
  // step in every screen that reads keys instead of text.
  assert.strictEqual(keys.length, steps, "keys and labels are different lengths");
  assert.strictEqual(new Set(keys).size, keys.length, "duplicate step key: " + keys.join(","));
});

t("the queue knows how to run an enhancement", () => {
  assert.match(SERVER, /enhancement: runEnhancementJob/,
    "the RUNNER map has no entry for the enhancement type, so it would fall through to runJob (a build)");
});

t("the push keeps skipRebind — the guard the whole feature rests on", () => {
  const m = /async function runEnhancementJob[\s\S]*?\n\}/.exec(SERVER);
  assert.ok(m, "runEnhancementJob is missing");
  const body = m[0];
  assert.match(body, /skipRebind: true/,
    "without skipRebind, push-wordpress re-binds GEN/site from the newest generation and ships the machine's pages while reporting success");
  assert.match(body, /format: "gitops"/,
    "without format gitops only the theme is built, and a designer's edit lives in page content");
  assert.match(body, /githubRepo: job\.repo/,
    "the repo must come from the run, never from this deployment's default");
});

t("approve queues the run instead of doing it inline", () => {
  const m = /if \(p === "\/api\/artifact\/approve"[\s\S]*?\n    \}/.exec(SERVER);
  assert.ok(m, "the approve route is missing");
  const route = m[0];
  assert.match(route, /enqueueEnhancementJob/, "approve does not enqueue a job");
  assert.match(route, /jobUrl/, "approve does not hand back a job url for the screen to open");
  assert.ok(!/localApi\("\/api\/push-wordpress"/.test(route),
    "approve still pushes inline — two code paths that both write to a client repo will drift");
});

t("approve refuses what the run cannot recover from", () => {
  const m = /if \(p === "\/api\/artifact\/approve"[\s\S]*?\n    \}/.exec(SERVER);
  const route = m[0];
  // Each of these is cheaper to answer now than four steps into a job.
  assert.match(route, /already shipped/, "no guard against shipping twice");
  assert.match(route, /no longer on disk/, "no guard against a vanished unpack directory");
  assert.match(route, /no repository recorded/, "no guard against a run with no repo");
  assert.match(route, /no beta site URL recorded/, "no guard against a run with no live url");
});

t("the deployment watch is matched to the merge commit", () => {
  const m = /async function runEnhancementJob[\s\S]*?\n\}/.exec(SERVER);
  // "the latest run on main" can be an older, already-green deploy, which
  // reports a false success for a merge that has not deployed yet.
  assert.match(m[0], /select\(\.headSha/, "the deployment watch does not pin the run to a SHA");
  assert.ok(!/pr-status/.test(m[0]),
    "there should be no CI wait: a gitops repo's deploy check only goes green on main, so waiting on the PR branch times out");
});

t("the designer's screen sends them to the run", () => {
  const html = fs.readFileSync(path.join(__dirname, "public", "artifact.html"), "utf8");
  assert.match(html, /location\.href = b\.jobUrl/, "approving does not open the job page");
});


// ---- a designer's own images have to be reachable -------------------------
// "assets/hero.jpg" is correct inside the zip and wrong everywhere the artifact
// is shown: the preview answered asset requests with index.html (a browser
// asking for a JPEG got 96kb of HTML), and the shipped page is an Elementor
// widget on a WordPress site at another origin, where a relative path 404s.

const ASSETS = require("./lib/artifact/assets");

t("local asset references are pointed at the artifact route", () => {
  const r = ASSETS.rewriteAssets('<img src="assets/hero.jpg">', ASSETS.assetBase(16));
  assert.match(r.html, /src="\/artifact-assets\/16\/assets\/hero\.jpg"/);
  assert.strictEqual(r.rewritten, 1);
});

t("everything already resolvable is left alone", () => {
  // Rewriting any of these would either break a working image or bury a defect.
  const cases = [
    '<img src="https://cdn.example.com/x.jpg">',
    '<img src="//cdn.example.com/x.jpg">',
    '<img src="data:image/png;base64,AAA">',
    // blob: is broken, but the VALIDATOR reports it — hiding it here would mean
    // shipping a page whose images die with the tab that made them.
    '<img src="blob:http://127.0.0.1/abc">',
  ];
  for (const c of cases) {
    const r = ASSETS.rewriteAssets(c, ASSETS.assetBase(16));
    assert.strictEqual(r.html, c, "rewrote something it should not have: " + c);
    assert.strictEqual(r.rewritten, 0);
  }
});

t("page links stay page links", () => {
  // The four pages are nav, and rewriteNav owns them. Sending index.html
  // through the asset route would break every link in the header.
  const r = ASSETS.rewriteAssets('<a href="about.html">About</a><a href="index.html#top">Home</a>', ASSETS.assetBase(16));
  assert.match(r.html, /href="about\.html"/);
  assert.match(r.html, /href="index\.html#top"/);
  assert.strictEqual(r.rewritten, 0);
});

t("srcset and CSS url() are rewritten too, not just src", () => {
  // Images hide in more places than <img src>; missing one of these is a
  // half-working page, which is harder to spot than a broken one.
  const r = ASSETS.rewriteAssets(
    '<img srcset="assets/a.png 1x, assets/b.png 2x">' +
    '<div style="background-image:url(assets/bg.jpg)"></div>' +
    '<style>.h{background:url("assets/deep/c.png")}</style>', ASSETS.assetBase(9));
  assert.match(r.html, /\/artifact-assets\/9\/assets\/a\.png 1x/);
  assert.match(r.html, /\/artifact-assets\/9\/assets\/b\.png 2x/);
  assert.match(r.html, /url\(\/artifact-assets\/9\/assets\/bg\.jpg\)/);
  assert.match(r.html, /\/artifact-assets\/9\/assets\/deep\/c\.png/);
  assert.strictEqual(r.rewritten, 4);
});

t("an already-encoded filename is not encoded twice", () => {
  // "my%20file.png" encoded again is "my%2520file.png", and the route would
  // then look for a file with a literal "%20" in its name.
  const r = ASSETS.rewriteAssets('<img src="assets/my%20file.png">', ASSETS.assetBase(3));
  assert.match(r.html, /assets\/my%20file\.png/);
  assert.ok(!/%2520/.test(r.html), "double-encoded: " + r.html);
});

t("the shipped page gets an ABSOLUTE url, the preview a relative one", () => {
  // The shipped HTML is read from the client's domain. A root-relative path
  // would look for the image on THEIR server.
  const abs = ASSETS.rewriteAssets('<img src="assets/x.jpg">', "https://buildtool.gogroth.com" + ASSETS.assetBase(16));
  assert.match(abs.html, /src="https:\/\/buildtool\.gogroth\.com\/artifact-assets\/16\/assets\/x\.jpg"/);
  const rel = ASSETS.rewriteAssets('<img src="assets/x.jpg">', ASSETS.assetBase(16));
  assert.match(rel.html, /src="\/artifact-assets\/16\//);
});

t("the preview rewrites assets BEFORE nav, or nav links are eaten", () => {
  // rewriteNav turns "about.html" into "/preview/artifact/16/about", which is
  // root-relative and looks exactly like an asset path. Run the passes the
  // other way round and every nav link becomes
  // "/artifact-assets/16/preview/artifact/16/about". The Renovo page that
  // caught this had only in-page anchors, so it very nearly shipped.
  const NAV = require("./lib/history/preview");
  const page = '<a href="about.html">About</a><img src="assets/x.jpg">';
  const have = ["home", "services", "about", "contact"];
  const url = (s) => "/preview/artifact/16/" + (s === "home" ? "" : s);

  const assetsFirst = NAV.rewriteNav(ASSETS.rewriteAssets(page, ASSETS.assetBase(16)).html, "", 0, have, url).html;
  assert.match(assetsFirst, /href="\/preview\/artifact\/16\/about"/, "nav link did not survive");
  assert.match(assetsFirst, /src="\/artifact-assets\/16\/assets\/x\.jpg"/, "asset was not rewritten");

  // And the server does it in that order.
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  const m = /const pointed = ARTIFACT_ASSETS\.rewriteAssets\(stored[\s\S]{0,500}?rewriteNav\(pointed/.exec(src);
  assert.ok(m, "the artifact preview no longer runs the asset pass before rewriteNav");
});


t("the asset route refuses a path that climbs out of the artifact", () => {
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  const m = /if \(p\.startsWith\("\/artifact-assets\/"\)\)[\s\S]*?\n    \}/.exec(src);
  assert.ok(m, "the asset route is missing");
  // The unpacker already refused "..", but this path comes from a URL a
  // stranger can type, so it is checked again where it is used.
  assert.match(m[0], /full !== root && !full\.startsWith\(root \+ path\.sep\)/,
    "the asset route does not check containment");
  assert.ok(!/x-admin-key/.test(m[0]),
    "the asset route must stay public — a visitor loading the client's beta site has no admin key");
});


// ---- a designer's images into the client's own media library ---------------
// Settled by three deploys against the live beta site, not by reading docs:
//   - committing to resources/media alone does NOT ingest (29 pairs in the
//     repo, 4 in the library — only the referenced ones);
//   - "media:<ref>" inside a raw <img src> does NOT resolve: the deploy went
//     green and the page shipped src="media:…" verbatim to the browser;
//   - a STRUCTURED ref DOES ingest it (media id 137);
//   - and {{SITE_URL}}/wp-content/uploads/<yyyy>/<mm>/<file>.webp then works
//     anywhere, including inside raw HTML.

const MEDIA = require("./lib/artifact/media");

t("a ref is named for what the picture is, then the business and place", () => {
  // The filename becomes the media item's title in the client's library, and
  // "unpacked-023188aca50d" tells nobody anything.
  const taken = new Set();
  const ref = MEDIA.refName("Botox bundle", "assets/unpacked-023188aca50d.jpg", "NUVO Aesthetics Clinic", "Lehi UT", taken);
  assert.match(ref, /^botox-bundle-nuvo-aesthetics-clinic-lehi-ut$/);
});

t("two images with the same alt text do not collide", () => {
  const taken = new Set();
  const a = MEDIA.refName("Hero", "a.jpg", "Biz", "", taken);
  const b = MEDIA.refName("Hero", "b.jpg", "Biz", "", taken);
  assert.notStrictEqual(a, b, "the second ref reused the first name: " + a);
});

t("a ref with no alt text still gets a usable name", () => {
  const taken = new Set();
  const ref = MEDIA.refName("", "assets/unpacked-023188aca50d.jpg", "Biz", "", taken);
  assert.ok(ref.length > 3 && !ref.startsWith("-"), "unusable ref: " + ref);
});

t("the uploads url is the shape WordPress actually serves", () => {
  // Measured: this exact URL returned 200 image/webp once the image was ingested.
  const u = MEDIA.uploadsUrl("botox-bundle-nuvo", "2026/09");
  assert.strictEqual(u, "{{SITE_URL}}/wp-content/uploads/2026/09/botox-bundle-nuvo.webp");
});

t("the sidecar carries exactly the four fields the reconciler reads", () => {
  const s = JSON.parse(MEDIA.sidecar({ ref: "r", file: "r.webp", alt: "A" }));
  assert.deepStrictEqual(Object.keys(s).sort(), ["alt", "caption", "file", "ref"]);
  assert.strictEqual(s.file, "r.webp");
});

t("an anchor is a structured ref, because a raw one does not resolve", () => {
  const w = MEDIA.anchorWidgets([{ ref: "r", file: "r.webp", alt: "A" }], "2026/09")[0];
  assert.strictEqual(w.widgetType, "image", "an html widget would not ingest anything");
  assert.strictEqual(w.settings.image.id, "media:r");
  assert.strictEqual(w.settings.image.source, "library");
  assert.match(w.settings.image.url, /^\{\{SITE_URL\}\}\/wp-content\/uploads\//);
});

t("svg is drawn as a WebP — WordPress refuses an SVG upload, and leaving it lost every design mark", () => {
  // White Orchid, 9 Nov 2026: "skipped: assets/mark-gold.svg (.svg is not converted)" — the marks went missing.
  // test-design-media.js checks the drawn file.
  assert.ok(MEDIA.CONVERTIBLE.has(".svg"));
  assert.ok(MEDIA.CONVERTIBLE.has(".png") && MEDIA.CONVERTIBLE.has(".jpg"));
});

t("the anchor placer prefers a page the repo has, and can make its own", () => {
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  const m = /function placeMediaAnchors[\s\S]*?\n\}/.exec(src);
  assert.ok(m, "placeMediaAnchors is missing");
  assert.match(m[0], /optimization-test/, "it does not look for the existing page");
  assert.match(m[0], /g99-media/, "it has no fallback page of its own");
  // Re-shipping must not pile another copy of every image onto the page.
  assert.match(m[0], /startsWith\("g99med"\)/, "old anchors are not removed before adding new ones");
});

t("the ship path no longer points images at the build tool", () => {
  // An artifact's unpack directory does not survive a container restart, so
  // those URLs go dead and take the client's images with them.
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  const m = /async function runEnhancementJob[\s\S]*?\n\}/.exec(src);
  assert.ok(m, "runEnhancementJob is missing");
  assert.ok(!/G99_TOOL_PUBLIC_URL \+ ARTIFACT_ASSETS\.assetBase/.test(m[0]),
    "the ship path still rewrites images to a build-tool URL");
  assert.match(m[0], /localiseArtifactImages/, "the ship path does not localise the images");
});


// ---- self-extracting exports ----------------------------------------------
// A design tool can export a page that is 99.9% JavaScript: the document is
// gzipped inside a script and unpacked at load. A browser shows it; the
// converter does not, and it DELETES every <script> before converting, so what
// shipped from one was the loader stub — an SVG reading "R" and "Unpacking...".
// Measured on that export: 69 characters of static text against 3,953 rendered.

const RENDER = require("./lib/artifact/render");

const bundledPage = '<!doctype html><html><head><title>x</title></head><body>' +
  '<div id="__bundler_thumbnail"><svg><text>R</text></svg></div>' +
  '<div id="__bundler_loading">Unpacking...</div>' +
  '<script>' + "x".repeat(50000) + '</scr' + 'ipt></body></html>';

t("a bundled page is detected by BOTH halves, not one", () => {
  const v = RENDER.isBundled(bundledPage);
  assert.strictEqual(v.bundled, true);
  assert.ok(v.textLength < RENDER.MIN_STATIC_TEXT, "static text should be tiny: " + v.textLength);
  assert.ok(v.biggestScript >= RENDER.BUNDLE_SCRIPT_BYTES);
});

t("a normal page is left alone even when it carries a big script", () => {
  // Re-rendering a page that already says something risks catching an
  // animation mid-flight, for no gain.
  const normal = page("Home", "<p>" + "Real sentences about the clinic. ".repeat(40) + "</p>"
    + "<script>" + "y".repeat(50000) + "</scr" + "ipt>");
  assert.strictEqual(RENDER.isBundled(normal).bundled, false);
});

t("a sparse page with no big script is not mistaken for a bundle", () => {
  assert.strictEqual(RENDER.isBundled("<!doctype html><html><body><p>Hi</p></body></html>").bundled, false);
});

t("cross-page links are repointed by WORD, not by similarity", () => {
  // A flattened export links to its own filenames, which do not survive into
  // the four we ship, so every one of them is dead until repointed.
  const dir = freshDir();
  fs.mkdirSync(dir, { recursive: true });
  const pages = [{ slug: "home", file: "index.html" }, { slug: "services", file: "services.html" },
    { slug: "about", file: "about.html" }, { slug: "contact", file: "contact.html" }];
  const links = '<a href="Renovo Homepage.dc.html#book">Book</a>' +
    '<a href="Renovo About Us.dc.html">About</a>' +
    '<a href="Renovo Specials.dc.html">Specials</a>' +
    '<a href="Renovo Financing.dc.html">Financing</a>' +
    '<a href="https://example.com/x.html">External</a><a href="#top">Top</a>';
  for (const p of pages) fs.writeFileSync(path.join(dir, p.file), page(p.slug, links));
  const r = RENDER.relinkPages(dir, pages);
  const out = fs.readFileSync(path.join(dir, "index.html"), "utf8");

  assert.match(out, /href="index\.html#book"/, "the fragment must survive the rewrite");
  assert.match(out, /href="about\.html"/);
  assert.match(out, /href="services\.html"/, "Specials is the services page");
  // Financing matches none of the four. Inventing a destination would send a
  // visitor somewhere the designer did not choose, so it is left for the
  // validator to report.
  assert.match(out, /href="Renovo Financing\.dc\.html"/, "an unmatched target was silently redirected");
  assert.ok(r.unmatched.includes("Renovo Financing.dc.html"), "the unmatched target was not reported");
  assert.match(out, /href="https:\/\/example\.com\/x\.html"/, "an external link was rewritten");
  assert.match(out, /href="#top"/);
});

t("a missing PAGE warns, a missing ASSET still fails", () => {
  // Four pages is the contract, so an export that also had a Financing page
  // will always link to one — that is a dead link to fix, not a reason to
  // refuse the ship. A missing image is a hole in the design and nothing else
  // can fix it.
  const dir = freshDir();
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ["index.html", "services.html", "about.html", "contact.html"]) {
    fs.writeFileSync(path.join(dir, f), page(f,
      f === "index.html" ? '<a href="financing.html">Financing</a><img src="assets/missing.jpg">' : ""));
  }
  const r = validate(dir);
  assert.strictEqual(r.ok, false, "the missing image should still fail");
  assert.ok(r.errors.some((e) => /missing\.jpg/.test(e)), "the missing asset was not an error");
  assert.ok(!r.errors.some((e) => /financing\.html/.test(e)), "a dead page link was treated as an error");
  assert.ok(r.warnings.some((w) => /financing\.html/.test(w)), "the dead page link was not reported at all");
});

t("flattening happens before the image pass, and in the job not the upload", () => {
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  const m = /async function runEnhancementJob[\s\S]*?\n\}/.exec(src);
  assert.ok(m, "runEnhancementJob is missing");
  const body = m[0];
  const render = body.indexOf("renderBundledPages");
  const media = body.indexOf("localiseArtifactImages");
  assert.ok(render > -1, "the job never flattens a bundled export");
  assert.ok(media > -1 && render < media,
    "the render must come first — the unpacker only hands its images to the DOM, and they become files during it");
});

console.log(`\n${pass} passed, ${fail} failed\n`);
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* leave it */ }
process.exit(fail ? 1 : 0);
