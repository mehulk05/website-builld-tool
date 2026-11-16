"use strict";
// Adversarial tests for the guideline hand-off: every way TED, the network, the
// cache or a model could make the planner follow the wrong rules, or none.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const G = require("./guidelines");

const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "gl-test-"));

/** A fake TED: docs by id, each {name, type, bytes, text|null, active}. Counts every call. */
function fakeTed(docs) {
  const calls = [];
  const fetchRaw = async (p) => {
    calls.push(p);
    const m = p.match(/^\/api\/content-agent\/guidelines\/(\d+)\/(text|file)$/);
    if (!m) return { status: 404, body: Buffer.alloc(0) };
    const d = docs[m[1]];
    if (!d || d.active === false) return { status: 404, body: Buffer.from("gone") };
    if (d.fail) throw new Error(d.fail);
    if (d.status) return { status: d.status, body: Buffer.alloc(0) };
    if (m[2] === "file") return { status: 200, body: d.sendBytes || d.bytes };
    if (d.text == null) return { status: 422, body: Buffer.from("no text") };
    return { status: 200, body: Buffer.from(d.text, "utf8") };
  };
  const list = () => Object.entries(docs).filter(([, d]) => d.active !== false).map(([id, d]) => ({
    id: Number(id), name: d.name, category: d.category || "General", fileName: d.fileName || d.name + "." + d.type,
    fileType: d.type, sha256: sha(d.bytes), hasText: d.text != null,
  }));
  return { fetchRaw, list, calls };
}

async function run(ted, opts = {}) {
  const cacheDir = opts.cacheDir || tmp(), workDir = tmp();
  const work = opts.work || { guidelines: ted.list() };
  const r = await G.prepareGuidelines({ work, fetchRaw: ted.fetchRaw, cacheDir, workDir });
  const dir = path.join(workDir, "guidelines");
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
  return { r, cacheDir, workDir, dir, files, read: (f) => fs.readFileSync(path.join(dir, f), "utf8") };
}

const voice = { name: "Brand voice", type: "docx", bytes: Buffer.from("docx-1"), text: "Never say 'Book a Consultation'. Use 'Schedule your visit'." };
const faq = { name: "FAQ format", type: "md", bytes: Buffer.from("# FAQ\nAnswers max 2 sentences."), text: "# FAQ\nAnswers max 2 sentences." };
const pdfBytes = Buffer.from("%PDF-1.4 fake cta table");
const cta = { name: "CTA list", type: "pdf", bytes: pdfBytes, text: "CTA | Use\nSchedule your visit | buttons" };

test("old TED with no guidelines field: nothing given, nothing said", async () => {
  const t = fakeTed({});
  const { r, files } = await run(t, { work: { requestId: 1 } });
  assert.deepStrictEqual(r.files, []); assert.strictEqual(r.note, null); assert.deepStrictEqual(files, []);
  assert.strictEqual(t.calls.length, 0);
});

test("normal: 3 guidelines become files + INDEX; the PDF also goes as itself", async () => {
  const t = fakeTed({ 1: voice, 2: faq, 3: cta });
  const { r, files, read, dir } = await run(t);
  assert.strictEqual(r.files.length, 3); assert.strictEqual(r.note, null);
  assert.ok(files.includes("INDEX.md"));
  assert.ok(files.some((f) => /cta-list\.pdf$/.test(f)), files.join());
  assert.ok(files.some((f) => /brand-voice\.md$/.test(f)));
  const idx = read("INDEX.md");
  for (const n of ["Brand voice", "FAQ format", "CTA list"]) assert.ok(idx.includes(n), n);
  const pdf = files.find((f) => f.endsWith(".pdf"));
  assert.strictEqual(sha(fs.readFileSync(path.join(dir, pdf))), sha(pdfBytes), "the PDF given is byte-identical");
});

