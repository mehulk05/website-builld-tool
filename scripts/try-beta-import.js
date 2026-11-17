// Local check only (never on prod): import a real beta site into a SCRATCH history DB the way TED "Sync pages" does,
// then run the same registry steps the sync endpoint runs, and print what TED would read.
//   BUILDTOOL_DATABASE_URL=postgres://…/scratch_test?sslmode=disable node scripts/try-beta-import.js https://beta.example.com 1602
"use strict";
const DB = require("../lib/history/db");
const { importBeta } = require("../lib/history/beta-import");
const { betaPageList } = require("../lib/coverage/scan");

(async () => {
  const [betaUrl, ted] = process.argv.slice(2);
  if (!/test/.test(process.env.BUILDTOOL_DATABASE_URL || "")) throw new Error("use a scratch DB whose name contains 'test'");
  await DB.migrate();
  const key = DB.clientKey(betaUrl);
  const before = await DB.clientIdOf(key);
  console.log("history row before:", before || "none");
  const fetchText = async (u) => { const r = await fetch(u, { signal: AbortSignal.timeout(20000) }); return r.ok ? r.text() : ""; };
  const imp = before ? null : await importBeta({ betaUrl, tedClientId: Number(ted), db: DB, betaPageList, fetchText });
  if (imp) console.log("imported:", imp.imported.length, "of", imp.listed, "listed", "| placeholders:", imp.skipped.join(", ") || "none", "| unreadable:", imp.failed.join(", ") || "none", "| legal/system left out:", imp.utility.join(", ") || "none");
  await DB.registry.linkTedClient(key, Number(ted));
  const recorded = await DB.registry.backfill(key);
  console.log("registry rows written:", recorded.length);
  console.log("history row after:", await DB.clientIdOf(key));
  process.exit(0);
})().catch((e) => { console.error("FAILED:", e.status || "", e.message); process.exit(1); });
