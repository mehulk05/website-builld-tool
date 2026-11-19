"use strict";
// A Loom video in a request: what the sender says and shows, turned into words and
// screenshots the request reader already understands.
//
// Until now a Loom link meant "a person makes these changes" (3 Nov 2026), so a
// request like Skinflection's (TED 96314: "loom video: … Change Facial
// rejuvenation to Laser Skin Renewal") went to the developer. A public Loom can
// be downloaded without signing in, so the tool watches it instead:
//
//   1. the video is downloaded (Loom's public player link) and a small copy made
//      with ffmpeg - low resolution, two frames a second, mono sound;
//   2. Gemini watches the copy (it reads video and sound) and returns what is said,
//      with times, and each change asked for: the moment it is shown, the page,
//      and what is on screen there;
//   3. ffmpeg cuts a full-size frame at each of those moments - those become the
//      request's screenshots, numbered like any other.
//
// Loom's own transcript (19 Nov 2026). Loom writes a transcript of every public
// video; the tool reads it first and gives it to Gemini with the video, so the words
// it copies are the words said, and Gemini no longer writes the transcript out itself
// (a long one could cut its answer short). The request then carries Loom's whole
// transcript, not Gemini's, up to MAX_TRANSCRIPT characters. When the video cannot be
// watched (too long, too big, the model fails) but the transcript can be read, the
// request still gets the transcript, with no screenshots, and is read from what is said.
//
// A private Loom, a failed download or a model that cannot answer, with no
// transcript: the caller keeps the old behaviour (a person makes the changes).
// Fetching, ffmpeg and the model are passed in, so this is testable without a network.

const fs = require("fs");
const os = require("os");
const path = require("path");

const MAX_VIDEO_BYTES = 400e6;
const MAX_SECONDS = 15 * 60;
const MAX_FRAMES = 12;
const MAX_MODEL_BYTES = 18e6;   // Gemini takes a request of up to 20 MB inline
const MAX_TRANSCRIPT = 12000;   // characters of what is said, in the request

/** A Loom share or embed link -> its video id. */
function loomId(url) {
  const m = String(url || "").match(/^https?:\/\/(?:www\.)?loom\.com\/(?:share|embed)\/([a-f0-9]{32})\b/i);
  return m ? m[1].toLowerCase() : null;
}

/** "1:05" or "0:42.5" -> seconds. */
function seconds(t) {
  if (typeof t === "number") return t;
  const p = String(t || "").trim().split(":").map(Number);
  if (p.some((x) => !Number.isFinite(x))) return null;
  return p.reduce((s, x) => s * 60 + x, 0);
}
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

const said = (transcript) => transcript.map((x) => `[${clock(x.t)}] ${x.text}`).join("\n");

const PROMPT = (title, duration, transcript = []) => [
  `This is a Loom screen recording${title ? ` titled "${title}"` : ""}${duration ? ` (${clock(duration)})` : ""}. In it, someone at a web agency asks for changes to a client's website (a medical spa / clinic site built in WordPress). Watch it and listen to it.`,
  ...(transcript.length ? [
    ``,
    `Loom's own transcript of what is said, with times (machine-made: the words are right, but it can mishear names - what is on screen wins for names and wording shown there):`,
    `-----`, said(transcript).slice(0, 40000), `-----`,
  ] : []),
  ``,
  `Return ONLY a JSON object:`,
  `{"summary": "one sentence: what the video asks for",`,
  transcript.length
    ? ` "transcript": [],`
    : ` "transcript": [{"t": "m:ss", "text": "what is said, word for word"}],`,
  ` "changes": [{"t": "m:ss", "say": "the speaker's own words for this change", "what": "the change, precisely: old wording -> new wording, what to move, remove or add, and every detail said about it (colour, size, style, where)", "page": "the page: the URL in the address bar, or the page's title if no URL shows", "onScreen": "what is on screen where the change goes: the heading, button, menu item or section, quoted as shown"}]}`,
  ``,
  `Rules:`,
  `- "t" in "changes" is the moment the thing to change is clearly ON SCREEN (pointed at, highlighted or scrolled to), not when talking starts. A screenshot is taken at that moment.`,
  `- One change per item. Two things asked in one sentence are two items.`,
  `- Copy names and wording exactly as shown or said. Never invent wording that is neither said nor on screen.`,
  `- A change the speaker takes back ("actually, leave that") is not a change.`,
  `- Things said that are not changes to the site (greetings, "let me know") are not changes.`,
  ...(transcript.length ? [`- "transcript" stays [] - Loom's transcript above is used.`] : []),
  `- If nothing is asked, "changes" is [].`,
].join("\n");