test("TED could not list them: plan runs without, says so, and does NOT fall back to the cache", async () => {
  const t = fakeTed({ 1: voice });
  const cacheDir = tmp();
  await run(t, { cacheDir });                                   // fills the cache
  assert.ok(fs.readdirSync(cacheDir).length > 0);
  const t2 = fakeTed({});
  const { r, files } = await run(t2, { cacheDir, work: { guidelines: null, guidelinesError: "TED could not list the content guidelines" } });
  assert.deepStrictEqual(r.files, []); assert.deepStrictEqual(files, []);
  assert.match(r.note, /Guidelines not loaded/);
  assert.strictEqual(t2.calls.length, 0, "no download when the list is unknown");
});

test("switched off in TED: not listed -> not given, and its cached files are deleted", async () => {
  const docs = { 1: { ...voice }, 2: { ...faq } };
  const cacheDir = tmp();
  await run(fakeTed(docs), { cacheDir });
  const before = fs.readdirSync(cacheDir).filter((f) => f.startsWith(sha(voice.bytes)));
  assert.ok(before.length, "voice was cached");
  docs[1].active = false;
  const { r, read } = await run(fakeTed(docs), { cacheDir });
  assert.deepStrictEqual(r.files.map((f) => f.name), ["FAQ format"]);
  assert.ok(!read("INDEX.md").includes("Brand voice"));
  assert.strictEqual(fs.readdirSync(cacheDir).filter((f) => f.startsWith(sha(voice.bytes))).length, 0, "cache pruned");
});

test("deleted in TED: every guideline gone -> empty list prunes the whole cache", async () => {
  const cacheDir = tmp();
  await run(fakeTed({ 1: voice, 3: cta }), { cacheDir });
  const { r, files } = await run(fakeTed({}), { cacheDir, work: { guidelines: [] } });
  assert.deepStrictEqual(r.files, []); assert.deepStrictEqual(files, []);
  assert.deepStrictEqual(fs.readdirSync(cacheDir), []);
});

