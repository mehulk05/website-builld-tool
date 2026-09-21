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

console.log(`\n${pass} passed, ${fail} failed\n`);
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* leave it */ }
process.exit(fail ? 1 : 0);
