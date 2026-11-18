"use strict";
/**
 * The client's TED "Docs & files" tab, read when a request points to it.
 *
 * "Please update the DiamondGlow page" + a link to the client's ?tab=docs, or
 * "implement the revisions - see the REVISED PAGES folder": the content is a
 * Word file in that tab, and the tool used to ask for it to be pasted (Skin &
 * Aura TED 91750 c.90096, user 18 Nov 2026). TED serves the tab to the tool's
 * own login:
 *   GET /api/clients/<id>/docs?lite=true             root folders and files
 *   GET /api/clients/<id>/docs?folderId=<f>&lite=true  one folder
 *   GET /api/clients/<id>/docs/<doc>/content          the file itself
 *
 * Which files: the ones whose names share a word with the request ("DiamondGlow"
 * in "Revised_DiamondGlow® Facial – Skin & Aura Medical Aesthetics.docx"). If the
 * request names no page a file matches, the files in a "revised" or "content for
 * website" folder, newest first. Every other file is listed by name, so a
 * question can name the file it means instead of asking for the words.
 *
 * Fetching and parsing are passed in, so this stays testable without a network.
 */

const MAX_FOLDERS = 40;      // folder listings per request
const MAX_DEPTH = 3;
const MAX_FILES = 4;         // files read per request
const MAX_CHARS_EACH = 20000;
const MAX_CHARS_ALL = 40000;
const MAX_BYTES = 10e6;
const MAX_LISTED = 40;       // other file names shown

/** Does the request point to the client's TED Docs? */
const DOCS_LINK = /ted\.growth99\.com\/(?:v2\/)?dashboard\/clients\/(\d+)[^\s"'<>]*[?&]tab=docs/i;
const DOCS_WORDS = /\b(?:docs?\s+tab|ted\s+docs?|docs?\s*(?:&|and)\s*files|revised\s+(?:pages?|contents?|copy|docs?)|content\s+for\s+(?:the\s+)?website|client'?s?\s+docs?|docs?\s+folders?|(?:in|see|check)\s+(?:the\s+)?(?:\d+\s+)?folders?)\b/i;

function pointsToDocs(text, links) {
  const all = [String(text || ""), ...(links || [])].join("\n");
  return DOCS_LINK.test(all) || DOCS_WORDS.test(all);
}

/** The client id in a ?tab=docs link, or "". */
function clientIdFromLinks(text, links) {
  const m = [String(text || ""), ...(links || [])].join("\n").match(DOCS_LINK);
  return m ? m[1] : "";
}

// Words that name no page: file-name noise, the business, page furniture.
const STOP = new Set(("a an and the of for to in on at with by from or our your new old final draft copy copies revised revision revisions "
  + "updated update updates edit edits version v1 v2 v3 docx doc pdf txt page pages content contents website site web text treatment "
  + "treatments service services medical med spa aesthetics aesthetic clinic llc pllc inc please thank thanks hello hi team client "
  + "implement change changes see check folder folders docs tab file files this that these those it is are be as").split(" "));
// Links are not words of the request ("dashboard", "clients" in the Docs link).
const noLinks = (s) => String(s || "").replace(/https?:\/\/\S+/gi, " ");
const words = (s) => noLinks(s)
  .normalize("NFKD").replace(/[̀-ͯ]/g, "")
  .replace(/[®™©]/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()
  .split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w));
// "Diamond Glow" in the request, "DiamondGlow" in the file name: both squashed.
const squash = (s) => noLinks(s).normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "");

const READABLE = /\.(docx|pdf|txt|md|csv)$/i;
const readable = (f) => f.type === "DOCUMENT" || READABLE.test(f.name || "")
  || /wordprocessingml|pdf|text\/plain|text\/csv/i.test(f.fileType || "");
const PREFERRED_FOLDER = /revis|content\s*for\s*(?:the\s*)?website|website\s*content|^content$|copy/i;

/** Every file in the tab, with the folder path it sits in. */
async function listFiles(clientId, fetchJson) {
  const files = [];
  const queue = [{ id: null, path: [], depth: 0 }];
  let calls = 0;
  while (queue.length && calls < MAX_FOLDERS) {
    const f = queue.shift();
    calls++;
    const rows = await fetchJson(`/api/clients/${encodeURIComponent(clientId)}/docs?${f.id ? `folderId=${encodeURIComponent(f.id)}&` : ""}lite=true`);
    for (const r of Array.isArray(rows) ? rows : []) {
      if (!r || !r.id) continue;
      if (r.type === "FOLDER") {
        if (f.depth + 1 <= MAX_DEPTH && Number(r.itemCount || 0) > 0) queue.push({ id: r.id, path: [...f.path, r.name || ""], depth: f.depth + 1 });
      } else {
        files.push({ id: String(r.id), name: String(r.name || ""), folder: f.path.join(" / "), fileType: r.fileType || "", type: r.type || "FILE",
          size: Number(r.fileSize || 0), createdAt: r.createdAt || "", content: r.content || null });
      }
    }
  }
  return files;
}

/**
 * The files the request means, best first.
 * @returns {{ picked: object[], why: string }}
 */