const TRANSCRIPT_QUERY = "query FetchVideoTranscript($videoId: ID!, $password: String) { fetchVideoTranscript(videoId: $videoId, password: $password) { ... on VideoTranscriptDetails { source_url transcription_status __typename } ... on GenericError { message __typename } __typename } }";

/**
 * Loom's own transcript of a public video: [{t, text}], or [] when there is none
 * (private, not transcribed yet, Loom not answering). Never throws.
 */
async function loomTranscript(id, fetch) {
  try {
    const r = await fetch("https://www.loom.com/graphql", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ operationName: "FetchVideoTranscript", variables: { videoId: id, password: null }, query: TRANSCRIPT_QUERY }),
    });
    if (!r.ok) return [];
    const d = (JSON.parse(r.buf.toString("utf8")).data || {}).fetchVideoTranscript || {};
    if (!/^https:\/\/cdn\.loom\.com\//.test(String(d.source_url || ""))) return [];
    const s = await fetch(d.source_url);
    if (!s.ok) return [];
    const phrases = JSON.parse(s.buf.toString("utf8")).phrases;
    return (Array.isArray(phrases) ? phrases : [])
      .map((p) => ({ t: Number(p.ts), text: String(p.value || "").replace(/\s+/g, " ").trim() }))
      .filter((p) => p.text && Number.isFinite(p.t) && p.t >= 0);
  } catch (_) { return []; }
}

/**
 * @param {string} url  the Loom link
 * @param {object} o
 *   fetch:     (url, init?) => Promise<{ ok, status, type, buf }>
 *   ffmpeg:    (args: string[]) => Promise<{ code, stderr }>
 *   gemini:    (parts, opts) => Promise<string>   a model that reads video
 *   parseJson: (text) => object | null
 *   tmpRoot:   a folder for the working files (removed afterwards)
 * @returns {Promise<{ url, title, duration, summary, transcript: {t, text}[], transcriptFrom: "loom"|"model"|"",
 *   watched: boolean, notWatched?: string, changes: object[], frames: {t, buf}[] }>}
 */
async function readLoom(url, o) {
  const id = loomId(url);
  if (!id) throw new Error("not a Loom video link");
  const share = `https://www.loom.com/share/${id}`;
  // Title and length: Loom's public oEmbed.
  let title = "", duration = 0;
  try {
    const r = await o.fetch(`https://www.loom.com/v1/oembed?url=${encodeURIComponent(share)}`);
    if (r.ok) { const j = JSON.parse(r.buf.toString("utf8")); title = String(j.title || ""); duration = Number(j.duration) || 0; }
  } catch (_) { /* optional */ }
  const transcript = await loomTranscript(id, o.fetch);
  try {
    return await watch({ id, share, title, duration, transcript }, o);
  } catch (e) {
    // Not watched, but Loom's transcript says what is asked: the request is read from that.
    if (!transcript.length) throw e;
    return { url: share, title, duration, summary: "", transcript, transcriptFrom: "loom", watched: false, notWatched: e.message, changes: [], frames: [] };
  }
}

