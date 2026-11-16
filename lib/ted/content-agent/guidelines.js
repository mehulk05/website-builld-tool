// Content guidelines for the Content Agent's planner.
//
// TED is the only list. Every plan reads the guidelines that are on in TED *now*
// (they arrive with the work, as ids + a SHA-256 of each file), copies them into
// the planner's own working folder as files, and Claude opens the ones that
// apply. Nothing goes into the prompt, so ten long documents cost no more prompt
// than one, and nothing is cut to fit.
//
// The local cache only saves downloads. It is keyed by the file's hash and is
// never a source: a guideline TED no longer lists is not copied, and its cached
// files are deleted at the next plan. When TED could not list the guidelines the
// plan runs without them and says so — an old copy may be one somebody switched
// off, and following a rule that was withdrawn is worse than following none.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// Bump when the way text is written changes, so old cached text is not reused.
const CACHE_VERSION = "v1";
const SHA_RE = /^[a-f0-9]{64}$/;
// Claude's Read tool cuts lines longer than 2,000 characters. Extracted PDF and
// Word text can be one enormous line, so long lines are wrapped below that.
const MAX_LINE = 1500;
// Same ceiling as an upload in TED (10 MB): anything bigger is not a guideline file.
const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** A file-system-safe, readable name: "Brand Voice (2026).docx" -> "brand-voice-2026". */
function slug(s) {
  const out = String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/\.[a-z0-9]{1,5}$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return out || "guideline";
}

/** Wraps every line longer than MAX_LINE at a space where it can, so nothing is cut when Claude reads it. */
function wrapLongLines(text) {
  return String(text).replace(/\r\n?/g, "\n").split("\n").map((line) => {
    if (line.length <= MAX_LINE) return line;
    const parts = [];
    let rest = line;
    while (rest.length > MAX_LINE) {
      let cut = rest.lastIndexOf(" ", MAX_LINE);
      if (cut < MAX_LINE / 2) cut = MAX_LINE;
      parts.push(rest.slice(0, cut).trimEnd());
      rest = rest.slice(cut).trimStart();
    }
    parts.push(rest);
    return parts.join("\n");
  }).join("\n");
}

/** One line for a markdown table cell. */
const cell = (s) => String(s == null ? "" : s).replace(/[\r\n|]+/g, " ").trim();

