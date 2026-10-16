// The KOC & strategy step's files for the beta site build (lib/ted/koc-inputs.js): TED's extracted text
// becomes guideline files, PDFs and images go to the agent as originals, skips are named, and the one-shot
// folder (lib/oneshot/run.js writeContentInputs) holds all of it.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const KI = require("./lib/ted/koc-inputs");
const { writeContentInputs } = require("./lib/oneshot/run");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

/** A fake TED: text and file routes for a few docs, one that fails, one unreadable scan. */
function fakeTed() {
  const calls = [];
  const routes = {
    "/text/11": { status: 200, body: JSON.stringify({ readable: true, text: "Quiet luxury spa. Gold + black.", truncated: false }) },
    "/file/11": { status: 200, body: "%PDF-1.4 koc" },
    "/file/12": { status: 200, body: "PNGDATA" },
    "/text/21": { status: 200, body: JSON.stringify({ readable: true, text: "Home: hero, 3 services, reviews. Tone: warm.", truncated: true }) },
    "/text/31": { status: 200, body: JSON.stringify({ readable: false, text: null, truncated: false }) },
    "/file/31": { status: 500, body: "boom" },
  };
  return {
    calls,
    fetchRaw: async (p) => { calls.push(p); const r = routes[p] || { status: 404, body: "" }; return { status: r.status, body: Buffer.from(r.body) }; },
  };
}

const INPUTS = {
  files: [
    { kind: "koc", id: "11", name: "koc-call.pdf", size: 1200, textUrl: "/text/11", fileUrl: "/file/11" },
    { kind: "koc", id: "12", name: "logo refs.png", size: 640, textUrl: "/text/12", fileUrl: "/file/12", addedAfterStart: true },
    { kind: "content", id: "21", name: "content-strategy.docx", size: 3000, textUrl: "/text/21", fileUrl: "/file/21" },
    { kind: "seo", id: "31", name: "seo-scan.pdf", size: 9000, textUrl: "/text/31", fileUrl: "/file/31" },
    { kind: "pricing", id: "99", name: "x.pdf", textUrl: "/text/99", fileUrl: "/file/99" },
  ],
  skipped: [{ input: "seo", label: "SEO strategy", by: "Mehul", reason: "Not on an SEO plan" }],
};

t("text is read for PDF / Word, originals kept for PDFs and images, Word stays text only", async () => {
  const ted = fakeTed();
  const r = await KI.loadKocInputs({ inputs: INPUTS, fetchRaw: ted.fetchRaw });
  assert.deepStrictEqual(r.originals.map((x) => x.file), ["inputs/koc-1-koc-call.pdf", "inputs/koc-2-logo-refs.png", ]);
  assert.ok(!ted.calls.includes("/file/21"), "a Word doc is not downloaded: TED's text is enough");
  assert.ok(!ted.calls.includes("/text/12"), "an image has no text to read");
  assert.ok(!ted.calls.some((c) => c.endsWith("/99")), "an unknown kind is ignored");
  const koc = r.report.find((x) => x.name === "koc-call.pdf");
  assert.strictEqual(koc.text, true);
  assert.strictEqual(koc.original, "inputs/koc-1-koc-call.pdf");
  assert.strictEqual(r.report.find((x) => x.name === "logo refs.png").addedAfterStart, true);
  assert.match(r.report.find((x) => x.name === "content-strategy.docx").note, /TED cut a long text/);
  const scan = r.report.find((x) => x.name === "seo-scan.pdf");
  assert.strictEqual(scan.text, false);
  assert.match(scan.note, /no readable text/);
  assert.match(scan.note, /original not downloaded \(HTTP 500\)/);
});

t("one guideline section per input, saying what it decides, plus the skipped one", async () => {
  const r = await KI.loadKocInputs({ inputs: INPUTS, fetchRaw: fakeTed().fetchRaw });
  const ids = r.sections.map((s) => s.id);
  assert.deepStrictEqual(ids, ["koc-call-files", "content-strategy", "seo-strategy", "koc-strategy-skipped"]);
  const koc = r.sections[0];
  assert.match(koc.text, /`guidelines\/inputs\/koc-1-koc-call\.pdf` — koc-call\.pdf/);
  assert.match(koc.text, /Quiet luxury spa\. Gold \+ black\./);
  assert.match(r.sections[1].text, /which pages to build, what each page says/);
  assert.match(r.sections[1].text, /## content-strategy\.docx\n\nHome: hero/);
  assert.match(r.sections[2].text, /page titles, H1\/H2 headings, the keywords/);
  assert.match(r.sections[2].text, /No text could be read from this file/);
  assert.match(r.sections[3].text, /SEO strategy — skipped by Mehul: “Not on an SEO plan”/);
  assert.match(r.sections[3].text, /Do not invent them/);
});

t("nothing given: no sections, no files", async () => {
  const r = await KI.loadKocInputs({ inputs: { files: [], skipped: [] }, fetchRaw: fakeTed().fetchRaw });
  assert.deepStrictEqual(r.sections, []);
  assert.deepStrictEqual(r.originals, []);
  assert.strictEqual(KI.kocInputsLine(r.report, []), "");
});

t("the log line counts files, how they were read, and the skips", async () => {
  const r = await KI.loadKocInputs({ inputs: INPUTS, fetchRaw: fakeTed().fetchRaw });
  assert.strictEqual(KI.kocInputsLine(r.report, INPUTS.skipped), "4 files (2 read as text, 2 originals for the agent) · skipped: SEO strategy");
});

t("a TED that throws does not stop the build: the file is reported, not given", async () => {
  const r = await KI.loadKocInputs({
    inputs: { files: [INPUTS.files[0]], skipped: [] },
    fetchRaw: async () => { throw new Error("socket hang up"); },
  });
  assert.strictEqual(r.report.length, 1);
  assert.match(r.report[0].note, /socket hang up/);
  assert.deepStrictEqual(r.originals, []);
});

t("the agent's folder gets the guideline files, the originals and INDEX.md", async () => {
  const r = await KI.loadKocInputs({ inputs: INPUTS, fetchRaw: fakeTed().fetchRaw });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "koc-inputs-"));
  try {
    const given = await writeContentInputs({ work, guidelines: r.sections, approvedPages: [], inputOriginals: r.originals,
      kocInputs: { report: r.report, skipped: INPUTS.skipped } });
    const g = path.join(work, "guidelines");
    assert.ok(fs.existsSync(path.join(g, "inputs", "koc-1-koc-call.pdf")));
    assert.strictEqual(fs.readFileSync(path.join(g, "inputs", "koc-2-logo-refs.png"), "utf8"), "PNGDATA");
    const index = fs.readFileSync(path.join(g, "INDEX.md"), "utf8");
    assert.match(index, /growth99-1-koc-call-files\.md \| KOC call files/);
    assert.match(index, /growth99-3-seo-strategy\.md \| SEO strategy/);
    assert.match(fs.readFileSync(path.join(g, "growth99-2-content-strategy.md"), "utf8"), /Home: hero, 3 services/);
    assert.strictEqual(given.kocInputs.report.length, 4);
    assert.strictEqual(given.kocInputs.skipped[0].input, "seo");
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
