// Checks for lib/zip.js. Pure, offline, no keys. Run: node test-zip.js
//
// The property that matters most here is determinism: the gitops push decides
// "nothing to commit" from a staged-tree diff, so a zip that differed run to run
// would manufacture an empty PR on every rebuild.
"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { zipDir, crc32 } = require("./lib/zip");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log("  ok   " + name); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

// A tree with the cases that break naive writers: nested dirs, an incompressible
// blob (deflate grows it), an empty-ish file, UTF-8 in a filename.
const root = fs.mkdtempSync(path.join(os.tmpdir(), "zipsrc-"));
fs.mkdirSync(path.join(root, "assets"), { recursive: true });
fs.writeFileSync(path.join(root, "index.html"), "<h1>hello</h1>".repeat(200));
fs.writeFileSync(path.join(root, "assets", "site.js"), "console.log(1)\n");
fs.writeFileSync(path.join(root, "assets", "noise.bin"), Buffer.from([...Array(64)].map((_, i) => (i * 37 + 11) & 0xff)));
fs.writeFileSync(path.join(root, "assets", "café.txt"), "unicode name");
fs.writeFileSync(path.join(root, "tiny.txt"), "x");

console.log("\ncrc32");

t("matches the known check value", () => {
  // The canonical CRC-32 of "123456789".
  assert.strictEqual(crc32(Buffer.from("123456789")), 0xcbf43926);
});

console.log("\nzipDir");

const zip = zipDir(root, "site");

// All structural assertions run inside Python's zipfile — a real reader, rather
// than our own parser agreeing with our own writer. Only an ASCII verdict crosses
// the process boundary, so the Windows console's codepage cannot corrupt the
// UTF-8 filename check.
t("produces a well-formed archive a real reader accepts", () => {
  const f = path.join(os.tmpdir(), "zt-" + Date.now() + ".zip");
  fs.writeFileSync(f, zip);
  const out = execFileSync("python", ["-c", `
import zipfile
z = zipfile.ZipFile(r'${f}')
assert z.testzip() is None, 'CRC FAIL'
got = sorted(z.namelist())
want = ['site/assets/caf\\u00e9.txt', 'site/assets/noise.bin', 'site/assets/site.js',
        'site/index.html', 'site/tiny.txt']
assert got == want, 'NAMES ' + repr(got)
assert z.read('site/tiny.txt') == b'x', 'CONTENT'
assert z.read('site/assets/caf\\u00e9.txt') == b'unicode name', 'UNICODE CONTENT'
# noise.bin deflates larger than it is, so the writer must have stored it.
assert z.getinfo('site/assets/noise.bin').compress_type == zipfile.ZIP_STORED, 'NOT STORED'
# index.html is highly repetitive, so it must have been deflated.
assert z.getinfo('site/index.html').compress_type == zipfile.ZIP_DEFLATED, 'NOT DEFLATED'
print('OK')
`], { encoding: "utf8" }).trim();
  fs.rmSync(f, { force: true });
  assert.strictEqual(out, "OK", out);
});

t("prefixes every entry so it expands into one folder", () => {
  // A missing prefix scatters files into the extraction cwd. The local file header
  // signature is immediately followed by the entry name, so an unprefixed entry
  // shows up as PK\x03\x04 sitting directly against a bare filename.
  const raw = zip.toString("latin1");
  assert.ok(raw.includes("site/index.html"), "prefix missing from entry names");
  assert.ok(!raw.includes("\x50\x4b\x03\x04index.html"), "unprefixed entry present");
});

t("is byte-identical across runs (idempotency depends on it)", () => {
  const again = zipDir(root, "site");
  assert.ok(zip.equals(again), "two zips of the same tree differed");
});

t("changes when content changes", () => {
  const p = path.join(root, "tiny.txt");
  fs.writeFileSync(p, "y");
  const changed = zipDir(root, "site");
  fs.writeFileSync(p, "x");
  assert.ok(!zip.equals(changed), "zip did not change when a file did");
  assert.ok(zip.equals(zipDir(root, "site")), "restoring content did not restore bytes");
});

t("compresses what is compressible", () => {
  // index.html is 200 identical fragments — if deflate is wired up at all, the
  // archive must land far under the raw byte count.
  const raw = fs.readdirSync(root).concat(["assets/site.js", "assets/noise.bin", "assets/café.txt"])
    .map((f) => { try { return fs.statSync(path.join(root, f)).size; } catch (e) { return 0; } })
    .reduce((a, b) => a + b, 0);
  assert.ok(zip.length < raw, `archive (${zip.length}) not smaller than input (${raw})`);
});

t("refuses a missing directory", () => {
  assert.throws(() => zipDir(path.join(root, "nope"), "x"), /not a directory/);
});

t("refuses an empty directory rather than emitting a stub", () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "zipempty-"));
  assert.throws(() => zipDir(empty, "x"), /nothing to archive/);
  fs.rmSync(empty, { recursive: true, force: true });
});

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
