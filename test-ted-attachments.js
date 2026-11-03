// The request is often not in the task: "update the content as per this
// document" with a Word file attached (BodySong, TED 86125), "please check this
// document and work on it" with a Google Sheet (Vibe, TED 92919), a Basecamp
// to-do (40 of 327 sub-tasks). The words are read where they can be, and what
// cannot be opened is said, so the request reader asks instead of guessing.
//
// No network: fetch is given.

const assert = require("assert");
const A = require("./lib/ted/attachments");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

// TED 86125's description, as TED stores it.
const CHIP_HTML = `<p>Please check this document and update the content as per this document:</p><p>https://bodysongspa.gogroth.com/<a class="comment-attachment-chip" data-src="/api/public/comment-media/57537898-386e-47ee-8b9c-c8b7703b39a6" data-attachment-type="document" data-filename="BodySong_Spa_in_Tucson_AZ_Revised.docx" data-filesize="10.5 KB" href="javascript:void(0)"><span>📑 BodySong_Spa_in_Tucson_AZ_Revised.docx (10.5 KB) 🔍 Preview</span></a></p>`
  + `<p><a class="comment-attachment-chip" data-src="/api/public/comment-media/a3b2" data-attachment-type="other" data-filename="About Us Photo's.zip" href="javascript:void(0)">📎 zip</a></p>`;
const ok = (body, type = "text/plain") => ({ ok: true, status: 200, type, buf: Buffer.from(body) });

console.log("\nwhere the request is");

