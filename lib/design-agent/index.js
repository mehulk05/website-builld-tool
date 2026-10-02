"use strict";
// The Design Agent: restyle every page of a client's beta site in a designer's new
// mockup, keeping every word.
//
// The design knowledge lives in BRIEF.md and RESTYLE.md next to this file, the way
// the Content Agent's lives in its PLAN.md. This file only lays out a working folder,
// hands it to the Claude CLI on this server, checks what comes back, and stores it:
//
//   1. unpack    mockup/ (the designer's zip) and site/ (the beta's pages, from history)
//   2. brief     one call: read the mockup, write DESIGN.md and restyle the home page
//   3. restyle   the other pages, 6 per call (measured safe size), calls in parallel;
//                every page copies its header and footer from the new home page
//   4. check     the visible text of each page must be word-for-word what it was.
//                One retry with the difference spelled out; a page that still differs
//                keeps its old design and is named in the result
//   5. preview   stored as a new history version, so /preview/<client>/v<n>/<page>
//                shows it. Nothing reaches the beta site until someone ships it.
const fs = require("fs");
const os = require("os");
const path = require("path");

const KIT = __dirname;
const PER_CALL = 6;            // pages per Claude call: 6 service pages ran 16–52 min, the cap is 30
const PARALLEL = 3;            // leaves one of the four Claude slots for everything else
const CALL_TIMEOUT_MS = 30 * 60 * 1000;
const BUILD_STEPS = ["Read the beta site's pages", "Read the live pages", "Get the design",
  "Write the new pages (Claude)", "Check the new pages", "Save the preview"];
const STEPS = ["Read the mockup", "Read the beta site's pages", "Design brief + home page (Claude)",
  "Restyle the other pages (Claude)", "Check every word is unchanged", "Save the preview"];
// A request in words, no mockup ("on the About page, make the hero cream"): the card used to say
// "Read the mockup" and "Design brief + home page" while only the About page changed.
const DESCRIBED_STEPS = ["Read the request", "Read the beta site's pages", "Plan the change (Claude)",
  "Restyle the pages (Claude)", "Check every word is unchanged", "Save the preview"];

// ------------------------------------------------------------ the text rule ---

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "'", lsquo: "'",
  rdquo: '"', ldquo: '"', ndash: "-", mdash: "-", hellip: "...", copy: "©", reg: "®", trade: "™" };

/**
 * The words a visitor reads, in order. Markup, styles and scripts go; typographic
 * variants (curly quotes, dashes, non-breaking spaces) are made plain so a restyle
 * that only prettified the punctuation is not called a text change.
 */
function wordsOf(html) {
  return String(html || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => (ENTITIES[n.toLowerCase()] !== undefined ? ENTITIES[n.toLowerCase()] : m))
    .replace(/[‘’‛′]/g, "'").replace(/[“”″]/g, '"')
    .replace(/[–—−]/g, "-").replace(/…/g, "...").replace(/[  ​﻿]/g, " ")
    .split(/\s+/).filter(Boolean);
}

/** "" when the text is the same, else where it first differs, in words a person can read. */
function textDifference(before, after) {
  const a = wordsOf(before), b = wordsOf(after);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (i === a.length && i === b.length) return "";
  const at = (w) => w.slice(Math.max(0, i - 6), i + 8).join(" ");
  return `the text differs after word ${i} of ${a.length}: it was "…${at(a)}…", it is now "…${at(b)}…"`
    + (a.length !== b.length ? ` (${a.length} words before, ${b.length} after)` : "");
}

/**
 * What a live page says, as plain markdown: headings, text in order, images, links.
 * The build prompt takes its content from this and nothing else.
 */
