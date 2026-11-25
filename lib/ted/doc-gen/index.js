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
const BRIEFS = {
  "brand-guide": "BRAND_GUIDE.md", "site-map": "SITE_MAP.md", "seo-strategy": "SEO_STRATEGY.md",
  "paid-media": "PAID_MEDIA.md", "content-brief": "CONTENT_BRIEF.md", "blog-topics": "BLOG_TOPICS.md",
  "client-strategy": "CLIENT_STRATEGY.md", "project-plan-fill": "PROJECT_PLAN_FILL.md",
};
// Documents whose template says "no source → leave it empty" (TED shows [Needs DMS Input]): a field written back
// empty and flagged assumed is an answer, not a gap, so it gets no repair turn.
const EMPTY_IS_ANSWER = new Set(["client-strategy", "project-plan-fill"]);
// The project plan fill reads more of the live site (team bios, service pages) than one document does.
const PLAN_FILL_SITE_PAGES = 25;
// Every page of the live site for a table document (Site Map): its H1, title and meta description.
const MAX_INVENTORY_PAGES = 80;
// Cells every Site Map row must have; a row without one gets a repair turn. Other tables (Blog Topics)
// require every column their template lists.
const REQUIRED_CELLS = ["status", "keywords", "newHeader", "newMeta"];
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
      const what = isTable(w.template) ? `the ${String(w.template.title || "table").toLowerCase()}` : `${fieldKeys(w.template).length} fields`;
      await report(docId, { status: "generating", progress: `Claude is filling ${what} (${inputs})` });

      const brief = fs.readFileSync(path.join(KIT, briefFile), "utf8");
      fs.writeFileSync(path.join(work, "BRIEF.md"), brief);
      await d.claude([{ text: firstTurn(work) }], {
        tools: "Read,Glob,Grep,Write", permissionMode: "acceptEdits", addDir: work, timeoutMs: RUN_TIMEOUT_MS, label: "docgen",
      });
      let result = readResult(work, false, isTable(w.template));

      for (let turn = 0; turn < REPAIR_TURNS; turn++) {
        const missing = missingKeys(w.template, result);
        if (!missing.length) break;
        await report(docId, { status: "generating", progress: `Filling ${missing.length} ${isTable(w.template) ? "cell(s)" : "field(s)"} that came back empty` });
        fs.writeFileSync(path.join(work, "out", "MISSING.md"), [isTable(w.template) ? "# Rows with empty required cells in out/result.json" : "# Fields still empty in out/result.json", "",
          ...missing.map((k) => `- ${k}`), ""].join("\n"));
        await d.claude([{ text: repairTurn(work) }], {
          tools: "Read,Glob,Grep,Write", permissionMode: "acceptEdits", addDir: work, timeoutMs: RUN_TIMEOUT_MS, label: "docgen-repair",
        });
        const next = readResult(work, true, isTable(w.template));
        // A table comes back whole (rows have no keys to merge by); a fields document is merged field by field.
        if (next) result = isTable(w.template) ? (next.rows.length >= result.rows.length ? next : result)
          : { ...result, ...next, fields: { ...result.fields, ...(next.fields || {}) } };
      }
      const missing = missingKeys(w.template, result);
      const left = isTable(w.template) ? "row(s) with empty cells" : "field(s) left empty";
      const summary = [result.summary, missing.length ? `${missing.length} ${left}: ${missing.join("; ")}` : ""]
        .filter(Boolean).join(" · ");
      await report(docId, isTable(w.template) ? { status: "done", summary, rows: result.rows } : { status: "done", summary, fields: result.fields });
      console.log(`docgen ${docId} (${w.type}, client ${w.client && w.client.id}): done in ${Math.round((Date.now() - t0) / 1000)}s, `
        + (isTable(w.template) ? `${result.rows.length} row(s)` : `${Object.keys(result.fields || {}).length} field(s)`) + `, ${missing.length} empty`);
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
    fs.writeFileSync(path.join(inDir, "hubspot.json"), JSON.stringify(w.hubspot || {}, null, 2));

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

    let inventory = "";
    if (isTable(w.template)) {
      const inv = await siteInventory(w.client && w.client.website);
      fs.writeFileSync(path.join(inDir, "site-pages.md"), inventoryMd(w.client && w.client.website, inv));
      inventory = `, ${inv.length} live page(s) inventoried`;
    }
    const planFill = w.planFill ? writePlanFill(inDir, w.planFill) : "";
    const pages = await sitePages(w.client && w.client.website, w.planFill ? PLAN_FILL_SITE_PAGES : MAX_SITE_PAGES);
    const siteDir = path.join(inDir, "website");
    fs.mkdirSync(siteDir, { recursive: true });
    pages.forEach((p, i) => fs.writeFileSync(path.join(siteDir, `${String(i + 1).padStart(2, "0")}-${slug(p.url)}.md`),
      `# ${p.url}\n\n${p.text}\n`));
    return `form ${parts.length ? "✓" : "—"}, KOC notes ${notes ? "✓" : "—"}, ${files} KOC/strategy file set(s), ${pages.length} website page(s)${inventory}${planFill}`;
  }

  /** The home page and the pages it links to that most likely hold the facts (about, team, contact, services). */
  /**
   * The project plan fill's extra sources (TED's planFill): the open cells, the real onboarding form from the product
   * DB (replaces TED's form copy when it has answers), HubSpot contacts and engagements, TED's team, the component
   * documents and the Source Blueprint. Returns a progress suffix.
   */
  function writePlanFill(inDir, pf) {
    const planDir = path.join(inDir, "plan");
    fs.mkdirSync(planDir, { recursive: true });
    fs.writeFileSync(path.join(planDir, "open-cells.json"), JSON.stringify(pf.openCells || [], null, 2));
    fs.writeFileSync(path.join(planDir, "source-blueprint.md"), "# TED Source Blueprint – Project Plan V3.2\n\n" + (pf.blueprint || "(not sent)") + "\n");
    fs.writeFileSync(path.join(inDir, "ted.json"), JSON.stringify(pf.ted || {}, null, 2));
    const form = (pf.onboardingForm || []).filter((q) => q && q.question);
    const answered = form.filter((q) => q.answer);
    if (form.length) {
      const lines = form.map((q) => `## [Part ${q.part ?? "?"} · step ${q.step ?? "?"} · #${q.order ?? "?"}] ${q.question}` +
        `${q.key ? ` (key ${q.key})` : ""}\n${q.answer ? q.answer : q.status === "DEFERRED" ? "(skipped by the client)" : "(no answer)"}`);
      fs.writeFileSync(path.join(inDir, "onboarding-form.md"),
        `# Onboarding form — the client's own answers (product DB, ${answered.length} of ${form.length} answered)\n\n${lines.join("\n\n")}\n`);
    }
    const hs = pf.hubspotSources || {};
    const hsMd = ["# HubSpot — contacts and engagements (oldest first)", ""];
    hsMd.push("## Contacts", ...(hs.contacts || []).map((c) => "- " + Object.entries(c).map(([k, v]) => `${k}: ${v}`).join(" · ")), "");
    for (const kind of ["notes", "meetings", "emails", "calls"]) {
      hsMd.push(`## ${kind[0].toUpperCase() + kind.slice(1)} (${(hs[kind] || []).length})`, "");
      for (const e of hs[kind] || []) hsMd.push(`### ${e.date || "?"}`, e.text || "", "");
    }
    fs.writeFileSync(path.join(inDir, "hubspot-engagements.md"), hsMd.join("\n"));
    const docs = pf.componentDocs || {};
    const docMd = ["# TED's component documents (AI-written drafts: secondary to the form, KOC and HubSpot)", ""];
    for (const [type, fields] of Object.entries(docs)) {
      docMd.push(`## ${type}`, "");
      for (const [k, v] of Object.entries(fields || {})) {
        const val = v && typeof v === "object" ? v.value : v;
        if (val) docMd.push(`- **${k}**: ${String(val).slice(0, 1500)}`);
      }
      docMd.push("");
    }
    fs.writeFileSync(path.join(inDir, "component-docs.md"), docMd.join("\n"));
    const n = (k) => (hs[k] || []).length;
    return `, ${(pf.openCells || []).length} open cells, form ${answered.length}/${form.length}, HubSpot ${(hs.contacts || []).length} contacts · ${n("notes")} notes · ${n("meetings")} meetings · ${n("emails")} emails`;
  }

  async function sitePages(site, max = MAX_SITE_PAGES) {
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
    for (const url of [...links].slice(0, max - 1)) {
      const r = await d.fetchLiveHtml(url);
      if (r && r.html) out.push({ url, text: d.pageText(r.html).slice(0, MAX_PAGE_CHARS) });
    }
    return out;
  }

  /**
   * Every page of the live site, from its XML sitemap (WordPress and Yoast/Rank Math shapes), each with its H1,
   * title and meta description as they are today — the Site Map's "Current Header" and "Old Meta" columns.
   * Blog posts are counted, not crawled.
   */
  async function siteInventory(site) {
    let home;
    try { home = new URL(/^https?:/i.test(site || "") ? site : "https://" + site); } catch { return []; }
    const seen = new Set();
    const pageUrls = [];
    let posts = 0;
    // WordPress core, Yoast / Rank Math, plain: the first root that lists pages wins.
    for (const root of ["/wp-sitemap.xml", "/sitemap_index.xml", "/sitemap.xml"]) {
      const queue = [new URL(root, home).href];
      for (let i = 0; i < queue.length && i < 30; i++) {
        const r = await d.fetchLiveHtml(queue[i]);
        if (!r || !r.html || !/<(urlset|sitemapindex)/i.test(r.html)) continue;
        const locs = [...r.html.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, "&"));
        if (/<sitemapindex/i.test(r.html)) {
          for (const l of locs) if (!seen.has(l) && !/(product|tag|category|author|attachment|media|format)/i.test(l)) { seen.add(l); queue.push(l); }
          continue;
        }
        // Posts are counted, not listed: the Site Map plans pages.
        const isPosts = /post/i.test(queue[i]) && !/page/i.test(queue[i]);
        for (const l of locs) {
          if (isPosts) { posts++; continue; }
          if (!seen.has(l) && !/\.(xml|jpe?g|png|webp|pdf)$/i.test(l)) { seen.add(l); pageUrls.push(l); }
        }
      }
      if (pageUrls.length) break;
    }
    const out = [];
    for (const url of pageUrls.slice(0, MAX_INVENTORY_PAGES)) {
      const r = await d.fetchLiveHtml(url);
      if (!r || !r.html) { out.push({ url, status: r ? r.status : 0 }); continue; }
      const h = r.html;
      const pick = (re) => { const m = h.match(re); return m ? d.pageText(m[1]).slice(0, 300) : ""; };
      out.push({
        url, status: r.status,
        h1: pick(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i),
        title: pick(/<title\b[^>]*>([\s\S]*?)<\/title>/i),
        meta: (h.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i)
          || h.match(/<meta[^>]+content=["']([^"']*)["'][^>]*name=["']description["']/i) || [])[1] || "",
      });
    }
    out.posts = posts;
    out.capped = pageUrls.length > MAX_INVENTORY_PAGES ? pageUrls.length : 0;
    return out;
  }

  return { accept, running: () => [...running] };
}

