"use strict";
// First-screen picture of one beta page (TED's Website tab: template cards, page list).
// Only pages the site's own inventory lists are opened, so this never fetches an arbitrary address.
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const inspector = require("../browser/inspector");

const DIR = path.join(os.tmpdir(), "g99-theme-thumbs");
const TTL_MS = 6 * 3600 * 1000;
const inflight = new Map();

function fail(status, message) { const e = new Error(message); e.status = status; return e; }

async function thumb(clientKey, slug, { fresh = false, website } = {}) {
  const site = await website(clientKey);
  const page = (site.pages || []).find((p) => p.slug === slug);
  if (!page || !site.betaUrl) throw fail(404, "no such page on this site");
  const url = new URL(page.path || "/", site.betaUrl).toString();
  if (new URL(url).host !== new URL(site.betaUrl).host) throw fail(400, "page is not on the beta site");
  const file = path.join(DIR, crypto.createHash("sha1").update(url).digest("hex") + ".jpg");
  if (!fresh) {
    try { const st = fs.statSync(file); if (Date.now() - st.mtimeMs < TTL_MS) return fs.readFileSync(file); } catch (_) { /* not cached */ }
  }
  if (inflight.has(file)) return inflight.get(file);
  const job = (async () => {
    if (!inspector.available()) throw fail(503, "no browser on this server");
    const { page: pg, ctx } = await inspector.openPage(url, "desktop", { width: 1280, height: 800, noMedia: true });
    try {
      const jpg = await pg.screenshot({ type: "jpeg", quality: 72, clip: { x: 0, y: 0, width: 1280, height: 800 } });
      fs.mkdirSync(DIR, { recursive: true });
      fs.writeFileSync(file, jpg);
      return jpg;
    } finally { await ctx.close().catch(() => {}); }
  })().finally(() => inflight.delete(file));
  inflight.set(file, job);
  return job;
}

module.exports = { thumb };
