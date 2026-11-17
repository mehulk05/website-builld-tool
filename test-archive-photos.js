"use strict";
// node test-archive-photos.js - photos that come in a .zip or a Google Drive folder
// (lib/unzip.js, lib/ted/archive-photos.js) and how the planner sees them.
// Needs sharp (a dependency); the real Gentle Giant zips are checked by hand.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { zipDir } = require("./lib/zip");
const UNZIP = require("./lib/unzip");
const A = require("./lib/ted/archive-photos");
const U = require("./lib/ted/understand");
let sharp = null;
try { sharp = require("sharp"); } catch (_) { /* tests that need it are skipped */ }

let pass = 0, fail = 0, skip = 0;
const t = async (name, fn, needsSharp = false) => {
  if (needsSharp && !sharp) { skip++; console.log("  skip", name, "(no sharp)"); return; }
  try { await fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n      ", e.stack.split("\n").slice(0, 2).join("\n       ")); }
};

const png = (r, g, b, w = 40, h = 30) => sharp({ create: { width: w, height: h, channels: 3, background: { r, g, b } } }).png().toBuffer();
async function makeZip(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zip-src-"));
  for (const [name, buf] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), buf); }
  return zipDir(dir);
}

(async () => {
  // ---- unzip ----------------------------------------------------------------------------
  await t("unzip: pictures in folder order; junk, documents and duplicates handled", async () => {
    const red = await png(255, 0, 0), blue = await png(0, 0, 255);
    const zip = await makeZip({
      "Before and After/Photo 10.png": red, "Before and After/Photo 2.png": blue, "Before and After/notes.txt": Buffer.from("hi"),
      "__MACOSX/Before and After/._Photo 2.png": Buffer.from("junk"), "Before and After/.DS_Store": Buffer.from("x"),
    });
    const r = UNZIP.imagesFromZip(zip);
    assert.deepStrictEqual(r.images.map((i) => i.base), ["Photo 2.png", "Photo 10.png"], "natural order, junk gone");
    assert.ok(r.images[0].buf.equals(blue) && r.images[1].buf.equals(red), "bytes come back exactly");
    assert.deepStrictEqual(r.skipped, [{ name: "Before and After/notes.txt", why: "not a picture" }]);
  }, true);
  await t("unzip: not a zip, a damaged one, and a hostile name", async () => {
    assert.throws(() => UNZIP.imagesFromZip(Buffer.from("not a zip at all, just text............")), /not a zip/);
    const zip = await makeZip({ "a.png": await png(1, 2, 3) });
    assert.throws(() => UNZIP.imagesFromZip(zip.subarray(0, zip.length - 30)), /not a zip|damaged/);
  }, true);
  await t("unzip: a stored entry with a hostile name, and a zip bomb guard", () => {
    // Hand-made: one stored entry "../../x.jpg" with 4 bytes. Its name is only a name:
    // nothing is ever written to disk from an archive.
    const data = Buffer.from([1, 2, 3, 4]);
    const name = Buffer.from("../../x.jpg");
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(0, 8); local.writeUInt32LE(4, 18); local.writeUInt32LE(4, 22); local.writeUInt16LE(name.length, 26);
    const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(0, 10); cen.writeUInt32LE(4, 20); cen.writeUInt32LE(4, 24); cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(0, 42);
    const body = Buffer.concat([local, name, data]);
    const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10); eocd.writeUInt32LE(46 + name.length, 12); eocd.writeUInt32LE(body.length, 16);
    const zip = Buffer.concat([body, cen, name, eocd]);
    const r = UNZIP.imagesFromZip(zip);
    assert.ok(r.images[0].buf.equals(data));
    assert.strictEqual(r.images[0].name, "../../x.jpg");
    assert.strictEqual(r.images[0].base, "x.jpg");
    // Claims 1 KB, inflates to much more: refused.
    const bomb = zlib.deflateRawSync(Buffer.alloc(5e6));
    assert.throws(() => UNZIP.readEntry(Buffer.concat([local, name, bomb]), { offset: 0, compressed: bomb.length, size: 1024, method: 8 }));
  });

  // ---- Drive folders -----------------------------------------------------------------
  await t("driveFolderId: folders yes, files no", () => {
    assert.strictEqual(A.driveFolderId("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUv?usp=sharing"), "1AbCdEfGhIjKlMnOpQrStUv");
    assert.strictEqual(A.driveFolderId("https://drive.google.com/drive/u/0/folders/1AbCdEfGhIjKlMnOpQrStUv"), "1AbCdEfGhIjKlMnOpQrStUv");
    assert.strictEqual(A.driveFolderId("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view"), null);
    assert.strictEqual(A.driveFolderId("https://example.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUv"), null);
  });
  const folderHtml = `<div class="flip-entries">
    <div class="flip-entry" id="entry-1aaaaaaaaaaaaaaaaaaaa" tabindex="0"><div class="flip-entry-info"><a href="https://drive.google.com/file/d/1aaaaaaaaaaaaaaaaaaaa/view?usp=drive_web"><div class="flip-entry-title">Before 1.jpg</div></a></div></div>
    <div class="flip-entry" id="entry-1bbbbbbbbbbbbbbbbbbbb" tabindex="0"><div class="flip-entry-info"><a href="https://drive.google.com/file/d/1bbbbbbbbbbbbbbbbbbbb/view"><div class="flip-entry-title">After 1.jpg</div></a></div></div>
    <div class="flip-entry" id="entry-1cccccccccccccccccccc" tabindex="0"><div class="flip-entry-info"><a href="https://drive.google.com/drive/folders/1cccccccccccccccccccc"><div class="flip-entry-title">Old ones</div></a></div></div>
    <div class="flip-entry" id="entry-1dddddddddddddddddddd" tabindex="0"><div class="flip-entry-info"><a href="https://drive.google.com/file/d/1dddddddddddddddddddd/view"><div class="flip-entry-title">Consent form.pdf</div></a></div></div></div>`;
  await t("parseFolderView: files and sub-folders of a shared folder page", () => {
    assert.deepStrictEqual(A.parseFolderView(folderHtml).map((f) => [f.name, f.folder]), [["Before 1.jpg", false], ["After 1.jpg", false], ["Old ones", true], ["Consent form.pdf", false]]);
  });

  // ---- gathering and numbering --------------------------------------------------------
  await t("gatherPhotos: a zip by URL and a Drive folder; duplicates once; problems said plainly", async () => {
    const red = await png(255, 0, 0), green = await png(0, 255, 0), blue = await png(0, 0, 255);
    const zip = await makeZip({ "B&A/1 man.png": red, "B&A/2 woman.png": green, "B&A/2 woman(1).png": green, "B&A/readme.txt": Buffer.from("x") });
    const ok = (buf, type = "image/png") => ({ ok: true, status: 200, type, buf });
    const fetch = async (url) => {
      if (url === "https://ted.example/api/public/comment-media/zip1") return ok(zip, "application/x-zip-compressed");
      if (url.startsWith("https://drive.google.com/embeddedfolderview")) return ok(Buffer.from(folderHtml), "text/html");
      if (url.includes("id=1aaaaaaaaaaaaaaaaaaaa")) return ok(blue, "image/png");
      if (url.includes("id=1bbbbbbbbbbbbbbbbbbbb")) return ok(red, "image/png");   // same as the zip's first: a duplicate
      return { ok: false, status: 404, type: "", buf: Buffer.alloc(0) };
    };
    const g = await A.gatherPhotos({ zips: [{ name: "B&A.zip", url: "https://ted.example/api/public/comment-media/zip1" }], folders: ["https://drive.google.com/drive/folders/1FolderFolderFolderFolder"], fetch, sharp });
    assert.deepStrictEqual(g.groups.map((x) => [x.source, x.photos.map((p) => p.name)]), [
      ['the zip "B&A.zip"', ["1 man.png", "2 woman.png"]],
      ["the Google Drive folder https://drive.google.com/drive/folders/1FolderFolderFolderFolder", ["Before 1.jpg"]],
    ]);
    assert.ok(g.problems.some((p) => /1 duplicate/.test(p)) && g.problems.some((p) => /not photos were left out/.test(p)));
  }, true);
  await t("gatherPhotos: a private folder and a broken download are said, not guessed", async () => {
    const fetch = async (url) => (url.includes("embeddedfolderview")
      ? { ok: true, status: 200, type: "text/html", buf: Buffer.from("<title>Sign-in - Google Accounts</title>") }
      : { ok: false, status: 403, type: "", buf: Buffer.alloc(0) });
    const g = await A.gatherPhotos({ zips: [{ name: "x.zip", url: "https://ted.example/z" }], folders: ["https://drive.google.com/drive/folders/1PrivatePrivatePrivate"], fetch, sharp });
    assert.strictEqual(g.groups.length, 0);
    assert.ok(g.problems.some((p) => /x\.zip" could not be downloaded \(HTTP 403\)/.test(p)), g.problems.join(" | "));
    assert.ok(g.problems.some((p) => /not shared by link/.test(p)), g.problems.join(" | "));
  }, true);
  await t("numberPhotos: sheets right after the request's pictures, then every photo; one sheet per 30", async () => {
    const photos = [];
    for (let i = 0; i < 35; i++) photos.push({ name: `p${i + 1}.png`, mime: "image/png", buf: await png(i * 7, 100, 50) });
    const r = await A.numberPhotos([{ source: 'the zip "big.zip"', photos }], 4, sharp);
    assert.deepStrictEqual(r.sheets.map((s) => s.n), [5, 6]);
    assert.strictEqual(r.photos[0].n, 7);
    assert.strictEqual(r.photos[34].n, 41);
    assert.match(r.text, /\[Screenshot 5\] is a CONTACT SHEET of the 30 photo\(s\) in the zip "big\.zip" \(part 1 of 2\)/);
    assert.match(r.text, /Those photos are \[Screenshot 37\] to \[Screenshot 41\]/);
    const meta = await sharp(r.sheets[0].buf).metadata();
    assert.ok(meta.width > 1000 && meta.height > 1000, "a readable sheet");
  }, true);
  await t("normalizePhoto: HEIC/TIFF become JPEG, huge ones shrink to 2560 px, normal ones untouched", async () => {
    const big = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: "#888" } }).jpeg().toBuffer();
    const n = await A.normalizePhoto(sharp, big, "image/jpeg");
    assert.strictEqual(Math.max(n.width, n.height), 2560);
    const tif = await sharp({ create: { width: 50, height: 50, channels: 3, background: "#123" } }).tiff().toBuffer();
    assert.strictEqual((await A.normalizePhoto(sharp, tif, "image/tiff")).mime, "image/jpeg");
    const small = await png(1, 2, 3);
    assert.ok((await A.normalizePhoto(sharp, small, "image/png")).buf.equals(small));
  }, true);

  // ---- the planner sees the right numbers ------------------------------------------------
  await t("planner prompt: attached pictures named by number when photos are only on a sheet", () => {
    const p = U.buildPrompt({ title: "t", text: "x", imageCount: 3, imageNumbers: [1, 2, 3], inventory: "", shots: [] });
    assert.match(p, /Screenshot 1 is the first image/);
    const q = U.buildPrompt({ title: "t", text: "x", imageCount: 3, imageNumbers: [1, 2, 4], inventory: "", shots: [] });
    assert.match(q, /they are, in order: Screenshot 1, Screenshot 2, Screenshot 4/);
  });
  await t("planner: may publish a photo shown only on the sheet (number above the attached count)", async () => {
    const img = { mime: "image/png", buf: sharp ? await png(1, 1, 1) : Buffer.alloc(0) };
    const call = async () => JSON.stringify({ items: [{ quote: "add the before and afters", title: "Add before/after photos", kind: "image-swap", action: "do", pages: ["/x/"], publish: [3, 7, 99] }] });
    const out = await U.understand({ title: "t", text: "x", images: [{ ...img, n: 1 }, { ...img, n: 2 }], maxPicture: 9, pages: [{ path: "/x/", title: "X" }], inventory: "/x/" }, call);
    assert.deepStrictEqual(out.items[0].publish, [3, 7], "99 is beyond the request's pictures");
  });

  console.log(`\n${pass} passed, ${fail} failed${skip ? `, ${skip} skipped` : ""}`);
  process.exit(fail ? 1 : 0);
})();
