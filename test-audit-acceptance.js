// node test-audit-acceptance.js --site https://x.gogroth.com --repo <checkout> [--live https://client.com] [--design <zip folder>] [--planned a,b] [--json out.json]
// The build audit as an acceptance test (lib/qa/audit-acceptance.js). Exit 1 when any check fails.
const { runAcceptance } = require("./lib/qa/audit-acceptance");
const arg = (k) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : undefined; };
(async () => {
  const site = arg("site"), repoDir = arg("repo");
  if (!site || !repoDir) { console.error("usage: --site <beta url> --repo <repo checkout> [--live <client site>] [--design <dir>]"); process.exit(2); }
  const r = await runAcceptance({ site, repoDir, liveSite: arg("live"), designDir: arg("design"), plannedPages: (arg("planned") || "").split(",").filter(Boolean), otherBusinesses: (arg("others") || "").split(",").filter(Boolean) });
  for (const c of r.checks) console.log(`${c.status === "pass" ? "  ok  " : c.status === "fail" ? "  FAIL" : "  skip"} #${String(c.n).padStart(2, "0")} ${c.title}${c.detail ? " — " + c.detail : ""}`);
  console.log(`\n${r.pass} passed, ${r.fail} failed, ${r.skip} skipped`);
  if (arg("json")) require("fs").writeFileSync(arg("json"), JSON.stringify(r, null, 2));
  process.exit(r.fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
