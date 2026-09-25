#!/usr/bin/env node
// The revision test bank: real change requests from Basecamp and TED, labelled
// by hand, run through the tool's understanding step and graded.
//
//   node test-bank/run.js list                         cases and item counts
//   node test-bank/run.js coverage                     what share of real work the tool can do today
//   node test-bank/run.js fetch                        cache the TED cases' text and screenshots
//   node test-bank/run.js understand [--case a,b] [--model kimi-k3:cloud|gemini-3.6-flash] [--parallel 2]
//   node test-bank/run.js grade <results-dir>          re-grade saved answers (no model calls)
//
// `understand` needs OLLAMA_API_KEY; `fetch` needs TED_API_TOKEN. Both are read
// from the environment or from the .env named by ENV_FILE (default ./.env).
// Results land in test-bank/results/<timestamp>/ — every raw answer is kept,
// so labels and the scorer can be improved and re-run without paying again.
"use strict";

const fs = require("fs");
const path = require("path");
const UNDERSTAND = require("../lib/ted/understand");
const INTAKE = require("../lib/ted/intake");
const INV = require("../lib/ted/inventory");
const SCORE = require("./lib/score");
const { CAPABILITIES, doable } = require("./lib/capabilities");

const BANK = __dirname;
const CASES_DIR = path.join(BANK, "cases");
const CACHE_DIR = path.join(BANK, "cache");
const RESULTS_DIR = path.join(BANK, "results");

function loadEnv() {
  const file = process.env.ENV_FILE || path.join(process.cwd(), ".env");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
    else out._.push(argv[i]);
  }
  return out;
}

// A case may borrow another's labels ("itemsFrom"): the same request reached
// the team twice, as a Basecamp comment and as a TED task with screenshots.
function loadCases(only) {
  const want = only ? new Set(String(only).split(",")) : null;
  const all = fs.readdirSync(CASES_DIR).filter((f) => f.endsWith(".json")).sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(CASES_DIR, f), "utf8")));
  const byId = new Map(all.map((c) => [c.id, c]));
  for (const c of all) if (c.itemsFrom) c.items = (byId.get(c.itemsFrom) || { items: [] }).items;
  return all.filter((c) => !want || want.has(c.id));
}
const loadSite = (name) => JSON.parse(fs.readFileSync(path.join(BANK, "sites", name + ".json"), "utf8"));

// ---- TED requests -----------------------------------------------------------

async function tedJson(p) {
  const headers = { accept: "application/json" };
  if (process.env.TED_AUTH_HEADER === "x-api-key") headers["X-Api-Key"] = process.env.TED_API_TOKEN;
  else headers.Authorization = "Bearer " + process.env.TED_API_TOKEN;
  const r = await fetch(`${(process.env.TED_BASE || "https://ted.growth99.com").replace(/\/$/, "")}${p}`, { headers });
  if (/html/i.test(r.headers.get("content-type") || "")) throw new Error(`TED ${p}: got the web app, not the API`);
  if (!r.ok) throw new Error(`TED ${p}: HTTP ${r.status}`);
  return r.json();
}

// A TED case's request, as the tool itself reads it: the title and the
// description, screenshots in place. Cached, screenshots included, so a run
// does not depend on TED and sees exactly what the last run saw.
async function fetchTed(kase) {
  const dir = path.join(CACHE_DIR, `ted-${kase.source.taskId}`);
  const task = await tedJson(`/api/tasks/${kase.source.taskId}`);
  const req = INTAKE.parseTedHtml(`${task.title ? `<p>${String(task.title).replace(/[<>&]/g, "")}</p>` : ""}${task.description || ""}`);
  fs.mkdirSync(dir, { recursive: true });
  const images = req.images.map((im) => {
    const file = `shot-${im.n}.${(im.mime.split("/")[1] || "png").replace("jpeg", "jpg")}`;
    fs.writeFileSync(path.join(dir, file), im.buf);
    return { n: im.n, mime: im.mime, file };
  });
  const out = { taskId: kase.source.taskId, title: task.title || "", text: req.text, links: req.links, images, imageUrls: req.imageUrls, fetchedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(dir, "request.json"), JSON.stringify(out, null, 1));
  return out;
}

