// Gemini content parts -> a Claude stream-json user turn.
//
// Every AI call site in this tool speaks Gemini's `parts` shape - an array of
// `{text}` and `{inlineData}` objects - because geminiCall was the only provider
// when they were written. Translating here rather than at 22 call sites is the
// whole reason Claude can be added without touching any of them: the adapter is
// the only thing that knows two wire formats exist.
//
// The target is the Messages content array, which is also what the CLI's
// --input-format stream-json takes on stdin. Same shape the Messages API uses,
// so there is nothing Claude-CLI-specific about the blocks themselves.

/** Media types the Messages API accepts for an image block. */
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/**
 * Converts Gemini parts into Messages content blocks.
 *
 * Unknown part kinds are dropped rather than thrown on. A part this tool has
 * never produced is far more likely to be a harmless addition than the reason a
 * client's build should fail, and the model sees the rest of the prompt either
 * way.
 */
function toContentBlocks(parts) {
  const blocks = [];
  for (const part of parts || []) {
    if (!part) continue;

    if (typeof part.text === "string" && part.text.length) {
      blocks.push({ type: "text", text: part.text });
      continue;
    }

    const inline = part.inlineData || part.inline_data;
    if (inline && inline.data) {
      const mediaType = String(inline.mimeType || inline.mime_type || "").toLowerCase();
      // An unsupported image type is worth skipping loudly-in-effect rather than
      // sending: the API rejects the whole request over one bad block, which
      // would take down a build for a thumbnail nobody needed.
      if (IMAGE_TYPES.has(mediaType)) {
        blocks.push({ type: "image", source: { type: "base64", media_type: mediaType, data: inline.data } });
      }
    }
  }
  return blocks;
}

/**
 * The single JSON line that goes in on stdin.
 *
 * One line, newline-terminated: stream-json is line-delimited, and the CLI reads
 * until it has a complete object.
 */
function toUserTurn(parts) {
  const content = toContentBlocks(parts);
  if (!content.length) throw new Error("claude: nothing to send — every part was empty or unsupported");
  return JSON.stringify({ type: "user", message: { role: "user", content } }) + "\n";
}

/** Whether this call needs the streamed-input path at all. */
function hasImages(parts) {
  return (parts || []).some((p) => p && (p.inlineData || p.inline_data));
}

/**
 * Everything up to the end of the first complete JSON value, when the response
 * opens with one.
 *
 * This is the Claude-side equivalent of Gemini's
 * `responseMimeType: "application/json"`, and it exists because call sites were
 * written against that guarantee: composeBrandKit does a bare `JSON.parse` and,
 * on failure, silently falls back to deterministic copy. So a model that answers
 * with perfect JSON and then adds one closing remark does not produce an error —
 * it produces a beta site with placeholder wording and no indication the AI step
 * was discarded. Measured: a real compose returned 4,978 characters whose first
 * 4,815 were exactly right.
 *
 * Deliberately narrow. If the text does not begin with `{` or `[` it is returned
 * untouched, so the many call sites that ask for HTML or prose are unaffected,
 * and a response that is only prose stays whole.
 */
function trimToJsonValue(text) {
  const s = String(text || "");
  const start = s.search(/\S/);
  if (start < 0) return s;
  const open = s[start];
  if (open !== "{" && open !== "[") return s;
  const close = open === "{" ? "}" : "]";

  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === open) depth++;
    else if (c === close) {
      depth--;
      // Only trim when there is genuinely something after it; an exact response
      // must come back byte-identical.
      if (depth === 0) return s.slice(start, i + 1).length === s.trim().length ? s : s.slice(start, i + 1);
    }
  }
  return s;   // unbalanced — hand it back whole and let the caller's parse complain
}

/**
 * Strips what the model wraps around a payload, for HTML as well as JSON.
 *
 * Two contaminants, both measured on real runs rather than guessed at:
 *
 *   a markdown fence   the CLI answers a "return a full HTML document" prompt
 *                      with ```html … ```, because that is what a chat reply
 *                      looks like.
 *   a trailing remark  the account's own CLAUDE.md instructions ride along and
 *                      append a sign-off after the payload. Config isolation
 *                      does NOT prevent this — an isolated CLAUDE_CONFIG_DIR
 *                      still produced it, so it cannot be configured away and
 *                      has to be cleaned up here.
 *
 * Why this matters more than it looks: designgen scores a page it cannot parse
 * as "too thin" and retries three times before failing the whole build. A 10kb
 * page arrived; a fence and one closing sentence were enough to throw it away.
 *
 * Narrow on purpose — anything that is not a fence, an HTML document or a JSON
 * value is returned untouched.
 */
function cleanModelOutput(text) {
  let s = String(text || "");

  // 1. unwrap a fenced block, keeping the largest one if several appear
  const fences = [...s.matchAll(/```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)```/g)].map((m) => m[1]);
  if (fences.length) s = fences.reduce((a, b) => (b.length > a.length ? b : a));
  // an unterminated fence — the model opened one and ran to the end
  else if (/^\s*```[a-zA-Z0-9_-]*\r?\n/.test(s)) s = s.replace(/^\s*```[a-zA-Z0-9_-]*\r?\n/, "");

  const t = s.trim();

  // 2. an HTML document ends at its last closing tag; commentary after it is not ours
  if (/^<(!doctype|html)\b/i.test(t)) {
    const end = t.toLowerCase().lastIndexOf("</html>");
    if (end !== -1) return t.slice(0, end + "</html>".length);
    return t;
  }

  // 3. JSON keeps its existing, well-tested handling
  if (t.startsWith("{") || t.startsWith("[")) return trimToJsonValue(t);

  return s;
}

module.exports = { toContentBlocks, toUserTurn, hasImages, trimToJsonValue, cleanModelOutput };