function liveAsMarkdown(html, url) {
  const abs = (u) => { try { return new URL(u, url).href; } catch (e) { return ""; } };
  const body = String(html || "").replace(/<(script|style|noscript|svg|template|nav|footer|header)\b[\s\S]*?<\/\1>/gi, " ");
  const text = body
    .replace(/<h([1-4])[^>]*>([\s\S]*?)<\/h\1>/gi, (m, n, t) => `\n\n${"#".repeat(Number(n))} ${t.replace(/<[^>]+>/g, " ").trim()}\n\n`)
    .replace(/<\/(p|li|div|section|tr)>/gi, "\n").replace(/<li[^>]*>/gi, "- ").replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#8217;|&rsquo;/g, "'")
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*\n+/g, "\n\n").trim();
  const imgs = [...new Set([...body.matchAll(/<img[^>]+src=["']([^"']+)["'][^>]*>/gi)].map((m) => abs(m[1])).filter((u) => /^https?:/.test(u)))];
  const links = [...new Set([...body.matchAll(/<a[^>]+href=["']([^"'#]+)["']/gi)].map((m) => abs(m[1])).filter((u) => /^https?:/.test(u)))];
  return [`# Live page: ${url}`, "", "## Content", "", text.slice(0, 20000), "",
    "## Images", "", ...imgs.slice(0, 30).map((u) => "- " + u), "", "## Links", "", ...links.slice(0, 40).map((u) => "- " + u)].join("\n");
}

// ------------------------------------------------------------------ the job ---

/**
 * @param {object} d collaborators from server.js
 * @param {Function} d.claude        (parts, opts) => Promise<string>, the Claude CLI
 * @param {object}   d.db            lib/history/db.js
 * @param {Function} d.jobStep, d.saveJobs
 * @param {Function} d.unpack        lib/artifact/unpack.unpack(buf, dir)
 * @param {Function} [d.onReport]    (job, outcome) => void — e.g. tell TED
 */
