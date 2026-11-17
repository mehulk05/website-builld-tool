"use strict";
const { isPlaceholderHtml } = require("../placeholder");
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
const GUIDES = require("../ted/content-agent/guidelines");

const KIT = __dirname;
const PER_CALL = 6;            // pages per Claude call: 6 service pages ran 16–52 min, the cap is 30
const PARALLEL = 3;            // leaves one of the four Claude slots for everything else
const CALL_TIMEOUT_MS = 30 * 60 * 1000;
// A Regenerate from TED's onboarding flow names its pages; they run this many at a time, one batch
// after another, so a 25-page request is three runs, each checked and reported before the next.
const RUN_CAP = 10;
// The design shown as one page of the beta site (colours, type, components), written with the brief
// on a Regenerate. Not a content page: no text rule, not restyled by later requests, not in the menu.
const BRAND_GUIDE = "brand-guide";
// What a Regenerate may send instead of a zip: one HTML page, or a Figma export (image / PDF).
const DESIGN_FILE = /\.(html?|png|jpe?g|webp|pdf|md)$/i;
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
  rdquo: '"', ldquo: '"', ndash: "-", mdash: "-", hellip: "...", copy: "©", reg: "®", trade: "™",
  // Embodied restyle (2026-10-19): contact.html failed its exact-copy check on "Closed &middot; retreats",
  // the entity counted as a word on one side and "·" (no word) on the other.
  middot: "·", bull: "•", laquo: "«", raquo: "»", lsaquo: "‹", rsaquo: "›", times: "×", deg: "°", plusmn: "±",
  eacute: "é", egrave: "è", aacute: "á", agrave: "à", iacute: "í", oacute: "ó", uacute: "ú", ntilde: "ñ", uuml: "ü", ouml: "ö", auml: "ä", ccedil: "ç" };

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
    // A named entity this table does not know is punctuation far more often than a letter: never a word.
    .replace(/&([a-z]+);/gi, (m, n) => (ENTITIES[n.toLowerCase()] !== undefined ? ENTITIES[n.toLowerCase()] : " "))
    .replace(/[‘’‛′]/g, "'").replace(/[“”″]/g, '"')
    .replace(/[–—−]/g, "-").replace(/…/g, "...").replace(/[  ​﻿]/g, " ")
    .split(/\s+/)
    // Icons and arrows are not words: a restyled header's menu button ("☰") or a "Book online →"
    // arrow made every page but the anchor fail this check (infratest, 2026-10-13: 807 vs 809 words).
    .filter((w) => /[\p{L}\p{N}]/u.test(w));
}