function inventoryMd(site, inv) {
  const esc = (t) => String(t || "").replace(/\|/g, "/").replace(/\s+/g, " ").trim();
  const lines = [`# Live website pages — ${site || "(no website on file)"}`, "",
    inv.length ? `${inv.length} page(s) from the site's XML sitemap, with each page's H1, title and meta description as they are today.`
      : "The site's XML sitemap could not be read: use the website pages in inputs/website/ instead.",
    inv.posts ? `Blog posts: ${inv.posts} (not listed one by one).` : "",
    inv.capped ? `Only the first ${inv.length} of ${inv.capped} pages are listed.` : "", "",
    "| URL | H1 (Current Header) | Title | Meta description (Old Meta) |", "|---|---|---|---|",
    ...inv.map((p) => `| ${esc(p.url)} | ${esc(p.h1)} | ${esc(p.title)} | ${esc(p.meta)} |`), ""];
  return lines.filter((l, i) => l !== "" || lines[i - 1] !== "").join("\n");
}

function isTable(template) {
  return !!template && template.layout === "table";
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

function requiredCells(template) {
  const cols = template.type !== "site-map" && Array.isArray(template.columns) ? template.columns.map((c) => c.key).filter(Boolean) : [];
  return cols.length ? cols : REQUIRED_CELLS;
}

function missingKeys(template, result) {
  if (isTable(template)) {
    const rows = (result && result.rows) || [];
    if (!rows.length) return ["(no rows at all)"];
    const out = [];
    rows.forEach((r, i) => {
      const empty = requiredCells(template).filter((c) => !String((r && r[c]) || "").trim());
      if (empty.length) out.push(`row ${i + 1} (${(r && (r.menu || r.sub || r.sub2 || r.topic)) || "?"}): ${empty.join(", ")}`);
    });
    return out;
  }
  const f = (result && result.fields) || {};
  const emptyOk = EMPTY_IS_ANSWER.has(template && template.type);
  return fieldKeys(template).filter((k) => !f[k] || (!String(f[k].value || "").trim()
    && !(emptyOk && (f[k].assumed === true || f[k].status === "open"))));
}

function readResult(work, quiet, table) {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(work, "out", "result.json"), "utf8"));
    if (table ? !r || !Array.isArray(r.rows) : !r || typeof r !== "object" || typeof r.fields !== "object") throw new Error(table ? "no rows array" : "no fields object");
    return r;
  } catch (e) {
    if (quiet) return null;
    throw new Error(`Claude did not write a readable out/result.json (${e.message})`);
  }
}

function slug(url) {
  return String(url).replace(/^https?:\/\/[^/]+/i, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 50) || "home";
}

module.exports = { createDocGen, missingKeys, fieldKeys, inventoryMd };
