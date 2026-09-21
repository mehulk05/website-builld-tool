// Is this unpacked artifact something we can actually ship?
//
// The gitops step converts a folder of HTML into Elementor and opens a pull
// request against a client's repository. Whatever is wrong here becomes wrong
// on a client's site, and it becomes wrong QUIETLY: a missing page just is not
// there, an asset pointing at the designer's D: drive renders as a broken
// image, an absolute localhost URL works on their laptop and nowhere else.
//
// So this returns a report, not a boolean, and the screen shows it verbatim.
// Errors block the ship; warnings do not, but they are the things worth a
// second look. Every message names the file and says what to do.
"use strict";
const fs = require("fs");
const path = require("path");

// The pages the pipeline expects. Their names are the contract with
// compileGitops, which maps index/services/about/contact onto WordPress pages.
const REQUIRED = ["index.html", "services.html", "about.html", "contact.html"];

const MIN_PAGE_BYTES = 2 * 1024;   // below this it is a stub, not a page

/** Every file under a directory, as paths relative to it. */
function walk(dir, base = dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out;
}

/**
 * Validate an unpacked artifact.
 *
 * @param {string} dir  the unpack directory
 * @returns {{ok: boolean, errors: string[], warnings: string[], pages: object[], files: number, bytes: number}}
 */