function pickFiles(files, text, { businessName = "" } = {}) {
  const asked = new Set(words(text));
  const flat = squash(text);
  const business = new Set(words(businessName));
  const scored = (files || []).filter(readable).map((f) => {
    const base = f.name.replace(/\.[a-z0-9]+$/i, "");
    const own = [...new Set(words(base))].filter((w) => !business.has(w));
    const hits = own.filter((w) => asked.has(w) || (w.length >= 5 && flat.includes(w)));
    // "DiamondGlow" whole, when the request wrote it apart or together.
    const joined = base.match(/[A-Za-z]+[A-Z][a-z]+[A-Za-z]*/g) || [];
    for (const j of joined) { const q = j.toLowerCase(); if (q.length >= 6 && flat.includes(q) && !hits.includes(q)) hits.push(q); }
    return { f, score: hits.length, hits };
  });
  const best = Math.max(0, ...scored.map((s) => s.score));
  if (best > 0) {
    const picked = scored.filter((s) => s.score === best)
      .sort((a, b) => String(b.f.createdAt).localeCompare(String(a.f.createdAt))).slice(0, MAX_FILES).map((s) => s.f);
    return { picked, why: `named in the request (${[...new Set(scored.filter((s) => s.score === best).flatMap((s) => s.hits))].join(", ")})` };
  }
  // Nothing named: the revised-content folders, newest first.
  const inFolder = scored.filter((s) => PREFERRED_FOLDER.test(s.f.folder))
    .sort((a, b) => String(b.f.createdAt).localeCompare(String(a.f.createdAt))).slice(0, MAX_FILES).map((s) => s.f);
  return { picked: inFolder, why: inFolder.length ? "in the revised / website content folder" : "" };
}

const clip = (s, n) => (s.length > n ? s.slice(0, n) + `\n[… ${s.length - n} more characters not shown]` : s);

/**
 * @param {object} o
 *   clientId, text, links, businessName
 *   fetchJson: (path) => Promise<any>                    TED's JSON API
 *   fetchFile: (path) => Promise<{ status, body: Buffer }> TED, raw
 *   docx: (buf) => text | null; pdf: async (buf) => text | null
 * @returns {{ text: string, read: string[], files: number, skipped?: string }}
 */
async function readClientDocs(o) {
  const out = { text: "", read: [], files: 0 };
  if (!pointsToDocs(o.text, o.links)) return { ...out, skipped: "the request does not point to the client's Docs" };
  const clientId = clientIdFromLinks(o.text, o.links) || String(o.clientId || "");
  if (!clientId) return { ...out, skipped: "no client id" };
  const files = await listFiles(clientId, o.fetchJson);
  out.files = files.length;
  if (!files.length) {
    out.text = "\n\nTHE CLIENT'S TED DOCS TAB WAS OPENED: it holds no files. If the request depends on a document there, ask for it to be added to the Docs tab or pasted into this task.";
    return out;
  }
  const { picked, why } = pickFiles(files, o.text, { businessName: o.businessName });
  const parts = [];
  let total = 0;
  for (const f of picked) {
    if (total >= MAX_CHARS_ALL) break;
    try {
      let t = "";
      if (f.type === "DOCUMENT" && f.content) t = String(f.content).replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ");
      else {
        if (f.size > MAX_BYTES) continue;
        const r = await o.fetchFile(`/api/clients/${encodeURIComponent(clientId)}/docs/${encodeURIComponent(f.id)}/content`);
        if (!r || r.status >= 400 || !r.body || !r.body.length) continue;
        if (/\.docx$/i.test(f.name) || /wordprocessingml/i.test(f.fileType)) t = (o.docx && o.docx(r.body)) || "";
        else if (/\.pdf$/i.test(f.name) || /pdf/i.test(f.fileType)) t = (o.pdf && (await o.pdf(r.body))) || "";
        else t = r.body.toString("utf8");
      }
      t = String(t).replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
      if (!t) continue;
      const body = clip(t, Math.min(MAX_CHARS_EACH, MAX_CHARS_ALL - total));
      total += body.length;
      const where = f.folder ? `${f.folder} / ${f.name}` : f.name;
      parts.push(`\n\nTED DOCS FILE "${where}" (added ${String(f.createdAt).slice(0, 10)}) - the client's document, verbatim:\n-----\n${body}\n-----`);
      out.read.push(where);
    } catch (e) { /* one unreadable file does not stop the rest */ }
  }
  const others = files.filter((f) => !out.read.some((r) => r.endsWith(f.name)))
    .slice(0, MAX_LISTED).map((f) => (f.folder ? `${f.folder} / ${f.name}` : f.name));
  if (out.read.length) {
    out.text = `\n\nTHE CLIENT'S TED DOCS TAB, which this request points to, was read: ${out.read.length === 1 ? "this file was" : "these files were"} picked as ${why}.`
      + ` Use ${out.read.length === 1 ? "its" : "their"} words as the content the request asks for - do not ask for the content to be pasted. Ask only if it is unclear which page a file belongs to, or if the request names a page none of these files covers.`
      + parts.join("");
  } else {
    out.text = `\n\nTHE CLIENT'S TED DOCS TAB was opened, but no file in it matches this request${picked.length ? " (the matching files had no readable text)" : ""}.`;
  }
  if (others.length) out.text += `\n\nOther files in the client's TED Docs (not read): ${others.join("; ")}. If the request needs one of these, ask which one by its name.`;
  return out;
}

module.exports = { pointsToDocs, clientIdFromLinks, listFiles, pickFiles, readClientDocs, words, MAX_FILES };