function createDesignAgent(d) {
  function newRestyleJob(p) {
    return {
      type: "restyle",
      draftId: `restyle-${Date.now()}`,
      businessName: p.businessName || p.clientKey,
      status: "queued", currentStep: 0,
      steps: (p.mockupZipBase64 || p.mockupDir ? STEPS : DESCRIBED_STEPS).map((label) => ({ label, status: "pending", detail: "" })),
      repo: p.repo || null, liveUrl: p.betaUrl || null,
      payload: { ...p },
      error: null, cost: { claude: 0 }, cancelRequested: false,
      createdAt: new Date().toISOString(), startedAt: null, finishedAt: null,
    };
  }

  const prompt = (file, work, extra = "") =>
    `The working folder is ${work}\nEvery path below is relative to it.\n${extra}\n\n`
    + fs.readFileSync(path.join(KIT, file), "utf8");

  const ask = (text, work) => d.claude([{ text }], {
    tools: "Read,Glob,Grep,Write",   // reads the folder and writes out/ — no Bash, no web
    permissionMode: "acceptEdits", addDir: work, timeoutMs: CALL_TIMEOUT_MS, maxOutputTokens: 64000,
  });

  const outFile = (work, slug) => path.join(work, "out", `${slug}.html`);
  const read = (f) => { try { return fs.readFileSync(f, "utf8"); } catch (e) { return ""; } };

  async function restyleBatch(work, slugs, n, feedback = "") {
    fs.writeFileSync(path.join(work, `BATCH-${n}.md`), slugs.join("\n") + "\n");
    if (feedback) fs.writeFileSync(path.join(work, `FEEDBACK-${n}.md`), feedback);
    await ask(prompt("RESTYLE.md", work, `The pages for this call are listed in BATCH-${n}.md (read it instead of BATCH.md).`
      + (feedback ? ` A first attempt changed their text; FEEDBACK-${n}.md says exactly where. Keep the words this time.` : "")), work);
  }

  async function runRestyleJob(job) {
    const P = job.payload;
    job.status = "running";
    job.startedAt = new Date().toISOString();
    const work = path.join(os.tmpdir(), "g99-design-agent", job.draftId).replace(/\\/g, "/");
    const step = (i, st, detail) => d.jobStep(job, i, st, detail);
    try {
      // 1 — the mockup
      step(0, "running", "Unpacking the designer's files…");
      fs.mkdirSync(path.join(work, "out"), { recursive: true });
      const mock = path.join(work, "mockup");
      fs.mkdirSync(mock, { recursive: true });
      const described = !!String(P.instruction || "").trim();
      if (P.mockupDir) fs.cpSync(P.mockupDir, mock, { recursive: true });
      else if (P.mockupZipBase64) d.unpack(Buffer.from(P.mockupZipBase64, "base64"), mock);
      else if (!described) throw new Error("no mockup and no description of the new design were given");
      const mockHtml = walk(mock).filter((f) => /\.html?$/i.test(f));
      // No mockup is fine when the request describes the design in words ("make it red").
      if (!mockHtml.length && !described) throw new Error("the mockup has no HTML file");
      fs.writeFileSync(path.join(work, "REQUEST.md"), [
        `# Restyle request`, ``, `Client: ${P.businessName || P.clientKey}`, `Requested by: ${P.requestedBy || "—"}`,
        `From: ${P.source === "ted" ? "a TED comment" : "a designer upload in the build tool"}`, ``,
        `## What they said`, ``, P.instruction || "(nothing beyond the mockup)", ``].join("\n"));
      step(0, "done", mockHtml.length ? `${mockHtml.length} HTML file(s): ${mockHtml.slice(0, 4).join(", ")}`
        : "No mockup — the new design is described in the request");

      // 2 — the beta's pages, newest stored copy of each
      step(1, "running", "Reading the stored pages…");
      const pages = await d.db.latestPages(P.clientKey);
      if (!pages.some((p) => p.slug === "home")) throw new Error(`no stored home page for ${P.clientKey} — build the beta site first`);
      fs.mkdirSync(path.join(work, "site"), { recursive: true });
      for (const p of pages) fs.writeFileSync(path.join(work, "site", `${p.slug}.html`), p.html);
      step(1, "done", `${pages.length} page(s): ${pages.map((p) => p.slug).join(", ")}`);

      // 3 — brief + home, in one call, because the home page IS the design's proof
      step(2, "running", "Claude is reading the mockup…");
      await ask(prompt("BRIEF.md", work), work);
      const brief = read(path.join(work, "out", "DESIGN.md"));
      if (brief.length < 200) throw new Error("Claude did not write a design brief (out/DESIGN.md)");
      // Which pages to touch. A mockup is a new design for every page; a request in
      // words may name one ("on the About page…"), and then only that page changes —
      // the others stay byte-for-byte, are not reviewed, and are not shipped. Claude
      // decides the scope from the request (SCOPE.json); code only applies it.
      let scope = null;
      if (!mockHtml.length) {
        try {
          const s = JSON.parse(read(path.join(work, "out", "SCOPE.json")) || "{}");
          if (Array.isArray(s.pages)) scope = s.pages.map(String).filter((sl) => pages.some((p) => p.slug === sl));
        } catch (e) { /* no or bad scope: the whole site */ }
        if (scope && !scope.length) scope = null;
      }
      const targets = scope ? pages.filter((p) => scope.includes(p.slug)) : pages;
      const homeInScope = targets.some((p) => p.slug === "home");
      if (homeInScope && !read(outFile(work, "home"))) throw new Error("Claude did not restyle the home page (out/home.html)");
      step(2, "done", `Design brief: ${Math.round(brief.length / 1024)}KB; `
        + (scope ? `only ${scope.join(", ")} will change` : "home page restyled"));

      // 4 — every other page in scope, in batches, in parallel
      const rest = targets.map((p) => p.slug).filter((s) => s !== "home");
      const batches = [];
      for (let i = 0; i < rest.length; i += PER_CALL) batches.push(rest.slice(i, i + PER_CALL));
      // Name the pages once the scope is known, so the card says what is actually changing.
      if (scope) job.steps[3].label = rest.length ? `Restyle ${rest.join(", ")} (Claude)` : "No other page to restyle";
      step(3, "running", `${rest.length} page(s) in ${batches.length} call(s)…`);
      await inParallel(batches.map((b, n) => () => restyleBatch(work, b, n + 1)), PARALLEL);
      step(3, "done", `${rest.filter((s) => read(outFile(work, s))).length} of ${rest.length} written`);

      // 5 — the text rule, with one retry for the pages that broke it
      step(4, "running", "Comparing every page's words…");
      const judge = () => {
        const out = {};
        for (const p of targets) {
          const html = read(outFile(work, p.slug));
          out[p.slug] = !html ? "Claude did not write this page" : textDifference(p.html, html);
        }
        return out;
      };
      let verdict = judge();
      const broken = Object.keys(verdict).filter((s) => verdict[s]);
      if (broken.length) {
        const retry = [];
        for (let i = 0; i < broken.length; i += PER_CALL) retry.push(broken.slice(i, i + PER_CALL));
        await inParallel(retry.map((b, n) => () => restyleBatch(work, b, 100 + n,
          b.map((s) => `- ${s}: ${verdict[s]}`).join("\n") + "\n")), PARALLEL);
        verdict = judge();
      }
      const ok = targets.filter((p) => !verdict[p.slug]).map((p) => p.slug);
      const failed = targets.filter((p) => verdict[p.slug]).map((p) => ({ slug: p.slug, reason: verdict[p.slug] }));
      step(4, failed.length && !ok.length ? "error" : "done",
        `${ok.length} of ${targets.length} page(s) kept every word` + (failed.length ? `; kept on the old design: ${failed.map((f) => f.slug).join(", ")}` : ""));
      if (!ok.length) throw new Error("no page kept its text, so there is nothing to preview");

      // 6 — the preview: a new stored version with the restyled pages, and the old
      // copy of any page that failed, so the preview is a whole, navigable site.
      step(5, "running", "Storing the preview…");
      const clientId = await d.db.clientIdOf(P.clientKey);
      const gen = await d.db.startGeneration({ clientId, engine: "restyle", jobDraftId: job.draftId });
      if (!gen) throw new Error("the history database did not answer, so the preview could not be stored");
      for (const p of pages) await d.db.savePage(gen.id, p.slug, ok.includes(p.slug) ? read(outFile(work, p.slug)) : p.html);
      await d.db.finishGeneration(gen.id, { status: "done", brand: { engine: "restyle" } });
      await d.db.saveDesign({ clientKey: P.clientKey, source: P.source || "artifact", artifactId: P.artifactId || null,
        tedRequestId: (P.ted && P.ted.requestId) || null, jobId: job.draftId, brief });
      job.restyle = {
        version: gen.version, previewUrl: `/preview/${encodeURIComponent(P.clientKey)}/v${gen.version}/`,
        // `unchanged`: outside the request's scope, so not restyled, not failed, not shipped.
        pages: pages.map((p) => ({ slug: p.slug, ok: ok.includes(p.slug), unchanged: !targets.includes(p),
          reason: verdict[p.slug] || "" })),
        scope: scope || "all",
        workDir: work,
      };
      step(5, "done", `Preview v${gen.version}: ${ok.length} restyled`
        + (failed.length ? `, ${failed.length} kept on the old design` : "")
        + (scope ? `, ${pages.length - targets.length} outside the request` : ""));
      job.status = "done";
      job.finishedAt = new Date().toISOString();
      d.saveJobs();
      if (d.onReport) await d.onReport(job, { status: "preview", ...job.restyle });
    } catch (e) {
      job.status = "error";
      job.error = plainError(e);
      job.finishedAt = new Date().toISOString();
      const i = job.steps.findIndex((s) => s.status === "running");
      if (i >= 0) d.jobStep(job, i, "error", job.error);
      d.saveJobs();
      console.warn(`design-agent: ${job.draftId} failed: ${job.error}`);
      if (d.onReport) await d.onReport(job, { status: "failed", message: job.error });
    }
  }

  /** Build pages the beta is missing, in its current design. Only ever started by a person. */
  function newBuildJob(p) {
    return { ...newRestyleJob(p), type: "build-pages", draftId: `build-pages-${Date.now()}`,
      steps: BUILD_STEPS.map((label) => ({ label, status: "pending", detail: "" })) };
  }

  async function runBuildJob(job) {
    const P = job.payload;
    job.status = "running";
    job.startedAt = new Date().toISOString();
    const work = path.join(os.tmpdir(), "g99-design-agent", job.draftId).replace(/\\/g, "/");
    const step = (i, st, detail) => d.jobStep(job, i, st, detail);
    try {
      step(0, "running", "Reading the stored pages…");
      const pages = await d.db.latestPages(P.clientKey);
      if (!pages.some((x) => x.slug === "home")) throw new Error(`no stored home page for ${P.clientKey} — build the beta site first`);
      fs.mkdirSync(path.join(work, "site"), { recursive: true });
      fs.mkdirSync(path.join(work, "out"), { recursive: true });
      for (const x of pages) fs.writeFileSync(path.join(work, "site", `${x.slug}.html`), x.html);
      const todo = (P.pages || []).filter((x) => x.slug && !pages.some((y) => y.slug === x.slug));
      if (!todo.length) throw new Error("every chosen page is already on the beta site");
      step(0, "done", `${pages.length} page(s) on the beta; ${todo.length} to build`);

      step(1, "running", `Reading ${todo.length} live page(s)…`);
      fs.mkdirSync(path.join(work, "live"), { recursive: true });
      for (const x of todo) fs.writeFileSync(path.join(work, "live", `${x.slug}.md`), liveAsMarkdown(await d.fetchText(x.liveUrl), x.liveUrl));
      step(1, "done", todo.map((x) => x.slug).join(", "));

      step(2, "running", "Looking up the client's design…");
      const design = await d.db.latestDesign(P.clientKey);
      fs.writeFileSync(path.join(work, "DESIGN.md"), design ? design.brief
        : "No design brief was written for this client. The home page (site/home.html) IS the design: take everything visual from it.\n");
      step(2, "done", design
        ? `The design from ${design.source === "ted" ? "a TED mockup" : "a designer upload"}, ${new Date(design.created_at).toISOString().slice(0, 10)}`
        : "No mockup yet — using the current home page as the design");

      step(3, "running", `Claude is writing ${todo.length} page(s)…`);
      const batches = [];
      for (let i = 0; i < todo.length; i += PER_CALL) batches.push(todo.slice(i, i + PER_CALL));
      // What Claude said, kept: when it writes nothing, its reply is the only reason on record.
      const replies = [];
      await inParallel(batches.map((b, n) => async () => {
        fs.writeFileSync(path.join(work, `BATCH-${n + 1}.md`), b.map((x) => `${x.slug} | ${x.title} | ${x.liveUrl}`).join("\n") + "\n");
        replies.push(String(await ask(prompt("BUILD.md", work, `The pages for this call are listed in BATCH-${n + 1}.md (read it instead of BATCH.md).`), work) || ""));
      }), PARALLEL);
      step(3, "done", `${todo.filter((x) => read(outFile(work, x.slug))).length} of ${todo.length} written`);

      // Not the text rule — these pages are new. What is checked is that each is a
      // whole page: a document, of real size, carrying the site's header.
      step(4, "running", "Checking each new page…");
      const verdict = {};
      for (const x of todo) {
        const html = read(outFile(work, x.slug));
        verdict[x.slug] = !html ? "Claude did not write this page"
          : !/^\s*<!doctype/i.test(html) ? "not a complete HTML document"
          : html.length < 4000 ? "too short to be a page"
          : !/<header\b/i.test(html) ? "has no site header" : "";
      }
      const ok = todo.filter((x) => !verdict[x.slug]).map((x) => x.slug);
      step(4, ok.length ? "done" : "error", `${ok.length} of ${todo.length} usable`
        + (ok.length < todo.length ? `; not usable: ${todo.filter((x) => verdict[x.slug]).map((x) => `${x.slug} (${verdict[x.slug]})`).join(", ")}` : ""));
      if (!ok.length) throw new Error("no new page was usable" + (replies.join(" ").trim() ? ". Claude said: " + replies.join(" ").trim().replace(/s+/g, " ").slice(0, 600) : ""));

      step(5, "running", "Storing the preview…");
      const clientId = await d.db.clientIdOf(P.clientKey);
      const gen = await d.db.startGeneration({ clientId, engine: "build-pages", jobDraftId: job.draftId });
      if (!gen) throw new Error("the history database did not answer, so the preview could not be stored");
      for (const x of pages) await d.db.savePage(gen.id, x.slug, x.html);
      for (const slug of ok) await d.db.savePage(gen.id, slug, read(outFile(work, slug)));
      await d.db.finishGeneration(gen.id, { status: "done", brand: { engine: "build-pages" } });
      job.restyle = {
        version: gen.version, previewUrl: `/preview/${encodeURIComponent(P.clientKey)}/v${gen.version}/${ok[0]}`,
        // Only the new pages ship; the others are in the version so the preview navigates.
        pages: todo.map((x) => ({ slug: x.slug, ok: ok.includes(x.slug), reason: verdict[x.slug] || "" })),
        workDir: work,
      };
      step(5, "done", `Preview v${gen.version}: ${ok.length} new page(s)`);
      job.status = "done";
      job.finishedAt = new Date().toISOString();
      d.saveJobs();
      if (d.onReport) await d.onReport(job, { status: "preview", ...job.restyle });
    } catch (e) {
      job.status = "error";
      job.error = plainError(e);
      job.finishedAt = new Date().toISOString();
      const i = job.steps.findIndex((x) => x.status === "running");
      if (i >= 0) d.jobStep(job, i, "error", job.error);
      d.saveJobs();
      console.warn(`design-agent: ${job.draftId} failed: ${job.error}`);
    }
  }

  return { newRestyleJob, runRestyleJob, newBuildJob, runBuildJob, STEPS, BUILD_STEPS, DESCRIBED_STEPS };
}

function walk(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out;
}

/**
 * The failure as a person should read it on a TED task or the job page. The CLI's own
 * text for a spent budget is "thinking_tokens thinking_tokens … rate_limit You've hit
 * your org's monthly spend limit", which is noise to a designer.
 */
function plainError(e) {
  const m = String((e && e.message) || e || "");
  if (/monthly spend limit|spend limit|usage limit/i.test(m)) {
    return "Claude's monthly usage limit for Growth99 has been reached, so nothing could be generated. Ask an admin to raise it, or try again after it resets.";
  }
  if (/rate_limit|429|overloaded/i.test(m)) return "Claude is rate-limited right now. Try again in a few minutes.";
  return m.replace(/(thinking_tokenss*)+/g, "").trim();
}

/** Run thunks at most `n` at a time. */
async function inParallel(thunks, n) {
  let i = 0;
  const worker = async () => { while (i < thunks.length) { const t = thunks[i++]; await t(); } };
  await Promise.all(Array.from({ length: Math.min(n, thunks.length) }, worker));
}

module.exports = { createDesignAgent, wordsOf, textDifference, liveAsMarkdown, plainError, PER_CALL, STEPS, BUILD_STEPS, DESCRIBED_STEPS };
