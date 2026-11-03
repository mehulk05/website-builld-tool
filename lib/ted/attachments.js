"use strict";
/**
 * The request is often not in the task. Of 327 revision sub-tasks (survey of 30
 * Oct), ~100 hold it somewhere else: a Word file attached to the task ("update
 * the content as per this document"), a Google Doc or Sheet ("please check this
 * document and work on it"), a Basecamp to-do, a Loom video. The tool read only
 * the task's own words, so it started on nothing — or on "see the attached".
 *
 * This reads what it can and says what it cannot:
 *   - a document attached to the task or a comment (Word, PDF, text): its words
 *     are added to the request, verbatim;
 *   - a Google Doc or Sheet shared by link: its text or rows, the same way;
 *   - Basecamp, Loom, a Google Drive file, a private Doc: named, so the request
 *     reader asks for the list to be pasted into TED instead of guessing.
 *
 * Fetching and parsing are passed in, so this stays testable without a network.
 */

const MAX_DOCS = 6;
const MAX_CHARS_EACH = 20000;
const MAX_CHARS_ALL = 50000;
const MAX_BYTES = 10e6;

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
const decode = (s) => String(s || "").replace(/&([a-z#0-9]+);/gi, (m, k) => (k.toLowerCase() in ENT ? ENT[k.toLowerCase()] : m));
const attr = (tag, name) => { const m = String(tag).match(new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, "i")); return m ? decode(m[1]) : ""; };

/** TED's file chips: <a class="comment-attachment-chip" data-src=… data-filename=… data-attachment-type=…> */
function attachmentChips(html) {
  const out = [];
  for (const m of String(html || "").matchAll(/<a\b[^>]*class="[^"]*comment-attachment-chip[^"]*"[^>]*>/gi)) {
    const url = attr(m[0], "data-src"), name = attr(m[0], "data-filename"), type = attr(m[0], "data-attachment-type");
    if (url && name) out.push({ url, name, type });
  }
  return out;
}

const DOC_FILE = /\.(docx|pdf|txt|md|csv)$/i;
const isDocument = (name, mime) => DOC_FILE.test(String(name || ""))
  || /^(application\/pdf|text\/plain|text\/csv|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document)$/i.test(String(mime || ""));

/** A Google Doc / Sheet / Slides link -> its plain-text export, or null. */
function googleExport(url) {
  let u;
  try { u = new URL(url); } catch (_) { return null; }
  if (u.hostname !== "docs.google.com") return null;
  const m = u.pathname.match(/^\/(document|spreadsheets|presentation)\/d\/([a-zA-Z0-9_-]{20,})/);
  if (!m) return null;
  const id = m[2];
  if (m[1] === "document") return { kind: "Google Doc", url: `https://docs.google.com/document/d/${id}/export?format=txt` };
  if (m[1] === "presentation") return { kind: "Google Slides", url: `https://docs.google.com/presentation/d/${id}/export/txt` };
  const gid = (u.hash.match(/gid=(\d+)/) || u.search.match(/gid=(\d+)/) || [])[1];
  return { kind: "Google Sheet", url: `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${gid ? `&gid=${gid}` : ""}` };
}

/** A Google Drive FILE link ("/file/d/<id>/view", "open?id=", "uc?id=") -> its id. A folder is not a file. */
function driveFileId(url) {
  let u;
  try { u = new URL(url); } catch (_) { return null; }
  if (u.hostname !== "drive.google.com") return null;
  const m = u.pathname.match(/^\/file\/d\/([a-zA-Z0-9_-]{20,})/);
  if (m) return m[1];
  if (/^\/(open|uc)$/.test(u.pathname)) return u.searchParams.get("id") || null;
  return null;
}
const driveDownloadUrl = (id) => `https://drive.google.com/uc?export=download&id=${id}`;

/** Links the tool cannot open: what they are, in a word, or null. */
function unreadableKind(url) {
  let h;
  try { h = new URL(url).hostname.replace(/^www\./, ""); } catch (_) { return null; }
  if (/(^|\.)basecamp\.com$/.test(h)) return "a Basecamp to-do";
  if (/(^|\.)loom\.com$/.test(h)) return "a Loom video";
  if (h === "drive.google.com") return "a Google Drive file";
  if (/(^|\.)dropbox\.com$/.test(h)) return "a Dropbox file";
  if (h === "canva.com") return "a Canva design";
  if (/(^|\.)figma\.com$/.test(h)) return "a Figma file";
  return null;
}

const clip = (s, n) => (s.length > n ? s.slice(0, n) + `\n[… ${s.length - n} more characters not shown]` : s);
const block = (what, name, text) => `\n\n${what} "${name}" — the sender's words, verbatim:\n-----\n${text}\n-----`;

/**
 * @param {object} o
 *   chips:   attachmentChips() of the task's HTML
 *   files:   [{ name, mime, buf }] documents attached to the task itself
 *   links:   every URL in the request
 *   fetch:   (url) => Promise<{ ok, status, type, buf }>
 *   base:    TED's origin, for a chip's relative data-src
 *   docx:    (buf) => text | null
 *   pdf:     async (buf) => text | null
 * @returns {{ text: string, read: string[], unreadable: {what, url}[] }}
 */
async function readDocuments(o) {
  const read = [], unreadable = [], parts = [];
  let total = 0;
  const add = (what, name, text) => {
    const t = String(text || "").replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    if (!t || total >= MAX_CHARS_ALL) return false;
    const body = clip(t, Math.min(MAX_CHARS_EACH, MAX_CHARS_ALL - total));
    total += body.length;
    parts.push(block(what, name, body));
    read.push(name);
    return true;
  };
  const textOf = async (name, mime, buf) => {
    if (!buf || !buf.length || buf.length > MAX_BYTES) return null;
    if (/\.docx$/i.test(name) || /wordprocessingml/i.test(mime)) return o.docx ? o.docx(buf) : null;
    if (/\.pdf$/i.test(name) || /pdf/i.test(mime)) return o.pdf ? await o.pdf(buf) : null;
    return buf.toString("utf8");
  };
  const docs = [
    ...(o.files || []).filter((f) => isDocument(f.name, f.mime)).map((f) => ({ ...f, fromTask: true })),
    ...(o.chips || []).filter((c) => isDocument(c.name)),
  ].slice(0, MAX_DOCS);
  for (const d of docs) {
    try {
      let buf = d.buf, mime = d.mime || "";
      if (!buf) {
        const r = await o.fetch(/^https?:/i.test(d.url) ? d.url : String(o.base || "").replace(/\/$/, "") + d.url);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        buf = r.buf; mime = r.type || "";
      }
      const text = await textOf(d.name, mime, buf);
      if (!add("ATTACHED DOCUMENT", d.name, text)) unreadable.push({ what: `the attached file "${d.name}" (no readable text)`, url: d.url || "" });
    } catch (e) {
      unreadable.push({ what: `the attached file "${d.name}" (${String(e.message).slice(0, 60)})`, url: d.url || "" });
    }
  }
  const seen = new Set();
  for (const link of o.links || []) {
    const g = googleExport(link);
    if (g && !seen.has(g.url) && read.length < MAX_DOCS) {
      seen.add(g.url);
      try {
        const r = await o.fetch(g.url);
        // Not shared by link: Google answers with its sign-in page, not the text.
        if (!r.ok || /text\/html/i.test(r.type || "")) throw new Error("not shared by link");
        if (!add(g.kind.toUpperCase(), link, r.buf.toString("utf8"))) throw new Error("empty");
      } catch (e) {
        unreadable.push({ what: `a ${g.kind} (${String(e.message).slice(0, 40)})`, url: link });
      }
      continue;
    }
    // A Drive file the caller already downloaded (a photo, or a document passed in files).
    if ((o.done || []).includes(link)) continue;
    const kind = unreadableKind(link);
    if (kind && !unreadable.some((x) => x.url === link)) unreadable.push({ what: kind, url: link });
  }
  let text = parts.join("");
  // A Loom video is not asked about: its changes are the assigned developer's to
  // make (user, 3 Nov 2026), so they land under "Out of my capability", which
  // tags the assignee. Everything else unreadable is asked for, pasted into TED.
  const loom = unreadable.filter((x) => /loom/i.test(x.what));
  const other = unreadable.filter((x) => !/loom/i.test(x.what));
  if (loom.length) {
    text += `\n\nTHE CHANGES IN THESE LOOM VIDEOS ARE NOT DONE BY THE TOOL: ${loom.map((x) => x.url).join("; ")}.`
      + ` For what is only in a video, add ONE item: action "person", owner "engineer", title "Changes shown in the Loom video", reason "The changes are in a Loom video - the assigned developer makes them". Do every change that is written out in the task itself as usual.`;
  }
  if (other.length) {
    text += `\n\nTHE TOOL COULD NOT OPEN: ${other.map((x) => `${x.what}${x.url ? ` (${x.url})` : ""}`).join("; ")}.`
      + ` If the request depends on what is there, make it a "question" asking for the list of changes to be pasted into this task (or the file attached to it), and change nothing for it.`;
  }
  return { text, read, unreadable };
}

module.exports = { attachmentChips, googleExport, driveFileId, driveDownloadUrl, unreadableKind, isDocument, readDocuments, MAX_DOCS, MAX_CHARS_EACH, MAX_CHARS_ALL };
