// After a Content Agent edit, TED's page is rebuilt from the beta site once the site shows the change;
// a site that had not redeployed yet is checked again later (lib/content/live-sync.js). The changes
// below are request #65's (Elevate /aesthetics, 2026-10-20).
"use strict";
const assert = require("assert");
const fs = require("fs");
const { isDeployed, retryUntilLive, RETRY_DELAYS } = require("./lib/content/live-sync");
const src = fs.readFileSync(__dirname + "/server.js", "utf8");
const i = src.indexOf("function literalPresent(");
let d = 0, body = null;
for (let k = src.indexOf(") {", i) + 2; k < src.length; k++) {
  if (src[k] === "{") d++;
  else if (src[k] === "}" && --d === 0) { body = src.slice(i, k + 1); break; }
}
const literalPresent = new Function(body + ";return literalPresent")();

const changes = [
  { section: "Small label above 'Feel confident in your own skin' (booking section)", after: "Carmel, Indiana" },
  { section: "Footer bottom line (next to the copyright)", after: "Functional Medicine &amp; Aesthetics · Carmel, Indiana" },
  { section: "SEO title", after: "Aesthetics | Elevate Functional Medicine | Carmel" },
  { section: "SEO meta description", after: "Elevate Functional Medicine — premium medical aesthetics in Carmel, Indiana." },
];
const OLD = "<html><body><h1>Advanced Aesthetics</h1><div>Zionsville, Indiana</div><footer><div>Functional Medicine &amp; Aesthetics · Zionsville, Indiana</div></footer></body></html>";
const NEW = OLD.replace(/Zionsville/g, "Carmel");

let n = 0;
const t = async (name, f) => { await f(); n++; console.log("  ok  " + name); };

(async () => {
  await t("the live page counts as deployed only when it shows every visible change, footer included", () => {
    assert.strictEqual(isDeployed(changes, OLD, literalPresent), false);
    assert.strictEqual(isDeployed(changes, NEW, literalPresent), true, "SEO title/meta are not page text and are not required");
    assert.strictEqual(isDeployed(changes, null, literalPresent), false);
    assert.strictEqual(isDeployed([{ section: "SEO title", after: "x" }], NEW, literalPresent), false, "nothing visible to check: not proof of a deploy");
  });

  await t("a site that redeploys late is recorded on the re-check that first sees the change", async () => {
    const pages = [OLD, NEW];   // first re-check: still old; second: new
    const waited = [], recorded = [];
    const row = await retryUntilLive({ changes, literalPresent, sleep: async (ms) => waited.push(ms),
      readHtml: async () => pages.shift(), record: async (html) => { recorded.push(html); return { kind: "changed", version: 3 }; } });
    assert.deepStrictEqual(row, { kind: "changed", version: 3 });
    assert.deepStrictEqual(recorded, [NEW], "recorded once, from the page that shows the change");
    assert.deepStrictEqual(waited, RETRY_DELAYS.slice(0, 2), "stops checking once recorded");
  });

  await t("a site that never shows the change is left alone after the last re-check", async () => {
    let reads = 0, records = 0;
    const row = await retryUntilLive({ changes, literalPresent, sleep: async () => {},
      readHtml: async () => { reads++; return OLD; }, record: async () => { records++; return {}; } });
    assert.strictEqual(row, null);
    assert.strictEqual(reads, RETRY_DELAYS.length);
    assert.strictEqual(records, 0);
  });

  await t("an unreadable page on one check does not stop the next", async () => {
    const pages = [new Error("timeout"), NEW];
    const row = await retryUntilLive({ changes, literalPresent, sleep: async () => {},
      readHtml: async () => { const p = pages.shift(); if (p instanceof Error) throw p; return p; }, record: async () => ({ kind: "changed" }) });
    assert.deepStrictEqual(row, { kind: "changed" });
  });

  await t("re-checks run 2, 5 and 10 minutes after the edit", () => {
    assert.deepStrictEqual(RETRY_DELAYS.reduce((acc, ms) => [...acc, (acc[acc.length - 1] || 0) + ms], []).map((ms) => ms / 60e3), [2, 5, 10]);
  });

  console.log(`ok test-live-sync (${n} checks)`);
})().catch((e) => { console.error(e); process.exit(1); });
