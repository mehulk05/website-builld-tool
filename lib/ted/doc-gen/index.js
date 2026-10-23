// Onboarding documents for TED (Brand Guidelines first): TED queues a document and sends only its id
// to /api/webhook/ted-docgen. This reads the work back from TED with this tool's API token — the
// template, the onboarding form, the KOC notes and files and the client's facts — adds the client's
// live website text, and has Claude fill every field of the template into out/result.json. How to
// fill it lives in the brief (BRAND_GUIDE.md), not in code: improve the documents by editing that.
//
// Code only measures: which template fields came back empty, and gives Claude repair turns for them.
// A fact the inputs do not give is filled as a best guess and flagged `assumed` (Growth99's choice,
// 2026-10-23), so a person checks it in TED before the document reaches the client.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { kocNotesText } = require("../koc");
const { loadKocInputs } = require("../koc-inputs");

const KIT = __dirname;
const BRIEFS = { "brand-guide": "BRAND_GUIDE.md" };
const RUN_TIMEOUT_MS = 900000;
const REPAIR_TURNS = 2;
const MAX_SITE_PAGES = 8;
const MAX_PAGE_CHARS = 20000;
// Pages most likely to hold the facts the documents ask for (NAP, team, services, story).
const USEFUL_LINK = /(about|team|provider|staff|doctor|contact|location|service|treatment|pricing|membership|faq|story)/i;

/**
 * @param {object} d collaborators from server.js
 * @param {Function} d.tedFetchJson  (path, init) => Promise<object>, authenticated as this tool
 * @param {Function} d.tedFetchRaw   (path) => Promise<{status, body: Buffer}>
 * @param {Function} d.claude        (parts, opts) => Promise<string>
 * @param {Function} d.fetchLiveHtml (url) => Promise<{status, html?}>
 * @param {Function} d.pageText      (html) => string
 */
