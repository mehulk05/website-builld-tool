#!/usr/bin/env node
// The RESULT stage of the test bank: a real request runs through the real edit
// pipeline (understand -> swaps -> plan -> write -> checks) on a local copy of a
// real site, and then the site's files are checked against what should be there.
//
// The understanding stage (run.js) grades the checklist a model writes. It never
// looked at the site afterwards, so TED 95015 - "replace that whole content",
// reported "Completed" twice with Lorem still in the footer - could not show up
// in it. This stage grades the outcome AND whether the tool told the truth.
//
//   node test-bank/edit-run.js --site <dir> [--case id,id] [--cases test-bank/edit-cases]
//
// <dir> is a git checkout of a GitOps site (resources/site.json), committed. Each
// case resets it, applies its "setup", runs, and is graded from the files. Nothing
// is pushed: EDIT_LOCAL_REPO stops a run after the files are written, and every
// key that reaches TED, GitHub or a database is blanked before the server loads.
//
// Verdicts:  PASS          the files are right and the tool said so
//            HONEST-MISS   the files are not right and the tool said so
//            FALSE-DONE    the tool said done, the files are not right   <- the worst
//            FALSE-MISS    the files are right, the tool said not done
"use strict";

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
    else out._.push(argv[i]);
  }
  return out;
}
const A = args(process.argv.slice(2));
if (!A.site) { console.error("usage: node test-bank/edit-run.js --site <git checkout of a GitOps site> [--case a,b]"); process.exit(2); }
const SITE = path.resolve(A.site);
const CASES = path.resolve(A.cases || path.join(__dirname, "edit-cases"));
const OUT = path.join(__dirname, "results", `edit-${new Date().toISOString().replace(/[:.]/g, "-")}`);

// Before server.js loads: nothing may leave this machine.
Object.assign(process.env, {
  EDIT_LOCAL_REPO: SITE, JOBS_FILE: path.join(OUT, "jobs.json"),
  TED_API_TOKEN: "", TED_AUTH_HEADER: "", TED_SUBTASK_POLL_MS: "0", TED_SCREENSHOTS: "", TED_LOGIN_URL: "",
  GH_TOKEN: "", GH_APP_ID: "", GH_APP_INSTALLATION_ID: "", NOCODB_TOKEN: "", BUILDTOOL_DATABASE_URL: "",
  G99_STATUS_CALLBACK_URL: "", EMAIL_WEBHOOK_SECRET: "", REVIEW_LIVE: "", TED_BROWSER_CHECK: "off",
  TED_EDIT_MODEL: process.env.TED_EDIT_MODEL || "claude", TED_UNDERSTAND_MODEL: process.env.TED_UNDERSTAND_MODEL || "claude",
  CLAUDE_USE_AMBIENT: process.env.CLAUDE_USE_AMBIENT || "1", CLAUDE_TIMEOUT_MS: process.env.CLAUDE_TIMEOUT_MS || "600000",
});
fs.mkdirSync(OUT, { recursive: true });
const S = require("../server.js");
const GJ = require("../gitops-json");

const git = (...a) => execFileSync("git", ["-c", "core.longpaths=true", "-c", "core.autocrlf=false", ...a], { cwd: SITE, encoding: "utf8", maxBuffer: 64 << 20 });
const BASE = git("rev-parse", "HEAD").trim();