function requestFor(kase) {
  if (kase.request) return { title: kase.request.title || "", text: kase.request.text, links: kase.request.links || [], images: [] };
  const dir = path.join(CACHE_DIR, `ted-${kase.source.taskId}`);
  const f = path.join(dir, "request.json");
  if (!fs.existsSync(f)) throw new Error(`${kase.id}: not fetched yet — run "node test-bank/run.js fetch"`);
  const r = JSON.parse(fs.readFileSync(f, "utf8"));
  return { title: r.title, text: r.text, links: r.links || [],
    images: r.images.map((im) => ({ mime: im.mime, buf: fs.readFileSync(path.join(dir, im.file)) })) };
}

// ---- the model --------------------------------------------------------------

// The same call the server makes (streamed, OpenAI-style image parts), kept
// here so the bank runs without starting the server.
function ollama(model) {
  return async (parts, opts = {}) => {
    const key = process.env.OLLAMA_API_KEY;
    if (!key) throw new Error("OLLAMA_API_KEY is not set");
    const hasImages = parts.some((p) => p.inlineData);
    const content = hasImages
      ? parts.map((p) => (p.inlineData ? { type: "image_url", image_url: { url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}` } } : { type: "text", text: p.text || "" }))
      : parts.map((p) => p.text || "").join("\n");
    const body = { model, messages: [{ role: "user", content }], temperature: opts.temperature ?? 0.2,
      max_tokens: Math.max(opts.maxOutputTokens || 0, 32000), stream: true, ...(opts.json ? { response_format: { type: "json_object" } } : {}) };
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), Math.max(opts.timeoutMs || 0, 300000));
    try {
      const r = await fetch("https://ollama.com/v1/chat/completions", { method: "POST", signal: ctl.signal,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(`ollama ${r.status}: ${(await r.text()).slice(0, 160)}`);
      let txt = "", buf = "";
      const dec = new TextDecoder();
      for await (const chunk of r.body) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line.startsWith("data:") || line === "data: [DONE]") continue;
          try { const c = (JSON.parse(line.slice(5)).choices || [])[0] || {}; txt += (c.delta && c.delta.content) || ""; } catch (e) { /* partial line */ }
        }
      }
      if (!txt) throw new Error(`${model} returned an empty answer`);
      return txt;
    } finally { clearTimeout(timer); }
  };
}

// Gemini, for when the Ollama account is out of quota. Keys rotate on 429/503
// the way the server's geminiCall does.
function gemini(model) {
  return async (parts, opts = {}) => {
    const keys = String(process.env.GEMINI_KEYS || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!keys.length) throw new Error("GEMINI_KEYS is not set");
    const body = { contents: [{ role: "user", parts }], generationConfig: { temperature: opts.temperature ?? 0.2,
      maxOutputTokens: Math.min(opts.maxOutputTokens || 32000, 65536), ...(opts.json ? { responseMimeType: "application/json" } : {}) } };
    let last = "";
    for (const key of keys) {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body: JSON.stringify(body),
        signal: AbortSignal.timeout(Math.max(opts.timeoutMs || 0, 300000)) });
      if ([401, 403, 429, 503].includes(r.status)) { last = `${model} → ${r.status}`; continue; }   // a revoked key is skipped like a busy one
      const d = await r.json();
      if (!r.ok) throw new Error(`${model} ${r.status}: ${JSON.stringify(d).slice(0, 160)}`);
      const txt = ((d.candidates || [])[0] || {}).content?.parts?.map((p) => p.text || "").join("") || "";
      if (!txt) throw new Error(`${model} returned an empty answer`);
      return txt;
    }
    throw new Error(`every Gemini key is busy (${last})`);
  };
}
const modelCall = (model) => (/^gemini/.test(model) ? gemini(model) : ollama(model));

// ---- grading ----------------------------------------------------------------

// What the tool should say for an item, given what it can do today: a change
// it cannot make yet may also be handed to a person. When the run had the
// screenshots, an item that depends on one is held to its real answer — the
// "or ask a question" leeway exists only for runs that could not see it.
function withToday(kase, sawImages) {
  return { ...kase, items: kase.items.map((it) => {
    const accept = new Set(it.needsImage && sawImages ? [it.expect.action] : (it.acceptActions || [it.expect.action]));
    if (it.expect.action === "do" && !doable(it.capability)) accept.add("person");
    return { ...it, acceptActions: [...accept] };
  }) };
}

function pct(x) { return x == null ? "—" : `${Math.round(x * 100)}%`; }

function report(results, meta) {
  const s = SCORE.summarize(results);
  const L = [];
  L.push(`# Understanding — ${meta.model}`, "", `${meta.startedAt} · ${results.length} cases${meta.failed.length ? ` · ${meta.failed.length} failed: ${meta.failed.join(", ")}` : ""}`, "");
  L.push("| | items | found | right who-acts | page precision | page recall |", "|---|---|---|---|---|---|");
  for (const [k, b] of [["All", s.overall], ["Text-only items", s.textOnly], ["Items that need a screenshot", s.needsImage]]) {
    L.push(`| ${k} | ${b.expected} | ${pct(b.recall)} | ${pct(b.actionAccuracy)} | ${pct(b.pagePrecision)} | ${pct(b.pageRecall)} |`);
  }
  L.push("", `Extra items the model added that match nothing labelled: ${s.overall.extra}`, "");
  L.push("## Per case", "", "| case | items | found | right who-acts | missed | extra | time |", "|---|---|---|---|---|---|---|");
  for (const r of results) {
    const ok = r.items.filter((i) => i.action.ok).length;
    L.push(`| ${r.caseId} | ${r.expected} | ${r.found} | ${ok}/${r.found} | ${r.missed.length} | ${r.extra.length} | ${r.seconds ? r.seconds + "s" : ""} |`);
  }
  const wrong = results.flatMap((r) => r.items.filter((i) => !i.action.ok).map((i) => ({ c: r.caseId, ...i })));
  if (wrong.length) {
    L.push("", "## Wrong who-acts", "");
    for (const w of wrong) L.push(`- **${w.c}/${w.id}** (${w.capability}): expected ${w.action.accepted.join(" or ")}, got **${w.action.got}** — "${w.quote.slice(0, 90)}"`);
  }
  const missed = results.flatMap((r) => r.missed.map((m) => ({ c: r.caseId, ...m })));
  if (missed.length) {
    L.push("", "## Missed", "");
    for (const m of missed) L.push(`- **${m.c}/${m.id}** (${m.capability}${m.needsImage ? ", screenshot" : ""}): "${m.quote.slice(0, 100)}"`);
  }
  const pageMiss = results.flatMap((r) => r.items.filter((i) => i.pages && (i.pages.recall < 1 || i.pages.precision < 1)).map((i) => ({ c: r.caseId, ...i })));
  if (pageMiss.length) {
    L.push("", "## Wrong pages", "");
    for (const p of pageMiss) {
      const lost = p.pages.expected.filter((x) => !p.pages.got.includes(x)), added = p.pages.got.filter((x) => !p.pages.expected.includes(x));
      L.push(`- **${p.c}/${p.id}**: ${lost.length ? `missing ${lost.length} (${lost.slice(0, 3).join(", ")}${lost.length > 3 ? "…" : ""})` : ""}${lost.length && added.length ? "; " : ""}${added.length ? `wrong ${added.length} (${added.slice(0, 3).join(", ")}${added.length > 3 ? "…" : ""})` : ""}`);
    }
  }
  return { markdown: L.join("\n") + "\n", summary: s };
}

// ---- commands ---------------------------------------------------------------

function cmdList() {
  const cases = loadCases();
  let n = 0;
  for (const c of cases) { n += c.items.length; console.log(`${c.id.padEnd(34)} ${String(c.items.length).padStart(3)} items  ${c.source.kind}${c.source.taskId ? " " + c.source.taskId : ""}`); }
  console.log(`${cases.length} cases, ${n} items`);
}

function cmdCoverage() {
  const items = loadCases().filter((c) => !c.itemsFrom).flatMap((c) => c.items);   // a borrowed label set counts once
  const by = {};
  for (const it of items) by[it.capability] = (by[it.capability] || 0) + 1;
  const rows = Object.entries(by).sort((a, b) => b[1] - a[1]);
  const total = items.length;
  const count = (st) => rows.filter(([k]) => (CAPABILITIES[k] || {}).status === st).reduce((a, [, n]) => a + n, 0);
  console.log(`${total} labelled requests\n`);
  console.log("capability      items  share  tool today");
  for (const [k, n] of rows) console.log(`${k.padEnd(15)} ${String(n).padStart(5)}  ${pct(n / total).padStart(5)}  ${(CAPABILITIES[k] || { status: "UNKNOWN" }).status}`);
  const engineer = total - count("person") - count("question");
  console.log(`\nWork for the site team (not content/design/client): ${engineer}`);
  console.log(`  tool can do fully:     ${count("yes")} (${pct(count("yes") / engineer)})`);
  console.log(`  tool can do partly:    ${count("partial")} (${pct(count("partial") / engineer)})`);
  console.log(`  tool cannot yet:       ${count("no")} (${pct(count("no") / engineer)})`);
  console.log(`Needs a person by design: ${count("person")}   Needs an answer first: ${count("question")}`);
  const unknown = rows.filter(([k]) => !CAPABILITIES[k]);
  if (unknown.length) { console.error(`\nUnknown capabilities in cases: ${unknown.map(([k]) => k).join(", ")}`); process.exitCode = 1; }
}

async function cmdFetch() {
  for (const c of loadCases().filter((x) => x.source.kind === "ted")) {
    try { const r = await fetchTed(c); console.log(`${c.id}: ${r.text.length} chars, ${r.images.length} screenshots`); }
    catch (e) { console.error(`${c.id}: ${e.message}`); process.exitCode = 1; }
  }
}

async function runOne(kase, model, outDir) {
  const site = loadSite(kase.site);
  const req = requestFor(kase);
  const t0 = Date.now();
  const checklist = await UNDERSTAND.understand({
    title: req.title, text: req.text, images: req.images, links: req.links,
    pages: site.pages, inventory: INV.inventoryText(site.pages), businessName: site.businessName, liveUrl: site.liveUrl,
  }, modelCall(model));
  const seconds = Math.round((Date.now() - t0) / 1000);
  fs.writeFileSync(path.join(outDir, `${kase.id}.answer.json`), JSON.stringify({ caseId: kase.id, model, seconds, imageCount: req.images.length, checklist }, null, 1));
  return { ...SCORE.gradeCase(withToday(kase, req.images.length > 0), checklist), seconds };
}

async function cmdUnderstand(a) {
  const model = a.model || "kimi-k3:cloud";
  const cases = loadCases(a.case);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const outDir = path.join(RESULTS_DIR, `${stamp}-${model.replace(/[^a-z0-9.-]+/gi, "_")}`);
  fs.mkdirSync(outDir, { recursive: true });
  const meta = { model, startedAt: new Date().toISOString(), failed: [] };
  const results = [];
  const queue = [...cases];
  const worker = async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      process.stdout.write(`… ${c.id}\n`);
      try {
        const r = await runOne(c, model, outDir);
        results.push(r);
        console.log(`✓ ${c.id}: found ${r.found}/${r.expected}, ${r.items.filter((i) => i.action.ok).length} right who-acts, ${r.extra.length} extra (${r.seconds}s)`);
      } catch (e) { meta.failed.push(c.id); console.error(`✗ ${c.id}: ${e.message}`); }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Number(a.parallel) || 2) }, worker));
  results.sort((x, y) => x.caseId.localeCompare(y.caseId));
  const { markdown, summary } = report(results, meta);
  fs.writeFileSync(path.join(outDir, "report.md"), markdown);
  fs.writeFileSync(path.join(outDir, "grades.json"), JSON.stringify({ meta, summary, results }, null, 1));
  console.log("\n" + markdown.split("\n## Per case")[0]);
  console.log(`Full report: ${path.relative(process.cwd(), path.join(outDir, "report.md"))}`);
}