test("switched off AFTER the list was read (race): 404 on download -> left out with a reason", async () => {
  const docs = { 1: { ...voice }, 2: { ...faq } };
  const t = fakeTed(docs);
  const work = { guidelines: t.list() };
  docs[1].active = false;                                        // off between /work and the download
  const { r, files } = await run(t, { work });
  assert.deepStrictEqual(r.files.map((f) => f.name), ["FAQ format"]);
  assert.match(r.note, /Brand voice \(switched off or deleted/);
  assert.ok(!files.some((f) => /brand-voice/.test(f)));
});

test("a PDF switched off mid-plan is not given as its original either", async () => {
  const docs = { 3: { ...cta } };
  const t = fakeTed(docs);
  const work = { guidelines: t.list() };
  docs[3].active = false;
  const { r, files } = await run(t, { work });
  assert.deepStrictEqual(r.files, []); assert.ok(!files.some((f) => f.endsWith(".pdf")));
});

test("scanned PDF with no text: the original PDF alone is given", async () => {
  const t = fakeTed({ 3: { ...cta, text: null } });
  const { r, files } = await run(t);
  assert.strictEqual(r.files.length, 1); assert.strictEqual(r.files[0].text, null);
  assert.ok(files.some((f) => f.endsWith(".pdf"))); assert.strictEqual(r.note, null);
});

test("Word file with no readable text: left out with a reason", async () => {
  const { r } = await run(fakeTed({ 1: { ...voice, text: null } }));
  assert.deepStrictEqual(r.files, []); assert.match(r.note, /could not be given/);
});

test("PDF whose bytes do not match the listed hash is not trusted", async () => {
  const { r, files } = await run(fakeTed({ 3: { ...cta, text: null, sendBytes: Buffer.from("%PDF tampered") } }));
  assert.ok(!files.some((f) => f.endsWith(".pdf")));
  assert.deepStrictEqual(r.files, []); assert.match(r.note, /does not match/);
});

test("network failure / TED web app instead of API: that guideline is left out, the others still go", async () => {
  const { r } = await run(fakeTed({ 1: { ...voice, fail: "got the TED web app, not the API" }, 2: faq }));
  assert.deepStrictEqual(r.files.map((f) => f.name), ["FAQ format"]);
  assert.match(r.note, /web app/);
});

test("TED 500 on one guideline: left out with the status", async () => {
  const { r } = await run(fakeTed({ 1: { ...voice, status: 500 }, 2: faq }));
  assert.match(r.note, /HTTP 500/);
});

test("cache hit: second plan downloads nothing", async () => {
  const cacheDir = tmp();
  await run(fakeTed({ 1: voice, 3: cta }), { cacheDir });
  const t = fakeTed({ 1: voice, 3: cta });
  const { r } = await run(t, { cacheDir });
  assert.strictEqual(r.files.length, 2); assert.strictEqual(t.calls.length, 0);
});

test("cache file removed by another plan between list and read: downloads again, no crash", async () => {
  const cacheDir = tmp();
  await run(fakeTed({ 1: voice }), { cacheDir });
  for (const f of fs.readdirSync(cacheDir)) fs.rmSync(path.join(cacheDir, f));
  const t = fakeTed({ 1: voice });
  const { r } = await run(t, { cacheDir });
  assert.strictEqual(r.files.length, 1); assert.strictEqual(t.calls.length, 1);
});

test("hostile ids / hashes from TED are refused, never used in a path or URL", async () => {
  const t = fakeTed({ 2: faq });
  const work = { guidelines: [
    { id: "1/../../admin", name: "evil", sha256: sha(Buffer.from("x")) },
    { id: 5, name: "bad sha", sha256: "../../../etc/passwd" },
    { id: -1, name: "neg", sha256: sha(Buffer.from("y")) },
    ...t.list(),
  ] };
  const { r } = await run(t, { work });
  assert.deepStrictEqual(r.files.map((f) => f.name), ["FAQ format"]);
  assert.strictEqual(r.missing.length, 3);
  assert.ok(t.calls.every((c) => /^\/api\/content-agent\/guidelines\/\d+\/(text|file)$/.test(c)), t.calls.join());
});

test("hostile names cannot escape the folder or break the INDEX table", async () => {
  const { r, files, read } = await run(fakeTed({
    1: { ...voice, name: "../../../../evil|name\n| injected | row |" },
    2: { ...faq, name: "C:\\Windows\\system32" },
  }));
  assert.strictEqual(r.files.length, 2);
  assert.ok(files.every((f) => /^[a-z0-9.-]+$/i.test(f)), files.join());
  const rows = read("INDEX.md").split("\n").filter((l) => /^\| [a-z0-9.-]+\.md \|/i.test(l));
  assert.strictEqual(rows.length, 2, "one table row per guideline, no injected row");
  assert.ok(!read("INDEX.md").includes("| injected | row |"), "the injected row is not in the table");
});

test("same name twice: two distinct files, neither overwritten", async () => {
  const { r, files } = await run(fakeTed({ 1: { ...voice, bytes: Buffer.from("a") }, 2: { ...voice, bytes: Buffer.from("b"), text: "second" } }));
  assert.strictEqual(r.files.length, 2);
  assert.strictEqual(new Set(r.files.map((f) => f.text)).size, 2);
  assert.strictEqual(files.filter((f) => f.endsWith(".md") && f !== "INDEX.md").length, 2);
});

test("one-line 300,000-character extraction is wrapped so Claude's Read (2,000/line) cuts nothing", async () => {
  const long = Array.from({ length: 40000 }, (_, i) => "word" + i).join(" ");
  const { r, read } = await run(fakeTed({ 1: { ...voice, text: long } }));
  const out = read(r.files[0].text);
  assert.ok(out.split("\n").every((l) => l.length <= G.MAX_LINE), "every line <= MAX_LINE");
  assert.strictEqual(out.replace(/\s+/g, " ").trim(), long, "no word lost");
});

test("a line with no spaces longer than the limit is hard-wrapped, nothing lost", () => {
  const s = "x".repeat(5000);
  const w = G.wrapLongLines(s);
  assert.ok(w.split("\n").every((l) => l.length <= G.MAX_LINE));
  assert.strictEqual(w.replace(/\n/g, ""), s);
});

test("many guidelines (60) and large ones (3 MB each) are all given, none cut", async () => {
  const docs = {};
  const big = "Rule. ".repeat(500000);                       // 3 MB
  for (let i = 1; i <= 60; i++) docs[i] = { name: `Guide ${i}`, type: "txt", bytes: Buffer.from("g" + i), text: i <= 3 ? big : "rule " + i };
  const { r, read } = await run(fakeTed(docs));
  assert.strictEqual(r.files.length, 60); assert.strictEqual(r.note, null);
  assert.strictEqual(read(r.files[0].text).replace(/\s+/g, " ").trim(), big.trim());
});

test("unicode / emoji names and CRLF text survive", async () => {
  const { r, read } = await run(fakeTed({ 1: { ...voice, name: "Guía de voz ✨ 2026", text: "Línea uno\r\nLínea dos" } }));
  assert.match(r.files[0].text, /^guia-de-voz-2026\.md$/);
  assert.strictEqual(read(r.files[0].text), "Línea uno\nLínea dos");
});

test("guidelinesUsed: a guideline that was not given cannot be credited", () => {
  const files = [{ name: "Brand voice", text: "01-brand-voice.md" }, { name: "FAQ format", text: "02-faq-format.md" }];
  const out = G.filterUsed(["Brand voice: CTA wording", "Compliance: no 'guaranteed'", "02-faq-format.md: 2 sentences", 42, null], files);
  assert.deepStrictEqual(out, ["Brand voice: CTA wording", "02-faq-format.md: 2 sentences"]);
  assert.deepStrictEqual(G.filterUsed("not an array", files), []);
  assert.deepStrictEqual(G.filterUsed(["Brand voice: x"], []), []);
});

test("stale .part files from a crashed plan are cleaned, fresh ones are left alone", () => {
  const cacheDir = tmp();
  const old = path.join(cacheDir, "a".repeat(64) + ".v1.txt.123.ab.part");
  const young = path.join(cacheDir, "b".repeat(64) + ".v1.txt.124.cd.part");
  fs.writeFileSync(old, "x"); fs.writeFileSync(young, "y");
  const t = new Date(Date.now() - 60 * 60 * 1000); fs.utimesSync(old, t, t);
  G.prune(cacheDir, new Set());
  assert.ok(!fs.existsSync(old)); assert.ok(fs.existsSync(young));
});

test("two plans at once with different lists do not corrupt each other", async () => {
  const cacheDir = tmp();
  const [a, b] = await Promise.all([
    run(fakeTed({ 1: voice, 2: faq }), { cacheDir }),
    run(fakeTed({ 2: faq, 3: cta }), { cacheDir }),
  ]);
  assert.strictEqual(a.r.files.length, 2); assert.strictEqual(b.r.files.length, 2);
  assert.strictEqual(a.read(a.r.files.find((f) => f.name === "FAQ format").text), faq.text);
});

// ---- Agent instructions + verticals + dates (Cowork "Content Production" guidelines, 16 Nov 2026) ----

const instr = { name: "Agent instructions", type: "md", bytes: Buffer.from("instr-v3"), text: "StoryBrand on every page. Ask, never invent." };
function withMeta(ted, meta) {
  const base = ted.list;
  return { ...ted, list: () => base().map((g) => ({ ...g, ...(meta[g.id] || {}) })) };
}

test("B1: the instructions item becomes guidelines/INSTRUCTIONS.md and is first in INDEX", async () => {
  const t = withMeta(fakeTed({ 1: voice, 2: instr }), { 2: { kind: "instructions", updatedAt: "2026-11-16T09:00:00Z" } });
  const { r, files, read } = await run(t);
  assert.ok(files.includes("INSTRUCTIONS.md"), files.join(","));
  assert.strictEqual(read("INSTRUCTIONS.md"), instr.text);
  assert.strictEqual(r.files[0].kind, "instructions", "instructions first");
  const idx = read("INDEX.md");
  assert.match(idx, /Read `INSTRUCTIONS\.md` .*FIRST/);
  const rows = idx.split("\n").filter((l) => /^\| (INSTRUCTIONS|0\d)/.test(l));
  assert.ok(rows[0].startsWith("| INSTRUCTIONS.md | Agent instructions | instructions"), rows[0]);
});

test("B2: INDEX rows carry kind, applies-to and the updated date", async () => {
  const t = withMeta(fakeTed({ 1: voice, 3: faq }), { 1: { verticals: ["Dental", "Dermatology"], updatedAt: "2026-10-07T12:00:00Z" }, 3: { verticals: [] } });
  const { read } = await run(t);
  const idx = read("INDEX.md");
  assert.match(idx, /\| Brand voice \| document \| General \| Dental, Dermatology \| 2026-10-07 \|/);
  assert.match(idx, /\| FAQ format \| document \| General \| every client \| - \|/);
});

test("B2: verticals as an old comma list still read; a second instructions item is a normal file", async () => {
  assert.deepStrictEqual(G.verticalsOf({ verticals: "Med Spa, Dental" }), ["Med Spa", "Dental"]);
  const t = withMeta(fakeTed({ 1: instr, 2: { ...instr, bytes: Buffer.from("instr-old"), text: "old" } }), { 1: { kind: "instructions" }, 2: { kind: "instructions" } });
  const { files } = await run(t);
  assert.strictEqual(files.filter((f) => f === "INSTRUCTIONS.md").length, 1);
});

test("B7: loadForWriter when TED cannot list them: runs without, says so", async () => {
  const workDir = tmp();
  const r = await G.loadForWriter({ listTed: async () => { throw new Error("ECONNREFUSED"); }, fetchRaw: async () => ({ status: 500 }), workDir, cacheDir: tmp() });
  assert.deepStrictEqual(r.files, []);
  assert.match(r.note, /Guidelines not loaded: TED could not list them \(ECONNREFUSED\)/);
  const none = await G.loadForWriter({ workDir, cacheDir: tmp() });
  assert.match(none.note, /no TED connection/);
});

test("loadForWriter passes the client id to TED and gives what TED returned", async () => {
  const t = fakeTed({ 1: voice });
  let asked;
  const workDir = tmp();
  const r = await G.loadForWriter({ listTed: async (id) => { asked = id; return t.list(); }, fetchRaw: t.fetchRaw, clientId: 65230, workDir, cacheDir: tmp() });
  assert.strictEqual(asked, 65230);
  assert.strictEqual(r.files.length, 1);
  assert.ok(fs.existsSync(path.join(workDir, "guidelines", "INDEX.md")));
});

test("promptLine names INSTRUCTIONS.md first and keeps copied words exact when asked", () => {
  assert.strictEqual(G.promptLine({ files: [] }), "");
  const line = G.promptLine({ files: [{ kind: "instructions", text: "INSTRUCTIONS.md" }, { kind: "document", text: "02-x.md" }] }, { keepWords: true });
  assert.match(line, /guidelines\/INDEX\.md and guidelines\/INSTRUCTIONS\.md first/);
  assert.match(line, /stay exactly as they are/);
});

test("a guideline named with its own number keeps it (no 02-01-…)", async () => {
  const t = fakeTed({ 1: { ...voice, name: "01-BLUF-Writing-Framework" }, 2: faq });
  const { files } = await run(t);
  assert.ok(files.includes("01-bluf-writing-framework.md"), files.join(","));
  assert.ok(!files.some((f) => /^\d\d-\d\d-/.test(f)), files.join(","));
  assert.ok(files.includes("faq-format.md"), "an unnumbered name gets no position number: " + files.join(","));
});