async function watch({ id, share, title, duration, transcript }, o) {
  if (duration > MAX_SECONDS) throw new Error(`the video is ${clock(duration)} long, more than ${MAX_SECONDS / 60} minutes`);
  // The video file, through the link Loom's own player uses for a public video.
  const t = await o.fetch(`https://www.loom.com/api/campaigns/sessions/${id}/transcoded-url`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  let mp4 = "";
  try { mp4 = t.ok ? String(JSON.parse(t.buf.toString("utf8")).url || "") : ""; } catch (_) { mp4 = ""; }
  if (!mp4) throw new Error("the video is private or not shared publicly");
  const v = await o.fetch(mp4);
  if (!v.ok || !v.buf.length) throw new Error(`the video could not be downloaded (HTTP ${v.status})`);
  if (v.buf.length > MAX_VIDEO_BYTES) throw new Error(`the video is ${Math.round(v.buf.length / 1e6)} MB`);

  const dir = fs.mkdtempSync(path.join(o.tmpRoot || os.tmpdir(), "loom-"));
  try {
    const src = path.join(dir, "in.mp4");
    fs.writeFileSync(src, v.buf);
    // A copy small enough to send: tried at 960 px, then 640 px.
    let small = null;
    for (const [w, fps, crf] of [[960, 2, 34], [640, 1, 38]]) {
      const out = path.join(dir, `small-${w}.mp4`);
      const r = await o.ffmpeg(["-y", "-i", src, "-t", String(MAX_SECONDS), "-vf", `scale='min(${w},iw)':-2,fps=${fps}`, "-c:v", "libx264", "-preset", "veryfast", "-crf", String(crf), "-c:a", "aac", "-b:a", "32k", "-ac", "1", out]);
      if (r.code || !fs.existsSync(out)) throw new Error(`ffmpeg could not read the video: ${String(r.stderr || "").trim().split("\n").pop()}`);
      small = fs.readFileSync(out);
      if (small.length <= MAX_MODEL_BYTES) break;
    }
    if (small.length > MAX_MODEL_BYTES) throw new Error("the video is too long to watch in one go");
    const raw = await o.gemini([{ text: PROMPT(title, duration, transcript) }, { inlineData: { mimeType: "video/mp4", data: small.toString("base64") } }],
      { temperature: 0.1, maxOutputTokens: 16000, timeoutMs: 300000 });
    const j = o.parseJson(raw);
    if (!j || !Array.isArray(j.changes)) throw new Error("the video could not be read into a list of changes");
    const end = duration || Infinity;
    const changes = j.changes.map((c) => ({ t: seconds(c.t), say: String(c.say || "").trim(), what: String(c.what || "").trim(), page: String(c.page || "").trim(), onScreen: String(c.onScreen || "").trim() }))
      .filter((c) => c.what && c.t !== null && c.t >= 0 && c.t <= end + 1);
    const heard = (Array.isArray(j.transcript) ? j.transcript : []).map((x) => ({ t: seconds(x.t), text: String(x.text || "").trim() })).filter((x) => x.text && x.t !== null);
    // A full-size frame where each change is on screen (half a second in, once it has settled).
    const frames = [];
    for (const c of changes.slice(0, MAX_FRAMES)) {
      const at = Math.max(0, Math.min(c.t + 0.5, (duration || c.t + 1) - 0.2));
      const out = path.join(dir, `frame-${frames.length}.jpg`);
      const r = await o.ffmpeg(["-y", "-ss", at.toFixed(2), "-i", src, "-frames:v", "1", "-q:v", "2", out]);
      if (!r.code && fs.existsSync(out)) frames.push({ t: c.t, buf: fs.readFileSync(out) });
      else frames.push({ t: c.t, buf: null });
    }
    return { url: share, title, duration, summary: String(j.summary || "").trim(),
      transcript: transcript.length ? transcript : heard, transcriptFrom: transcript.length ? "loom" : heard.length ? "model" : "",
      watched: true, changes, frames };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The request text for a Loom read. frameNumbers[i]: the screenshot number given to
 * change i's frame (null when it has none).
 */
function loomText(r, frameNumbers = []) {
  const head = `\n\nLOOM VIDEO ${r.url}${r.title ? ` "${r.title}"` : ""}${r.duration ? ` (${clock(r.duration)})` : ""}`;
  const lines = [r.watched === false
    ? `${head} - the tool could NOT watch it (${r.notWatched || "not readable"}), but read Loom's own transcript of what is said. Take the changes from what the sender SAYS, like their written words. There is no screenshot of the video: where what is said does not make the exact wording or the place on the site clear, make that item a "question" instead of guessing.`
    : `${head} - the tool watched it. These changes come from what the sender SAYS and SHOWS in the video; treat them like their written words. Where the video does not make the exact wording or the place clear, make that item a "question" instead of guessing.`];
  if (r.summary) lines.push(`What it asks for: ${r.summary}`);
  if (r.watched === false) { /* no list: the transcript below is the request */ }
  else if (r.changes.length) {
    lines.push(`The changes, in order, with the moment each is on screen:`);
    r.changes.forEach((c, i) => {
      const n = frameNumbers[i];
      lines.push(`${i + 1}. [${clock(c.t)}] ${c.what}${c.page ? ` - page: ${c.page}` : ""}${c.onScreen ? ` - on screen: ${c.onScreen}` : ""}${c.say ? ` - they say: "${c.say}"` : ""}${n ? ` [Screenshot ${n}] is the video at that moment.` : ""}`);
    });
  } else lines.push(`The video asks for no changes to the site.`);
  if (r.transcript.length) {
    const s = said(r.transcript);
    const from = r.transcriptFrom === "loom" ? " (Loom's own transcript)" : "";
    lines.push(`What is said, word for word${from}:\n-----\n${s.length > MAX_TRANSCRIPT ? s.slice(0, MAX_TRANSCRIPT) + " …" : s}\n-----`);
  }
  return lines.join("\n");
}

module.exports = { loomId, readLoom, loomText, loomTranscript, seconds, clock, PROMPT, MAX_FRAMES, MAX_TRANSCRIPT };