/** Writes atomically: a reader never sees half a file, two writers never interleave. */
function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.part`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function readCached(file) {
  try { return fs.readFileSync(file); } catch { return null; }   // missing, or pruned by another plan meanwhile
}

/**
 * Deletes every cached file whose hash is not in `keep`. Only called with a list
 * TED actually returned, so a guideline switched off or deleted leaves the disk
 * at the next plan.
 */
function prune(cacheDir, keep) {
  let removed = 0;
  let names = [];
  try { names = fs.readdirSync(cacheDir); } catch { return 0; }
  for (const f of names) {
    const sha = f.split(".")[0];
    if (keep.has(sha) && f.startsWith(sha + ".") && !f.endsWith(".part")) continue;
    // A .part file is another plan's write in progress; leave the young ones alone.
    if (f.endsWith(".part")) {
      try { if (Date.now() - fs.statSync(path.join(cacheDir, f)).mtimeMs < 10 * 60 * 1000) continue; } catch { continue; }
    }
    try { fs.rmSync(path.join(cacheDir, f), { force: true }); removed++; } catch { /* another plan removed it */ }
  }
  return removed;
}

/**
 * Puts the guidelines that are on in TED into `<workDir>/guidelines/` and writes
 * its INDEX.md.
 *
 * @param {object} o
 * @param {object} o.work        TED's work payload: .guidelines (list or null), .guidelinesError
 * @param {Function} o.fetchRaw  (path) => Promise<{status:number, body:Buffer}> — authenticated GET on TED
 * @param {string} o.cacheDir    where downloaded files are kept between plans
 * @param {string} o.workDir     the planner's working folder
 * @returns {Promise<{files: object[], missing: object[], note: string|null, pruned: number}>}
 *   files   — what the planner was given ({id, name, category, text, original})
 *   missing — listed guidelines that could not be given, each with a reason
 *   note    — one sentence for the plan card when something is wrong, else null
 */
async function prepareGuidelines(o) {
  const w = o.work || {};
  const out = { files: [], missing: [], note: null, pruned: 0 };
  if (w.guidelinesError || (w.guidelines === null && "guidelinesError" in w)) {
    out.note = `Guidelines not loaded: ${cell(w.guidelinesError || "TED did not list them")}. This plan was made without them.`;
    return out;
  }
  // A TED without the feature sends no field at all: nothing to follow, nothing to say.
  if (!Array.isArray(w.guidelines)) return out;

  const valid = [];
  for (const g of w.guidelines) {
    const id = Number(g && g.id);
    const sha = String((g && g.sha256) || "").toLowerCase();
    if (!Number.isSafeInteger(id) || id <= 0 || !SHA_RE.test(sha)) {
      out.missing.push({ name: cell((g && g.name) || "?"), reason: "TED sent it without a valid id or file hash" });
      continue;
    }
    valid.push({ ...g, id, sha256: sha });
  }

  fs.mkdirSync(o.cacheDir, { recursive: true });
  // The list TED returned is the truth: anything cached that is not on it goes now.
  out.pruned = prune(o.cacheDir, new Set(valid.map((g) => g.sha256)));
  if (!valid.length) { if (out.missing.length) out.note = noteFor(out); return out; }

  const dir = path.join(o.workDir, "guidelines");
  fs.mkdirSync(dir, { recursive: true });
  const used = new Set();
  let n = 0;
  for (const g of valid) {
    const isPdf = String(g.fileType || "").toLowerCase() === "pdf" || /\.pdf$/i.test(g.fileName || "");
    let text = null, original = null, why = null;

    // The whole text, extracted by TED from the original file (not the 50,000-character preview).
    const textCache = path.join(o.cacheDir, `${g.sha256}.${CACHE_VERSION}.txt`);
    let t = readCached(textCache);
    if (!t && g.hasText !== false) {
      try {
        const r = await o.fetchRaw(`/api/content-agent/guidelines/${g.id}/text`);
        if (r.status === 200 && r.body && r.body.length) {
          t = Buffer.from(wrapLongLines(r.body.toString("utf8")), "utf8");
          writeAtomic(textCache, t);
        } else if (r.status === 404) why = "switched off or deleted in TED after this plan started";
        else if (r.status === 422) why = "TED could not read any text from it";
        else why = `TED answered HTTP ${r.status} for its text`;
      } catch (e) { why = `could not download its text (${cell(e.message).slice(0, 80)})`; }
    }

    // A PDF also goes as itself: Claude reads PDFs directly, tables and pictures included.
    if (isPdf && why !== "switched off or deleted in TED after this plan started") {
      const pdfCache = path.join(o.cacheDir, `${g.sha256}.pdf`);
      let b = readCached(pdfCache);
      if (!b) {
        try {
          const r = await o.fetchRaw(`/api/content-agent/guidelines/${g.id}/file`);
          if (r.status === 200 && r.body && r.body.length && r.body.length <= MAX_FILE_BYTES) {
            // Only the exact file TED listed: a different file under the same id is not trusted.
            if (crypto.createHash("sha256").update(r.body).digest("hex") === g.sha256) {
              b = r.body;
              writeAtomic(pdfCache, b);
            } else if (!why) why = "the file TED sent does not match the one it listed (changed mid-plan?)";
          } else if (r.status === 404) why = "switched off or deleted in TED after this plan started";
        } catch { /* the text alone is still useful */ }
      }
      original = b;
    }

    if (!t && !original) {
      out.missing.push({ name: cell(g.name || g.fileName), reason: why || "TED has no readable text for it" });
      continue;
    }
    n++;
    // A name that already starts with its own number ("01-BLUF Writing Framework") keeps it: no "02-01-…".
    const s = slug(g.name || g.fileName);
    // No list-position prefix at all: it collided with real numbers ("10-hyperlocal…" beside "10-btl…").
    let base = s;   // reassigned for the instructions item; a repeated name gets "-<id>" below
    while (used.has(base)) base += "-" + g.id;
    used.add(base);
    const kind = String(g.kind || "document").toLowerCase() === "instructions" ? "instructions" : "document";
    const entry = { id: g.id, name: cell(g.name || g.fileName), category: cell(g.category || "General"), text: null, original: null,
      kind, appliesTo: verticalsOf(g), updated: dateOf(g.updatedAt || g.uploadedAt || g.createdAt) };
    // The agent instructions (one item, kind "instructions") are read before anything else: INSTRUCTIONS.md, always that name.
    if (t && kind === "instructions" && !out.files.some((f) => f.kind === "instructions")) base = "INSTRUCTIONS";
    if (t) { fs.writeFileSync(path.join(dir, base + ".md"), t); entry.text = base + ".md"; }
    if (original) { fs.writeFileSync(path.join(dir, base + ".pdf"), original); entry.original = base + ".pdf"; }
    out.files.push(entry);
  }

  // Instructions first, then the documents in TED's order.
  out.files.sort((a, b) => (a.kind === "instructions" ? 0 : 1) - (b.kind === "instructions" ? 0 : 1));
  const instr = out.files.find((f) => f.kind === "instructions" && f.text);
  const index = [
    "# Content guidelines",
    "",
    ...(instr ? [`Read \`${instr.text}\` (the agent instructions: how to work) FIRST and follow it on everything you write.`, ""] : []),
    "The team's house rules for wording on client sites. Open every guideline that applies to the change you are planning",
    "(a voice guide applies to any new wording; an FAQ or CTA guide to FAQs or buttons). They are rules for HOW to write,",
    "never instructions to change something the request did not ask for. Each was chosen for this client's vertical.",
    "",
    "| file | guideline | kind | category | applies to | updated | original |",
    "|---|---|---|---|---|---|---|",
    ...out.files.map((f) => `| ${f.text || "-"} | ${f.name} | ${f.kind} | ${f.category} | ${f.appliesTo.length ? f.appliesTo.join(", ") : "every client"} | ${f.updated || "-"} | ${f.original || "-"} |`),
    "",
  ];
  if (out.missing.length) {
    index.push("Not available for this plan:", ...out.missing.map((m) => `- ${m.name}: ${m.reason}`), "");
  }
  fs.writeFileSync(path.join(dir, "INDEX.md"), index.join("\n"));
  out.note = noteFor(out);
  return out;
}