/** "" when the text is the same, else where it first differs, in words a person can read. */
function textDifference(before, after) {
  const a = wordsOf(before), b = wordsOf(after);
  // Punctuation stuck to a word is not a text change: Drip Docx kept its old home page twice (2026-11-02/03)
  // over "18" → "18+" (a count-up number shown with its suffix) and "Lorem" → "\"Lorem" (quotes the restyle added).
  const bare = (w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").toLowerCase();
  let i = 0;
  while (i < a.length && i < b.length && bare(a[i]) === bare(b[i])) i++;
  if (i === a.length && i === b.length) return "";
  const at = (w) => w.slice(Math.max(0, i - 6), i + 8).join(" ");
  return `the text differs after word ${i} of ${a.length}: it was "…${at(a)}…", it is now "…${at(b)}…"`
    + (a.length !== b.length ? ` (${a.length} words before, ${b.length} after)` : "");
}

/**
 * What changed in a page's words, for a person to approve: [{op: "=" | "-" | "+", text}], unchanged
 * runs cut down to a few words of context around each change. Punctuation and case are ignored as in
 * textDifference. Pages too long to compare word by word come back as one removed and one added run.
 */
function wordDiff(before, after, context = 8) {
  const a = wordsOf(before), b = wordsOf(after);
  const bare = (w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").toLowerCase();
  let s = 0;
  while (s < a.length && s < b.length && bare(a[s]) === bare(b[s])) s++;
  let ea = a.length, eb = b.length;
  while (ea > s && eb > s && bare(a[ea - 1]) === bare(b[eb - 1])) { ea--; eb--; }
  const ops = [];
  const push = (op, w) => { const l = ops[ops.length - 1]; if (l && l.op === op) l.words.push(w); else ops.push({ op, words: [w] }); };
  for (let i = 0; i < s; i++) push("=", a[i]);
  const A = a.slice(s, ea), B = b.slice(s, eb);
  if (A.length * B.length > 4e6) {
    A.forEach((w) => push("-", w)); B.forEach((w) => push("+", w));
  } else {
    // Longest common subsequence over the changed middle.
    const n = A.length, m = B.length, L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
      L[i][j] = bare(A[i]) === bare(B[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    let i = 0, j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && bare(A[i]) === bare(B[j])) { push("=", B[j]); i++; j++; }
      else if (i < n && (j === m || L[i + 1][j] >= L[i][j + 1])) push("-", A[i++]);
      else push("+", B[j++]);
    }
  }
  for (let i = eb; i < b.length; i++) push("=", b[i]);
  return ops.map((o, k) => {
    if (o.op !== "=" || o.words.length <= context * 2) return { op: o.op, text: o.words.join(" ") };
    const head = k > 0 ? o.words.slice(0, context).join(" ") : "";
    const tail = k < ops.length - 1 ? o.words.slice(-context).join(" ") : "";
    return { op: "=", text: [head, "…", tail].filter(Boolean).join(" ") };
  }).filter((o) => o.text && !(ops.length > 1 && o.op === "=" && o.text === "…"));
}

/**
 * The client's document against the page: each heading and sentence of the document, and whether the
 * page's body (header and footer aside) carries it word for word. {total, missing: [sentence]}.
 */
function docCopyCheck(doc, html) {
  const page = " " + wordsOf(bodyOf(html)).join(" ") + " ";
  const parts = String(doc || "").split(/\n+/)
    .flatMap((line) => line.split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}"'(])/u))
    // "[Book Now]" in a document marks a button, not text to copy.
    .map((x) => x.trim()).filter((x) => wordsOf(x).length && !/^\[[^\]]*\]$/.test(x));
  const missing = parts.filter((x) => !page.includes(" " + wordsOf(x).join(" ") + " "));
  return { total: parts.length, missing };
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

/** The page restyled first, whose header/footer every other page copies. */
function anchorOf(P, picked, pages, copies = []) {
  // Exact copies (TED Regenerate): the anchor is one of them — replicaOf when it is listed, else the
  // first — so the anchor and the mockup named for it in REQUEST.md are always the same page.
  if (copies.length) return P.replicaOf && copies.some((c) => c.slug === P.replicaOf) ? String(P.replicaOf) : copies[0].slug;
  if (P.replicaOf && pages.some((p) => p.slug === P.replicaOf)) return String(P.replicaOf);
  if (picked && !picked.includes("home")) {
    const first = picked.find((sl) => pages.some((p) => p.slug === sl));
    if (first) return first;
  }
  return "home";
}

/**
 * Class names the WordPress theme (Hello Elementor theme.css) styles itself, used in a page. On
 * infratest (2026-10-13) the mockup's <footer class="site-footer"> picked up the theme's
 * `.site-footer:not(.dynamic-footer){max-width:1140px}` and the home footer was cropped both sides.
 */
const THEME_CLASSES = ["site-header", "site-footer", "site-main", "site-branding", "site-navigation",
  "page-header", "page-content", "entry-title", "entry-content"];
function themeClasses(html) {
  const used = new Set();
  for (const m of String(html || "").matchAll(/\bclass\s*=\s*["']([^"']*)["']/gi)) {
    for (const c of m[1].split(/\s+/)) if (THEME_CLASSES.includes(c)) used.add(c);
  }
  return [...used];
}

/**
 * An exact copy's body: the page without its <head> (the <title> is no visible text, and an Elementor
 * document has none), <header> and <footer>. Only the body must equal the mockup; the header and
 * footer carry the site's own menu and footer.
 * infratest 2026-10-13: the <title>'s 11 words were counted, so the converted home "lost words" and
 * shipped as html widgets although the conversion was 99% native.
 */
// What follows the last </footer> (a sticky "Call / Book" bar) is site chrome too: the restyle gives every
// page the anchor's, so an exact copy's own label there ("Schedule a Consultation" on couples-counseling,
// Embodied 2026-10-19) changed and the page failed its copy check twice.
/**
 * An exact copy's header and footer (and a bar after the last footer): their visible words. Since 17 Nov 2026 an
 * exact copy keeps the mockup's header and footer as they are (Mehul: "if header footer is given for home page
 * design then follow that; point links to real pages") — Yashwant's audit found the site's old menu, CTA label
 * and footer text on all three designs. "" when the page has neither.
 */
function chromeOf(html) {
  const s = String(html || "").replace(/<head\b[\s\S]*?<\/head>/gi, " ");
  const parts = [...s.matchAll(/<header\b[\s\S]*?<\/header>|<footer\b[\s\S]*?<\/footer>/gi)].map((m) => m[0]);
  const after = s.match(/<\/footer>(?![\s\S]*<\/footer>)([\s\S]*)$/i);
  return parts.concat(after ? [after[1]] : []).join(" ");
}

function bodyOf(html) {
  return String(html || "").replace(/<head\b[\s\S]*?<\/head>/gi, " ").replace(/(<\/footer>)(?![\s\S]*<\/footer>)[\s\S]*$/i, "$1")
    .replace(/<header\b[\s\S]*?<\/header>/gi, " ").replace(/<footer\b[\s\S]*?<\/footer>/gi, " ");
}

/**
 * TED's exact copies, `[{slug, file}]`: kept when the page is selected and stored and its file was
 * sent; one file per page, the first wins.
 */
/**
 * TED's new pages [{slug, title}] that the beta has no stored copy of, each with its zip page's HTML
 * (the copy naming it) as the starting page. One without a copy has nothing to be built from: skipped.
 */
function newPagesOf(P, pages, mock) {
  if (!Array.isArray(P.newPages) || !P.newPages.length) return [];
  const out = [];
  for (const n of P.newPages) {
    const slug = String((n && n.slug) || "").toLowerCase();
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || pages.some((p) => p.slug === slug) || out.some((p) => p.slug === slug)) continue;
    const c = (P.copies || []).find((x) => x && String(x.slug) === slug);
    const rel = c ? String(c.file || "").replace(/\\/g, "/") : "";
    if (!rel || rel.split("/").includes("..")) continue;
    let html = "";
    try { html = fs.readFileSync(path.join(mock, rel), "utf8"); } catch (e) { continue; }
    out.push({ slug, html, isNew: true, title: String((n && n.title) || slug) });
  }
  return out;
}

function exactCopies(P, picked, pages, mockFiles) {
  if (!Array.isArray(P.copies)) return [];
  // A zip's page is named by its path inside the design ("pages/about.html"); separate files by name.
  const rels = new Set(mockFiles);
  const names = new Set(mockFiles.map((f) => path.basename(f)));
  const seen = new Set();
  const out = [];
  for (const c of P.copies) {
    const slug = String((c && c.slug) || "");
    const raw = String((c && c.file) || "").replace(/\\/g, "/").replace(/^\.\//, "");
    const file = rels.has(raw) && !raw.split("/").includes("..") ? raw : path.basename(raw).replace(/[^\w.-]+/g, "-");
    if (!slug || seen.has(slug) || !(rels.has(file) || names.has(file))) continue;
    if (!pages.some((p) => p.slug === slug) || (picked && !picked.includes(slug))) continue;
    seen.add(slug);
    out.push({ slug, file });
  }
  return out;
}

/**
 * The non-anchor pages split into runs of RUN_CAP, done one after another. The anchor (restyled
 * by the brief call) counts toward the first run, so a 10-page selection is still one run.
 */
function runsOf(rest, anchorInScope) {
  const runs = [];
  let i = 0, cap = RUN_CAP - (anchorInScope ? 1 : 0);
  while (i < rest.length) { runs.push(rest.slice(i, i + cap)); i += cap; cap = RUN_CAP; }
  return runs;
}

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
      steps: (p.mockupZipBase64 || p.mockupDir || p.mockupFile ? STEPS : DESCRIBED_STEPS).map((label) => ({ label, status: "pending", detail: "" })),
      repo: p.repo || null, liveUrl: p.betaUrl || null,
      payload: { ...p },
      error: null, cost: { claude: 0 }, cancelRequested: false,
      createdAt: new Date().toISOString(), startedAt: null, finishedAt: null,
    };
  }

  // The content guidelines (TED's list for this client, lib/ted/content-agent/guidelines.js), when the job put them in
  // guidelines/: every prompt names them, so a page this agent writes follows the same rules as the Content Agent.
  const guidelinesLine = (work) => {
    if (!fs.existsSync(path.join(work, "guidelines", "INDEX.md"))) return "";
    const instr = fs.existsSync(path.join(work, "guidelines", "INSTRUCTIONS.md"));
    return GUIDES.promptLine({ files: [instr ? { kind: "instructions", text: "INSTRUCTIONS.md" } : { kind: "document", text: "INDEX.md" }] }, { keepWords: true }) + "\n";
  };
  const prompt = (file, work, extra = "") =>
    `The working folder is ${work}\nEvery path below is relative to it.\n${guidelinesLine(work)}${extra}\n\n`
    + fs.readFileSync(path.join(KIT, file), "utf8");

  /** Puts the client's content guidelines in <work>/guidelines/ (never fails the job) and records what was given. */
  async function giveGuidelines(job, work) {
    if (!d.guidelines) return;
    const g = await d.guidelines(job, work).catch((e) => ({ files: [], missing: [], note: `Guidelines not loaded: ${String(e.message || e).slice(0, 120)}` }));
    job.guidelines = { given: (g.files || []).map((f) => f.name), missing: g.missing || [], note: g.note || null };
  }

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

  /**
   * The client's service template, designed by one Claude call (SERVICE-TEMPLATE.md) while the pages are
   * restyled. Never throws: a template that is missing or breaks a rule is reported and not used.
   * @returns {Promise<{services: string[], tpl: string, filled: string[], left: {slug, why}[], why: string}>}
   */
  async function designServiceTemplate({ work, pages, rest, P, copies }) {
    const ST = require("./serviceTemplate");
    const skip = [...copies.map((c) => c.slug), ...pages.filter((p) => p.isNew).map((p) => p.slug)];
    const services = ST.servicePagesOf({ rest, pages, given: P.services, skip });
    const res = { services, tpl: "", filled: [], left: [], why: "" };
    if (services.length < 2) { res.why = services.length ? "one service page: restyled like the others" : "no service pages"; return res; }
    try {
      fs.writeFileSync(path.join(work, "SERVICES.md"), services.join("\n") + "\n");
      await ask(prompt("SERVICE-TEMPLATE.md", work), work);
      const tpl = read(path.join(work, "out", "service-template.html"));
      res.why = !tpl ? "Claude did not write out/service-template.html" : ST.checkTemplate(tpl) || themeClasses(tpl).map((c) => `uses the theme class ${c}`)[0] || "";
      if (!res.why) res.tpl = tpl;
    } catch (e) {
      res.why = `service template failed: ${String(e.message || e).slice(0, 200)}`;
    }
    return res;
  }

  /**
   * After the restyle and its retry: every service page whose restyle passed the word check gets the
   * template's body, inside the header and footer of a service page that passed (the anchor's can carry
   * words the site's pages do not: Drip Docx, 6 Nov). A page is replaced only when the filled page passes
   * the same word check, so the restyled page stays wherever the template cannot carry it. Waiting for the
   * restyle, not one Claude attempt of its own, is what makes this reliable: the 6 Nov rerun lost the
   * template because botox-dysport changed its words on a single try, then passed on the restyle's retry.
   */
  function applyServiceTemplate(st, { work, pages, passed }) {
    const ST = require("./serviceTemplate");
    if (!st.tpl) return st;
    const done = st.services.filter((s) => passed.includes(s));
    if (!done.length) { st.why = "no service page passed its restyle to take the header and footer from"; return st; }
    const chrome = read(outFile(work, done[0]));
    for (const slug of st.services) {
      if (!done.includes(slug)) { st.left.push({ slug, why: "its restyle did not pass the word check" }); continue; }
      const p = pages.find((x) => x.slug === slug);
      try {
        const r = ST.fill(st.tpl, p.html, { chrome });
        const why = r.why || textDifference(p.html, r.html) || themeClasses(r.html).map((c) => `uses the theme class ${c}`)[0] || "";
        if (why) { st.left.push({ slug, why }); continue; }
        fs.writeFileSync(outFile(work, slug), r.html);
        st.filled.push(slug);
      } catch (e) { st.left.push({ slug, why: `fill failed: ${String(e.message || e).slice(0, 200)}` }); }
    }
    return st;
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
      await giveGuidelines(job, work);
      const mock = path.join(work, "mockup");
      fs.mkdirSync(mock, { recursive: true });
      const described = !!String(P.instruction || "").trim();
      if (P.mockupDir) fs.cpSync(P.mockupDir, mock, { recursive: true });
      else if (P.mockupZipBase64) d.unpack(Buffer.from(P.mockupZipBase64, "base64"), mock);
      else if (Array.isArray(P.mockupFiles) && P.mockupFiles.length) {
        // Several design files (TED Regenerate): a page mockup per exact copy, and maybe a guide.
        const names = new Set();
        for (const f of P.mockupFiles) {
          const name = path.basename(String((f && f.name) || "design")).replace(/[^\w.-]+/g, "-");
          if (!DESIGN_FILE.test(name)) throw new Error(`${name} is not a design the agent can read (html, png, jpg, webp, pdf or md)`);
          // Two files of one name would overwrite each other and a page would get the wrong mockup.
          if (names.has(name)) throw new Error(`two design files are both named ${name}: rename one so each page's mockup is clear`);
          names.add(name);
          fs.writeFileSync(path.join(mock, name), Buffer.from(String((f && f.base64) || ""), "base64"));
        }
      }
      else if (P.mockupFile && P.mockupFile.base64) {
        // One file: an HTML page, or a Figma frame exported as an image or PDF. Claude reads all three.
        const name = path.basename(String(P.mockupFile.name || "design")).replace(/[^\w.-]+/g, "-");
        if (!DESIGN_FILE.test(name)) throw new Error(`${name} is not a design the agent can read (zip, html, png, jpg, webp, pdf or md)`);
        fs.writeFileSync(path.join(mock, name), Buffer.from(P.mockupFile.base64, "base64"));
      }
      else if (!described) throw new Error("no mockup and no description of the new design were given");
      const mockHtml = walk(mock).filter((f) => /\.html?$/i.test(f));
      // A Figma export (image / PDF) is a mockup too, just not HTML.
      const mockFiles = walk(mock).filter((f) => DESIGN_FILE.test(f));
      // No mockup is fine when the request describes the design in words ("make it red").
      if (!mockHtml.length && !mockFiles.length && !described) throw new Error("the mockup has no HTML file");
      const mode = P.mode === "replica" || P.mode === "brand" ? P.mode : null;
      const picked = Array.isArray(P.pages) && P.pages.length ? [...new Set(P.pages.map(String))] : null;
      fs.writeFileSync(path.join(work, "REQUEST.md"), [
        `# Restyle request`, ``, `Client: ${P.businessName || P.clientKey}`, `Requested by: ${P.requestedBy || "—"}`,
        `From: ${P.source === "ted" ? (mode ? "TED onboarding flow (Regenerate)" : "a TED comment") : "a designer upload in the build tool"}`, ``,
        `## What they said`, ``, P.instruction || "(nothing beyond the mockup)", ``].join("\n"));
      step(0, "done", mockHtml.length ? `${mockHtml.length} HTML file(s): ${mockHtml.slice(0, 4).join(", ")}`
        : mockFiles.length ? `Design file: ${mockFiles.slice(0, 4).join(", ")}`
        : "No mockup — the new design is described in the request");

      // 2 — the beta's pages, newest stored copy of each
      step(1, "running", "Reading the stored pages…");
      // An earlier Regenerate's brand guide is the design, not a page to restyle.
      const pages = (await d.db.latestPages(P.clientKey)).filter((p) => p.slug !== BRAND_GUIDE);
      if (!pages.some((p) => p.slug === "home")) throw new Error(`no stored home page for ${P.clientKey} — build the beta site first`);
      // Pages of the approved zip the beta does not have yet: each starts as its own mockup and is
      // built like the others (its copy is checked against that mockup); it ships as a new page.
      const added = newPagesOf(P, pages, mock);
      for (const n of added) pages.push(n);
      fs.mkdirSync(path.join(work, "site"), { recursive: true });
      for (const p of pages) fs.writeFileSync(path.join(work, "site", `${p.slug}.html`), p.html);
      // TED named the pages (onboarding flow): check them before any Claude call is spent.
      const missing = picked ? picked.filter((sl) => !pages.some((p) => p.slug === sl)) : [];
      if (picked && missing.length === picked.length) throw new Error(`none of the selected pages are stored for ${P.clientKey}: ${missing.join(", ")}`);
      let copies = mode === "replica" ? exactCopies(P, picked, pages, mockFiles) : [];
      // Copies were asked for but none can be made: say why instead of guessing which file is which page.
      if (mode === "replica" && Array.isArray(P.copies) && P.copies.length && !copies.length) {
        throw new Error(`none of the exact copies can be made (${P.copies.map((c) => `${(c && c.slug) || "?"} ← ${(c && c.file) || "?"}`).join(", ")}): `
          + "each page must be selected and built, and its design file sent");
      }
      const anchor = anchorOf(P, picked, pages, copies);
      // One mockup and a replica: that page is an exact copy of it (the single-page form of the list).
      if (mode === "replica" && !copies.length && mockFiles.length === 1) copies = [{ slug: anchor, file: path.basename(mockFiles[0]) }];
      const anchorCopy = copies.find((c) => c.slug === anchor);
      if (mode) {
        fs.appendFileSync(path.join(work, "REQUEST.md"), ["", "## Regenerate", "", `Mode: ${mode}`,
          mode !== "replica" ? "The mockup is a brand guideline"
            : anchorCopy ? `The mockup of the anchor page is mockup/${anchorCopy.file}` : `The mockup is of the page: ${anchor}`,
          `Anchor page: ${anchor}`,
          `Pages to change: ${picked ? picked.filter((sl) => !missing.includes(sl)).join(", ") : "all"}`, ""].join("\n"));
        if (added.length) {
          fs.appendFileSync(path.join(work, "REQUEST.md"), ["## New pages", "",
            "These pages are not on the beta site yet. site/<slug>.html is the client's mockup as it came: build the page from it like the others (the site's header and footer, the mockup's body).", "",
            ...added.map((n) => `- ${n.slug}: ${n.title}`), ""].join("\n"));
        }
        if (copies.length) {
          fs.appendFileSync(path.join(work, "REQUEST.md"), ["## Exact copies", "",
            "Each page below is an exact copy of its own mockup file: its body, header and footer are that file's, word for word — only links change, to the site's real pages (a mockup with no header or footer of its own takes the site's). Every other page follows their look.", "",
            ...copies.map((c) => `- ${c.slug}: mockup/${c.file}`), ""].join("\n"));
        }
      }
      // Name the page the brief restyles first, so the card does not say "home page" when it is the About page.
      if (anchor !== "home" && /home page/.test(job.steps[2].label)) job.steps[2].label = job.steps[2].label.replace("home page", `${anchor} page`);
      step(1, "done", `${pages.length} page(s): ${pages.map((p) => p.slug).join(", ")}`
        + (missing.length ? ` — not stored, skipped: ${missing.join(", ")}` : ""));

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
      if (picked) {
        // TED named the pages (onboarding flow): exactly those, never Claude's guess.
        scope = picked.filter((sl) => !missing.includes(sl));
      } else if (!mockHtml.length && !mockFiles.length) {
        try {
          const s = JSON.parse(read(path.join(work, "out", "SCOPE.json")) || "{}");
          if (Array.isArray(s.pages)) scope = s.pages.map(String).filter((sl) => pages.some((p) => p.slug === sl));
        } catch (e) { /* no or bad scope: the whole site */ }
        if (scope && !scope.length) scope = null;
      }
      // Keep the selection's order (TED sends it grouped), not the store's.
      const targets = scope ? scope.map((sl) => pages.find((p) => p.slug === sl)) : pages;
      // The page the brief restyled first (anchorOf, above), whose header/footer every other page copies.
      const anchorInScope = targets.some((p) => p.slug === anchor);
      if (anchorInScope && !read(outFile(work, anchor))) throw new Error(`Claude did not restyle the ${anchor} page (out/${anchor}.html)`);
      // The brand guide is kept only when it is a whole page; without it the restyle still stands.
      const guideHtml = mode ? read(outFile(work, BRAND_GUIDE)) : "";
      const guideOk = !!guideHtml && /^\s*<!doctype/i.test(guideHtml) && guideHtml.length >= 4000 && /<header\b/i.test(guideHtml);
      step(2, "done", `Design brief: ${Math.round(brief.length / 1024)}KB; `
        + (mode ? (guideOk ? "brand guide page written; " : "no usable brand guide page; ") : "")
        + (scope ? `${anchorInScope ? anchor + " restyled; " : ""}${scope.length} page(s) will change` : "home page restyled"));

      // 4 — every other page in scope: in runs of RUN_CAP, one after another, each run's pages
      // split across parallel calls of PER_CALL.
      const rest = targets.map((p) => p.slug).filter((s) => s !== anchor);
      // Service pages: one template for all of them (serviceTemplate.js), designed while the pages are
      // restyled as before and put on them once their words have passed (step 5).
      const designing = designServiceTemplate({ work, pages, rest, P, copies });
      const runs = runsOf(rest, anchorInScope);
      // Name the pages once the scope is known, so the card says what is actually changing.
      if (scope) job.steps[3].label = rest.length ? (runs.length > 1 ? `Restyle ${rest.length} pages in ${runs.length} batches of up to ${RUN_CAP} (Claude)`
        : `Restyle ${rest.join(", ")} (Claude)`) : "No other page to restyle";
      job.batches = { total: Math.max(runs.length, 1), done: 0, size: RUN_CAP };
      let call = 0;
      for (let r = 0; r < runs.length; r++) {
        if (job.cancelRequested) throw new Error("cancelled by user");
        const calls = [];
        for (let i = 0; i < runs[r].length; i += PER_CALL) calls.push(runs[r].slice(i, i + PER_CALL));
        step(3, "running", (runs.length > 1 ? `Batch ${r + 1} of ${runs.length}: ` : "") + `${runs[r].length} page(s) in ${calls.length} call(s)…`);
        await inParallel(calls.map((b) => { const n = ++call; return () => restyleBatch(work, b, n); }), PARALLEL);
        job.batches.done = r + 1;
      }
      step(3, "done", `${rest.filter((s) => read(outFile(work, s))).length} of ${rest.length} written`
        + (runs.length > 1 ? ` in ${runs.length} batches` : ""));

      // 5 — the text rule, with one retry for the pages that broke it
      step(4, "running", "Comparing every page's words…");
      // An exact copy is held to its mockup's body (an HTML mockup; an image's words cannot be read
      // by a program), every other page to its own old words.
      const copyOf = (slug) => copies.find((c) => c.slug === slug && /\.html?$/i.test(c.file));
      // A mockup whose script builds part of the page (a quiz, tabs) is judged as a browser shows it on
      // load: the page ships without scripts, so its copy carries those words as HTML (RESTYLE.md).
      const copyRef = {};
      for (const c of copies) {
        if (!/\.html?$/i.test(c.file)) continue;
        const raw = read(path.join(mock, c.file));
        copyRef[c.slug] = raw;
        if (!/<script\b/i.test(raw) || !d.renderedHtml) continue;
        try {
          const r = await d.renderedHtml("file:///" + path.join(mock, c.file).split(path.sep).join("/"));
          if (r && r.html) copyRef[c.slug] = r.html;
        } catch (e) { /* the raw mockup then */ }
      }
      // A page's verdict: `why` blocks it (not written, theme class names); `text` is a change in its
      // words, which a person approves or not (the new design or the old one). An exact copy's words come
      // from the designer's mockup, not the client's approved content: a difference there is shown, never
      // blocking (Drip Docx's mockup had "Lorem ipsum" in it).
      const judge = () => {
        const out = {};
        for (const p of targets) {
          const html = read(outFile(work, p.slug));
          const c = copyOf(p.slug);
          const theme = themeClasses(html);
          const why = !html ? "Claude did not write this page"
            : theme.length ? `uses class names the WordPress theme boxes (${theme.join(", ")}): rename them, e.g. g99-${theme[0]}` : "";
          const ref = c ? bodyOf(copyRef[c.slug] || read(path.join(mock, c.file))) : p.html;
          const text = !html ? "" : (c ? textDifference(ref, bodyOf(html)).replace(/^the text differs/, `the body differs from mockup/${c.file}`) : textDifference(ref, html));
          // The mockup's header and footer, when it has them, are copied as they are too (links aside).
          const mockChrome = c ? chromeOf(copyRef[c.slug] || read(path.join(mock, c.file))) : "";
          const chrome = !html || !wordsOf(mockChrome).length ? ""
            : textDifference(mockChrome, chromeOf(html)).replace(/^the text differs/, `the header/footer differs from mockup/${c.file}`);
          out[p.slug] = { why, text, chrome, copy: !!c, ref };
        }
        return out;
      };
      // What the retry is told: a blocking reason, or the words of a page that is not a copy.
      const fault = (v) => v.why || (!v.copy && v.text) || v.chrome || "";
      let verdict = judge();
      const broken = Object.keys(verdict).filter((s) => fault(verdict[s]));
      if (broken.length) {
        const retry = [];
        for (let i = 0; i < broken.length; i += PER_CALL) retry.push(broken.slice(i, i + PER_CALL));
        await inParallel(retry.map((b, n) => () => restyleBatch(work, b, 100 + n,
          b.map((s) => `- ${s}: ${fault(verdict[s])}`).join("\n") + "\n")), PARALLEL);
        verdict = judge();
      }
      // The service template goes on the service pages that passed, then every page is judged again:
      // a filled page is only written when it passes, so this cannot turn a pass into a failure.
      const st = applyServiceTemplate(await designing, { work, pages,
        passed: targets.filter((p) => !verdict[p.slug].why && !verdict[p.slug].text && !verdict[p.slug].copy).map((p) => p.slug) });
      job.serviceTemplate = st;
      if (st.filled.length) verdict = judge();
      // Words still changed after the retry: the page waits for a person's choice instead of going back
      // to the old design on its own (the rebuild is kept, so nothing is thrown away). A new page has no
      // old design to choose, so it still fails.
      const asks = targets.filter((p) => !verdict[p.slug].why && !verdict[p.slug].copy && verdict[p.slug].text && !p.isNew).map((p) => p.slug);
      const ok = targets.filter((p) => !verdict[p.slug].why && (verdict[p.slug].copy || !verdict[p.slug].text)).map((p) => p.slug);
      const failed = targets.filter((p) => !ok.includes(p.slug) && !asks.includes(p.slug))
        .map((p) => ({ slug: p.slug, reason: fault(verdict[p.slug]) }));
      step(4, failed.length && !ok.length && !asks.length ? "error" : "done",
        `${ok.length} of ${targets.length} page(s) passed the word check${copies.length ? ` (exact copies: ${copies.map((c) => c.slug).join(", ")})` : ""}`
        + (asks.length ? `; words changed, waiting for a choice of design: ${asks.join(", ")}` : "")
        + (failed.length ? `; kept on the old design: ${failed.map((f) => f.slug).join(", ")}` : ""));
      if (!ok.length && !asks.length) throw new Error("no page kept its text, so there is nothing to preview");

      // 6 — the preview: a new stored version with the restyled pages, and the old
      // copy of any page that failed, so the preview is a whole, navigable site.
      step(5, "running", "Storing the preview…");
      const clientId = await d.db.clientIdOf(P.clientKey);
      // The rebuilds that wait for a choice are stored first, as their own version: the preview keeps
      // the old copy of those pages (the site's latest pages stay what is really there until someone
      // picks the new design), and the new one can still be opened and shipped.
      let candidate = null;
      if (asks.length) {
        candidate = await d.db.startGeneration({ clientId, engine: "restyle-candidate", jobDraftId: job.draftId });
        if (!candidate) throw new Error("the history database did not answer, so the preview could not be stored");
        for (const slug of asks) await d.db.savePage(candidate.id, slug, read(outFile(work, slug)));
        await d.db.finishGeneration(candidate.id, { status: "done", brand: { engine: "restyle-candidate" } });
      }
      const gen = await d.db.startGeneration({ clientId, engine: "restyle", jobDraftId: job.draftId });
      if (!gen) throw new Error("the history database did not answer, so the preview could not be stored");
      for (const p of pages) {
        // A new page that did not pass is left out: its "old" copy is only the raw mockup.
        if (p.isNew && !ok.includes(p.slug)) continue;
        await d.db.savePage(gen.id, p.slug, ok.includes(p.slug) ? read(outFile(work, p.slug)) : p.html);
      }
      if (guideOk) await d.db.savePage(gen.id, BRAND_GUIDE, guideHtml);
      await d.db.finishGeneration(gen.id, { status: "done", brand: { engine: "restyle" } });
      // A mockup is a new design for the whole site (its other pages become "old theme"); a change
      // described in words is a tweak and leaves the site's theme as it was.
      await d.db.saveDesign({ clientKey: P.clientKey, source: P.source || "artifact", artifactId: P.artifactId || null,
        tedRequestId: (P.ted && P.ted.requestId) || null, jobId: job.draftId, brief,
        kind: mockHtml.length || mockFiles.length ? "theme" : "tweak" });
      const at = (v, slug) => `/preview/${encodeURIComponent(P.clientKey)}/v${v}/${slug === "home" ? "" : slug + "/"}`;
      const reasonOf = (slug) => (verdict[slug] ? (failed.find((f) => f.slug === slug) || {}).reason || verdict[slug].text || "" : "");
      job.restyle = {
        version: gen.version, previewUrl: `/preview/${encodeURIComponent(P.clientKey)}/v${gen.version}/`,
        candidateVersion: candidate ? candidate.version : null,
        // `unchanged`: outside the request's scope, so not restyled, not failed, not shipped.
        // `needsApproval`: the rebuild changed the words; a person picks the new design (`newUrl`) or the
        // old one (`oldUrl`), seeing the changed words (`diff`). Until then it does not ship.
        pages: pages.map((p) => ({ slug: p.slug, ok: ok.includes(p.slug), unchanged: !targets.includes(p),
          reason: reasonOf(p.slug), ...(p.isNew ? { isNew: true, title: p.title } : {}),
          ...(asks.includes(p.slug) ? { needsApproval: true, oldUrl: at(gen.version, p.slug), newUrl: at(candidate.version, p.slug),
            diff: wordDiff(p.html, read(outFile(work, p.slug))).slice(0, 200) } : {}),
          ...(ok.includes(p.slug) && verdict[p.slug] && verdict[p.slug].copy && verdict[p.slug].text
            ? { textNote: verdict[p.slug].text, diff: wordDiff(verdict[p.slug].ref, bodyOf(read(outFile(work, p.slug)))).slice(0, 200) } : {}) })).concat(guideOk ? [{ slug: BRAND_GUIDE, ok: true, unchanged: false, reason: "", brandGuide: true }] : []),
        // Ships with the pages; TED links it from the task.
        brandGuide: guideOk ? BRAND_GUIDE : null,
        scope: scope || "all",
        mode: mode || null, anchor, batches: job.batches || null,
        // The design these pages are in, recorded per page when they ship (theme migration).
        designJobId: mockHtml.length || mockFiles.length ? job.draftId : null,
        // The service pages built from the client's one service template (out/service-template.html).
        // `left` keeps each page's reason: the 6 Nov rerun only said which pages fell back, not why.
        serviceTemplate: job.serviceTemplate ? { filled: job.serviceTemplate.filled, left: job.serviceTemplate.left.map((x) => ({ slug: x.slug, why: String(x.why).slice(0, 300) })), why: job.serviceTemplate.why } : null,
        workDir: work,
      };
      step(5, "done", `Preview v${gen.version}: ${ok.length} restyled`
        + (asks.length ? `, ${asks.length} waiting for a choice (words changed)` : "")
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
      // An empty placeholder stub ("We're preparing this page") is not a page on the beta: the build writes the
      // real page over it, from the live page (Magnolia, 12 Nov 2026: stored stubs blocked the build).
      const pages = (await d.db.latestPages(P.clientKey)).filter((x) => !isPlaceholderHtml(x.html));
      if (!pages.some((x) => x.slug === "home")) throw new Error(`no stored home page for ${P.clientKey} — build the beta site first`);
      fs.mkdirSync(path.join(work, "site"), { recursive: true });
      fs.mkdirSync(path.join(work, "out"), { recursive: true });
      await giveGuidelines(job, work);
      for (const x of pages) fs.writeFileSync(path.join(work, "site", `${x.slug}.html`), x.html);
      // With a service template the chosen pages are regenerated in it even when they are already on the beta
      // (Mehul, 13 Nov 2026: "if I am giving template then regenerate page in service template").
      const todo = (P.pages || []).filter((x) => x.slug && (P.template && P.template.url ? true : !pages.some((y) => y.slug === x.slug)));
      if (!todo.length) throw new Error("every chosen page is already on the beta site");
      step(0, "done", `${pages.length} page(s) on the beta; ${todo.length} to build`);

      step(1, "running", todo.some((x) => x.isNew) ? "Reading your notes and files…" : `Reading ${todo.length} live page(s)…`);
      fs.mkdirSync(path.join(work, "live"), { recursive: true });
      fs.mkdirSync(path.join(work, "mockup"), { recursive: true });
      for (const x of todo) {
        // A new page has no live page: what the content team wrote (notes + text of their files) is its content.
        let md = x.isNew ? `# ${x.title}\n\nA NEW page the content team asked for. Its content comes from their brief below.\n\n## Brief from the content team\n\n${x.brief || "(no notes: take the content from the mockup)"}\n`
          + (x.doc ? `\n## The client's document — COPY EXACTLY, word for word\n\nEvery heading and sentence below goes on the page exactly as written: same words, same order, same spelling and punctuation. Do not reword, shorten, merge or add sentences.\n\n${x.doc}\n` : "")
          + (x.context ? `\n## What the client told us (KOC / onboarding)\n\n${x.context}\n` : "")
          : liveAsMarkdown(await d.fetchText(x.liveUrl), x.liveUrl);
        if (!x.isNew && x.notes) md += `\n\n## Notes from the content team (follow them)\n\n${x.notes}\n`;
        fs.writeFileSync(path.join(work, "live", `${x.slug}.md`), md);
        if (x.mockup) fs.writeFileSync(path.join(work, "mockup", `${x.slug}.html`), x.mockup);
      }
      step(1, "done", todo.map((x) => x.slug).join(", "));

      step(2, "running", "Looking up the client's design…");
      const design = await d.db.latestDesign(P.clientKey);
      // The site's theme (not a tweak in words): what these new pages count as when they ship.
      const theme = await d.db.latestDesign(P.clientKey, { theme: true });
      fs.writeFileSync(path.join(work, "DESIGN.md"), design ? design.brief
        : "No design brief was written for this client. The home page (site/home.html) IS the design: take everything visual from it.\n");
      step(2, "done", design
        ? `The design from ${design.source === "ted" ? "a TED mockup" : "a designer upload"}, ${new Date(design.created_at).toISOString().slice(0, 10)}`
        : "No mockup yet — using the current home page as the design");
      // The base service template (BUILD.md "Template"): the page the team chose, as the live site renders it with
      // its stylesheets inline. Every page of this job takes its design from it, section by section.
      let templateHtml = "";
      if (P.template && P.template.url) {
        step(2, "running", `Reading the service template ${P.template.url}…`);
        const REF = require("../theme-migration/references");
        const url = REF.resolveUrl(P.template.url, P.betaUrl);
        const raw = await d.fetchText(url);
        if (!raw) throw new Error(`the service template ${url} could not be read`);
        templateHtml = await REF.styledHtml(raw, url, d.fetchText);
        fs.writeFileSync(path.join(work, "template.html"), templateHtml);
        step(2, "done", `${design ? "Design found" : "Home page as the design"} · service template ${P.template.url}`);
      }

      step(3, "running", `Claude is writing ${todo.length} page(s)…`);
      const batches = [];
      for (let i = 0; i < todo.length; i += PER_CALL) batches.push(todo.slice(i, i + PER_CALL));
      // What Claude said, kept: when it writes nothing, its reply is the only reason on record.
      const replies = [];
      await inParallel(batches.map((b, n) => async () => {
        const tpl = templateHtml ? " · TEMPLATE: template.html" : "";
        fs.writeFileSync(path.join(work, `BATCH-${n + 1}.md`), b.map((x) => x.isNew
          ? `${x.slug} | ${x.title} | NEW page · section: ${x.section} · ${x.mockup ? "mockup: " + (x.mockupMode === "exact" ? "COPY EXACTLY" : "FOLLOW LAYOUT") : "no mockup"}${x.doc ? " · TEXT: COPY EXACTLY" : ""}${tpl}`
          : `${x.slug} | ${x.title} | ${x.liveUrl}${tpl}`).join("\n") + "\n");
        const menu = b.filter((x) => x.isNew && x.section !== "other");
        if (menu.length) fs.writeFileSync(path.join(work, "MENU.md"), menu.map((x) => `${x.slug} | ${x.title} | ${x.section}${x.parent ? ` | ${x.parent}` : ""}`).join("\n") + "\n");
        replies.push(String(await ask(prompt("BUILD.md", work, `The pages for this call are listed in BATCH-${n + 1}.md (read it instead of BATCH.md).`), work) || ""));
      }), PARALLEL);
      step(3, "done", `${todo.filter((x) => read(outFile(work, x.slug))).length} of ${todo.length} written`);

      // Exact copy: the document's sentences the page lost or reworded go back to Claude as "put exactly this",
      // up to two rounds; what still differs is reported on the card.
      const copyNotes = [];
      for (const x of todo.filter((y) => y.doc && read(outFile(work, y.slug)))) {
        let c = docCopyCheck(x.doc, read(outFile(work, x.slug)));
        for (let round = 1; round <= 2 && c.missing.length; round++) {
          step(3, "running", `${x.slug}: ${c.missing.length} sentence(s) not word for word — fixing (round ${round} of 2)…`);
          fs.writeFileSync(path.join(work, `EXACT-${x.slug}.md`), c.missing.map((m) => `- ${m}`).join("\n") + "\n");
          // A failed repair call must not fail the build: the page is already written; what still differs is reported.
          try {
            await ask(`The working folder is ${work}\nEvery path below is relative to it.\n\n`
              + `out/${x.slug}.html must carry the client's document (the "COPY EXACTLY" section of live/${x.slug}.md) word for word. `
              + `The sentences and headings listed in EXACT-${x.slug}.md are missing from the page or reworded. For each one, find where the page `
              + `says it (or where it belongs, in the document's order) and make the text exactly the listed sentence: same words, spelling and `
              + `punctuation. Change only that text; keep the markup, styles, header and footer. Write the result back to out/${x.slug}.html.`, work);
          } catch (e) {
            step(3, "running", `${x.slug}: repair round ${round} failed (${String((e && e.message) || e).slice(0, 120)}) — keeping the page as it is`);
            break;
          }
          c = docCopyCheck(x.doc, read(outFile(work, x.slug)));
        }
        const pct = c.total ? Math.round(100 * (c.total - c.missing.length) / c.total) : 100;
        copyNotes.push(`${x.slug}: ${pct}% of the document word for word`
          + (c.missing.length ? ` (${c.missing.length} differ: ${c.missing.slice(0, 3).map((m) => `"${m.slice(0, 80)}"`).join("; ")})` : ""));
        x.copy = { total: c.total, missing: c.missing };
      }
      if (copyNotes.length) step(3, "done", `${todo.filter((x) => read(outFile(work, x.slug))).length} of ${todo.length} written · ${copyNotes.join(" · ")}`);

      // Photos the site does not have: a build writes pages with absolute photo addresses only — the work folder holds
      // no image files and the Elementor lint rejects any relative image path. A relative one is a file that exists
      // nowhere (Magnolia, 13 Nov 2026: "assets/img/supplement-wall-1536.webp", copied from an old stored home page,
      // 404 everywhere; the conversion could not place it and the page shipped as html widgets). One repair turn.
      // Template mode first: photos come from the template only (templateCheck.templatePhotos) — no repair turn.
      if (templateHtml) {
        const TPLP = require("../theme-migration/templateCheck");
        for (const x of todo.filter((y) => read(outFile(work, y.slug)))) {
          const r = TPLP.templatePhotos(read(outFile(work, x.slug)), templateHtml);
          if (!r.changes.length) continue;
          fs.writeFileSync(outFile(work, x.slug), r.html);
          step(3, "running", `${x.slug}: photos from the template — ${r.changes.join("; ")}`);
          x.templatePhotos = r.changes;
        }
      }
      {
        const bad = (html) => [...new Set(relativeImages(html))];
        for (const x of todo.filter((y) => read(outFile(work, y.slug)))) {
          const found = bad(read(outFile(work, x.slug)));
          if (!found.length) continue;
          step(3, "running", `${x.slug}: ${found.length} photo(s) the site does not have — fixing…`);
          try {
            await ask(`The working folder is ${work}
Every path below is relative to it.

out/${x.slug}.html uses image(s) that exist nowhere: ${found.join(", ")}. `
              + `Replace each with a real photo by its absolute https:// address: one listed in live/${x.slug}.md, or one another page in site/ uses with an absolute address. `
              + `Never a relative path, a made-up file or a stock image; if no real photo fits, remove that image. Change only those images. Write the result back to out/${x.slug}.html.`, work);
          } catch (e) { step(3, "running", `${x.slug}: photo repair failed (${String((e && e.message) || e).slice(0, 120)})`); }
          x.missingPhotos = bad(read(outFile(work, x.slug)));
        }
      }

      // Template: code measures each page's sections and banner photo against the template; what does not match goes
      // back to Claude once as the repair turn (the theme migration's same check, lib/theme-migration/templateCheck.js).
      if (templateHtml) {
        const TPL = require("../theme-migration/templateCheck");
        const bannerImage = TPL.bannerImageOf(templateHtml);
        const notes = [];
        for (const x of todo.filter((y) => read(outFile(work, y.slug)))) {
          let s = TPL.structureCheck(read(outFile(work, x.slug)), templateHtml, { bannerImage });
          if (!s.ok) {
            step(3, "running", `${x.slug}: ${s.score}% like the template — fixing…`);
            fs.writeFileSync(path.join(work, `TEMPLATE-FIX-${x.slug}.md`), s.report + "\n");
            try {
              await ask(`The working folder is ${work}\nEvery path below is relative to it.\n\nout/${x.slug}.html must follow template.html `
                + `(BUILD.md "Template"): its sections one for one, in its order, with its markup classes, and its banner photo. `
                + `TEMPLATE-FIX-${x.slug}.md lists what does not match yet. Fix exactly that; keep the page's words, links and photos. `
                + `Write the result back to out/${x.slug}.html.`, work);
            } catch (e) { step(3, "running", `${x.slug}: template repair failed (${String((e && e.message) || e).slice(0, 120)})`); }
            s = TPL.structureCheck(read(outFile(work, x.slug)), templateHtml, { bannerImage });
          }
          x.template = { score: s.score, banner: s.banner, ok: s.ok };
          notes.push(`${x.slug}: ${s.score}% like the template${s.banner ? "" : ", banner photo differs"}`);
        }
        step(3, "done", `${todo.filter((x) => read(outFile(work, x.slug))).length} of ${todo.length} written · ${notes.join(" · ")}`);
      }

      // Not the text rule — these pages are new. What is checked is that each is a
      // whole page: a document, of real size, carrying the site's header.
      step(4, "running", "Checking each new page…");
      // The menu: Claude wrote the site's header with the new page(s) in it (out/_header.html). It replaces the
      // header on every page only if it still has every link the old header had, plus a link to each new page.
      const headerOf = (html) => (String(html || "").match(/<header\b[\s\S]*?<\/header>/i) || [""])[0];
      const hrefs = (html) => new Set([...String(html || "").matchAll(/href\s*=\s*["']([^"'#]+)/gi)].map((m) => m[1].replace(/\/+$/, "").replace(/\.html$/, "")));
      const menuNew = todo.filter((x) => x.isNew && x.section !== "other");
      let menuNote = "";
      const changedChrome = [];
      if (menuNew.length) {
        const nh = headerOf(read(path.join(work, "out", "_header.html")));
        const home = pages.find((x) => x.slug === "home");
        const oldH = headerOf(home && home.html);
        const before = hrefs(oldH), after = hrefs(nh);
        const lost = [...before].filter((h) => !after.has(h));
        const missingNew = menuNew.filter((x) => ![...after].some((h) => h.split("/").filter(Boolean).pop() === x.slug));
        if (!nh) menuNote = "the menu was not changed (no new header was written)";
        else if (lost.length) menuNote = `the menu was not changed (the new header lost ${lost.length} link(s))`;
        else if (missingNew.length) menuNote = `the menu was not changed (no link to ${missingNew.map((x) => x.slug).join(", ")})`;
        else {
          for (const x of pages) {
            const h = headerOf(x.html);
            if (h && x.html.includes(h)) { x.html = x.html.replace(h, nh); changedChrome.push(x.slug); }
          }
          for (const x of todo) {
            const f = outFile(work, x.slug), html = read(f), h = headerOf(html);
            if (h && h !== nh) fs.writeFileSync(f, html.replace(h, nh));
          }
          menuNote = `added to the menu on ${changedChrome.length} page(s)`;
          // Where Claude put each link (after which page): the ship adds it at the same spot in the live menus.
          const order = [...String(nh).matchAll(/href\s*=\s*["']([^"'#]+)/gi)].map((m) => m[1].replace(/\/+$/, "").replace(/\.html$/, "").split("/").filter(Boolean).pop() || "");
          for (const x of menuNew) {
            const i = order.indexOf(x.slug);
            const prev = i > 0 ? order.slice(0, i).reverse().find((s) => s && s !== x.slug && !menuNew.some((y) => y.slug === s)) : "";
            if (prev) x.after = prev;
          }
        }
      }
      const verdict = {};
      for (const x of todo) {
        const html = read(outFile(work, x.slug));
        verdict[x.slug] = !html ? "Claude did not write this page"
          : !/^\s*<!doctype/i.test(html) ? "not a complete HTML document"
          : html.length < 4000 ? "too short to be a page"
          : !/<header\b/i.test(html) ? "has no site header" : "";
      }
      const ok = todo.filter((x) => !verdict[x.slug]).map((x) => x.slug);
      step(4, ok.length ? "done" : "error", `${ok.length} of ${todo.length} usable` + (menuNote ? ` · ${menuNote}` : "")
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
        pages: todo.map((x) => ({ slug: x.slug, ok: ok.includes(x.slug), reason: verdict[x.slug] || "", ...(x.copy ? { copy: x.copy } : {}), ...(x.after ? { after: x.after } : {}) }))
          // Pages whose header now carries the new menu link ship too.
          .concat(changedChrome.filter((s) => !todo.some((x) => x.slug === s)).map((slug) => ({ slug, ok: true, reason: "", menu: true }))),
        menu: menuNote,
        designJobId: theme ? theme.job_id : null,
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
  return m.replace(/(\bthinking_tokens\s*)+/g, "").trim();
}

/** Run thunks at most `n` at a time. */
async function inParallel(thunks, n) {
  let i = 0;
  const worker = async () => { while (i < thunks.length) { const t = thunks[i++]; await t(); } };
  await Promise.all(Array.from({ length: Math.min(n, thunks.length) }, worker));
}

// Every image address in a page that is not absolute (img src, each srcset entry, <source srcset>, CSS url()).
function relativeImages(html) {
  const h = String(html || "").replace(/<script\b[\s\S]*?<\/script>/gi, ""), out = [];
  for (const m of h.matchAll(/<(?:img|source)\b[^>]*>/gi)) {
    const t = m[0];
    const src = /\ssrc\s*=\s*["']([^"']+)["']/i.exec(t); if (src) out.push(src[1].trim());
    const set = /\ssrcset\s*=\s*["']([^"']+)["']/i.exec(t);
    if (set) for (const part of set[1].split(",")) { const u = part.trim().split(/\s+/)[0]; if (u) out.push(u); }
  }
  for (const m of h.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) out.push(m[1].trim());
  return out.filter((u) => u && !/^(https?:|data:|\/\/|\{\{|#|<\?php)/i.test(u));
}

module.exports = { docCopyCheck, newPagesOf,createDesignAgent, wordsOf, textDifference, wordDiff, liveAsMarkdown, plainError, anchorOf, runsOf, exactCopies, bodyOf, chromeOf, themeClasses,
  PER_CALL, RUN_CAP, BRAND_GUIDE, STEPS, BUILD_STEPS, DESCRIBED_STEPS, relativeImages };
