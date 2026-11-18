// The client's TED Docs tab, read when a request points to it (lib/ted/client-docs.js).
// No network: TED's folder listings and files are faked.

const assert = require("assert");
const D = require("./lib/ted/client-docs");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
// Skin & Aura (client 1589), as TED listed it on 18 Nov 2026.
const TREE = {
  root: [
    { id: "1369", type: "FOLDER", name: "Content For Website", itemCount: 1 },
    { id: "1368", type: "FOLDER", name: "Logo", itemCount: 1 },
    { id: "1378", type: "FOLDER", name: "Backup", itemCount: 0 },
  ],
  1369: [{ id: "9008", type: "FILE", name: "Revised_DiamondGlow® Facial – Skin & Aura Medical Aesthetics.docx", fileType: DOCX, fileSize: 13068, createdAt: "2026-11-17T21:39:49Z" }],
  1368: [{ id: "77", type: "FILE", name: "logo.png", fileType: "image/png", fileSize: 900, createdAt: "2026-09-21T00:00:00Z" }],
};
const BODIES = { 9008: "DiamondGlow® Facial\nOptional Add-Ons: Illuminize Peel" };
function fakeTed(tree = TREE, bodies = BODIES) {
  const calls = [];
  return {
    calls,
    fetchJson: async (p) => {
      calls.push(p);
      const m = p.match(/folderId=(\d+)/);
      return tree[m ? m[1] : "root"] || [];
    },
    fetchFile: async (p) => {
      calls.push(p);
      const id = (p.match(/docs\/(\d+)\/content/) || [])[1];
      return bodies[id] ? { status: 200, body: Buffer.from(bodies[id]) } : { status: 404, body: Buffer.alloc(0) };
    },
    docx: (buf) => buf.toString("utf8"),
  };
}
const SKIN = "Hello @Bishakha Gupta Please update the DiamondGlow page. Thank you. https://ted.growth99.com/v2/dashboard/clients/1589?tab=docs";

t("a Docs link or Docs words point to the tab; other requests do not", () => {
  assert.ok(D.pointsToDocs(SKIN, []));
  assert.strictEqual(D.clientIdFromLinks(SKIN, []), "1589");
  assert.ok(D.pointsToDocs("implement the revisions - see the REVISED PAGES folder", []));
  assert.ok(D.pointsToDocs("Implement the revised contents, see 2 folder", []));
  assert.ok(!D.pointsToDocs("Please change the hero heading to 'Welcome'", []));
});
t("Skin & Aura TED 91750: the DiamondGlow file is found and read, verbatim", async () => {
  const ted = fakeTed();
  const r = await D.readClientDocs({ text: SKIN, links: [], businessName: "Skin & Aura Aesthetics LLC", ...ted });
  assert.deepStrictEqual(r.read, ["Content For Website / Revised_DiamondGlow® Facial – Skin & Aura Medical Aesthetics.docx"]);
  assert.match(r.text, /Optional Add-Ons: Illuminize Peel/);
  assert.match(r.text, /do not ask for the content to be pasted/);
  assert.match(r.text, /Other files in the client's TED Docs \(not read\): Logo \/ logo\.png/);
  assert.ok(!ted.calls.some((c) => /folderId=1378/.test(c)), "an empty folder is not opened");
});
t("written apart in the request, together in the file name", () => {
  const files = [{ id: "1", name: "Revised_DiamondGlow® Facial.docx", folder: "Content For Website", fileType: DOCX, createdAt: "2026-11-17" },
    { id: "2", name: "HydraFacial.docx", folder: "Content For Website", fileType: DOCX, createdAt: "2026-11-18" }];
  assert.deepStrictEqual(D.pickFiles(files, "please update the Diamond Glow page").picked.map((f) => f.id), ["1"]);
});
t("the link's own words and the business name do not pick a file", () => {
  const files = [{ id: "1", name: "Skin & Aura Dashboard Clients.docx", folder: "Backup", fileType: DOCX }];
  assert.strictEqual(D.pickFiles(files, SKIN, { businessName: "Skin & Aura Aesthetics LLC" }).picked.length, 0);
});
t("no page named: the revised folder's files, newest first", () => {
  const files = [
    { id: "1", name: "BBL & Moxi in Newton.docx", folder: "REVISED PAGES", fileType: DOCX, createdAt: "2026-11-10" },
    { id: "2", name: "Weight Loss in Newton.docx", folder: "REVISED PAGES", fileType: DOCX, createdAt: "2026-11-16" },
    { id: "3", name: "Old notes.docx", folder: "Backup", fileType: DOCX, createdAt: "2026-11-17" },
  ];
  const r = D.pickFiles(files, "@Harshit implement the revisions - https://ted.growth99.com/v2/dashboard/clients/1247?tab=docs");
  assert.deepStrictEqual(r.picked.map((f) => f.id), ["2", "1"]);
  assert.match(r.why, /revised/);
});
t("pictures are not read as documents", () => {
  const files = [{ id: "1", name: "DiamondGlow.png", folder: "Images", fileType: "image/png" }];
  assert.strictEqual(D.pickFiles(files, "update the DiamondGlow page").picked.length, 0);
});
t("an empty Docs tab says so; a request that does not point to it reads nothing", async () => {
  const empty = fakeTed({ root: [] });
  const r = await D.readClientDocs({ text: SKIN, ...empty });
  assert.match(r.text, /holds no files/);
  const none = fakeTed();
  const r2 = await D.readClientDocs({ text: "Change the hero heading", clientId: "1589", ...none });
  assert.ok(r2.skipped);
  assert.strictEqual(none.calls.length, 0, "TED is not called");
});
t("a file TED will not serve is skipped, not fatal", async () => {
  const ted = fakeTed(TREE, {});
  const r = await D.readClientDocs({ text: SKIN, ...ted });
  assert.deepStrictEqual(r.read, []);
  assert.match(r.text, /no file in it matches this request \(the matching files had no readable text\)/);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); pass++; console.log("  ok  " + name); }
    catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
