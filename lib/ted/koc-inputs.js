"use strict";
// The KOC & strategy step's inputs for the beta site build (TED's GET /api/onboarding-flow/koc/{id}):
// the files attached to the KOC call and the Content and SEO strategy docs, plus what a person skipped.
// TED extracts the text (PDF, Word, TXT); this reads it, keeps the original PDFs and images for the agent
// to open, and turns them into guideline sections the one-shot agent reads (lib/oneshot/run.js).

const IMAGE = /\.(png|jpe?g|webp|gif)$/i;
const TEXT = /\.(pdf|docx?|txt|md)$/i;
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_TEXT = 60000;

const KINDS = {
  koc: {
    id: "koc-call-files", title: "KOC call files — what the client shared at the kick-off call", source: "the kick-off call (TED)",
    lead: ["Files the client shared at the kick-off call (brand guides, photos, notes, examples). Treat them like the KOC",
      "call notes: follow them for the design and the pages. Where they disagree with client.json on a fact, client.json wins."],
  },
  content: {
    id: "content-strategy", title: "Content strategy — from Growth99's Content team", source: "the Content team (TED)",
    lead: ["The content strategy for this client. Follow it for which pages to build, what each page says and in what",
      "order, the tone, and the calls to action. It decides the copy wherever it is specific; your own copy fills the rest."],
  },
  seo: {
    id: "seo-strategy", title: "SEO strategy — from Growth99's SEO team", source: "the SEO team (TED)",
    lead: ["The SEO strategy for this client. Use it for page titles, H1/H2 headings, the keywords and phrases each page",
      "targets, the topics to cover, URL slugs and internal links. Never stuff keywords: they read naturally in the copy."],
  },
};

function safeName(s) {
  return String(s || "file").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-").slice(0, 80) || "file";
}

function sizeText(n) {
  if (!n && n !== 0) return "";
  return n < 1024 * 1024 ? Math.round(n / 1024) + " KB" : (n / (1024 * 1024)).toFixed(1) + " MB";
}

/**
 * Reads each file's text and keeps the originals the agent should see (PDFs, images).
 * @param {object} o {inputs: {files, skipped}, fetchRaw: (path) => Promise<{status, body: Buffer}>}
 * @returns {Promise<{sections: object[], originals: {file, body, kind, name}[], report: object[]}>}
 */
async function loadKocInputs(o) {
  const inputs = o.inputs || {};
  const files = Array.isArray(inputs.files) ? inputs.files : [];
  const report = [];
  const originals = [];
  const byKind = { koc: [], content: [], seo: [] };
  let n = 0;
  for (const f of files) {
    if (!f || !KINDS[f.kind]) continue;
    n++;
    const row = { kind: f.kind, name: f.name, size: f.size || null, text: false, original: null, addedAfterStart: !!f.addedAfterStart, note: null };
    if (TEXT.test(f.name || "") && f.textUrl) {
      try {
        const r = await o.fetchRaw(f.textUrl);
        const j = r.status === 200 ? JSON.parse(r.body.toString("utf8")) : null;
        if (j && j.readable && j.text) {
          let text = String(j.text);
          if (text.length > MAX_TEXT) { text = text.slice(0, MAX_TEXT); row.note = "text cut to the first " + MAX_TEXT + " characters"; }
          else if (j.truncated) row.note = "TED cut a long text";
          byKind[f.kind].push({ name: f.name, text });
          row.text = true;
        } else row.note = r.status === 200 ? "no readable text (a scan or an empty file)" : "text not read (HTTP " + r.status + ")";
      } catch (e) { row.note = "text not read: " + String(e.message || e).slice(0, 80); }
    }
    // The agent opens PDFs and images itself (layout, photos, colours); Word / TXT go in as text only.
    if ((IMAGE.test(f.name || "") || /\.pdf$/i.test(f.name || "")) && f.fileUrl && (!f.size || f.size <= MAX_BYTES)) {
      try {
        const r = await o.fetchRaw(f.fileUrl);
        if (r.status === 200 && r.body && r.body.length && r.body.length <= MAX_BYTES) {
          const file = `inputs/${f.kind}-${n}-${safeName(f.name)}`;
          originals.push({ file, body: r.body, kind: f.kind, name: f.name });
          row.original = file;
        } else if (r.status !== 200) row.note = (row.note ? row.note + "; " : "") + "original not downloaded (HTTP " + r.status + ")";
      } catch (e) { row.note = (row.note ? row.note + "; " : "") + "original not downloaded: " + String(e.message || e).slice(0, 80); }
    }
    if (!row.text && !row.original && !byKind[f.kind].some((x) => x.name === f.name)) {
      byKind[f.kind].push({ name: f.name, text: null });
    }
    report.push(row);
  }
  return { sections: kocInputSections(byKind, originals, inputs.skipped || []), originals, report };
}

/** One guideline section per input that has files, and one naming what was skipped. Pure. */
function kocInputSections(byKind, originals, skipped) {
  const out = [];
  for (const kind of ["koc", "content", "seo"]) {
    const docs = byKind[kind] || [];
    const own = originals.filter((x) => x.kind === kind);
    if (!docs.length && !own.length) continue;
    const k = KINDS[kind];
    const lines = [...k.lead, ""];
    if (own.length) {
      lines.push("Originals to open (Read them: they show layout, photos and colours the text cannot):");
      for (const x of own) lines.push(`- \`guidelines/${x.file}\` — ${x.name}`);
      lines.push("");
    }
    for (const d of docs) {
      lines.push(`## ${d.name}`, "");
      lines.push(d.text ? d.text.trim() : "(No text could be read from this file" + (own.some((x) => x.name === d.name) ? " — open the original above." : ".") + ")", "");
    }
    out.push({ id: k.id, title: k.title, source: k.source, text: lines.join("\n").trim() });
  }
  if (skipped.length) {
    const lines = ["A person skipped these inputs for this build, on purpose. Do not invent them:"];
    for (const s of skipped) lines.push(`- ${s.label || s.input}${s.by ? " — skipped by " + s.by : ""}${s.reason ? ": “" + s.reason + "”" : ""}`);
    lines.push("", "Without a content strategy, write the copy from client.json and the client's site; without an SEO strategy,",
      "write clear page titles and headings from the services, without chasing keywords.");
    out.push({ id: "koc-strategy-skipped", title: "Not given for this build (skipped)", source: "the KOC & strategy step (TED)", text: lines.join("\n") });
  }
  return out;
}

/** "3 files (2 PDF read, 1 image) · skipped: SEO strategy" — for the build log and the job page. */
function kocInputsLine(report, skipped) {
  const parts = [];
  if (report.length) {
    const read = report.filter((r) => r.text).length;
    const orig = report.filter((r) => r.original).length;
    parts.push(`${report.length} file${report.length === 1 ? "" : "s"} (${read} read as text, ${orig} original${orig === 1 ? "" : "s"} for the agent)`);
  }
  if ((skipped || []).length) parts.push("skipped: " + skipped.map((s) => s.label || s.input).join(", "));
  return parts.join(" · ");
}

module.exports = { loadKocInputs, kocInputSections, kocInputsLine, sizeText, KINDS };