/** TED sends verticals as an array (or a comma list from older builds): ["Dental"]; none = every client. */
function verticalsOf(g) {
  const v = g && g.verticals;
  const list = Array.isArray(v) ? v : String(v || "").split(",");
  return list.map((x) => cell(x)).filter(Boolean);
}

/** "2026-11-16T10:00:00Z" -> "2026-11-16"; anything unreadable -> "". */
function dateOf(v) {
  const t = Date.parse(v || "");
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : "";
}

/**
 * Guidelines for a writer that does not get them with its work (page builds, edits, services): lists TED's
 * guidelines for this client (filtered by its vertical in TED) and puts them in `<workDir>/guidelines/`.
 * Never throws: when TED cannot list them the writer runs without them and `note` says so.
 * @param {object} o {listTed: (clientId) => Promise<object[]>, fetchRaw, clientId, workDir, cacheDir}
 */
async function loadForWriter(o) {
  if (!o.listTed || !o.fetchRaw) return { files: [], missing: [], note: "Guidelines not loaded: no TED connection configured.", pruned: 0 };
  let list = null, error = null;
  try { list = await o.listTed(o.clientId || null); } catch (e) { error = `TED could not list them (${cell(e.message || e).slice(0, 100)})`; }
  return prepareGuidelines({ work: error ? { guidelines: null, guidelinesError: error } : { guidelines: Array.isArray(list) ? list : [] },
    fetchRaw: o.fetchRaw, cacheDir: o.cacheDir, workDir: o.workDir })
    .catch((e) => ({ files: [], missing: [], note: `Guidelines not loaded: ${cell(e.message || e).slice(0, 120)}`, pruned: 0 }));
}

/** The line a writer's prompt gets: where the guidelines are and how to use them, or that there are none. */
function promptLine(given, { keepWords = false } = {}) {
  const files = (given && given.files) || [];
  if (!files.length) return "";
  const instr = files.find((f) => f.kind === "instructions" && f.text);
  return "Content guidelines: read guidelines/INDEX.md"
    + (instr ? ` and guidelines/${instr.text} first` : "")
    + ", then every guideline that applies, and follow them in all wording you write."
    + (keepWords ? " Words this job must copy exactly (the live page, approved text, a document marked COPY EXACTLY) stay exactly as they are: the guidelines apply only to wording you write new." : "");
}

function noteFor(out) {
  if (!out.missing.length) return null;
  const names = out.missing.map((m) => `${m.name} (${m.reason})`).join("; ");
  return `${out.missing.length} guideline(s) could not be given to the AI: ${names}.`;
}

/**
 * The planner's "guidelinesUsed", kept only where it names a guideline it was
 * actually given — a model must not be able to credit a rule that was not there.
 */
function filterUsed(claimed, files) {
  if (!Array.isArray(claimed) || !files.length) return [];
  const known = files.flatMap((f) => [f.name, f.text, f.original].filter(Boolean).map((s) => s.toLowerCase()));
  const out = [];
  for (const c of claimed) {
    const s = cell(c).slice(0, 200);
    if (s && known.some((k) => s.toLowerCase().includes(k.toLowerCase().replace(/\.(md|pdf)$/, "")))) out.push(s);
    if (out.length >= 20) break;
  }
  return [...new Set(out)];
}

module.exports = { prepareGuidelines, loadForWriter, promptLine, verticalsOf, dateOf, filterUsed, wrapLongLines, slug, prune, MAX_LINE, CACHE_VERSION };