function validate(dir) {
  const errors = [];
  const warnings = [];
  const pages = [];

  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    return { ok: false, errors: ["the artifact folder is missing"], warnings, pages, files: 0, bytes: 0 };
  }

  const files = walk(dir);
  let bytes = 0;
  for (const f of files) { try { bytes += fs.statSync(path.join(dir, f)).size; } catch (e) { /* raced */ } }

  // ---- the four pages ------------------------------------------------------
  for (const want of REQUIRED) {
    const hit = files.find((f) => f.toLowerCase() === want);
    if (!hit) {
      // Say where it probably is, if it is anywhere — "services.html is
      // missing" is unhelpful when the answer is "it is in pages/services.html".
      const elsewhere = files.find((f) => path.basename(f).toLowerCase() === want);
      errors.push(elsewhere
        ? `${want} must sit at the top level of the zip, not at ${elsewhere}`
        : `${want} is missing`);
      continue;
    }

    const full = path.join(dir, hit);
    const html = fs.readFileSync(full, "utf8");
    const size = Buffer.byteLength(html);

    if (!/^\s*<!doctype/i.test(html)) errors.push(`${hit} does not start with <!doctype — it is not a complete HTML document`);
    if (!/<\/html>/i.test(html)) errors.push(`${hit} has no closing </html> — it looks truncated`);
    if (size < MIN_PAGE_BYTES) errors.push(`${hit} is only ${size} bytes, which is a stub rather than a page`);

    // ---- paths that only work on the designer's machine -------------------
    // These are the failures that survive review and break in production,
    // because they render perfectly on the laptop the zip came from.
    const local = [...html.matchAll(/(?:src|href)\s*=\s*["'](file:\/\/[^"']*|[a-zA-Z]:[\\/][^"']*)["']/gi)]
      .map((m) => m[1]).slice(0, 5);
    if (local.length) errors.push(`${hit} points at files on a local machine: ${local.join(", ")}`);

    const localhost = [...html.matchAll(/(?:src|href)\s*=\s*["'](https?:\/\/(?:localhost|127\.0\.0\.1)[^"']*)["']/gi)]
      .map((m) => m[1]).slice(0, 5);
    if (localhost.length) errors.push(`${hit} points at localhost: ${localhost.join(", ")}`);

    // ---- referenced local assets must exist -------------------------------
    const refs = [...html.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/gi)]
      .map((m) => m[1])
      .filter((u) => u && !/^(#|\/\/)/.test(u))
      // Anything carrying a URI scheme is not a file in this zip, so it cannot
      // be a missing one. This used to be a list of schemes somebody had
      // thought of — http, data, mailto, tel — and a real contact page with an
      // <a href="sms:6478044843"> was told its phone number was a file it had
      // forgotten to include. That single false error blocked the whole upload.
      // whatsapp:, geo:, a booking app's own scheme would each have failed the
      // same way, so match the SHAPE of a scheme rather than guessing names.
      //
      // blob: is the deliberate exception, and the one scheme that must still
      // fail. A blob URL resolves only inside the tab that created it, so HTML
      // carrying one was snapshotted from a running page and its images are
      // broken everywhere else — exactly what a self-extracting export leaves
      // behind. That is a defect worth the error.
      .filter((u) => /^blob:/i.test(u) || !/^[a-z][a-z0-9+.-]*:/i.test(u))
      // A path already reported as living on the designer's machine is one
      // problem, not two. Without this, "D:/designs/hero.jpg" is flagged as a
      // local path AND as a missing asset, and the designer reads two errors
      // for one mistake. (The scheme rule above already catches these; kept
      // because it is the line that states the intent.)
      .filter((u) => !/^(file:|[a-zA-Z]:[\\/])/i.test(u));
    const missing = [];
    for (const ref of refs) {
      const clean = ref.split("?")[0].split("#")[0].replace(/^\.\//, "").replace(/^\//, "");
      if (!clean) continue;
      // A root-relative link to another page is the site's own nav, not an asset.
      if (/^(index|services|about|contact)(\.html)?\/?$/i.test(clean)) continue;
      if (!files.some((f) => f.toLowerCase() === clean.toLowerCase())) missing.push(ref);
    }
    // A missing ASSET and a missing PAGE are different failures. An image that
    // is not there is a hole in the design and nothing else can fix it. A link
    // to a page that is not there is a dead link — worth telling the designer
    // about, but not a reason to refuse the ship: four pages is the contract,
    // and an export that also had a Financing page will always link to one.
    const miss = [...new Set(missing)];
    const missPages = miss.filter((u) => /\.html?([?#]|$)/i.test(u));
    const missAssets = miss.filter((u) => !/\.html?([?#]|$)/i.test(u));
    if (missAssets.length) {
      errors.push(`${hit} references ${missAssets.length} file(s) that are not in the zip: ${missAssets.slice(0, 6).join(", ")}`);
    }
    if (missPages.length) {
      warnings.push(`${hit} links to ${missPages.length} page(s) that are not in the zip, so those links will be dead: ${missPages.slice(0, 4).join(", ")}`);
    }

    // ---- warnings ---------------------------------------------------------
    const external = [...new Set([...html.matchAll(/<script[^>]+src\s*=\s*["'](https?:\/\/[^"']+)["']/gi)]
      .map((m) => new URL(m[1]).hostname))];
    if (external.length) warnings.push(`${hit} loads scripts from ${external.join(", ")} — those hosts must stay reachable from the live site`);
    if (!/<title[^>]*>[^<]{3,}<\/title>/i.test(html)) warnings.push(`${hit} has no meaningful <title>`);
    if (!/<meta[^>]+name=["']viewport["']/i.test(html)) warnings.push(`${hit} has no viewport meta tag, so it will not scale on a phone`);
    const imgs = (html.match(/<img\b/gi) || []).length;
    const alts = (html.match(/<img\b[^>]*\balt\s*=/gi) || []).length;
    if (imgs && alts < imgs) warnings.push(`${hit} has ${imgs - alts} image(s) with no alt text`);

    pages.push({ slug: hit.replace(/\.html$/i, "").replace(/^index$/i, "home"), file: hit, size, imgs });
  }

  // ---- the artifact as a whole --------------------------------------------
  const extra = files.filter((f) => /\.html?$/i.test(f) && !REQUIRED.includes(f.toLowerCase()));
  if (extra.length) warnings.push(`${extra.length} extra HTML file(s) will be ignored by the pipeline: ${extra.slice(0, 5).join(", ")}`);
  if (!files.length) errors.push("the artifact folder is empty");

  return { ok: errors.length === 0, errors, warnings, pages, files: files.length, bytes };
}

module.exports = { validate, REQUIRED, walk };