function createDocGen(d) {
  let chain = Promise.resolve();
  const running = new Set();

  /** The webhook: queue the document and answer at once. One document is generated at a time. */
  function accept(body) {
    const docId = Number(body && body.docId);
    if (!Number.isInteger(docId) || docId <= 0) throw Object.assign(new Error("docId is required"), { status: 400 });
    if (running.has(docId)) return { jobId: "docgen-" + docId, already: true };
    running.add(docId);
    chain = chain.then(() => run(docId)).catch(() => {}).finally(() => running.delete(docId));
    return { jobId: "docgen-" + docId };
  }

  async function report(docId, event) {
    try {
      await d.tedFetchJson(`/api/onboarding-docs/${docId}/result`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(event),
      });
    } catch (e) {
      console.warn(`docgen ${docId}: TED did not take the ${event.status} report: ${e.message}`);
    }
  }

  async function run(docId) {
    const t0 = Date.now();
    const work = path.join(os.tmpdir(), "g99-docgen", String(docId));
    try {
      await report(docId, { status: "generating", progress: "Reading the form, KOC notes and files" });
      const w = await d.tedFetchJson(`/api/onboarding-docs/${docId}/work`);
      const briefFile = BRIEFS[w.type];
      if (!briefFile) throw new Error(`no brief for document type ${w.type}`);
      fs.rmSync(work, { recursive: true, force: true });
      fs.mkdirSync(path.join(work, "out"), { recursive: true });
      const inputs = await writeInputs(work, w);
      await report(docId, { status: "generating", progress: `Claude is filling ${fieldKeys(w.template).length} fields (${inputs})` });

      const brief = fs.readFileSync(path.join(KIT, briefFile), "utf8");
      fs.writeFileSync(path.join(work, "BRIEF.md"), brief);
      await d.claude([{ text: firstTurn(work) }], {
        tools: "Read,Glob,Grep,Write", permissionMode: "acceptEdits", addDir: work, timeoutMs: RUN_TIMEOUT_MS, label: "docgen",
      });
      let result = readResult(work);

      for (let turn = 0; turn < REPAIR_TURNS; turn++) {
        const missing = missingKeys(w.template, result);
        if (!missing.length) break;
        await report(docId, { status: "generating", progress: `Filling ${missing.length} field(s) that came back empty` });
        fs.writeFileSync(path.join(work, "out", "MISSING.md"), ["# Fields still empty in out/result.json", "",
          ...missing.map((k) => `- ${k}`), ""].join("\n"));
        await d.claude([{ text: repairTurn(work) }], {
          tools: "Read,Glob,Grep,Write", permissionMode: "acceptEdits", addDir: work, timeoutMs: RUN_TIMEOUT_MS, label: "docgen-repair",
        });
        const next = readResult(work, true);
        if (next) result = { ...result, ...next, fields: { ...result.fields, ...(next.fields || {}) } };
      }
      const missing = missingKeys(w.template, result);
      const summary = [result.summary, missing.length ? `${missing.length} field(s) left empty: ${missing.join(", ")}` : ""]
        .filter(Boolean).join(" · ");
      await report(docId, { status: "done", summary, fields: result.fields });
      console.log(`docgen ${docId} (${w.type}, client ${w.client && w.client.id}): done in ${Math.round((Date.now() - t0) / 1000)}s, `
        + `${Object.keys(result.fields || {}).length} field(s), ${missing.length} empty`);
    } catch (e) {
      console.warn(`docgen ${docId}: failed: ${e.message}`);
      await report(docId, { status: "failed", error: String(e.message || e).slice(0, 400) });
    }
  }

  /** The inputs as files Claude opens itself. Returns a one-line count for the progress message. */
  async function writeInputs(work, w) {
    const inDir = path.join(work, "inputs");
    fs.mkdirSync(inDir, { recursive: true });
    fs.writeFileSync(path.join(work, "template.json"), JSON.stringify(w.template, null, 2));
    fs.writeFileSync(path.join(inDir, "client.json"), JSON.stringify(w.client || {}, null, 2));

    const parts = (w.form && w.form.parts) || [];
    const form = parts.map((p) => [`## Part ${p.part}${p.partTitle ? " — " + p.partTitle : ""}`, "",
      ...(p.responses || []).map((r) => r.section ? `\n### ${r.question}` : `- **${r.question}**: ${r.answer || "(no answer)"}`)].join("\n"));
    fs.writeFileSync(path.join(inDir, "onboarding-form.md"), form.length
      ? "# Onboarding form — the client's own answers\n\n" + form.join("\n\n") : "# Onboarding form\n\nNot submitted yet.\n");

    const koc = w.koc || {};
    const notes = kocNotesText(koc.notes || []);
    fs.writeFileSync(path.join(inDir, "koc-notes.md"), "# Kick-off call notes\n\n" + (notes || "None yet.") + "\n");

    let files = 0;
    try {
      const k = await loadKocInputs({ inputs: koc, fetchRaw: d.tedFetchRaw });
      for (const s of k.sections || []) {
        fs.writeFileSync(path.join(inDir, `${s.id}.md`), `# ${s.title}\n\n${s.text}\n`);
        files++;
      }
    } catch (e) {
      fs.writeFileSync(path.join(inDir, "koc-files.md"), `# KOC files\n\nCould not be read: ${e.message}\n`);
    }

    const pages = await sitePages(w.client && w.client.website);
    const siteDir = path.join(inDir, "website");
    fs.mkdirSync(siteDir, { recursive: true });
    pages.forEach((p, i) => fs.writeFileSync(path.join(siteDir, `${String(i + 1).padStart(2, "0")}-${slug(p.url)}.md`),
      `# ${p.url}\n\n${p.text}\n`));
    return `form ${parts.length ? "✓" : "—"}, KOC notes ${notes ? "✓" : "—"}, ${files} KOC/strategy file set(s), ${pages.length} website page(s)`;
  }

  /** The home page and the pages it links to that most likely hold the facts (about, team, contact, services). */
  async function sitePages(site) {
    if (!site) return [];
    let home;
    try { home = new URL(/^https?:/i.test(site) ? site : "https://" + site); } catch { return []; }
    const first = await d.fetchLiveHtml(home.href);
    if (!first || !first.html) return [];
    const out = [{ url: home.href, text: d.pageText(first.html).slice(0, MAX_PAGE_CHARS) }];
    const links = new Set();
    for (const m of first.html.matchAll(/href=["']([^"'#]+)["']/gi)) {
      try {
        const u = new URL(m[1], home);
        if (u.host === home.host && USEFUL_LINK.test(u.pathname) && !/\.(pdf|jpe?g|png|webp|svg|css|js)$/i.test(u.pathname)) links.add(u.origin + u.pathname);
      } catch { /* not a link */ }
    }
    for (const url of [...links].slice(0, MAX_SITE_PAGES - 1)) {
      const r = await d.fetchLiveHtml(url);
      if (r && r.html) out.push({ url, text: d.pageText(r.html).slice(0, MAX_PAGE_CHARS) });
    }
    return out;
  }

  return { accept, running: () => [...running] };
}

function firstTurn(work) {
  return [`Your working folder is ${work}.`,
    "Read BRIEF.md there first and follow it exactly. It says what to read (template.json and inputs/) and",
    "what to write (out/result.json). Write only out/result.json. Reply with one line when it is written."].join("\n");
}

function repairTurn(work) {
  return [`Your working folder is ${work}. You already wrote out/result.json following BRIEF.md.`,
    "out/MISSING.md lists template fields that are still missing or empty in it. Fill each one following BRIEF.md",
    "(a best guess flagged \"assumed\": true when the inputs do not say), keep every field you already wrote, and",
    "write the whole out/result.json again. Reply with one line when it is written."].join("\n");
}

function fieldKeys(template) {
  return ((template && template.sections) || []).flatMap((s) => (s.fields || []).filter((f) => !f.manual).map((f) => f.key));
}

function missingKeys(template, result) {
  const f = (result && result.fields) || {};
  return fieldKeys(template).filter((k) => !f[k] || !String(f[k].value || "").trim());
}

function readResult(work, quiet) {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(work, "out", "result.json"), "utf8"));
    if (!r || typeof r !== "object" || typeof r.fields !== "object") throw new Error("no fields object");
    return r;
  } catch (e) {
    if (quiet) return null;
    throw new Error(`Claude did not write a readable out/result.json (${e.message})`);
  }
}

function slug(url) {
  return String(url).replace(/^https?:\/\/[^/]+/i, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 50) || "home";
}

module.exports = { createDocGen, missingKeys, fieldKeys };
