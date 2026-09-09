// Reading a file off an HTTP request.
//
// The tool had no way to do this. Its readBody() concatenates chunks into a
// STRING, which silently corrupts every byte a zip contains that is not valid
// UTF-8 — the upload would arrive looking fine and fail to unpack for reasons
// nobody could see. So bytes are read as bytes here, and the multipart envelope
// is parsed on the buffer rather than on a decoded string.
//
// multipart/form-data is a simple format and this parser handles the subset a
// browser's FormData actually sends: a boundary, per-part headers, a blank
// line, the body, repeat. No nested multipart, no base64 transfer encoding,
// no streaming to disk — the size cap is small enough to hold in memory, and
// holding it means the zip can be judged in full before anything is written.
"use strict";

/**
 * The request body, as bytes, refusing anything over `limit`.
 *
 * The limit is enforced while reading rather than after: the point of a cap is
 * not to reject a large upload once it has already been buffered.
 */
function readRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let done = false;
    const stop = (err) => {
      if (done) return;
      done = true;
      req.removeAllListeners("data");
      req.removeAllListeners("end");
      if (err) { try { req.destroy(); } catch (e) { /* already gone */ } reject(err); }
      else resolve(Buffer.concat(chunks, total));
    };
    req.on("data", (c) => {
      if (done) return;
      total += c.length;
      if (total > limit) return stop(new Error(`the upload is larger than ${Math.round(limit / 1024 / 1024)}MB`));
      chunks.push(c);
    });
    req.on("end", () => stop(null));
    req.on("error", (e) => stop(e));
    req.on("aborted", () => stop(new Error("the upload was interrupted")));
  });
}

/** The boundary token from a Content-Type header, or "". */
function boundaryOf(contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;,\s]+))/i.exec(String(contentType || ""));
  return m ? (m[1] || m[2]) : "";
}

/** Index of `needle` in `hay` at or after `from`, or -1. */
const find = (hay, needle, from) => hay.indexOf(needle, from);

/**
 * Split a multipart body into its parts.
 *
 * @returns {{fields: Object<string,string>, files: {field:string, filename:string, type:string, data:Buffer}[]}}
 */
function parseMultipart(buf, boundary) {
  if (!boundary) throw new Error("the upload was not multipart/form-data");
  const delim = Buffer.from("--" + boundary);
  const fields = {};
  const files = [];

  let pos = find(buf, delim, 0);
  if (pos < 0) throw new Error("the upload's boundary was not found in its body");

  while (pos >= 0) {
    let start = pos + delim.length;
    // "--" after the delimiter marks the final boundary.
    if (buf.slice(start, start + 2).toString() === "--") break;
    // Skip the CRLF that follows the boundary line.
    if (buf.slice(start, start + 2).toString() === "\r\n") start += 2;
    else if (buf[start] === 0x0a) start += 1;

    const headEnd = find(buf, Buffer.from("\r\n\r\n"), start);
    if (headEnd < 0) break;
    const headers = buf.slice(start, headEnd).toString("utf8");
    const bodyStart = headEnd + 4;

    const next = find(buf, delim, bodyStart);
    if (next < 0) break;
    // The body is followed by a CRLF that belongs to the boundary, not the file.
    let bodyEnd = next;
    if (buf.slice(bodyEnd - 2, bodyEnd).toString() === "\r\n") bodyEnd -= 2;
    const body = buf.slice(bodyStart, bodyEnd);

    const disp = /content-disposition:[^\r\n]*/i.exec(headers);
    const line = disp ? disp[0] : "";
    const nameM = /name="([^"]*)"/i.exec(line);
    const fileM = /filename="([^"]*)"/i.exec(line);
    const typeM = /content-type:\s*([^\r\n;]+)/i.exec(headers);
    const field = nameM ? nameM[1] : "";

    if (fileM && fileM[1]) {
      files.push({
        field,
        // Only the basename is kept. A browser sends the basename, but a
        // hand-rolled client can send a path, and we never want one.
        filename: String(fileM[1]).split(/[\\/]/).pop().slice(0, 200),
        type: typeM ? typeM[1].trim() : "application/octet-stream",
        data: body,
      });
    } else if (field) {
      fields[field] = body.toString("utf8");
    }

    pos = next;
  }

  return { fields, files };
}

/**
 * The one zip out of a multipart request, or a thrown explanation.
 *
 * A zip is identified by its magic bytes, not its extension or the
 * Content-Type the client claimed — both are trivially wrong and neither is
 * what the unpacker will be reading.
 */
async function readZipUpload(req, limit) {
  const buf = await readRawBody(req, limit);
  const { fields, files } = parseMultipart(buf, boundaryOf(req.headers["content-type"]));
  if (!files.length) throw new Error("no file was attached");
  if (files.length > 1) throw new Error(`${files.length} files were attached; send one zip`);
  const f = files[0];
  if (!f.data.length) throw new Error("the attached file was empty");
  // PK\x03\x04, or PK\x05\x06 for an empty archive.
  const sig = f.data.slice(0, 4);
  const isZip = sig[0] === 0x50 && sig[1] === 0x4b && ((sig[2] === 3 && sig[3] === 4) || (sig[2] === 5 && sig[3] === 6));
  if (!isZip) throw new Error(`"${f.filename}" is not a zip archive`);
  return { file: f, fields };
}

module.exports = { readRawBody, parseMultipart, boundaryOf, readZipUpload };
