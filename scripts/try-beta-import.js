// Local check only (never on prod): import a real beta site into a SCRATCH history DB the way TED "Sync pages" does,
// then run the same registry steps the sync endpoint runs.
//   BUILDTOOL_DATABASE_URL=postgres://…/scratch_test?sslmode=disable node scripts/try-beta-import.js https://beta.example.com 1602 [--no-portfolio]
// --no-portfolio copies the state before 17 Nov (pages only), so a second run shows the re-sync adding what was missed.
"use strict";
const DB = require("../lib/history/db");
const { importBeta } = require("../lib/history/beta-import");
const { betaPageList } = require("../lib/coverage/scan");

(async () => {
  const [betaUrl, ted, flag] = process.argv.slice(2);
  if (!/test/.test(process.env.BUILDTOOL_DATABASE_URL || "")) throw new Error("use a scratch DB whose name contains 'test'");
  await DB.migrate();
  const key = DB.clientKey(betaUrl);
  const known = await DB.clientIdOf(key);
  const reImport = known && (await DB.firstEngineOf(key)) === "beta-import";
  console.log("history row before:", known || "none", reImport ? "(started by a beta import: re-sync adds missing pages)" : "");
  const get = async (u) => { const r = await fetch(u, { signal: AbortSignal.timeout(20000) }); return r.ok ? r.text() : ""; };
  const fetchText = flag === "--no-portfolio" ? async (u) => (u.includes("astra-portfolio") ? "" : get(u)) : get;
  if (!known || reImport) {
    const imp = await importBeta({ betaUrl, tedClientId: Number(ted), db: DB, betaPageList, fetchText,
      existing: reImport ? await DB.latestSlugs(key) : null });
    console.log("imported:", imp.imported.length, "| listed on beta:", imp.listed, "| legal/system left out:", imp.utility.length,
      "| unreadable:", imp.failed.join(", ") || "none");
    if (imp.imported.length) console.log("  ", imp.imported.join(", "));
  }
  await DB.registry.linkTedClient(key, Number(ted));
  const recorded = await DB.registry.backfill(key);
  console.log("registry rows written:", recorded.length, "| stored pages now:", (await DB.latestSlugs(key)).length);
  process.exit(0);
})().catch((e) => { console.error("FAILED:", e.status || "", e.message); process.exit(1); });