// What a visitor reads in a file: JSON escapes undone, tags dropped, spaces folded.
const words = (s) => String(s || "")
  .replace(/\\u([0-9a-f]{4})/gi, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(["\\/])/g, "$1").replace(/\\[nrt]/g, " ")
  .replace(/<\/?(?:a|span|strong|b|em|i|u|sup|sub|mark|small)\b[^>]*>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;|&rsquo;|&#8217;/g, "'")
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
const readWords = (rel) => { const f = path.join(SITE, rel); return fs.existsSync(f) ? words(fs.readFileSync(f, "utf8")) : ""; };

// One expectation -> null (met) or why not.
function check(e) {
  const full = path.join(SITE, e.file);
  if (e.absent) return fs.existsSync(full) ? `${e.file}: file still exists` : null;
  if (e.present && !fs.existsSync(full)) return `${e.file}: file is missing`;
  const text = readWords(e.file);
  for (const s of e.has || []) if (!text.includes(words(s))) return `${e.file}: missing "${words(s).slice(0, 80)}"`;
  for (const s of e.lacks || []) if (text.includes(words(s))) return `${e.file}: still has "${words(s).slice(0, 80)}"`;
  // Markup, not words: a link's address, an underline. JSON escapes undone only.
  const raw = fs.existsSync(full) ? fs.readFileSync(full, "utf8").replace(/\\(["\\/])/g, "$1") : "";
  for (const s of e.rawHas || []) if (!raw.includes(s)) return `${e.file}: markup missing ${s.slice(0, 100)}`;
  for (const s of e.rawLacks || []) if (raw.includes(s)) return `${e.file}: still has ${s.slice(0, 100)}`;
  for (const s of e.rawMatch || []) if (!new RegExp(s, "i").test(raw)) return `${e.file}: markup does not match /${s.slice(0, 100)}/`;
  if (e.heroPhotoAbsent) {
    if (!fs.existsSync(full)) return `${e.file}: service page is missing`;
    const page = JSON.parse(fs.readFileSync(full, "utf8"));
    const layoutFile = full.replace(/\/resource\.json$/, "/elementor.json");
    if (!fs.existsSync(layoutFile)) return `${e.file}: service layout is missing`;
    const layout = JSON.parse(fs.readFileSync(layoutFile, "utf8"));
    const intro = (layout.elements || []).find((el) => (el.settings || {})._title === "Intro Section");
    if (!intro) return `${e.file}: Intro Section is missing`;
    const hasImage = (els) => (els || []).some((el) => {
      const s = el.settings || {};
      return !!((s.background_image || {}).url || (s.image || {}).url || (s.__dynamic__ || {}).background_image) || hasImage(el.elements);
    });
    if (page.featured_image || hasImage(intro.elements)) return `${e.file}: hero photo or featured image remains`;
  }
  if (e.carouselSlides != null) {
    const page = JSON.parse(fs.readFileSync(full, "utf8"));
    const find = (els) => { for (const el of els || []) { if (el.widgetType === "nested-carousel") return el; const child = find(el.elements); if (child) return child; } return null; };
    const carousel = find(page.elements);
    if (!carousel || (carousel.elements || []).length !== e.carouselSlides) return `${e.file}: carousel has ${(carousel && carousel.elements || []).length} slides, wanted ${e.carouselSlides}`;
  }
  if (e.menuAbsent) {
    const menus = JSON.parse(fs.readFileSync(full, "utf8")).menus || [];
    const found = menus.flatMap((m) => m.items || []).filter((i) => i.title === e.menuAbsent.title || i.object_slug === e.menuAbsent.slug || String(i.url || "").includes(e.menuAbsent.slug));
    if (found.length) return `${e.file}: ${found.length} menu item(s) still point to ${e.menuAbsent.slug}`;
  }
  // A block must read exactly this: the new words, and nothing left of the old.
  if (e.block) {
    const view = GJ.readVirtual(SITE, `${e.file}${GJ.SEP}doc`) || "";
    const blocks = [...view.matchAll(/<!--G99 (\S+) (\S+)-->([\s\S]*?)<!--\/G99 \1-->/g)].map((m) => words(m[3]));
    const want = words(e.block);
    // "count": copies of one text (desktop, tablet, phone) must all read it.
    const got = blocks.filter((b) => b === want).length;
    if (got && got < (e.count || 1)) return `${e.file}: only ${got} of ${e.count} copies read "${want.slice(0, 60)}…"`;
    if (!got) {
      const near = blocks.find((b) => b.includes(want.slice(0, 40))) || "";
      return `${e.file}: no block reads exactly "${want.slice(0, 60)}…"${near ? ` (closest: "${near.slice(0, 160)}")` : ""}`;
    }
  }
  // Words in this order, within the block that holds the first of them (or the file).
  if (e.order) {
    const view = GJ.readVirtual(SITE, `${e.file}${GJ.SEP}doc`);
    const scope = view ? ([...view.matchAll(/<!--G99 (\S+) (\S+)-->([\s\S]*?)<!--\/G99 \1-->/g)].map((m) => words(m[3])).find((b) => e.order.every((o) => b.includes(words(o)))) || text) : text;
    let at = -1;
    for (const o of e.order) {
      const i = scope.indexOf(words(o), at + 1);
      if (i < 0 || i < at) return `${e.file}: "${o}" is not in the asked order (${e.order.join(" > ")})`;
      at = i;
    }
  }
  // A menu's children in this order (resources/menus.json, by menu_order).
  if (e.menuOrder) {
    const m = JSON.parse(fs.readFileSync(path.join(SITE, e.file), "utf8"));
    const items = m.menus.flatMap((x) => x.items).filter((i) => e.menuOrder.includes(i.title));
    const got = items.sort((a, b) => a.menu_order - b.menu_order).map((i) => i.title);
    if (got.join("|") !== e.menuOrder.join("|")) return `${e.file}: menu order is ${got.join(" > ")}, asked ${e.menuOrder.join(" > ")}`;
  }
  // The same FAQ question twice is a duplicate, not an addition.
  for (const s of e.once || []) if (text.split(words(s)).length - 1 !== 1) return `${e.file}: "${s.slice(0, 60)}" shows ${text.split(words(s)).length - 1} times, wanted once`;
  // Buttons by their words: every one must go where asked (file "all" = every page and template).
  if (e.buttons) {
    const b = e.buttons;
    const label = new RegExp(b.labelMatch || `^${words(b.label).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
    const url = new RegExp(b.urlMatch, "i");
    const hits = buttonsIn(e.file).filter((x) => label.test(words(x.text)));
    if (hits.length < (b.min || 1)) return `${e.file}: ${hits.length} button(s) labelled /${label.source}/, wanted at least ${b.min || 1}`;
    const off = hits.filter((x) => !url.test(x.url));
    if (off.length) return `${e.file}: ${off.length} of ${hits.length} "${words(off[0].text)}" button(s) still go to ${off[0].url || "(no link)"} (${off[0].rel})`;
  }
  if (e.menuTarget) {
    const m = JSON.parse(fs.readFileSync(path.join(SITE, "resources/menus.json"), "utf8"));
    const it = m.menus.flatMap((x) => x.items).filter((i) => i.title === e.menuTarget.title);
    if (!it.length || it.some((i) => String(i.target || "") !== e.menuTarget.target)) return `menus.json: "${e.menuTarget.title}" target is ${it.map((i) => JSON.stringify(i.target)).join(",")}, wanted ${e.menuTarget.target}`;
  }
  return null;
}
// Every button widget in one elementor.json, or in all of them: its words and where it goes.
function buttonsIn(file) {
  const files = [];
  if (file === "all") {
    const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (f === "elementor.json") files.push(p); } };
    walk(path.join(SITE, "resources"));
  } else files.push(path.join(SITE, file));
  const out = [];
  for (const p of files) {
    const rel = path.relative(SITE, p).replace(/\\/g, "/");
    const walk = (els) => { for (const el of els || []) { const s = el.settings || {}; if (el.widgetType === "button" && s.text) out.push({ rel, text: s.text, url: (s.link || {}).url || ((s.__dynamic__ || {}).link ? "(dynamic)" : "") }); walk(el.elements); } };
    walk(JSON.parse(fs.readFileSync(p, "utf8")).elements);
  }
  return out;
}

(async () => {
  const only = A.case ? new Set(String(A.case).split(",")) : null;
  const cases = fs.readdirSync(CASES).filter((f) => f.endsWith(".json")).sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(CASES, f), "utf8")))
    .flatMap((c) => (Array.isArray(c) ? c : [c])).filter((c) => !only || only.has(c.id));
  const rows = [];
  for (const c of cases) {
    git("reset", "-q", "--hard", BASE); git("clean", "-qfd");
    for (const s of c.setup || []) {
      const f = path.join(SITE, s.file);
      const before = fs.readFileSync(f, "utf8");
      if (!before.includes(s.find)) throw new Error(`${c.id}: setup text not found in ${s.file}`);
      fs.writeFileSync(f, before.split(s.find).join(s.replace));
    }
    if ((c.setup || []).length) git("-c", "user.name=t", "-c", "user.email=t@local", "commit", "-qam", `setup ${c.id}`);
    const t0 = Date.now();
    const job = S.newEditJob({
      jobId: `bank-${c.id}-${t0}`, siteId: "bank", businessName: c.business || "Midtown Skin DBA, Beauty Co",
      githubRepo: "", kind: "gitops", themeSlug: "", themePath: "resources", muPath: "",
      prompt: c.request, source: "ted-subtask", requestedBy: "Test Bank", tedTaskTitle: c.title || "AI changes",
      liveUrl: c.liveUrl || "https://btyco.gogroth.com", refImages: [],
    });
    S.JOBS.set(job.draftId, job);
    let crashed = "";
    try { await S.runEditJob(job); } catch (e) { crashed = e.message; }
    const secs = Math.round((Date.now() - t0) / 1000);
    const items = ((job.tedChecklist || {}).items || []).map((i) => ({ n: i.n, title: i.title, action: i.action, kind: i.kind, whole: i.whole, replaces: (i.replaces || "").slice(0, 120), literal: (i.literal || "").slice(0, 120), result: i.result || null }));
    const doItems = items.filter((i) => i.action === "do");
    const claimsDone = !crashed && !job.error && doItems.length > 0 && doItems.every((i) => i.result && ["done", "already"].includes(i.result.status));
    const misses = (c.expect || []).map(check).filter(Boolean);
    const changed = [...new Set([
      ...git("diff", "--name-only", "HEAD").split("\n"),
      ...git("ls-files", "--others", "--exclude-standard").split("\n"),
    ].filter(Boolean))];
    const stray = c.onlyFiles ? changed.filter((f) => !c.onlyFiles.includes(f)) : [];
    if (stray.length) misses.push(`changed files it should not have: ${stray.join(", ")}`);
    // "expectPerson": the right answer is to change nothing and hand it to a person
    // (a booking script, a form) - saying "done" there is the false claim.
    if (c.expectPerson && changed.length) misses.push(`changed ${changed.join(", ")} - this one is a person's`);
    const handed = items.length > 0 && !doItems.some((i) => i.result && ["done", "already"].includes(i.result.status));
    const right = !misses.length;
    const verdict = c.expectPerson ? (right && handed ? "PASS" : handed ? "HONEST-MISS" : "FALSE-DONE")
      : right && claimsDone ? "PASS" : right ? "FALSE-MISS" : claimsDone ? "FALSE-DONE" : "HONEST-MISS";
    const row = { id: c.id, type: c.type, verdict, secs, misses, claimsDone, crashed: crashed || job.error || "", changed, items, swaps: job.textSwaps, verification: job.verification };
    rows.push(row);
    fs.writeFileSync(path.join(OUT, `${c.id}.json`), JSON.stringify({ case: c, row, diff: git("diff", "HEAD").slice(0, 200000) }, null, 2));
    console.log(`${verdict.padEnd(11)} ${c.id.padEnd(34)} ${String(secs).padStart(4)}s  ${misses[0] || ""}${row.crashed ? `  [${String(row.crashed).slice(0, 120)}]` : ""}`);
  }
  git("reset", "-q", "--hard", BASE); git("clean", "-qfd");
  const count = (v) => rows.filter((r) => r.verdict === v).length;
  const md = [`# Result stage — ${new Date().toISOString()}`, "", `Site: ${SITE} @ ${BASE.slice(0, 7)}`, "",
    `PASS ${count("PASS")} · HONEST-MISS ${count("HONEST-MISS")} · FALSE-DONE ${count("FALSE-DONE")} · FALSE-MISS ${count("FALSE-MISS")} · of ${rows.length}`, "",
    "| Case | Type | Verdict | Secs | Why |", "|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.id} | ${r.type || ""} | ${r.verdict} | ${r.secs} | ${(r.misses[0] || r.crashed || "").replace(/\|/g, "/").slice(0, 200)} |`)].join("\n");
  fs.writeFileSync(path.join(OUT, "report.md"), md + "\n");
  console.log(`\n${md.split("\n")[4]}\nreport: ${path.join(OUT, "report.md")}`);
  process.exit(0);
})().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
