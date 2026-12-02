"use strict";
const { isPlaceholderHtml, emptyPageProblem } = require("../placeholder");
const { readBetaPages } = require("../history/beta-import");
// Theme migration: move every page still in a site's old design onto its new one, after a person
// asked for it (TED's Regenerate step, or coverage in the build tool). Never automatic.
//
// A site can have 100+ pages, and Claude can stop at any point (usage limit, rate limit, a failed
// call, a server restart). So the work is a durable queue in the history DB (migration 014): one row
// per page, and each page's result is saved the moment it passes the check. Whatever happens costs
// at most the batch in flight:
//
//   plan     every old-theme page becomes a row, grouped by page type (services, memberships…)
//   build    batches of up to PER_CALL pages per Claude call, BATCHES_AT_ONCE at a time, in the
//            background Claude lane (lib/llm/claude-call.js), so onboarding and revisions go first
//   check    each page on its own, the same word check as a restyle; one retry with the difference
//   ship     pages that passed go out in waves of WAVE; a failed wave is shipped again, not rebuilt
//
//   Claude limit  pages written before it are kept; the rest go back to pending, the migration
//                 pauses and resumes by itself after the reset (or a backoff)
//   failed call   pages it did not write are retried in smaller batches (6 → 3 → 1), then failed
//   restart       running pages go back to pending; a wave whose ship was cut off is shipped again
//   page edited   a page that changed on the beta site since it was built is rebuilt from the new copy
//   new design    a newer design cancels the migration: its pages would be in an outdated design
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");

const PER_CALL = 6;           // as a restyle: 6 pages per call is the measured safe size
const BATCHES_AT_ONCE = 2;    // per migration; the background lane caps all migrations together
const WAVE = 10;              // pages per ship
const MAX_ATTEMPTS = 3;       // calls that did not produce a page, before it is failed
const CALL_TIMEOUT_MS = 30 * 60 * 1000;
const TICK_MS = 20 * 1000;
const BACKOFF_MIN = [15, 30, 60, 120, 240];   // minutes, when Claude gives no reset time
const BRAND_GUIDE = "brand-guide";
// Template sections the old page has no content for (site design v5): write them from the page's own facts, leave
// them out, or leave them out and list them for the content team.
const CONTENT_MODES = ["write", "skip", "ask"];
const W = require("./website");
const liveDesign = require("./liveDesign");
const { summarizeBuilds } = require("./buildTimes");
// page_designs.source_job_id of a page found in the new design on the live beta, not shipped by a TED move.
const OUTSIDE = "outside-ted";
const LIVE_STALE_MS = 30 * 60 * 1000;
const BLOG_CHUNK = 16;        // posts per blog job: two Claude calls of 8, one job at a time
// Building what the beta is missing (migration 015), phases a person starts one at a time. Phase 1 and 2
// write new pages (the build prompt) on the same batches, waves and ships as a theme migration; the blog
// and the products run their own jobs in chunks.
const PHASES = ["pages-core", "pages-other", "blog", "products"];
const BUILD_PHASES = new Set(["pages-core", "pages-other"]);
const PHASE_LABEL = { theme: "New theme for every page", "pages-core": "Core and service pages", "pages-other": "Other pages",
  blog: "Blog posts", products: "Products" };
// Inside a page phase: core first, then services, then the rest (as the coverage page lists them).
const CATEGORY_ORDER = ["Core", "Service hubs", "Treatments", "Forms & booking", "Pre / post care", "Offers & memberships",
  "Locations", "Proof & trust", "Legal", "Other"];

const slugOfPath = (p) => String(p || "").replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop() || "home";
const titleOfSlug = (s) => (s === "home" ? "Home" : String(s).replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase()));
const pathOfSlug = (s) => (s === "home" ? "/" : `/${s}/`);
const sha1 = (s) => crypto.createHash("sha1").update(String(s || ""), "utf8").digest("hex");
const gz = (s) => zlib.gzipSync(Buffer.from(String(s || ""), "utf8"));
const gunzip = (b) => (b ? zlib.gunzipSync(b).toString("utf8") : "");

/**
 * Is this failure Claude saying "not now" (usage or rate limit), and when may we try again?
 * The CLI ends a spent subscription with "Claude AI usage limit reached|<unix seconds>" or
 * "… resets 5pm"; a rate limit says 429 / rate_limit / overloaded.
 * @returns {null|{kind: "usage"|"rate", resumeAt: Date|null, message: string}}
 */
