// node test-jobs-list-slim.js — the Activity list leaves out a pre-release run's check results.
// 2026-11-06: those fields made /api/jobs page 1 2.3MB and 11s; stacked polls ran the tool out of memory.
const { LIST_OMIT } = require("./lib/history/db");
const HISTORY = require("./lib/history/record");

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log("FAIL", name); } };

const heavy = ["imageCheck", "prFindings", "linkCheck", "contentCheck", "themeCheck", "faviconCheck", "woo",
  "pageRows", "ctaCheck", "pageSpeed", "clickableCheck", "urlCheck", "responsiveCheck"];
for (const f of heavy) ok(`LIST_OMIT has ${f}`, LIST_OMIT.includes(f));

// A live perform-pr job is slimmed the same way as a stored one.
const big = "x".repeat(200 * 1024);
const job = { draftId: "perform-pr-1", type: "perform-pr", status: "done", businessName: "Test", payload: {} };
for (const f of heavy) job[f] = { rows: [big] };
const slim = HISTORY.slimJob(job, LIST_OMIT, []);
ok("slim live row keeps its id and type", slim.draftId === "perform-pr-1" && slim.type === "perform-pr");
ok("slim live row drops every check result", heavy.every((f) => slim[f] === undefined));
ok("slim live row is small", JSON.stringify(slim).length < 5000);

// 2026-11-09: job-page-only fields made Activity's first load ~1.5MB. The list screens do not read them;
// the Clients pool rows keep them as before.
const pageOnly = ["tedChecklist", "log", "qa", "serviceTemplate", "verification", "restyle"];
for (const f of pageOnly) ok(`LIST_OMIT has ${f}`, LIST_OMIT.includes(f));
const DB_SRC = require("fs").readFileSync(require("path").join(__dirname, "lib/history/db.js"), "utf8");
ok("pool rows still keep the job-page fields", /POOL_OMIT = LIST_OMIT\.filter\(\(f\) => f !== "steps" && !LIST_ONLY_OMIT\.includes\(f\)\)/.test(DB_SRC));
const run = { draftId: "build-1", type: "build", status: "done", businessName: "Test", payload: { prompt: "p", workOrder: { summary: "s" } },
  liveUrl: "https://x.test", steps: [{ status: "done" }, { status: "running" }] };
for (const f of pageOnly) run[f] = { rows: [big] };
const listed = HISTORY.slimJob(run, LIST_OMIT, []);
ok("list row drops the job-page fields", pageOnly.every((f) => listed[f] === undefined));
ok("list row keeps what the list screens read", listed.liveUrl === "https://x.test" && listed.payload.workOrder.summary === "s" && listed.progressPct === 50 && listed.category);
ok("the live job is untouched", pageOnly.every((f) => run[f]));

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
