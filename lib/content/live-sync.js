// After a Content Agent edit, TED's copy of a page is rebuilt from the beta site — but only once the
// site shows the change. The edit merges before the site has always redeployed, so a page that is not
// live yet is checked again a few times (2, 5 and 10 minutes after) instead of staying stale in TED
// until the next edit.
"use strict";

/** Retry delays after the first check, in ms. */
const RETRY_DELAYS = [2 * 60e3, 3 * 60e3, 5 * 60e3];

/**
 * Whether the live page already shows every change a person can see on it. SEO title and meta
 * description are not page text, so they cannot show either way and are not counted.
 */
function isDeployed(changes, html, literalPresent) {
  if (!html) return false;
  const words = String(html).replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ");
  const visible = (changes || []).filter((c) => String(c.after || "").trim() && !/\b(seo|meta)\b/i.test(String(c.section || "")));
  return visible.length > 0 && visible.every((c) => literalPresent(c.after, words));
}

/**
 * Checks the live page again after each delay; records it the first time it shows the change.
 * readHtml() -> html or null; record(html) -> the registry row. Resolves with the row, or null
 * when the site never showed the change (TED keeps the version made from the plan).
 */
async function retryUntilLive({ changes, readHtml, record, literalPresent, delays = RETRY_DELAYS, sleep = defaultSleep, log = () => {} }) {
  for (const ms of delays) {
    await sleep(ms);
    let html = null;
    try { html = await readHtml(); } catch (e) { html = null; }
    if (isDeployed(changes, html, literalPresent)) {
      const row = await record(html);
      if (row) return row;
    }
    log(`not live yet after ${Math.round(ms / 1000)}s`);
  }
  return null;
}

function defaultSleep(ms) {
  return new Promise((resolve) => { const t = setTimeout(resolve, ms); if (t.unref) t.unref(); });
}

module.exports = { isDeployed, retryUntilLive, RETRY_DELAYS };