function cmdGrade(dir) {
  if (!dir || !fs.existsSync(dir)) throw new Error("usage: run.js grade <results-dir>");
  const cases = new Map(loadCases().map((c) => [c.id, c]));
  const results = [];
  let model = "";
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".answer.json"))) {
    const a = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    const kase = cases.get(a.caseId);
    if (!kase) continue;
    model = a.model;
    results.push({ ...SCORE.gradeCase(withToday(kase, a.imageCount > 0), a.checklist), seconds: a.seconds });
  }
  results.sort((x, y) => x.caseId.localeCompare(y.caseId));
  const { markdown, summary } = report(results, { model, startedAt: `re-graded ${new Date().toISOString()}`, failed: [] });
  fs.writeFileSync(path.join(dir, "report.md"), markdown);
  fs.writeFileSync(path.join(dir, "grades.json"), JSON.stringify({ summary, results }, null, 1));
  console.log(markdown.split("\n## Per case")[0]);
}

if (require.main === module) {
  loadEnv();
  const a = args(process.argv.slice(2));
  const cmd = a._[0] || "list";
  const run = { list: cmdList, coverage: cmdCoverage, fetch: cmdFetch, understand: () => cmdUnderstand(a), grade: () => cmdGrade(a._[1]) }[cmd];
  if (!run) { console.error(`unknown command "${cmd}"`); process.exit(2); }
  Promise.resolve(run()).catch((e) => { console.error(e.message); process.exit(1); });
}

module.exports = { withToday, report, loadCases, requestFor };