function limitOf(text, now = new Date()) {
  const m = String(text || "");
  const usage = /usage limit|spend limit|limit reached|out of (extra )?usage|quota/i.test(m);
  const rate = /rate[_ -]?limit|\b429\b|overloaded|too many requests/i.test(m);
  if (!usage && !rate) return null;
  let resumeAt = null;
  const epoch = m.match(/limit reached\|(\d{10})/i);
  if (epoch) resumeAt = new Date(Number(epoch[1]) * 1000);
  const clock = !resumeAt && m.match(/resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (clock) {
    let h = Number(clock[1]) % 12 + (/pm/i.test(clock[3]) ? 12 : 0);
    const t = new Date(now); t.setHours(h, Number(clock[2] || 0), 0, 0);
    if (t <= now) t.setDate(t.getDate() + 1);
    resumeAt = t;
  }
  if (rate && !usage && !resumeAt) resumeAt = new Date(now.getTime() + 5 * 60 * 1000);
  return { kind: usage ? "usage" : "rate", resumeAt, message: m.replace(/\s+/g, " ").trim().slice(0, 300) };
}

/** The group a page is built with: its coverage category, else a guess from the slug. */
function pageTypeOf(slug, categories) {
  if (categories && categories[slug]) return categories[slug];
  if (/member|plan|club|subscription/i.test(slug)) return "Offers & memberships";
  if (/shop|product|store/i.test(slug)) return "Products";
  if (/location|near|city|office/i.test(slug)) return "Locations";
  if (/privacy|terms|policy|disclaimer|accessibility/i.test(slug)) return "Legal";
  if (/review|testimonial|gallery|before-after|results/i.test(slug)) return "Proof & trust";
  return "Pages";
}

/**
 * Claude refusing because the live page is another business's (infratest, 2026-10-13: its scan pointed at a
 * facial studio's site, the beta is a dental practice). Every page of that site would get the same answer.
 */
function wrongSite(reply) {
  return /\b(different|another|other) (business|company|practice)\b|belongs? to (a |an )?(different|another)|another company's content/i.test(String(reply || ""));
}

/** A newly built page is usable when it is a whole document of real size with the site's header. */
function buildCheck(html) {
  return !html ? "Claude did not write this page"
    : !/^\s*<!doctype/i.test(html) ? "not a complete HTML document"
    : html.length < 4000 ? "too short to be a page"
    : !/<header\b/i.test(html) ? "has no site header"
    // A new page built from the live page has the live page's content: never the stub or an empty body.
    : emptyPageProblem(html);
}

/** Pages of one type first, in the order they came, so a type's first batch sets its example. */
function orderPages(slugs, typeOf) {
  const groups = new Map();
  for (const s of slugs) {
    const t = typeOf(s);
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push(s);
  }
  return [...groups.entries()].flatMap(([t, list]) => list.map((slug) => ({ slug, type: t })));
}

/**
 * The next batch: the first pending page's type first, filled up to the size with the pages after it,
 * so a type of one page (a privacy policy) does not cost a call of its own. Pages that already failed
 * a call go in smaller batches (6 → 3 → 1), with others that failed as often.
 */
function nextBatch(pending) {
  if (!pending.length) return [];
  const first = pending[0];
  const size = first.attempts >= 2 ? 1 : first.attempts === 1 ? 3 : PER_CALL;
  const same = pending.filter((p) => p.attempts === first.attempts);
  return [...same.filter((p) => p.page_type === first.page_type), ...same.filter((p) => p.page_type !== first.page_type)].slice(0, size);
}

/**
 * @param {object} d
 * @param {Function} d.pool        () => pg Pool (throws on failure: the queue must not silently lose state)
 * @param {object}   d.db          lib/history/db.js
 * @param {Function} d.claude      (parts, opts) => Promise<string>
 * @param {object}   d.DA          lib/design-agent (wordsOf, textDifference, themeClasses)
 * @param {Function} d.queueShip   ({migrationId, wave, version, slugs, clientKey, repo, liveUrl, businessName}) => ship job
 * @param {Function} d.shipState   (shipJobId) => Promise<{status, error}|null>
 * @param {Function} d.readJobRun  (draftId) => Promise<job|null>
 * @param {Function} [d.fetchText]      (url) => Promise<string>: a live page, for the page phases
 * @param {Function} [d.startBlogJob]   (payload) => job: Migrate blog for some posts (pushes them)
 * @param {Function} [d.startProductJob] (payload) => job: Migrate products (dry run, or push of a dry run)
 * @param {Function} [d.jobState]       (draftId) => Promise<{status, error, blog, products}|null>
 * @param {Function} [d.betaPageList]   (betaUrl) => Promise<{pages: [{path, title}], ok}>: the beta site's published
 *                                      WordPress pages (lib/coverage/scan.js betaPageList), so status() sees every page
 *                                      and not only the ones the build tool has a stored copy of
 */
const DP = require("./designPages");
const REF = require("./references");
const TPL = require("./templateCheck");

/** Template mode's check (templateCheck.js): "" when the page has its words and the base's sections, else what to fix. */
// What REQUEST.md tells Claude about a template section the page has no content for (site design v5). Never
// placeholder text and never the template page's own words about its own subject: a program checks both.
const CONTENT_RULE = {
  write: "Fill it ONLY from FACTS.md (the client's onboarding answers, KOC notes, the team's instructions and this page's context) "
    + "and this page's own words, written about THIS page's subject. If those facts do not cover the section, leave the section out. "
    + "Never placeholder text, never the template page's own words about its own subject (a Botox template's Botox copy must not appear on the Xeomin page).",
  skip: "Leave the section out. The page keeps only the template sections it has content for, in the template's order and style.",
  ask: "Leave the section out of the page. It is listed for the content team to write later. Never placeholder text.",
};

/**
 * The run's reference plus, for each page of the batch with no reference of its own, its kind's template as its
 * LAYOUT (a beta page by path, or the template's URL). A run-wide layout the team gave wins over the templates.
 */
function withTemplates(reference, templates, slugs, typeOf) {
  if (!templates || !templates.length) return reference;
  const ref = reference ? JSON.parse(JSON.stringify(reference)) : {};
  const runLayout = (ref.urls || []).some((u) => (typeof u === "string" ? null : u.role) === "layout");
  if (runLayout) return reference;
  ref.references = ref.references || {};
  let added = 0;
  for (const s of slugs) {
    if (ref.references[s] && (ref.references[s].urls || []).length) continue;
    const kind = W.kindOf({ slug: s, type: typeOf(s) });
    const t = templates.find((x) => x.kind === kind);
    if (!t || (t.ref_slug && W.slugOf(t.ref_slug) === s)) continue;
    const url = t.ref_slug ? (W.slugOf(t.ref_slug) === "home" ? "/" : `/${W.slugOf(t.ref_slug)}/`) : t.ref_url;
    ref.references[s] = { ...(ref.references[s] || {}), urls: [{ url, role: "layout" }] };
    added++;
  }
  return added ? ref : reference;
}

/** Headings of the base's sections the built page does not have (content mode "ask"). */
// Every content mode may leave a template section out ("write" when FACTS.md does not cover it), so the section
// check must allow it in every mode; a left-out section is listed for the content team in "write" and "ask".
// Before: "write" checked one for one, so a page that followed its own rule failed, retried once, kept its old design.
const droppedAllowed = (mode) => CONTENT_MODES.includes(mode);
const listsMissing = (mode) => mode === "write" || mode === "ask";

function needsCopy(base, out) {
  const A = TPL.sectionsOf(base), B = TPL.sectionsOf(out);
  const has = new Set(B.flatMap((b) => b.cls));
  return A.filter((a) => a.cls.length && !a.cls.some((c) => has.has(c))).map((a) => a.heading || a.cls.join(" ")).filter(Boolean);
}

function templateProblems(own, out, base, opts = {}) {
  const w = TPL.wordsCheck(own, out, base, { facts: opts.facts || "", baseName: opts.baseName || "" });
  const s = TPL.structureCheck(out, base, { bannerImage: TPL.bannerImageOf(base), allowDropped: !!opts.allowDropped });
  if (w.ok && s.ok) return "";
  return `the page does not follow its template yet (sections ${s.score}% like the base):\n${[s.report, w.report].filter(Boolean).join("\n")}`;
}

/** Per page: layout + brand sources (references.js), the example pages they use, and the files to write. */
function planOf({ rows, designSlugs, built, typeOf, reference, betaUrl, slugs, skip = new Set() }) {
  const defaults = [
    ...built.map((b) => ({ slug: b.slug, type: b.page_type, file: `${b.slug}.html`, from: "migration" })),
    ...designSlugs.filter((s) => !built.some((b) => b.slug === s)).map((s) => ({ slug: s, type: typeOf(s), file: `${s}.html`, from: "design" })),
  ];
  const refs = REF.refsOf(reference, betaUrl, slugs, typeOf).filter((r) => !skip.has(r.file));
  const pages = rows.map((r) => ({ slug: r.slug, pageType: r.page_type, ...REF.planPage({ slug: r.slug, pageType: r.page_type }, { refs, defaults }) }));
  const used = new Set(pages.flatMap((p) => [p.layout && p.layout.file, ...p.brand.map((b) => b.file)]).filter(Boolean));
  return { defaults, refs, pages, used };
}

function createThemeMigration(d) {
  const sql = async (text, params) => d.pool().query(text, params);
  const liveSyncAt = new Map();   // clientKey → { at, running, pages: { slug: { design, why } } }
  const inFlight = new Map();     // migration id → Set of batch promises
  const shipFailures = new Map(); // migration id → consecutive failed waves
  let timer = null;
  let ticking = false;

  // ------------------------------------------------------------ status ---

  /** The site's current design for the whole site (not a tweak in words), or null. */
  async function currentTheme(clientKey) {
    const r = await sql(`SELECT job_id, brief, created_at FROM client_designs
      WHERE client_key = $1 AND COALESCE(kind, 'theme') = 'theme' ORDER BY created_at DESC LIMIT 1`, [clientKey]);
    return r.rows[0] || null;
  }

  /**
   * Pages a restyle shipped before page_designs existed: the design's own restyle, if its ship
   * finished, tells which pages it shipped. Runs once per design (it writes rows, so the next read
   * finds them).
   */
  async function backfill(clientKey, design) {
    const have = await sql("SELECT 1 FROM page_designs WHERE client_key = $1 AND design_job_id = $2 LIMIT 1", [clientKey, design.job_id]);
    if (have.rows.length) return;
    const job = await d.readJobRun(design.job_id).catch(() => null);
    if (!job || !job.restyle || !job.shipJobId) return;
    const ship = await d.shipState(job.shipJobId).catch(() => null);
    if (!ship || ship.status !== "done") return;
    const slugs = (job.restyle.pages || []).filter((p) => p.ok && !p.unchanged && !p.brandGuide).map((p) => p.slug);
    await recordShipped(clientKey, slugs, design.job_id, job.shipJobId);
  }

  /** What is still to build per phase (view ted_site_phases_v, migration 015), in phase order. */
  async function phases(clientKey) {
    const r = await sql("SELECT phase, remaining, scanned_at FROM ted_site_phases_v WHERE client_key = $1", [clientKey]);
    const by = Object.fromEntries(r.rows.map((x) => [x.phase, x]));
    return PHASES.map((ph) => ({ phase: ph, label: PHASE_LABEL[ph], remaining: by[ph] ? by[ph].remaining : 0,
      scannedAt: by[ph] ? by[ph].scanned_at : null }));
  }

  /** The beta site's address: the design's restyle, else the latest scan, else the client key (a hostname). */
  async function betaUrlOf(clientKey, design) {
    const job = design ? await d.readJobRun(design.job_id).catch(() => null) : null;
    if (job && job.liveUrl) return job.liveUrl;
    const scan = await d.db.latestScan(clientKey).catch(() => null);
    if (scan && scan.beta_url) return scan.beta_url;
    return /^https?:\/\//i.test(clientKey) ? clientKey : "https://" + clientKey;
  }

  /**
   * Every page of the site: the beta site's published pages (WordPress) together with the pages the build
   * tool has a stored copy of. The stored copies alone miss pages built outside the tool (magnoliafammed:
   * 19 beta pages, 10 stored), and those would never be migrated.
   */
  async function sitePages(clientKey, design) {
    const stored = (await d.db.latestSlugs(clientKey)).filter((s) => s !== BRAND_GUIDE);
    let beta = [], betaError = null, betaUrl = null;
    if (d.betaPageList) {
      try {
        betaUrl = await betaUrlOf(clientKey, design);
        const r = await d.betaPageList(betaUrl);
        if (r && r.ok) beta = r.pages || [];
        else betaError = "the beta site did not list its pages (" + betaUrl + " /wp-json/wp/v2/pages)";
      } catch (e) { betaError = "could not read the beta site's pages: " + e.message; }
    } else betaError = "reading the beta site is not set up";
    const bySlug = new Map();
    for (const p of beta) {
      const slug = slugOfPath(p.path);
      if (slug === BRAND_GUIDE || bySlug.has(slug)) continue;
      bySlug.set(slug, { slug, title: p.title || titleOfSlug(slug), path: p.path || pathOfSlug(slug), ...(p.modified ? { modified: p.modified } : {}) });
    }
    const betaSlugs = new Set(bySlug.keys());
    for (const slug of stored) if (!bySlug.has(slug)) bySlug.set(slug, { slug, title: titleOfSlug(slug), path: pathOfSlug(slug) });
    const storedSet = new Set(stored);
    const pages = [...bySlug.values()].map((p) => ({ ...p, source: storedSet.has(p.slug) ? "tool" : "beta" }));
    return { pages, betaUrl, betaError, betaCount: betaError ? null : betaSlugs.size, historyCount: stored.length,
      mismatch: !betaError && [...betaSlugs].some((s) => !storedSet.has(s)) };
  }

  /** Every beta page and whether it is in the current design, what is still to build, and the latest migration. */
  async function status(clientKey) {
    const design = await currentTheme(clientKey);
    if (design) await backfill(clientKey, design);
    const site = await sitePages(clientKey, design);
    // Pages built outside TED/the build tool: read the live beta (liveDesign.js) and save the result (syncLive).
    // First sight of a client runs it now; after that a stale result refreshes in the background.
    if (design && site.betaUrl) {
      const last = liveSyncAt.get(clientKey);
      if (!last) await syncLive(clientKey, { design, site }).catch((e) => d.log && d.log(`live design check ${clientKey}: ${e.message}`));
      else if (Date.now() - last.at > LIVE_STALE_MS && !last.running) syncLive(clientKey, { design, site }).catch(() => {});
    }
    const rows = design
      ? (await sql("SELECT slug, source_job_id FROM page_designs WHERE client_key = $1 AND design_job_id = $2", [clientKey, design.job_id])).rows
      : [];
    const done = new Set(rows.map((x) => x.slug));
    const outside = new Set(rows.filter((x) => x.source_job_id === OUTSIDE).map((x) => x.slug));
    const live = (liveSyncAt.get(clientKey) || {}).pages || {};
    // Each page's type (the review dialog's same-type rule; references.js).
    const typeOf = await typeLookup({ client_key: clientKey }).catch(() => (s) => pageTypeOf(s));
    // Empty placeholder stubs ("We're preparing this page"): not a page in either design. Restyling one only
    // re-skins an empty page (Magnolia, 12 Nov 2026); it is built from the live page in a Pages phase instead.
    const empty = new Set(d.db.placeholderSlugs ? await d.db.placeholderSlugs(clientKey).catch(() => []) : []);
    // And the beta pages the latest scan found empty (our stub, or Claude: no content of its own).
    const scan = await d.db.latestScan(clientKey).catch(() => null);
    for (const r of ((scan && scan.result && scan.result.rows) || [])) {
      if (r.placeholder && r.placeholderPath) empty.add(slugOfPath(r.placeholderPath));
    }
    // A page the beta answers 404 for is "missing" (only a stored copy is left), not an old-design page to move.
    const missing = (s) => !done.has(s) && live[s] && live[s].design === "missing";
    // A placeholder the live read found (not one the build tool made): shown as "empty", not hidden like our own stubs.
    const placeholder = (s) => !done.has(s) && live[s] && live[s].design === "empty";
    const pages = site.pages.map((p) => ({ ...p, type: typeOf(p.slug),
      design: empty.has(p.slug) || placeholder(p.slug) ? "empty" : done.has(p.slug) ? "new" : missing(p.slug) ? "missing" : "old",
      ...(empty.has(p.slug) ? { empty: true } : {}),
      ...(outside.has(p.slug) ? { outside: true } : {}),
      ...(live[p.slug] && !done.has(p.slug) ? { liveWhy: live[p.slug].why } : {}) }));
    // When each page was built and how long it took (TED's Website tab). Never blocks the page list.
    const bt = await buildTimes(clientKey).catch(() => null);
    if (bt) for (const p of pages) if (p.design === "new" && bt.pages[p.slug]) p.build = bt.pages[p.slug];
    return {
      clientKey, design: design ? { jobId: design.job_id, at: design.created_at } : null,
      ...(bt ? { buildSummary: bt.summary } : {}),
      inTheme: design ? pages.filter((p) => p.design === "new").map((p) => p.slug) : [],
      oldTheme: design ? pages.filter((p) => p.design === "old").map((p) => p.slug) : [],
      emptyPages: pages.filter((p) => p.empty).map((p) => p.slug),
      pages, betaCount: site.betaCount, historyCount: site.historyCount, mismatch: site.mismatch,
      ...(site.betaError ? { betaError: site.betaError } : {}), betaUrl: site.betaUrl,
      phases: await phases(clientKey), migration: await latestMigration(clientKey),
    };
  }

  /**
   * Pages only on the beta site have no stored copy for the restyle to read: read each page as the beta
   * renders it and store it as a version of its own, so the migration rebuilds it like any stored page
   * (and the word check compares against what the beta page says).
   */
  async function importBetaPages(clientKey, betaUrl, list) {
    if (!list.length) return { slugs: [], stubs: [] };
    if (!d.fetchText) throw new Error("reading pages from the beta site is not set up");
    // Shared with TED's "Sync pages" import (lib/history/beta-import.js). An empty placeholder stub is not
    // imported: restyling it keeps it empty. The caller leaves it out. A migration needs every page, so any
    // unreadable page stops it (the sync import instead leaves that page out and names it).
    const { got, bad, stubs } = await readBetaPages(list, betaUrl, d.fetchText);
    if (bad.length) throw new Error("could not read these pages from the beta site: " + bad.join(", "));
    if (!got.length) return { slugs: [], stubs };
    const clientId = await d.db.clientIdOf(clientKey);
    const gen = await d.db.startGeneration({ clientId, engine: "beta-import", jobDraftId: `beta-import-${Date.now()}` });
    if (!gen) throw new Error("the history database did not answer, so the beta pages could not be stored");
    for (const x of got) await d.db.savePage(gen.id, x.slug, x.html);
    await d.db.finishGeneration(gen.id, { status: "done", brand: { engine: "beta-import" } });
    return { slugs: got.map((x) => x.slug), stubs };
  }

  async function latestMigration(clientKey) {
    const r = await sql("SELECT * FROM theme_migrations WHERE client_key = $1 ORDER BY created_at DESC LIMIT 1", [clientKey]);
    return r.rows[0] ? describe(r.rows[0]) : null;
  }

  async function describe(m) {
    const r = await sql(`SELECT slug, page_type, status, reason, attempts, wave, ship_job_id, title, live_url, job_id, updated_at, plan
      FROM theme_migration_pages WHERE migration_id = $1 ORDER BY position`, [m.id]);
    const counts = {};
    for (const p of r.rows) counts[p.status] = (counts[p.status] || 0) + 1;
    const waves = r.rows.filter((p) => p.wave != null).map((p) => p.wave);
    return {
      id: Number(m.id), phase: m.phase || "theme", phaseLabel: PHASE_LABEL[m.phase || "theme"],
      clientKey: m.client_key, tedClientId: m.ted_client_id, designJobId: m.design_job_id,
      status: m.status, pauseReason: m.pause_reason, pauseMessage: m.pause_message, resumeAt: m.resume_at,
      startedBy: m.started_by, source: m.source, createdAt: m.created_at, finishedAt: m.finished_at,
      heartbeatAt: m.heartbeat_at || null, contentMode: m.content_mode || "write", pilotSlug: m.pilot_slug || null, pilotOk: !!m.pilot_ok,
      // The base page(s) it followed: the scan's build dialog offers the same one as the client's service template.
      reference: m.reference ? { urls: ((m.reference.urls) || []).map((u) => (typeof u === "string" ? { url: u } : u)) } : null,
      total: r.rows.length, counts, wavesShipped: new Set(r.rows.filter((p) => p.status === "shipped").map((p) => p.wave)).size,
      waves: waves.length ? Math.max(...waves) : 0,
      pages: r.rows.map((p) => ({ slug: p.slug, type: p.page_type, status: p.status, reason: p.reason || "", attempts: p.attempts, wave: p.wave,
        shipJobId: p.ship_job_id, title: p.title || null, liveUrl: p.live_url || null, jobId: p.job_id || null, plan: p.plan || null,
        // When the page last moved (every status change sets it): the scan page's per-page activity.
        updatedAt: p.updated_at || null })),
    };
  }

  async function get(id) {
    const r = await sql("SELECT * FROM theme_migrations WHERE id = $1", [id]);
    return r.rows[0] ? describe(r.rows[0]) : null;
  }

  /**
   * Sync pages: read every beta page live and record which ones are in the new design though no TED move shipped
   * them (source_job_id OUTSIDE, "edited outside TED"). A page that left the new design loses that record; a page
   * a move shipped keeps its own record whatever the live read says. Returns what changed.
   */
  async function syncLive(clientKey, { design, site } = {}) {
    design = design || await currentTheme(clientKey);
    if (!design) return { ok: false, error: "no new design yet" };
    site = site || await sitePages(clientKey, design);
    if (!site.betaUrl) return { ok: false, error: "no beta site address" };
    const prev = liveSyncAt.get(clientKey) || {};
    liveSyncAt.set(clientKey, { ...prev, at: prev.at || 0, running: true });
    try {
      const rows = (await sql("SELECT slug, source_job_id FROM page_designs WHERE client_key = $1 AND design_job_id = $2", [clientKey, design.job_id])).rows;
      const shipped = new Set(rows.filter((r) => r.source_job_id !== OUTSIDE).map((r) => r.slug));
      const had = new Set(rows.filter((r) => r.source_job_id === OUTSIDE).map((r) => r.slug));
      const r = await liveDesign.detect(site.betaUrl, site.pages.filter((p) => !shipped.has(p.slug)), d.fetchPage ? { fetchPage: d.fetchPage } : {});
      if (!r.ref) throw new Error("could not read the beta home page's header and footer");
      const added = [], removed = [];
      for (const [slug, v] of Object.entries(r.pages)) {
        if (v.design === "new" && !had.has(slug)) {
          const page = site.pages.find((p) => p.slug === slug);
          await sql(`INSERT INTO page_designs (client_key, slug, design_job_id, source_job_id, shipped_at, outside_built_at) VALUES ($1,$2,$3,$4,now(),$5)
            ON CONFLICT (client_key, slug) DO NOTHING`, [clientKey, slug, design.job_id, OUTSIDE, (page && page.modified) || null]);
          added.push(slug);
        } else if (v.design === "new" && had.has(slug)) {
          // Recorded before outside_built_at existed: fill in when WordPress says it was changed.
          const page = site.pages.find((p) => p.slug === slug);
          if (page && page.modified) await sql(`UPDATE page_designs SET outside_built_at = $3 WHERE client_key = $1 AND slug = $2 AND source_job_id = '${OUTSIDE}' AND outside_built_at IS NULL`, [clientKey, slug, page.modified]);
        } else if (v.design !== "new" && had.has(slug)) {
          await sql("DELETE FROM page_designs WHERE client_key = $1 AND slug = $2 AND source_job_id = $3", [clientKey, slug, OUTSIDE]);
          removed.push(slug);
        }
      }
      liveSyncAt.set(clientKey, { at: Date.now(), running: false, pages: r.pages });
      return { ok: true, checked: Object.keys(r.pages).length, added, removed, at: new Date().toISOString() };
    } catch (e) {
      liveSyncAt.set(clientKey, { ...prev, at: Date.now(), running: false });
      throw e;
    }
  }

  /** One page_builds row per shipped page: the run's start (meta, else its job record), now, PR, who, run size. */
  async function recordBuilds(clientKey, slugs, sourceJobId, meta = {}) {
    if (!slugs.length || !sourceJobId) return;
    let m = meta;
    if (!m.startedAt && d.readJobRun) {
      const j = await d.readJobRun(sourceJobId).catch(() => null);
      if (j) m = { startedAt: j.startedAt || j.createdAt, prUrl: j.prUrl, by: j.startedBy || j.requestedBy, kind: j.type, ...meta };
    }
    for (const slug of slugs) {
      const own = meta.pageSecs && Number.isFinite(meta.pageSecs[slug]) ? meta.pageSecs[slug] : null;
      await sql(`INSERT INTO page_builds (client_key, slug, source_job_id, kind, started_at, pr_url, started_by, run_pages, page_secs) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [clientKey, slug, sourceJobId, m.kind || "", m.startedAt || null, m.prUrl || "", m.by || "", m.runPages || slugs.length, own]);
    }
  }

  /**
   * Build times for TED's Website tab: per page the latest build and its history, and the site total, where a run
   * that shipped many pages counts once. Pages built outside TED have dates but no time.
   */
  async function buildTimes(clientKey) {
    const b = (await sql(`SELECT slug, source_job_id, kind, started_at, finished_at, pr_url, started_by, run_pages, page_secs
      FROM page_builds WHERE client_key = $1 ORDER BY finished_at DESC`, [clientKey])).rows;
    const o = (await sql(`SELECT slug, shipped_at, outside_built_at FROM page_designs WHERE client_key = $1 AND source_job_id = $2`, [clientKey, OUTSIDE])).rows;
    return summarizeBuilds(b, o);
  }

  /** A ship of restyled or migrated pages finished: those pages are now on the beta in that design. */
  async function recordShipped(clientKey, slugs, designJobId, sourceJobId, meta = {}) {
    for (const slug of slugs) {
      await sql(`INSERT INTO page_designs (client_key, slug, design_job_id, source_job_id, shipped_at) VALUES ($1,$2,$3,$4,now())
        ON CONFLICT (client_key, slug) DO UPDATE SET design_job_id = EXCLUDED.design_job_id, source_job_id = EXCLUDED.source_job_id, shipped_at = now(), outside_built_at = NULL`,
      [clientKey, slug, designJobId, sourceJobId]);
    }
    // Build time per page (TED's Website tab). Never blocks the ship record above.
    await recordBuilds(clientKey, slugs, sourceJobId, meta).catch((e) => d.log && d.log(`page builds ${clientKey}: ${e.message}`));
    if (designJobId && slugs.length) await autoTemplates(clientKey, slugs, designJobId);
  }

  // ------------------------------------------------------------ commands ---

  /**
   * Start migrating every old-theme page (phase "theme"), or one phase of what the beta is missing. One
   * migration per site at a time: a second start returns the running one, whatever its phase.
   */
  async function start({ clientKey, tedClientId = null, by = "", source = "build-tool", phase = "theme", business = "", slugs = null, reference = null,
    contentMode = "write", pilot = false }) {
    // Validated before anything else: a bad reference is a 400, nothing is started.
    const ref = REF.normalizeReference(reference);
    if (!CONTENT_MODES.includes(contentMode)) throw Object.assign(new Error(`contentMode must be one of ${CONTENT_MODES.join(", ")}`), { status: 400 });
    const running = await sql("SELECT * FROM theme_migrations WHERE client_key = $1 AND status IN ('running','paused','awaiting_ok')", [clientKey]);
    if (running.rows[0]) return { migration: await describe(running.rows[0]), existing: true };
    if (phase && phase !== "theme") return startPhase({ clientKey, tedClientId, by, source, phase, business, slugs });
    const st = await status(clientKey);
    if (!st.design) throw new Error("this site has no new design yet — Regenerate it first");
    if (!st.inTheme.length) throw new Error("no page is on the beta site in the new design yet — ship the Regenerate first");
    // slugs: the pages a person ticked (old ones, or new-design ones to redo); none = every old page, as before.
    const picked = Array.isArray(slugs) ? [...new Set(slugs.map(String).filter(Boolean))] : [];
    if (picked.length) {
      const unknown = picked.filter((sl) => !st.pages.some((p) => p.slug === sl));
      if (unknown.length) throw Object.assign(new Error(`not pages of this site: ${unknown.join(", ")}`), { status: 400 });
      const stubs = picked.filter((sl) => st.emptyPages.includes(sl));
      if (stubs.length) throw Object.assign(new Error(`${stubs.join(", ")} ${stubs.length === 1 ? "is an empty page" : "are empty pages"} on the beta site (only a "We're preparing this page" placeholder) — restyling would keep it empty. Build ${stubs.length === 1 ? "it" : "them"} from the live site in the Pages step instead.`), { status: 400 });
    } else if (!st.oldTheme.length) throw new Error("every page is already in the new design");
    let want = picked.length ? picked : st.oldTheme;
    const job = await d.readJobRun(st.design.jobId).catch(() => null);
    const repo = job && job.repo, betaUrl = job && job.liveUrl;
    if (!repo) throw new Error(`the design's restyle ${st.design.jobId} has no beta site repo to ship to`);
    const fromBeta = st.pages.filter((p) => p.source === "beta" && want.includes(p.slug));
    const imported = await importBetaPages(clientKey, betaUrl || st.betaUrl, fromBeta);
    if (imported.stubs.length) {
      if (picked.length) throw Object.assign(new Error(`${imported.stubs.join(", ")} ${imported.stubs.length === 1 ? "is an empty page" : "are empty pages"} on the beta site (only a "We're preparing this page" placeholder) — restyling would keep it empty. Build ${imported.stubs.length === 1 ? "it" : "them"} from the live site in the Pages step instead.`), { status: 400 });
      want = want.filter((sl) => !imported.stubs.includes(sl));
      if (!want.length) throw new Error("every old-design page is an empty placeholder — build them from the live site in the Pages step");
    }
    const categories = await categoriesOf(clientKey);
    const ordered = orderPages(want, (s) => pageTypeOf(s, categories));
    const c = await d.pool().connect();
    try {
      await c.query("BEGIN");
      // Pilot: with more than one page, the first one is built and shipped alone, then the run waits for a person's OK.
      const pilotSlug = pilot && ordered.length > 1 ? ordered[0].slug : null;
      const m = (await c.query(`INSERT INTO theme_migrations (client_key, ted_client_id, design_job_id, business_name, repo, beta_url, started_by, source, reference,
        content_mode, pilot_slug, heartbeat_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now()) RETURNING *`,
      [clientKey, tedClientId, st.design.jobId, (job && job.businessName) || clientKey, repo, betaUrl || null, by || null, source, ref ? JSON.stringify(ref) : null,
        contentMode, pilotSlug])).rows[0];
      let i = 0;
      for (const p of ordered) {
        await c.query("INSERT INTO theme_migration_pages (migration_id, slug, page_type, position) VALUES ($1,$2,$3,$4)", [m.id, p.slug, p.type, i++]);
      }
      await c.query("COMMIT");
      kick();
      return { migration: await describe(m), existing: false };
    } catch (e) {
      await c.query("ROLLBACK").catch(() => {});
      // Two clicks at once: the unique index let one through; show that one.
      if (/theme_migrations_active_uniq/.test(String(e.message))) {
        const r = await sql("SELECT * FROM theme_migrations WHERE client_key = $1 AND status IN ('running','paused','awaiting_ok')", [clientKey]);
        if (r.rows[0]) return { migration: await describe(r.rows[0]), existing: true };
      }
      throw e;
    } finally { c.release(); }
  }

  /** The items of one phase still to do: the latest scan's rows of it, minus what is on the beta since. */
  async function phaseItems(clientKey, phase) {
    const rows = (await sql(`SELECT path, title, slug, category, live_origin FROM site_scan_items_v
      WHERE client_key = $1 AND phase = $2`, [clientKey, phase])).rows;
    const shipped = new Set((await sql(`SELECT mp.slug FROM theme_migration_pages mp JOIN theme_migrations m ON m.id = mp.migration_id
      WHERE m.client_key = $1 AND m.phase = $2 AND mp.status = 'shipped'`, [clientKey, phase])).rows.map((x) => x.slug));
    // A slug stored only as an empty placeholder stub is still to build (from the live page).
    const stored = BUILD_PHASES.has(phase) ? new Set(await d.db.latestSlugs(clientKey, { built: true })) : new Set();
    const seen = new Set();
    return rows.filter((r) => !shipped.has(r.slug) && !stored.has(r.slug) && !seen.has(r.slug) && seen.add(r.slug));
  }

  /**
   * `slugs`: build only these of the phase's pages (a person picked them in TED); null/empty = every page
   * of the phase, as before. A picked slug that is not a page of the phase any more is an error, not a guess.
   */
  async function startPhase({ clientKey, tedClientId, by, source, phase, business, slugs = null }) {
    if (!PHASES.includes(phase)) throw new Error(`unknown phase ${phase}`);
    const scan = await d.db.latestScan(clientKey).catch(() => null);
    if (!scan || scan.status !== "done") throw new Error("this site has no finished page scan — scan it first");
    if (!scan.repo) throw new Error("the page scan has no beta site repo to ship to");
    let items = await phaseItems(clientKey, phase);
    if (!items.length) throw new Error(`nothing left to build in "${PHASE_LABEL[phase]}"`);
    const picked = Array.isArray(slugs) ? [...new Set(slugs.map(String).filter(Boolean))] : [];
    if (picked.length) {
      const unknown = picked.filter((sl) => !items.some((x) => x.slug === sl));
      if (unknown.length) throw new Error(`not pages left to build in "${PHASE_LABEL[phase]}": ${unknown.join(", ")}`);
      items = items.filter((x) => picked.includes(x.slug));
    }
    if (BUILD_PHASES.has(phase) && !(await d.db.latestSlugs(clientKey)).includes("home")) throw new Error("the beta site has no stored home page to take the design from");
    if (BUILD_PHASES.has(phase)) {
      const rank = (c) => { const i = CATEGORY_ORDER.indexOf(c); return i < 0 ? CATEGORY_ORDER.length : i; };
      items = items.map((x, i) => ({ ...x, i })).sort((a, b) => rank(a.category) - rank(b.category) || a.i - b.i);
    }
    const design = await currentTheme(clientKey);
    const c = await d.pool().connect();
    try {
      await c.query("BEGIN");
      const m = (await c.query(`INSERT INTO theme_migrations (client_key, ted_client_id, design_job_id, business_name, repo, beta_url, started_by, source, phase)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [clientKey, tedClientId, design ? design.job_id : "", business || clientKey, scan.repo, scan.beta_url || null, by || null, source, phase])).rows[0];
      let i = 0;
      for (const x of items) {
        await c.query(`INSERT INTO theme_migration_pages (migration_id, slug, page_type, position, title, live_url) VALUES ($1,$2,$3,$4,$5,$6)`,
          [m.id, x.slug, x.category || "Other", i++, x.title || x.slug, String(x.live_origin || "").replace(/\/+$/, "") + x.path]);
      }
      await c.query("COMMIT");
      kick();
      return { migration: await describe(m), existing: false };
    } catch (e) {
      await c.query("ROLLBACK").catch(() => {});
      if (/theme_migrations_active_uniq/.test(String(e.message))) {
        const r = await sql("SELECT * FROM theme_migrations WHERE client_key = $1 AND status IN ('running','paused','awaiting_ok')", [clientKey]);
        if (r.rows[0]) return { migration: await describe(r.rows[0]), existing: true };
      }
      throw e;
    } finally { c.release(); }
  }

  async function setStatus(id, status, extra = {}) {
    await sql(`UPDATE theme_migrations SET status = $2, pause_reason = $3, pause_message = $4, resume_at = $5,
      finished_at = CASE WHEN $2 IN ('done','cancelled') THEN now() ELSE NULL END, updated_at = now() WHERE id = $1`,
    [id, status, extra.reason || null, extra.message || null, extra.resumeAt || null]);
  }

  async function pause(id) {
    const m = await get(id);
    if (!m || m.status !== "running") throw new Error(`migration ${id} is ${m ? m.status : "not found"}, not running`);
    await setStatus(id, "paused", { reason: "by_user", message: "Paused by a person" });
    return get(id);
  }

  async function resume(id) {
    const m = await get(id);
    if (!m || m.status !== "paused") throw new Error(`migration ${id} is ${m ? m.status : "not found"}, not paused`);
    await sql("UPDATE theme_migrations SET backoff_min = 0 WHERE id = $1", [id]);
    await setStatus(id, "running");
    shipFailures.delete(id);
    kick();
    return get(id);
  }

  async function cancel(id, why = "Cancelled by a person") {
    const m = await get(id);
    if (!m || !["running", "paused", "awaiting_ok"].includes(m.status)) throw new Error(`migration ${id} is ${m ? m.status : "not found"}, not running`);
    await setStatus(id, "cancelled", { reason: "cancelled", message: why });
    return get(id);
  }

  /** The pilot page looked right on the beta site: the rest of the migration goes ahead the same way. */
  async function approvePilot(id, by = "") {
    const m = await get(id);
    if (!m || m.status !== "awaiting_ok") throw new Error(`migration ${id} is ${m ? m.status : "not found"}, not waiting for an OK`);
    await sql("UPDATE theme_migrations SET pilot_ok = true, status = 'running', heartbeat_at = now(), updated_at = now() WHERE id = $1", [id]);
    console.log(`theme-migration ${id}: pilot ${m.pilotSlug} approved${by ? " by " + by : ""}`);
    kick();
    return get(id);
  }

  // ------------------------------------------------------------ site design v5 ---

  /** Every approved design of the site, newest first: the first is the new design, the rest are old. */
  async function designsOf(clientKey) {
    return (await sql(`SELECT job_id, created_at, brief FROM client_designs WHERE client_key = $1 AND COALESCE(kind, 'theme') = 'theme'
      ORDER BY created_at DESC`, [clientKey])).rows.map((r, i) => ({ job_id: r.job_id, created_at: r.created_at, name: i === 0 ? "New design" : "Old design" }));
  }

  async function templatesOf(clientKey, designJobId) {
    if (!designJobId) return [];
    return (await sql("SELECT * FROM design_templates WHERE client_key = $1 AND design_job_id = $2 ORDER BY kind", [clientKey, designJobId])).rows;
  }

  /**
   * The client's facts a template section may be written from: the onboarding answers and the KOC notes the build
   * stored on its job (the design's restyle points at the build it restyled), as plain text.
   */
  async function factsOf(m) {
    // The site's latest beta build (job_runs, type build) holds the onboarding answers and the KOC notes.
    const r = await sql(`SELECT draft_id FROM job_runs WHERE type = 'build' AND (client_key = $1 OR ($2::bigint IS NOT NULL AND ted_client_id = $2))
      ORDER BY created_at DESC LIMIT 3`, [m.client_key, m.ted_client_id || null]).catch(() => ({ rows: [] }));
    for (const row of r.rows) {
      const job = await d.readJobRun(row.draft_id).catch(() => null);
      if (!job) continue;
      const P = job.payload || {};
      const A = job.answers || P.answers || null;
      const out = [];
      if (A && typeof A === "object") out.push("## Onboarding answers\n\n" + Object.entries(A)
        .filter(([, v]) => v != null && typeof v !== "object" && String(v).trim()).map(([k, v]) => `- ${k.replace(/_/g, " ")}: ${String(v).slice(0, 600)}`).join("\n"));
      if (P.kocNotes) out.push("## KOC call notes\n\n" + String(P.kocNotes).slice(0, 8000));
      if (out.length) return out.join("\n\n");
    }
    return "";
  }

  async function contextsOf(clientKey) {
    return (await sql("SELECT slug, context FROM page_content_context WHERE client_key = $1", [clientKey])).rows;
  }

  /** The Website › Design payload (SITE-DESIGN-CONTRACT.md GET /api/theme/website): the one inventory. */
  async function website(clientKey) {
    const st = await status(clientKey);
    const designs = await designsOf(clientKey);
    let templates = await templatesOf(clientKey, st.design && st.design.jobId);
    // Pages the design shipped before templates existed (Aivi: Home, Contact, Botox on 24 Nov): each kind's first one
    // becomes its template, once, like a ship does from now on (autoTemplates).
    if (st.design) {
      const typeOfSlug = (s) => (st.pages.find((p) => p.slug === s) || {}).type || "";
      const shipped = await designSlugsOf({ client_key: clientKey, design_job_id: st.design.jobId, id: 0 });
      const missing = shipped.filter((s) => !templates.some((t) => t.kind === W.kindOf({ slug: s, type: typeOfSlug(s) })));
      if (missing.length) { await autoTemplates(clientKey, missing, st.design.jobId); templates = await templatesOf(clientKey, st.design.jobId); }
    }
    return W.buildWebsite({ status: st, templates, contexts: await contextsOf(clientKey), designs });
  }

  /**
   * Set (or clear) the new design's template for one kind of page. Same kind only: a reference of another kind is a
   * 400 kind_mismatch, nothing saved.
   */
  async function setTemplate(clientKey, { kind, slug = null, url = null, note = null, clear = false, by = "" }) {
    const design = await currentTheme(clientKey);
    if (!design) throw Object.assign(new Error("this site has no new design yet"), { status: 409 });
    if (!W.KINDS.includes(kind)) throw Object.assign(new Error(`unknown kind "${kind}"`), { status: 400 });
    if (clear) { await sql("DELETE FROM design_templates WHERE client_key = $1 AND design_job_id = $2 AND kind = $3", [clientKey, design.job_id, kind]); return null; }
    if (!slug && !url) throw Object.assign(new Error("slug or url is required"), { status: 400 });
    const sl = slug ? W.slugOf(slug) : null;
    let type = "";
    if (sl) {
      const st = await status(clientKey);
      const pg = st.pages.find((p) => p.slug === sl);
      if (!pg) throw Object.assign(new Error(`${slug} is not a page of this site`), { status: 400 });
      type = pg.type || "";
    }
    const chk = W.checkReference(kind, { slug: sl, url, type });
    if (!chk.ok) throw Object.assign(new Error(chk.message), { status: 400, code: chk.error, refKind: chk.refKind });
    const r = await sql(`INSERT INTO design_templates (client_key, design_job_id, kind, ref_slug, ref_url, note, auto, set_by, set_at)
      VALUES ($1,$2,$3,$4,$5,$6,false,$7,now())
      ON CONFLICT (client_key, design_job_id, kind) DO UPDATE SET ref_slug = EXCLUDED.ref_slug, ref_url = EXCLUDED.ref_url,
        note = EXCLUDED.note, auto = false, set_by = EXCLUDED.set_by, set_at = now() RETURNING *`,
    [clientKey, design.job_id, kind, sl, sl ? null : url, note || null, by || null]);
    return r.rows[0];
  }

  /** Context for one page, used whenever it is moved or rebuilt. An empty text removes it. */
  async function setPageContext(clientKey, slug, context, by = "") {
    const sl = W.slugOf(slug);
    const text = String(context || "").trim().slice(0, 2000);
    if (!text) { await sql("DELETE FROM page_content_context WHERE client_key = $1 AND slug = $2", [clientKey, sl]); return null; }
    return (await sql(`INSERT INTO page_content_context (client_key, slug, context, set_by, set_at) VALUES ($1,$2,$3,$4,now())
      ON CONFLICT (client_key, slug) DO UPDATE SET context = EXCLUDED.context, set_by = EXCLUDED.set_by, set_at = now() RETURNING *`,
    [clientKey, sl, text, by || null])).rows[0];
  }

  /** The first page of a kind shipped in the new design becomes that kind's template, unless one is set. */
  async function autoTemplates(clientKey, slugs, designJobId) {
    const cats = await categoriesOf(clientKey).catch(() => ({}));
    for (const slug of slugs) {
      const kind = W.kindOf({ slug, type: cats[slug] || "" });
      await sql(`INSERT INTO design_templates (client_key, design_job_id, kind, ref_slug, auto) VALUES ($1,$2,$3,$4,true)
        ON CONFLICT (client_key, design_job_id, kind) DO NOTHING`, [clientKey, designJobId, kind, slug]).catch((e) =>
        console.warn(`theme-migration: auto template for ${slug} not saved: ${e.message}`));
    }
  }

  /** Put kept-old / failed pages back in the queue (all of them, or the slugs given). */
  async function retry(id, slugs = null) {
    const m = await get(id);
    if (!m) throw new Error(`migration ${id} not found`);
    if (m.status === "cancelled") throw new Error("this migration was cancelled — start a new one");
    const r = await sql(`UPDATE theme_migration_pages SET status = 'pending', attempts = 0, feedback = NULL, reason = NULL, updated_at = now()
      WHERE migration_id = $1 AND status IN ('kept_old','failed') AND ($2::text[] IS NULL OR slug = ANY($2)) RETURNING slug`,
    [id, Array.isArray(slugs) && slugs.length ? slugs.map(String) : null]);
    if (!r.rows.length) throw new Error("no page to retry");
    if (m.status === "done") await setStatus(id, "running");
    kick();
    return get(id);
  }

  // ------------------------------------------------------------ the worker ---

  function kick() { setImmediate(() => tick().catch((e) => console.warn("theme-migration: tick failed:", e.message))); }

  const workRoot = (id) => path.join(os.tmpdir(), "g99-theme-migration", String(id));

  /**
   * A call cut off by a restart may already have written most of its pages (Claude writes each file as
   * soon as it is done): check those and keep them, so only the pages it never wrote are built again.
   * Works when the process restarts on the same machine; a redeploy's fresh container has no folder.
   */
  async function salvage() {
    const rows = (await sql(`SELECT p.migration_id, p.slug, p.source_hash, m.client_key, m.phase FROM theme_migration_pages p
      JOIN theme_migrations m ON m.id = p.migration_id WHERE p.status = 'running' AND m.status IN ('running','paused','awaiting_ok')
        AND m.phase NOT IN ('blog','products')`)).rows;
    const byMig = new Map();
    for (const r of rows) { if (!byMig.has(r.migration_id)) byMig.set(r.migration_id, []); byMig.get(r.migration_id).push(r); }
    let kept = 0;
    for (const [id, list] of byMig) {
      const root = workRoot(id);
      const dirs = fs.existsSync(root) ? fs.readdirSync(root).filter((x) => x.startsWith("b-")).sort().reverse().map((x) => path.join(root, x)) : [];
      if (!dirs.length) continue;
      const html = Object.fromEntries((await d.db.latestPages(list[0].client_key)).map((p) => [p.slug, p.html]));
      for (const r of list) {
        const build = BUILD_PHASES.has(r.phase);
        if (!build && (!r.source_hash || sha1(html[r.slug]) !== r.source_hash)) continue;   // the page changed since: build it again
        if (build && html[r.slug] !== undefined) continue;   // built on the beta by someone else meanwhile
        const f = dirs.map((dir) => path.join(dir, "out", `${r.slug}.html`)).find((x) => fs.existsSync(x));
        if (!f) continue;
        const out = fs.readFileSync(f, "utf8");
        if (build ? buildCheck(out) : (d.DA.textDifference(html[r.slug], out) || d.DA.themeClasses(out).length)) continue;
        await sql(`UPDATE theme_migration_pages SET status = 'checked', built_html_gz = $3, reason = 'kept from a call cut off by a restart', updated_at = now()
          WHERE migration_id = $1 AND slug = $2 AND status = 'running'`, [id, r.slug, gz(out)]);
        kept++;
      }
      for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
    }
    if (kept) console.log(`theme migration: kept ${kept} page(s) written by calls a restart cut off`);
  }

  /** Called on boot: work cut off by a restart goes back in the queue. */
  async function boot() {
    await salvage().catch((e) => console.warn("theme migration: could not check pages from cut-off calls:", e.message));
    await sql(`UPDATE theme_migration_pages SET status = 'pending', updated_at = now()
      WHERE status = 'running' AND migration_id IN (SELECT id FROM theme_migrations WHERE status IN ('running','paused','awaiting_ok'))`);
    // A wave whose ship this process no longer runs: ship those pages again (they stay built).
    const r = await sql(`SELECT DISTINCT p.migration_id, p.ship_job_id FROM theme_migration_pages p
      JOIN theme_migrations m ON m.id = p.migration_id WHERE p.status = 'shipping' AND m.status IN ('running','paused','awaiting_ok')`);
    for (const row of r.rows) {
      const s = row.ship_job_id ? await d.shipState(row.ship_job_id).catch(() => null) : null;
      if (!s || !["queued", "running"].includes(s.status)) await shipEnded(row.migration_id, row.ship_job_id, s || { status: "error", error: "the ship was cut off by a restart" });
    }
    if (!timer) timer = setInterval(() => tick().catch((e) => console.warn("theme-migration: tick failed:", e.message)), TICK_MS);
    kick();
  }

  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      // A paused-for-limit migration whose time has come runs again.
      await sql(`UPDATE theme_migrations SET status = 'running', pause_reason = NULL, pause_message = NULL, resume_at = NULL, updated_at = now()
        WHERE status = 'paused' AND pause_reason = 'claude_limit' AND resume_at IS NOT NULL AND resume_at <= now()`);
      const r = await sql("SELECT * FROM theme_migrations WHERE status = 'running' ORDER BY created_at");
      for (const m of r.rows) await step(m);
    } finally { ticking = false; }
  }

  async function step(m) {
    const id = Number(m.id);
    // A newer design was approved: these pages would be built in an outdated one.
    // Page phases record the design they started in ("" = none yet): a newer one cancels them the same way.
    const design = await currentTheme(m.client_key);
    if ((design ? design.job_id : "") !== m.design_job_id) {
      await cancel(id, "A newer design was approved for this site, so this migration stopped. Start a new one for the new design.").catch(() => {});
      return;
    }
    // Heartbeat: TED shows "No progress" when this stops moving (site design v5: Aivi showed a spinner for 2 days).
    await sql("UPDATE theme_migrations SET heartbeat_at = now() WHERE id = $1", [id]);
    if (m.phase === "blog" || m.phase === "products") return stepJobPhase(m);
    const pages = (await sql("SELECT slug, page_type, status, attempts, ship_job_id FROM theme_migration_pages WHERE migration_id = $1 ORDER BY position", [id])).rows;
    // Pilot: only the first page until a person approves it on the beta site; once it shipped, wait.
    const pilot = m.pilot_slug && !m.pilot_ok ? m.pilot_slug : null;
    if (pilot) {
      const pp = pages.find((p) => p.slug === pilot);
      if (!pp || ["shipped", "failed", "kept_old", "skipped"].includes(pp.status)) {
        await sql("UPDATE theme_migrations SET status = 'awaiting_ok', updated_at = now() WHERE id = $1 AND status = 'running'", [id]);
        return;
      }
    }
    const by = (s) => pages.filter((p) => p.status === s && (!pilot || p.slug === pilot));
    const flying = inFlight.get(id) || new Set();
    inFlight.set(id, flying);

    // Ship: one wave at a time, when WAVE pages are ready or nothing more is coming.
    if (!by("shipping").length) {
      const ready = by("checked");
      const more = by("pending").length + by("running").length + flying.size;
      if (ready.length >= WAVE || (ready.length && !more)) await shipWave(m, ready.slice(0, WAVE).map((p) => p.slug));
    }
    // Build: up to BATCHES_AT_ONCE batches in flight.
    let pending = by("pending");
    while (flying.size < BATCHES_AT_ONCE && pending.length) {
      const batch = nextBatch(pending);
      if (!batch.length) break;
      const slugs = batch.map((p) => p.slug);
      pending = pending.filter((p) => !slugs.includes(p.slug));
      await sql("UPDATE theme_migration_pages SET status = 'running', updated_at = now() WHERE migration_id = $1 AND slug = ANY($2)", [id, slugs]);
      const run = runBatch(m, slugs).catch((e) => console.warn(`theme-migration ${id}: batch ${slugs.join(",")} failed:`, e.message))
        .finally(() => { flying.delete(run); kick(); });
      flying.add(run);
    }
    // Finished: nothing left to build or ship.
    const open = pages.filter((p) => ["pending", "running", "checked", "shipping"].includes(p.status)).length;
    if (!open && !flying.size) await setStatus(id, "done");
  }

  /** Coverage categories by beta slug, from the latest finished scan. */
  async function categoriesOf(clientKey) {
    const scan = await d.db.latestScan(clientKey).catch(() => null);
    const out = {};
    for (const row of ((scan && scan.result && scan.result.rows) || [])) {
      const bp = String(row.betaPath || "").replace(/^\/+|\/+$/g, "");
      if (bp && row.category) out[bp.split("/").pop()] = row.category;
    }
    return out;
  }

  /** A page's type by slug: this migration's page_type, else the scan's category, else the slug's rule. */
  async function typeLookup(m) {
    const cats = await categoriesOf(m.client_key);
    const mine = m.id ? Object.fromEntries((await sql("SELECT slug, page_type FROM theme_migration_pages WHERE migration_id = $1", [m.id])).rows.map((r) => [r.slug, r.page_type])) : {};
    // /services/ is the services hub whatever the scan filed it under (Magnolia's scan says "Locations").
    return (slug) => mine[slug] || (slug === "services" && !/service|treatment|condition|therap|procedure/i.test(cats[slug] || "") ? "Service hubs" : pageTypeOf(slug, cats));
  }

  /**
   * The per-page plan without running anything (POST /api/theme/plan, for the review dialog and TED).
   * @returns {Promise<{pages: Array<{slug, pageType, layout, brand}>, refs: object[]}>}
   */
  async function plan(clientKey, slugs, reference) {
    const ref = REF.normalizeReference(reference);
    const design = await currentTheme(clientKey);
    if (!design) throw Object.assign(new Error("this site has no new design yet"), { status: 409 });
    const m = { client_key: clientKey, design_job_id: design.job_id };
    const job = await d.readJobRun(design.job_id).catch(() => null);
    const designSlugs = await designSlugsOf({ ...m, id: 0 });
    const typeOf = await typeLookup(m);
    const rows = slugs.map((slug) => ({ slug, page_type: typeOf(slug) }));
    const P = planOf({ rows, designSlugs: designSlugs.filter((s) => !slugs.includes(s)), built: [], typeOf, reference: ref, betaUrl: job && job.liveUrl, slugs });
    const brief = (x) => x && { label: x.label, slug: x.slug || null, url: x.url || null, type: x.type || null, from: x.from || "reference", why: x.why };
    return { pages: P.pages.map((p) => ({ slug: p.slug, pageType: p.pageType, layout: brief(p.layout), brand: p.brand.map(brief), line: p.line })),
      designPages: designSlugs.map((s) => ({ slug: s, type: typeOf(s) })) };
  }

  /** The design's pages as its restyle stored them (the version the design shipped), by slug. */
  async function designPagesOf(clientKey, designJobId, slugs) {
    if (!designJobId || !slugs.length) return {};
    const r = await sql(`SELECT DISTINCT ON (p.slug) p.slug, p.html_gz FROM pages p JOIN generations g ON g.id = p.generation_id
      JOIN clients cl ON cl.id = g.client_id WHERE cl.client_key = $1 AND g.job_draft_id = $2 AND p.slug = ANY($3)
      ORDER BY p.slug, g.version DESC`, [clientKey, designJobId, slugs]);
    return Object.fromEntries(r.rows.map((x) => [x.slug, gunzip(x.html_gz)]).filter(([, h]) => h));
  }
  /** Pages the design's own ship put on the site (not a migration wave's). */
  async function designSlugsOf(m) {
    return (await sql("SELECT slug FROM page_designs WHERE client_key = $1 AND design_job_id = $2 AND COALESCE(source_job_id, '') NOT LIKE '%-m' || $3 || 'w%'",
      [m.client_key, m.design_job_id, String(m.id)])).rows.map((r) => r.slug);
  }

  /** One Claude call for up to PER_CALL pages; every page it wrote is checked and saved on its own. */
  async function runBatch(m, slugs) {
    if (BUILD_PHASES.has(m.phase)) return runBuildBatch(m, slugs);
    const id = Number(m.id);
    const all = await d.db.latestPages(m.client_key);
    const html = Object.fromEntries(all.map((p) => [p.slug, p.html]));
    const design = await currentTheme(m.client_key);
    const done = (await sql("SELECT slug FROM page_designs WHERE client_key = $1 AND design_job_id = $2", [m.client_key, m.design_job_id])).rows.map((r) => r.slug);
    // The anchor and the examples are the design's pages as the design shipped them (designPages.js), not
    // the newest stored copy (Magnolia, migration 5: the anchor came from latestPages). Pages a migration
    // shipped are not the design's: its stored version holds their old copy.
    const designHtml = await designPagesOf(m.client_key, m.design_job_id, (await designSlugsOf(m)).filter((s) => !slugs.includes(s)));
    const anchor = DP.anchorOf(Object.keys(designHtml).sort(), designHtml) || (done.includes("home") ? "home" : done[0]);
    const anchorHtml = designHtml[anchor] || html[anchor];
    const rows = (await sql("SELECT slug, page_type, attempts, feedback FROM theme_migration_pages WHERE migration_id = $1 AND slug = ANY($2)", [id, slugs])).rows;
    // Per page: its layout source and its brand-only sources (references.js): the team's references by the
    // same-type rule, else a new-design page of its own type (built in this migration, or the design's), else
    // the closest one. Header and footer always the anchor's (the site's shared ones).
    const types = [...new Set(rows.map((r) => r.page_type))];
    const built = (await sql(`SELECT DISTINCT ON (page_type) page_type, slug, built_html_gz FROM theme_migration_pages
      WHERE migration_id = $1 AND page_type = ANY($2) AND status IN ('checked','shipping','shipped') AND built_html_gz IS NOT NULL
      ORDER BY page_type, position`, [id, types])).rows;
    const typeOf = await typeLookup(m);
    // Site design v5: each page follows its kind's template (design_templates) unless the run's own references say
    // otherwise; same kind only (references.js planPage refuses another kind as layout).
    const reference = withTemplates(m.reference, await templatesOf(m.client_key, m.design_job_id), slugs, typeOf);
    const P = planOf({ rows, designSlugs: Object.keys(designHtml), built, typeOf, reference, betaUrl: m.beta_url, slugs });

    const work = path.join(os.tmpdir(), "g99-theme-migration", String(id), `b-${Date.now()}`).replace(/\\/g, "/");
    fs.mkdirSync(path.join(work, "out"), { recursive: true });
    fs.mkdirSync(path.join(work, "site"), { recursive: true });
    fs.writeFileSync(path.join(work, "DESIGN.md"), design.brief || "");
    if (!anchor || !anchorHtml) throw new Error("no page of the new design is stored to copy from");
    fs.writeFileSync(path.join(work, "out", `${anchor}.html`), anchorHtml);
    for (const e of P.defaults) {
      if (e.slug === anchor || !P.used.has(e.file)) continue;
      fs.writeFileSync(path.join(work, "out", e.file), e.from === "migration" ? gunzip(built.find((b) => b.slug === e.slug).built_html_gz) : designHtml[e.slug]);
    }
    // The team's references: the rendered page (a beta path against the beta URL). One that cannot be read
    // is left out of the plan for this call and said so in the log.
    const missing = new Set();
    for (const r of P.refs) {
      if (!P.used.has(r.file)) continue;
      // An uploaded design file is written as it came (references.js refsOf): nothing to fetch.
      if (r.dataBase64) { fs.writeFileSync(path.join(work, "out", r.file), Buffer.from(r.dataBase64, "base64")); continue; }
      try {
        const url = REF.resolveUrl(r.url, m.beta_url);
        const page = await d.fetchText(url);
        if (!page) throw new Error("empty page");
        // With its stylesheets inline: the page's design is in its CSS files, not its HTML (references.js).
        fs.writeFileSync(path.join(work, "out", r.file), await REF.styledHtml(page, url, d.fetchText));
      } catch (e) { missing.add(r.file); console.warn(`theme-migration ${id}: reference ${r.url} not read: ${e.message}`); }
    }
    const plans = missing.size ? planOf({ rows, designSlugs: Object.keys(designHtml), built, typeOf, betaUrl: m.beta_url, slugs,
      reference, skip: missing }).pages : P.pages;
    for (const s of slugs) fs.writeFileSync(path.join(work, "site", `${s}.html`), html[s] || "");
    const files = ((m.reference && m.reference.files) || []);
    if (files.length) fs.mkdirSync(path.join(work, "ref"), { recursive: true });
    for (const f of files) fs.writeFileSync(path.join(work, "ref", f.name), Buffer.from(f.dataBase64, "base64"));
    // The page's facts for template sections it has no content for (content mode "write"), and the team's context.
    const mode = CONTENT_MODES.includes(m.content_mode) ? m.content_mode : "write";
    const contexts = Object.fromEntries((await contextsOf(m.client_key)).map((c) => [c.slug, c.context]));
    const facts = await factsOf(m);
    const factsFor = (s) => [facts, (m.reference && m.reference.instructions) || "", contexts[s] || ""].filter(Boolean).join("\n\n");
    if (mode === "write") fs.writeFileSync(path.join(work, "FACTS.md"), ["# Facts you may use", "",
      "Only these facts (and each page's own words) may fill a template section the page has no content for. Nothing else.", "",
      facts || "(no onboarding answers or KOC notes stored)", "",
      ...slugs.filter((s) => contexts[s]).map((s) => `## Context for ${s}\n\n${contexts[s]}\n`)].join("\n"));
    const said = [(m.reference && m.reference.instructions) || "",
      ...slugs.filter((s) => contexts[s]).map((s) => `Context for ${s}: ${contexts[s]}`),
      ...slugs.map((s) => { const t = (((m.reference || {}).references || {})[s] || {}).instructions; return t ? `For ${s}: ${t}` : ""; })].filter(Boolean);
    fs.writeFileSync(path.join(work, "REQUEST.md"), ["# Theme migration", "",
      `Client: ${m.business_name || m.client_key}`, "",
      "The site's new design was approved and is live on these pages already. Move the pages in the batch onto it.", "",
      "## Regenerate", "", "Mode: per page", `Anchor page: ${anchor}`, `Pages to change: ${slugs.join(", ")}`, "",
      `The anchor (out/${anchor}.html) gives only the header, the footer and the shared CSS: copy those as RESTYLE.md says. It is not a layout to copy.`,
      "Each page's layout and brand come from the sources below. LAYOUT = follow that page's sections, their order and structure (as \"replica\" says, for that page only).",
      "BRAND ONLY = take its colours, fonts, buttons, spacing and imagery treatment, never its sections. Header and footer never come from a reference page.", "",
      "## Per page", "", ...plans.map((p) => p.line), "",
      "## Template sections this page has no content for", "", CONTENT_RULE[mode], "",
      ...(said.length ? ["## Instructions from the team", "", ...said, ""] : []),
      ...(files.length ? ["## Files from the team", "", ...files.map((f) => `- ref/${f.name}`), ""] : [])].join("\n"));
    for (const p of plans) {
      const brief = (x) => x && { label: x.label, slug: x.slug || null, url: x.url || null, from: x.from || "reference", why: x.why };
      const plan = { layout: brief(p.layout), brand: p.brand.map(brief) };
      console.log(`theme-migration ${id}: ${p.slug} — layout ${plan.layout ? plan.layout.label : "own"} · brand ${plan.brand.map((b) => b.label).join(", ") || "-"}`);
      await sql("UPDATE theme_migration_pages SET plan = $3 WHERE migration_id = $1 AND slug = $2", [id, p.slug, JSON.stringify(plan)]);
    }
    const fb = rows.filter((r) => r.feedback).map((r) => `- ${r.slug}: ${r.feedback}`);
    fs.writeFileSync(path.join(work, "BATCH-1.md"), slugs.join("\n") + "\n");
    if (fb.length) fs.writeFileSync(path.join(work, "FEEDBACK-1.md"), fb.join("\n") + "\n");
    const hashes = Object.fromEntries(slugs.map((s) => [s, sha1(html[s])]));
    await sql("UPDATE theme_migration_pages SET source_hash = data.h FROM (SELECT unnest($2::text[]) s, unnest($3::text[]) h) data WHERE migration_id = $1 AND slug = data.s",
      [id, slugs, slugs.map((s) => hashes[s])]);

    const text = `The working folder is ${work}\nEvery path below is relative to it.\n`
      + "The pages for this call are listed in BATCH-1.md (read it instead of BATCH.md)."
      + (fb.length ? " A first attempt did not pass its check; FEEDBACK-1.md says exactly what to fix (changed words, or for a TEMPLATE page the sections and words that do not match the base yet). Fix exactly that." : "")
      + "\n\n" + fs.readFileSync(path.join(__dirname, "..", "design-agent", "RESTYLE.md"), "utf8");
    let callError = null, reply = "";
    try {
      reply = String(await d.claude([{ text }], { tools: "Read,Glob,Grep,Write", permissionMode: "acceptEdits", addDir: work,
        timeoutMs: CALL_TIMEOUT_MS, maxOutputTokens: 64000, lane: "background" }) || "");
    } catch (e) { callError = e; }
    const limit = limitOf(callError ? callError.message : reply);

    // Every page the call wrote counts, whatever happened to the call itself.
    const planBySlug = new Map(plans.map((p) => [p.slug, p]));
    for (const r of rows) {
      const out = (() => { try { return fs.readFileSync(path.join(work, "out", `${r.slug}.html`), "utf8"); } catch (e) { return ""; } })();
      if (out) {
        const theme = d.DA.themeClasses(out);
        const pl = planBySlug.get(r.slug);
        // Template mode: the page's words may move into the base's sections, so the words are checked as blocks
        // (all of its own still there, nothing foreign) and the sections against the base (templateCheck.js).
        const baseHtml = pl && pl.template ? (() => { try { return fs.readFileSync(path.join(work, "out", pl.layout.file), "utf8"); } catch (e) { return ""; } })() : "";
        const tpl = baseHtml ? templateProblems(html[r.slug], out, baseHtml, { facts: mode === "write" ? factsFor(r.slug) : "",
          baseName: pl.layout.slug && pl.layout.slug !== r.slug ? String(pl.layout.slug).replace(/-/g, " ") : "", allowDropped: droppedAllowed(mode) }) : null;
        const diff = (tpl !== null ? tpl : d.DA.textDifference(html[r.slug], out))
          || (theme.length ? `uses class names the WordPress theme boxes (${theme.join(", ")}): rename them, e.g. g99-${theme[0]}` : "");
        if (!diff) {
          // Content modes "write" and "ask": the template sections this page left out, by heading, for the content team.
          const needs = baseHtml && listsMissing(mode) ? needsCopy(baseHtml, out) : null;
          await sql(`UPDATE theme_migration_pages SET status = 'checked', built_html_gz = $3, reason = NULL, feedback = NULL, needs_copy = $4, updated_at = now()
            WHERE migration_id = $1 AND slug = $2`, [id, r.slug, gz(out), needs && needs.length ? JSON.stringify(needs) : null]);
        } else if (r.feedback) {
          // The retry still changed the words: the page keeps its old design, as in a restyle.
          await sql(`UPDATE theme_migration_pages SET status = 'kept_old', reason = $3, updated_at = now() WHERE migration_id = $1 AND slug = $2`,
            [id, r.slug, `kept the old design: ${diff}`]);
        } else {
          await sql(`UPDATE theme_migration_pages SET status = 'pending', feedback = $3, reason = $4, updated_at = now() WHERE migration_id = $1 AND slug = $2`,
            [id, r.slug, diff, "retrying: the first attempt did not pass its check"]);
        }
      } else if (limit) {
        // Not written because Claude stopped: no attempt used, it waits for the reset.
        await sql("UPDATE theme_migration_pages SET status = 'pending', reason = 'waiting for Claude', updated_at = now() WHERE migration_id = $1 AND slug = $2", [id, r.slug]);
      } else {
        const n = r.attempts + 1;
        const said = reply.replace(/\s+/g, " ").trim().slice(0, 400);
        const why = callError ? `the Claude call failed: ${String(callError.message).slice(0, 200)}`
          : `Claude did not write this page${said ? ` — Claude said: ${said}` : ""}`;
        await sql(`UPDATE theme_migration_pages SET status = $3, attempts = $4, reason = $5, updated_at = now() WHERE migration_id = $1 AND slug = $2`,
          [id, r.slug, n >= MAX_ATTEMPTS ? "failed" : "pending", n, n >= MAX_ATTEMPTS ? why : `retrying in a smaller batch (${why})`]);
      }
    }
    if (limit) await pauseForLimit(m, limit);
    fs.rmSync(work, { recursive: true, force: true });
  }

  async function pauseForLimit(m, limit) {
    const cur = (await sql("SELECT backoff_min, status FROM theme_migrations WHERE id = $1", [m.id])).rows[0];
    if (!cur || cur.status !== "running") return;
    let resumeAt = limit.resumeAt;
    let backoff = cur.backoff_min || 0;
    if (!resumeAt) {
      const i = Math.min(BACKOFF_MIN.indexOf(backoff) + 1, BACKOFF_MIN.length - 1);
      backoff = BACKOFF_MIN[i];
      resumeAt = new Date(Date.now() + backoff * 60 * 1000);
    }
    // Two batches can hit the same limit together: only the first one to pause it counts, or the
    // backoff would double for one limit.
    const r = await sql(`UPDATE theme_migrations SET status = 'paused', pause_reason = 'claude_limit', pause_message = $2, resume_at = $3,
      backoff_min = $4, updated_at = now() WHERE id = $1 AND status = 'running' RETURNING id`,
    [m.id, `${limit.kind === "usage" ? "Claude's usage limit" : "Claude's rate limit"} was reached. Built pages are kept; the rest resume by themselves.`,
      resumeAt, backoff]);
    if (r.rows.length) console.warn(`theme-migration ${m.id}: paused for a Claude ${limit.kind} limit until ${resumeAt.toISOString()}`);
  }

  /** Store the wave as a new version and queue its ship. Pages edited meanwhile are rebuilt instead. */
  async function shipWave(m, slugs) {
    const id = Number(m.id);
    const all = await d.db.latestPages(m.client_key);
    const now = Object.fromEntries(all.map((p) => [p.slug, p.html]));
    const rows = (await sql("SELECT slug, source_hash, built_html_gz FROM theme_migration_pages WHERE migration_id = $1 AND slug = ANY($2)", [id, slugs])).rows;
    // Changed = neither what it was built from nor what this migration built (a wave stores its pages
    // as the newest version before it ships, so a wave shipped again finds its own pages there).
    const changed = rows.filter((r) => r.source_hash && sha1(now[r.slug]) !== r.source_hash
      && sha1(now[r.slug]) !== sha1(gunzip(r.built_html_gz))).map((r) => r.slug);
    // A new page that someone built on the beta meanwhile (Build next): theirs stays, ours is not shipped.
    const taken = BUILD_PHASES.has(m.phase)
      ? rows.filter((r) => now[r.slug] !== undefined && !isPlaceholderHtml(now[r.slug]) && sha1(now[r.slug]) !== sha1(gunzip(r.built_html_gz))).map((r) => r.slug) : [];
    if (taken.length) {
      await sql(`UPDATE theme_migration_pages SET status = 'skipped', reason = 'built on the beta site meanwhile — that page was kept', updated_at = now()
        WHERE migration_id = $1 AND slug = ANY($2)`, [id, taken]);
    }
    if (changed.length) {
      await sql(`UPDATE theme_migration_pages SET status = 'pending', built_html_gz = NULL, reason = 'changed on the beta site meanwhile — rebuilt from the new copy', updated_at = now()
        WHERE migration_id = $1 AND slug = ANY($2)`, [id, changed]);
    }
    const go = rows.filter((r) => !changed.includes(r.slug) && !taken.includes(r.slug));
    if (!go.length) return;
    const wave = Number((await sql("SELECT COALESCE(MAX(wave), 0) + 1 AS n FROM theme_migration_pages WHERE migration_id = $1", [id])).rows[0].n);
    const clientId = await d.db.clientIdOf(m.client_key);
    const gen = await d.db.startGeneration({ clientId, engine: "theme-migration", jobDraftId: `theme-migration-${id}-w${wave}` });
    if (!gen) throw new Error("the history database did not answer, so the wave could not be stored");
    const built = Object.fromEntries(go.map((r) => [r.slug, gunzip(r.built_html_gz)]));
    for (const p of all) await d.db.savePage(gen.id, p.slug, built[p.slug] || p.html);
    // New pages (a page phase) are not in the stored site yet.
    for (const r of go) if (now[r.slug] === undefined) await d.db.savePage(gen.id, r.slug, built[r.slug]);
    await d.db.finishGeneration(gen.id, { status: "done", brand: { engine: "theme-migration" } });
    const ship = d.queueShip({ migrationId: id, wave, version: gen.version, slugs: go.map((r) => r.slug), clientKey: m.client_key,
      repo: m.repo, liveUrl: m.beta_url, businessName: m.business_name, designJobId: m.design_job_id, designSlugs: await designSlugsOf(m) });
    await sql(`UPDATE theme_migration_pages SET status = 'shipping', wave = $3, ship_job_id = $4, updated_at = now()
      WHERE migration_id = $1 AND slug = ANY($2)`, [id, go.map((r) => r.slug), wave, ship.draftId]);
  }

  /** The ship of a wave ended (server.js calls this from the ship job). */
  async function shipEnded(migrationId, shipJobId, ship) {
    const id = Number(migrationId);
    const m = (await sql("SELECT * FROM theme_migrations WHERE id = $1", [id])).rows[0];
    if (!m) return;
    const rows = (await sql("SELECT slug FROM theme_migration_pages WHERE migration_id = $1 AND status = 'shipping' AND ship_job_id IS NOT DISTINCT FROM $2", [id, shipJobId])).rows;
    const slugs = rows.map((r) => r.slug);
    if (!slugs.length) return;
    if (ship.status === "done") {
      shipFailures.delete(id);
      // Shipped only when readable on the beta (server.js restyleShipReadable): a page whose text could
      // not be read after its html-widget re-ship is 'failed' with the measured contrast, for a person.
      const bad = new Map((ship.unreadable || []).map((u) => [u.slug, (u.problems || []).join("; ")]));
      // Pages the wave guard held back (server.js runRestyleShip): not shipped, they keep the old design.
      const held = new Map((ship.keptOld || []).map((k) => [k.slug, k.reason]));
      for (const [slug, why] of held) {
        if (!slugs.includes(slug)) continue;
        await sql("UPDATE theme_migration_pages SET status = 'kept_old', reason = $3, updated_at = now() WHERE migration_id = $1 AND slug = $2",
          [id, slug, String(why).slice(0, 300)]);
      }
      const good = slugs.filter((s) => !bad.has(s) && !held.has(s));
      if (good.length) await sql("UPDATE theme_migration_pages SET status = 'shipped', reason = NULL, updated_at = now() WHERE migration_id = $1 AND slug = ANY($2)", [id, good]);
      for (const [slug, why] of bad) {
        if (!slugs.includes(slug)) continue;
        await sql("UPDATE theme_migration_pages SET status = 'failed', reason = $3, updated_at = now() WHERE migration_id = $1 AND slug = $2",
          [id, slug, `unreadable on the beta site: ${why}`.slice(0, 300)]);
      }
      if (m.design_job_id && good.length) await recordShipped(m.client_key, good, m.design_job_id, shipJobId || `theme-migration-${id}`, { startedAt: m.created_at, kind: "theme-migration", by: m.started_by || "" });
    } else {
      // Built pages are kept: the next wave ships them again. Twice in a row and a person should look.
      const n = (shipFailures.get(id) || 0) + 1;
      shipFailures.set(id, n);
      await sql("UPDATE theme_migration_pages SET status = 'checked', reason = $3, updated_at = now() WHERE migration_id = $1 AND slug = ANY($2)",
        [id, slugs, `the ship failed, will ship again: ${String(ship.error || "").slice(0, 200)}`]);
      if (n >= 2 && m.status === "running") {
        await setStatus(id, "paused", { reason: "ship_failed", message: `Two ships in a row failed: ${String(ship.error || "").slice(0, 300)}. The pages are built and kept; press Resume to ship them again.` });
      }
    }
    kick();
  }

  /**
   * Phase 1 and 2: write pages the beta does not have, from their live page, in the site's design. The
   * same batch as a restyle (one call, every page checked and saved on its own), with the build prompt
   * and the whole-page check instead of the word rule: these pages are new.
   */
  async function runBuildBatch(m, slugs) {
    const id = Number(m.id);
    // An empty placeholder stub is not a page: it is neither "already on the beta site" nor a page to copy from.
    const all = (await d.db.latestPages(m.client_key)).filter((p) => !isPlaceholderHtml(p.html));
    const html = Object.fromEntries(all.map((p) => [p.slug, p.html]));
    // Built on the beta since the plan (Build next): not ours to write again.
    const taken = slugs.filter((s) => html[s] !== undefined);
    if (taken.length) {
      await sql(`UPDATE theme_migration_pages SET status = 'skipped', reason = 'already on the beta site', updated_at = now()
        WHERE migration_id = $1 AND slug = ANY($2)`, [id, taken]);
      slugs = slugs.filter((s) => !taken.includes(s));
      if (!slugs.length) return;
    }
    const rows = (await sql("SELECT slug, title, live_url, attempts FROM theme_migration_pages WHERE migration_id = $1 AND slug = ANY($2) ORDER BY position", [id, slugs])).rows;
    const design = m.design_job_id ? await currentTheme(m.client_key) : await d.db.latestDesign(m.client_key);
    const work = path.join(workRoot(id), `b-${Date.now()}`).replace(/\\/g, "/");
    for (const dir of ["out", "site", "live"]) fs.mkdirSync(path.join(work, dir), { recursive: true });
    fs.writeFileSync(path.join(work, "DESIGN.md"), design && design.brief ? design.brief
      : "No design brief was written for this client. The home page (site/home.html) IS the design: take everything visual from it.\n");
    for (const p of all) if (p.slug !== BRAND_GUIDE) fs.writeFileSync(path.join(work, "site", `${p.slug}.html`), p.html);
    for (const r of rows) {
      const page = d.fetchText ? await d.fetchText(r.live_url).catch(() => "") : "";
      fs.writeFileSync(path.join(work, "live", `${r.slug}.md`), d.DA.liveAsMarkdown(page, r.live_url));
    }
    fs.writeFileSync(path.join(work, "BATCH-1.md"), rows.map((r) => `${r.slug} | ${r.title || r.slug} | ${r.live_url}`).join("\n") + "\n");
    const text = `The working folder is ${work}\nEvery path below is relative to it.\n`
      + "The pages for this call are listed in BATCH-1.md (read it instead of BATCH.md).\n\n"
      + fs.readFileSync(path.join(__dirname, "..", "design-agent", "BUILD.md"), "utf8");
    let callError = null, reply = "";
    try {
      reply = String(await d.claude([{ text }], { tools: "Read,Glob,Grep,Write", permissionMode: "acceptEdits", addDir: work,
        timeoutMs: CALL_TIMEOUT_MS, maxOutputTokens: 64000, lane: "background" }) || "");
    } catch (e) { callError = e; }
    const limit = limitOf(callError ? callError.message : reply);
    // The live site is someone else's: stop the phase instead of retrying page after page (each a Claude call).
    const written = rows.filter((r) => fs.existsSync(path.join(work, "out", `${r.slug}.html`))).length;
    if (!callError && !written && wrongSite(reply)) {
      await sql("UPDATE theme_migration_pages SET status = 'pending', reason = 'waiting: the live site does not match the beta site', updated_at = now() WHERE migration_id = $1 AND slug = ANY($2)", [id, slugs]);
      await sql(`UPDATE theme_migrations SET status = 'paused', pause_reason = 'wrong_site', pause_message = $2, updated_at = now() WHERE id = $1 AND status = 'running'`,
        [id, `Claude would not build these pages: the live site looks like a different business. Check the client's live site in TED and rescan, then cancel this and start the phase again. Claude said: ${reply.replace(/\s+/g, " ").trim().slice(0, 300)}`]);
      fs.rmSync(work, { recursive: true, force: true });
      return;
    }
    for (const r of rows) {
      const out = (() => { try { return fs.readFileSync(path.join(work, "out", `${r.slug}.html`), "utf8"); } catch (e) { return ""; } })();
      const bad = out ? buildCheck(out) : "";
      if (out && !bad) {
        await sql(`UPDATE theme_migration_pages SET status = 'checked', built_html_gz = $3, reason = NULL, updated_at = now()
          WHERE migration_id = $1 AND slug = $2`, [id, r.slug, gz(out)]);
      } else if (!out && limit) {
        await sql("UPDATE theme_migration_pages SET status = 'pending', reason = 'waiting for Claude', updated_at = now() WHERE migration_id = $1 AND slug = $2", [id, r.slug]);
      } else {
        const n = r.attempts + 1;
        const said = reply.replace(/\s+/g, " ").trim().slice(0, 400);
        const why = bad || (callError ? `the Claude call failed: ${String(callError.message).slice(0, 200)}`
          : `Claude did not write this page${said ? ` — Claude said: ${said}` : ""}`);
        await sql(`UPDATE theme_migration_pages SET status = $3, attempts = $4, reason = $5, updated_at = now() WHERE migration_id = $1 AND slug = $2`,
          [id, r.slug, n >= MAX_ATTEMPTS ? "failed" : "pending", n, n >= MAX_ATTEMPTS ? why : `retrying in a smaller batch (${why})`]);
      }
    }
    if (limit) await pauseForLimit(m, limit);
    fs.rmSync(work, { recursive: true, force: true });
  }

  /**
   * The blog and the products: their own jobs do the work (Migrate blog, Migrate products), so the queue
   * keeps their items and starts one job at a time. Blog: chunks of BLOG_CHUNK posts, each pushed by its
   * job. Products: one dry run, then its push. A limit, a failure or a restart costs that job's chunk.
   */
  async function stepJobPhase(m) {
    const id = Number(m.id);
    const items = (await sql("SELECT slug, title, live_url, status, attempts, job_id FROM theme_migration_pages WHERE migration_id = $1 ORDER BY position", [id])).rows;
    const running = items.filter((x) => x.status === "running");
    if (running.length) {
      const jobId = running[0].job_id;
      const st = jobId ? await d.jobState(jobId).catch(() => null) : null;
      if (st && ["queued", "running"].includes(st.status)) return;
      return jobEnded(m, jobId, st || { status: "error", error: "the job was cut off by a restart" }, running);
    }
    const pending = items.filter((x) => x.status === "pending");
    if (!pending.length) { if (!items.some((x) => ["pending", "running"].includes(x.status))) await setStatus(id, "done"); return; }
    const liveOrigin = (() => { try { return new URL(pending[0].live_url).origin; } catch (e) { return ""; } })();
    let job, take;
    if (m.phase === "blog") {
      take = pending.slice(0, BLOG_CHUNK);
      job = d.startBlogJob({ clientKey: m.client_key, betaUrl: m.beta_url, repo: m.repo, liveOrigin, businessName: m.business_name,
        posts: take.map((x) => ({ url: x.live_url, title: x.title })), dryRun: false, lane: "background", requestedBy: `site migration ${id}` });
    } else {
      take = pending;
      job = d.startProductJob({ liveUrl: liveOrigin, betaUrl: m.beta_url, repo: m.repo, businessName: m.business_name, dryRun: true,
        requestedBy: `site migration ${id}` });
    }
    await sql("UPDATE theme_migration_pages SET status = 'running', job_id = $3, updated_at = now() WHERE migration_id = $1 AND slug = ANY($2)",
      [id, take.map((x) => x.slug), job.draftId]);
  }

  async function jobEnded(m, jobId, st, running) {
    const id = Number(m.id);
    const slugs = running.map((x) => x.slug);
    const set = (status, reason, list = slugs, extra = "") => sql(`UPDATE theme_migration_pages SET status = $3, reason = $4, updated_at = now()${extra}
      WHERE migration_id = $1 AND slug = ANY($2)`, [id, list, status, reason]);
    if (st.status !== "done") {
      const limit = limitOf(st.error);
      if (limit) { await set("pending", "waiting for Claude"); await pauseForLimit(m, limit); return; }
      // Failed or cut off: the chunk goes again once; after that a person looks (Retry).
      const again = running.filter((x) => x.attempts + 1 < 2).map((x) => x.slug);
      const stop = slugs.filter((s) => !again.includes(s));
      const why = String(st.error || "the job failed").slice(0, 300);
      if (again.length) await set("pending", `retrying: ${why}`, again, ", attempts = attempts + 1");
      if (stop.length) await set("failed", why, stop, ", attempts = attempts + 1");
      return;
    }
    if (m.phase === "blog") {
      const rows = (st.blog && st.blog.rows) || [];
      const norm = (u) => String(u || "").replace(/\/+$/, "");
      const byUrl = new Map(rows.map((r) => [norm(r.url), r]));
      for (const x of running) {
        const r = byUrl.get(norm(x.live_url));
        if (r && r.ok) await set("shipped", null, [x.slug]);
        else await set("failed", r ? (r.problems || []).join("; ").slice(0, 300) || "held back by the check" : "not in the job's result", [x.slug]);
      }
      return;
    }
    // Products: a finished dry run is pushed; a finished push says which products made it.
    const pr = st.products || {};
    if (pr.dryRun) {
      if (!pr.converted) { await set("failed", `no product could be converted: ${JSON.stringify(pr.skipped || []).slice(0, 200)}`); return; }
      let push;
      try { push = d.startProductJob({ fromJobId: jobId, requestedBy: `site migration ${id}` }); }
      catch (e) { await set("pending", `the dry run is gone (${e.message}) — running it again`); return; }   // a restart dropped it
      await sql("UPDATE theme_migration_pages SET job_id = $3, reason = 'pushing the products', updated_at = now() WHERE migration_id = $1 AND slug = ANY($2)",
        [id, slugs, push.draftId]);
      return;
    }
    const ok = new Set((pr.rows || []).filter((r) => r.ok).map((r) => String(r.slug)));
    const why = new Map((pr.skipped || []).map((x) => [String(x.slug), x.reason]));
    for (const x of running) {
      if (ok.has(x.slug)) await set("shipped", null, [x.slug]);
      else await set("failed", why.get(x.slug) || "not in the live store's product data", [x.slug]);
    }
  }

  function stop() { if (timer) clearInterval(timer); timer = null; }

  /** Wait until no batch is in flight (tests, and a clean shutdown). */
  async function settle() {
    for (;;) {
      const all = [...inFlight.values()].flatMap((s) => [...s]);
      if (!all.length && !ticking) return;
      await Promise.allSettled(all);
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  return { status, syncLive, phases, start, pause, resume, cancel, retry, get, latestMigration, recordShipped, buildTimes, shipEnded, boot, tick, stop, settle, currentTheme, runBatch, shipWave, plan,
    approvePilot, website, setTemplate, setPageContext, templatesOf, designsOf };
}

module.exports = { planOf, needsCopy, droppedAllowed, listsMissing, withTemplates, CONTENT_RULE, CONTENT_MODES, templateProblems, createThemeMigration, limitOf, pageTypeOf, orderPages, nextBatch, buildCheck, wrongSite, PER_CALL, WAVE, MAX_ATTEMPTS, BATCHES_AT_ONCE,
  PHASES, PHASE_LABEL, BLOG_CHUNK, CATEGORY_ORDER };