(async () => {
  await t("TED's file chips are found with their address and name", () => {
    const chips = A.attachmentChips(CHIP_HTML);
    assert.deepStrictEqual(chips.map((c) => c.name), ["BodySong_Spa_in_Tucson_AZ_Revised.docx", "About Us Photo's.zip"]);
    assert.strictEqual(chips[0].url, "/api/public/comment-media/57537898-386e-47ee-8b9c-c8b7703b39a6");
  });
  await t("Google Docs and Sheets links become their plain-text export", () => {
    assert.strictEqual(A.googleExport("https://docs.google.com/document/d/1GmzkE2aBsbHOuIz1wWFRgrQHlz2SHVxlS4kcx6kzmnM/edit?usp=sharing").url,
      "https://docs.google.com/document/d/1GmzkE2aBsbHOuIz1wWFRgrQHlz2SHVxlS4kcx6kzmnM/export?format=txt");
    assert.strictEqual(A.googleExport("https://docs.google.com/spreadsheets/d/1IZd0wJ1erM7mPIUG4uQTxzBw5BcvfT7ayuz1uCvaWro/edit#gid=42").url,
      "https://docs.google.com/spreadsheets/d/1IZd0wJ1erM7mPIUG4uQTxzBw5BcvfT7ayuz1uCvaWro/export?format=csv&gid=42");
    assert.strictEqual(A.googleExport("https://drive.google.com/file/d/1abc/view"), null);
  });
  await t("Basecamp, Loom and Drive are named as places the tool cannot open", () => {
    assert.strictEqual(A.unreadableKind("https://3.basecamp.com/4023059/buckets/47168703/todos/10262468909"), "a Basecamp to-do");
    assert.strictEqual(A.unreadableKind("https://www.loom.com/share/8a8604104eab490ea5a8c5e08c20c847"), "a Loom video");
    assert.strictEqual(A.unreadableKind("https://drive.google.com/file/d/1abc/view"), "a Google Drive file");
    assert.strictEqual(A.unreadableKind("https://bodysongspa.gogroth.com/"), null);
  });

  console.log("\nreading it");
  await t("an attached Word file's words are added to the request, verbatim", async () => {
    const asked = [];
    const r = await A.readDocuments({ chips: A.attachmentChips(CHIP_HTML), links: [], base: "https://ted.example",
      fetch: async (url) => { asked.push(url); return ok("PK-docx-bytes", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"); },
      docx: () => "Hero: Restore. Recover. Renew.\nAbout: BodySong Spa is Tucson's recovery studio." });
    assert.deepStrictEqual(asked, ["https://ted.example/api/public/comment-media/57537898-386e-47ee-8b9c-c8b7703b39a6"], "the zip is not a document");
    assert.match(r.text, /ATTACHED DOCUMENT "BodySong_Spa_in_Tucson_AZ_Revised\.docx" — the sender's words, verbatim:\n-----\nHero: Restore\. Recover\. Renew\./);
    assert.deepStrictEqual(r.read, ["BodySong_Spa_in_Tucson_AZ_Revised.docx"]);
    assert.strictEqual(r.unreadable.length, 0);
  });
  await t("a document attached to the task itself is read without fetching", async () => {
    const r = await A.readDocuments({ files: [{ name: "Policies.txt", mime: "text/plain", buf: Buffer.from("Cancellation: 24 hours notice.") }],
      fetch: async () => { throw new Error("no fetch expected"); } });
    assert.match(r.text, /Cancellation: 24 hours notice\./);
  });
  await t("a Sheet shared by link is read as its rows", async () => {
    const r = await A.readDocuments({ links: ["https://docs.google.com/spreadsheets/d/1IZd0wJ1erM7mPIUG4uQTxzBw5BcvfT7ayuz1uCvaWro/edit"],
      fetch: async () => ok(',SERVICE PAGE,Status,Notes\n,Aesthetician Services,Minor Edits,"edit the 6th bullet to ""A consistent, trusted relationship"""', "text/csv") });
    assert.match(r.text, /GOOGLE SHEET ".*1IZd0wJ1erM7mPIUG4uQTxzBw5BcvfT7ayuz1uCvaWro\/edit"/);
    assert.match(r.text, /Aesthetician Services,Minor Edits/);
  });
  await t("a private Doc (Google's sign-in page) is not read as the request", async () => {
    const r = await A.readDocuments({ links: ["https://docs.google.com/document/d/1ykT_x_5wp52Szy9kfYNz_leSMyo70SF2Ot6hhM6OGxY/edit"],
      fetch: async () => ok("<html>Sign in - Google Accounts</html>", "text/html; charset=utf-8") });
    assert.ok(!/Sign in/.test(r.text));
    assert.match(r.text, /THE TOOL COULD NOT OPEN: a Google Doc \(not shared by link\)/);
    assert.match(r.text, /make it a "question" asking for the list of changes to be pasted into this task/);
  });
  await t("a Basecamp-only request says the list must be pasted into TED", async () => {
    const r = await A.readDocuments({ links: ["https://3.basecamp.com/4023059/buckets/46156100/todos/10242320725"], fetch: async () => { throw new Error("no fetch"); } });
    assert.deepStrictEqual(r.unreadable.map((x) => x.what), ["a Basecamp to-do"]);
    assert.match(r.text, /THE TOOL COULD NOT OPEN: a Basecamp to-do \(https:\/\/3\.basecamp\.com/);
  });
  await t("a Loom video is left to the assigned developer, not asked about (user, 3 Nov)", async () => {
    const r = await A.readDocuments({ links: ["https://www.loom.com/share/8a8604104eab490ea5a8c5e08c20c847", "https://3.basecamp.com/4023059/buckets/1/todos/2"], fetch: async () => { throw new Error("no fetch"); } });
    assert.match(r.text, /LOOM VIDEOS ARE NOT DONE BY THE TOOL: https:\/\/www\.loom\.com\/share\/8a86/);
    assert.match(r.text, /action "person", owner "engineer", title "Changes shown in the Loom video"/);
    assert.match(r.text, /THE TOOL COULD NOT OPEN: a Basecamp to-do/, "Basecamp is still asked for");
    assert.ok(!/COULD NOT OPEN:[^.]*loom/i.test(r.text), "Loom is not in the ask-to-paste list");
  });
  await t("a huge document is cut with a note, so the request still fits", async () => {
    const r = await A.readDocuments({ files: [{ name: "big.txt", mime: "text/plain", buf: Buffer.from("x".repeat(A.MAX_CHARS_EACH + 5000)) }], fetch: async () => null });
    assert.match(r.text, /\[… 5000 more characters not shown\]/);
  });
  await t("a document that fails to download is named, and the run goes on", async () => {
    const r = await A.readDocuments({ chips: A.attachmentChips(CHIP_HTML), base: "https://ted.example", fetch: async () => ({ ok: false, status: 404, type: "", buf: Buffer.alloc(0) }) });
    assert.match(r.unreadable[0].what, /the attached file "BodySong_Spa_in_Tucson_AZ_Revised\.docx" \(HTTP 404\)/);
  });

  console.log("\nGoogle Drive files");
  await t("a Drive file link gives its id; a folder is not a file", () => {
    assert.strictEqual(A.driveFileId("https://drive.google.com/file/d/1UWq4TAJcb_S1AFDKMzTNqYS1tMFRcRah/view?usp=sharing"), "1UWq4TAJcb_S1AFDKMzTNqYS1tMFRcRah");
    assert.strictEqual(A.driveFileId("https://drive.google.com/open?id=1UWq4TAJcb_S1AFDKMzTNqYS1tMFRcRah"), "1UWq4TAJcb_S1AFDKMzTNqYS1tMFRcRah");
    assert.strictEqual(A.driveFileId("https://drive.google.com/drive/folders/1z-LJlISkcF9PNbpz-LfHDaaKCcyC3r1d"), null);
    assert.strictEqual(A.driveDownloadUrl("abc"), "https://drive.google.com/uc?export=download&id=abc");
  });
  await t("a Drive file the caller downloaded is not reported as unreadable; one it could not is", async () => {
    const got = "https://drive.google.com/file/d/1UWq4TAJcb_S1AFDKMzTNqYS1tMFRcRah/view", missed = "https://drive.google.com/file/d/1ak9Hz_Kor-SsdxTunY1HJpmpgJp02DrA/view";
    const r = await A.readDocuments({ links: [got, missed], done: [got], fetch: async () => null });
    assert.deepStrictEqual(r.unreadable.map((x) => x.url), [missed]);
  });

  console.log("\nWord files saved the way Word saves them");
  // A .docx written "streamed": sizes 0 in the entry's own header, the real ones
  // after the data and in the central directory. The old scan gave up on it, so
  // BodySong's attached document (TED 86125) read as "no readable text".
  const zlib = require("zlib");
  const streamedDocx = (xml) => {
    const name = Buffer.from("word/document.xml"), data = zlib.deflateRawSync(Buffer.from(xml));
    const size = Buffer.byteLength(xml);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 6); local.writeUInt16LE(8, 8); local.writeUInt16LE(name.length, 26);
    const desc = Buffer.alloc(16); desc.writeUInt32LE(0x08074b50, 0); desc.writeUInt32LE(data.length, 8); desc.writeUInt32LE(size, 12);
    const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(8, 8); cen.writeUInt16LE(8, 10); cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(size, 24); cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(0, 42);
    const body = Buffer.concat([local, name, data, desc]);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(cen.length + name.length, 12); end.writeUInt32LE(body.length, 16);
    return Buffer.concat([body, cen, name, end]);
  };
  process.env.TED_API_TOKEN = ""; process.env.TED_SUBTASK_POLL_MS = "0";
  const S = require("./server.js");
  await t("a streamed .docx is read", () => {
    const text = S.extractDocxText(streamedDocx(`<w:document><w:body><w:p><w:r><w:t>Health. Beauty. Harmony.</w:t></w:r></w:p><w:p><w:r><w:t>Holistic treatments in Tucson.</w:t></w:r></w:p></w:body></w:document>`));
    assert.strictEqual(text, "Health. Beauty. Harmony.\nHolistic treatments in Tucson.");
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
