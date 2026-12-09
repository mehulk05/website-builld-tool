"use strict";
/**
 * CRO fix recheck (TED Plan D, D7-D9).
 *
 * TED raised CRO issues from a full scan by the OpenMausBot scan bot; the support team fixes them and says so on the
 * Zoho ticket. TED then asks here: "are these issues still on these pages?". This module answers that and nothing
 * else: it opens ONLY the pages of the listed issues, judges ONLY the listed issues, and never reports a new one.
 *
 * Per page (desktop + mobile, a real browser via lib/browser/inspector), Claude gets the issue as the scan bot wrote
 * it (problem, evidence) and what the page shows now (rendered text outline, head tags, and whether each text the
 * issue quotes is still in the page), and answers fixed | still_present | unsure with one line quoting what it saw.
 *
 * Never a false "fixed": a page that did not load, an issue that is not about one page ("*"), a Microsoft Clarity
 * check (Clarity is not running), a Claude call that failed, or an answer without a reason all come back as
 * unsure, which TED shows as "couldn't check" and which never closes an issue.
 *
 * A page that is gone (HTTP 404 / 410, or it now redirects to another page) is not automatically "couldn't check".
 * Claude gets the status and sorts each issue by what it is about: the page should not exist or be reachable
 * (a public checkout, a leftover test / duplicate page, an orphan page) -> fixed, "Page now returns 404, so it is no
 * longer reachable"; the page itself is broken / 404 -> still there while it still 404s; anything on the page ->
 * couldn't check. The verdict is decided here from Claude's category, and a guard keeps a content issue from ever being
 * fixed by a 404: "fixed" also needs the issue's own words to be about the page existing or being reachable
 * (REACHABLE_RE).
 *
 * The result goes back to TED's existing scan endpoints (/api/cro-scans/{scanId}/progress and /result) in the shape
 * TED already ingests for rechecks: rechecked[{issue_key, still_present, verdict, reason}].
 */

const crypto = require("crypto");

const VERDICTS = ["fixed", "still_present", "unsure"];
const MAX_ITEMS = 200;
const MAX_PAGES = 40;
const KEY_RE = /^[A-Z0-9]{1,6}-\d{1,6}$/i;

// ---- request ------------------------------------------------------------------------------------------------------

/** Constant-time check of the shared webhook secret. Unset secret = refuse (fail closed, like the other webhooks). */
function checkSecret(headers, secret) {
  if (!secret) return { code: 401, body: { error: "webhook not configured on this deployment (set CRO_RECHECK_WEBHOOK_SECRET or WEBHOOK_SECRET)" } };
  const h = headers || {};
  const sent = String(h["x-webhook-secret"] || String(h["authorization"] || "").replace(/^Bearer\s+/i, "")).trim();
  const a = Buffer.from(sent), b = Buffer.from(String(secret));
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? null : { code: 401, body: { error: "bad webhook secret" } };
}

const str = (v, max) => (v == null ? "" : String(v).trim().slice(0, max));

/** A site base URL TED may send: http(s), no credentials, no query. Returns the origin + path without a trailing slash. */
function siteBase(raw) {
  let u;
  try { u = new URL(String(raw || "").trim()); } catch (_) { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || !u.hostname) return null;
  return (u.origin + u.pathname).replace(/\/+$/, "");
}

/**
 * Validates TED's body: {scanId, siteUrl, betaUrl?, items:[{issue_key, check_id, page_path, problem, evidence?, fix?}]}.
 * Returns {request} or {error}.
 */
function parseRequest(body) {
  const b = body || {};
  const scanId = Number(b.scanId);
  if (!Number.isInteger(scanId) || scanId <= 0) return { error: "scanId must be a positive integer" };
  const siteUrl = siteBase(b.siteUrl);
  if (!siteUrl) return { error: "siteUrl must be an http(s) URL" };
  const betaUrl = b.betaUrl ? siteBase(b.betaUrl) : null;
  if (b.betaUrl && !betaUrl) return { error: "betaUrl must be an http(s) URL" };
  if (!Array.isArray(b.items) || !b.items.length) return { error: "items must list at least one issue" };
  if (b.items.length > MAX_ITEMS) return { error: `at most ${MAX_ITEMS} issues per recheck` };
  const items = [];
  const seen = new Set();
  for (const [i, x] of b.items.entries()) {
    const key = str(x && x.issue_key, 16);
    if (!KEY_RE.test(key)) return { error: `item ${i + 1}: issue_key is missing or malformed` };
    if (seen.has(key)) continue;
    seen.add(key);
    const pagePath = str(x.page_path, 500) || "/";
    if (pagePath !== "*" && !pagePath.startsWith("/")) return { error: `item ${key}: page_path must start with / (or be *)` };
    const problem = str(x.problem, 2000);
    if (!problem) return { error: `item ${key}: problem is required` };
    items.push({ key, checkId: str(x.check_id, 120), pagePath, problem, evidence: str(x.evidence, 3000), fix: str(x.fix, 1000) });
  }
  const pages = new Set(items.filter((i) => i.pagePath !== "*").map((i) => i.pagePath));
  if (pages.size > MAX_PAGES) return { error: `at most ${MAX_PAGES} pages per recheck` };
  return { request: { scanId, siteUrl, betaUrl: betaUrl && betaUrl !== siteUrl ? betaUrl : null, items } };
}

/** The page URL on one base. Stays on the base's host whatever the path says. */
function pageUrl(base, pagePath) {
  const u = new URL(base + "/");
  const out = new URL(pagePath.replace(/^\/+/, ""), u);
  if (out.host !== u.host) throw new Error("page path leaves the site");
  return out.toString();
}

/** Why an issue cannot be judged from one page, or null when it can. */
function uncheckable(item) {
  if (item.pagePath === "*") return "This issue covers the whole site, not one page, so a page recheck cannot confirm it.";
  if (/clarity/i.test(item.checkId) || /microsoft clarity/i.test(item.problem)) {
    return "Microsoft Clarity is not running, so a Clarity check cannot be rechecked.";
  }
  return null;
}

// ---- what the page shows now ----------------------------------------------------------------------------------------

/** Texts the issue quotes ("Tuseday", “Book Yourn BBL…”): the most direct proof either way. */
function quotesOf(...texts) {
  const out = new Set();
  const re = /[“"‘`]([^“”"‘’`\n]{3,120})[”"’`]/g;
  for (const t of texts) {
    for (const m of String(t || "").matchAll(re)) {
      const q = m[1].replace(/\s+/g, " ").trim();
      if (q.length >= 3 && !/^https?:\/\/$/.test(q)) out.add(q);
    }
  }
  return [...out].slice(0, 12);
}

const decode = (s) => String(s || "").replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"')
  .replace(/&#8217;|&rsquo;/g, "’").replace(/&#8216;|&lsquo;/g, "‘").replace(/&#8220;|&ldquo;/g, "“").replace(/&#8221;|&rdquo;/g, "”")
  .replace(/&#8211;|&ndash;/g, "–").replace(/&#8212;|&mdash;/g, "—").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const norm = (s) => decode(s).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").toLowerCase();

/** Where each quoted text appears now: visible desktop text, visible mobile text, page source (with a snippet). */
function quoteHits(quotes, capture) {
  const desk = norm(viewText(capture.views.desktop));
  const mob = norm(viewText(capture.views.mobile));
  const html = norm(capture.html);
  return quotes.map((q) => {
    const n = norm(q);
    const at = html.indexOf(n);
    return {
      text: q, desktop: count(desk, n), mobile: count(mob, n), source: count(html, n),
      // Lower-case, entities decoded, spaces collapsed: enough to see where it sits (an attribute, a menu, the title).
      sourceSnippet: at >= 0 ? html.slice(Math.max(0, at - 80), at + n.length + 80).trim() : "",
    };
  });
}
function count(hay, needle) { let n = 0, i = 0; while (needle && (i = hay.indexOf(needle, i)) >= 0) { n++; i += needle.length; } return n; }

function viewText(view) {
  if (!view || !view.elements) return "";
  return view.elements.filter((e) => e.text && (e.visible || e.fold)).map((e) => e.text).join("\n");
}

/** Head tags from the rendered HTML: what SEO / title / meta issues are about. */
function headInfo(html) {
  const h = String(html || "");
  const head = (h.match(/<head[\s\S]*?<\/head>/i) || [""])[0];
  const attr = (re) => { const m = head.match(re); return m ? decode(m[1]).trim() : null; };
  const metaContent = (name) => attr(new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*content=["']([^"']*)["']`, "i"))
    || attr(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:name|property)=["']${name}["']`, "i"));
  return {
    title: attr(/<title[^>]*>([\s\S]*?)<\/title>/i),
    description: metaContent("description"),
    robots: metaContent("robots"),
    canonical: attr(/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']*)["']/i) || attr(/<link[^>]+href=["']([^"']*)["'][^>]*rel=["']canonical["']/i),
    ogTitle: metaContent("og:title"),
    h1Count: (h.match(/<h1[\s>]/gi) || []).length,
  };
}

const TEXT_TAGS = /^(h[1-6]|p|li|td|th|figcaption|blockquote|summary|dt|dd|label|span|div|strong|em|b|i|small)$/;

/**
 * The page as a visitor reads it, one line per element: headings, links (with where they go), buttons, images
 * (alt, loaded or broken), text. Nested elements repeat their children's words, so a line already said is skipped.
 */
function outline(view, maxChars) {
  if (!view) return "(not read)";
  if (view.error) return `(could not open at this size: ${view.error})`;
  const lines = [];
  const said = new Set();
  let size = 0;
  for (const e of view.elements || []) {
    if (!e.visible && !e.fold) continue;
    let line = null;
    const t = (e.text || "").slice(0, 300);
    if (/^h[1-6]$/.test(e.tag) && t) line = `[${e.tag}] ${t}`;
    else if (e.tag === "a" && (t || e.href)) line = `[link → ${String(e.href || "").slice(0, 160)}] ${t}`;
    else if (e.tag === "button" && t) line = `[button] ${t}`;
    else if (e.tag === "img" && e.img) line = `[image${e.img.loaded ? "" : " NOT LOADED"} alt="${String(e.img.alt).slice(0, 80)}" ${String(e.img.current || e.img.src).slice(0, 120)}]`;
    else if (TEXT_TAGS.test(e.tag) && t) line = t;
    if (!line) continue;
    if (e.fold) line += ` (inside ${e.fold})`;
    const k = line.toLowerCase();
    if (said.has(k)) continue;
    said.add(k);
    if (size + line.length > maxChars) { lines.push("… (rest of the page cut for length)"); break; }
    lines.push(line);
    size += line.length + 1;
  }
  return lines.join("\n");
}

/** Elements wider than the screen at this size (sideways scrolling on a phone). */
function overflowCount(view) {
  if (!view || !view.width) return 0;
  return (view.elements || []).filter((e) => e.visible && e.box && e.box.x + e.box.w > view.width + 4).length;
}

/** Everything Claude gets about one page at one base, as text. */
function evidenceText(capture, items) {
  const d = capture.views.desktop || {};
  const m = capture.views.mobile || {};
  const head = headInfo(capture.html);
  const quotes = quoteHits(quotesOf(...items.flatMap((i) => [i.problem, i.evidence])), capture);
  const failed = [...(d.failed || []), ...(m.failed || [])].slice(0, 15).map((f) => `${f.status || "failed"} ${f.type} ${String(f.url).slice(0, 160)}`);
  return [
    `URL: ${capture.url}`,
    `HTTP status: ${capture.status}${capture.finalUrl && capture.finalUrl.split("?")[0] !== capture.url ? ` (ended on ${capture.finalUrl.split("?")[0]})` : ""}`,
    `Head: title=${JSON.stringify(head.title)} · meta description=${JSON.stringify(head.description)} · robots=${JSON.stringify(head.robots)} · canonical=${JSON.stringify(head.canonical)} · og:title=${JSON.stringify(head.ogTitle)} · <h1> tags in source: ${head.h1Count}`,
    quotes.length
      ? "Texts the issue quotes, counted in the page now (desktop text / mobile text / page source):\n" + quotes.map((q) =>
        `- "${q.text}": ${q.desktop} / ${q.mobile} / ${q.source}${q.sourceSnippet ? ` · source: …${q.sourceSnippet}…` : ""}`).join("\n")
      : "Texts the issue quotes: none.",
    `Failed files: ${failed.length ? "\n" + failed.join("\n") : "none"}`,
    `Mobile (${m.width || "?"}px): ${overflowCount(m)} element(s) wider than the screen.`,
    `--- Desktop page (${d.width || "?"}px), in reading order ---`,
    outline(d, 24000),
    `--- Mobile page (${m.width || "?"}px), in reading order ---`,
    outline(m, 10000),
  ].join("\n");
}

// ---- a page that is gone ---------------------------------------------------------------------------------------------

/** host (without www) + path (without trailing slash), lower case: two URLs of the same page compare equal. */
function pageKey(raw) {
  try {
    const u = new URL(raw);
    return u.hostname.replace(/^www\./i, "").toLowerCase() + (u.pathname.replace(/\/+$/, "") || "/").toLowerCase();
  } catch (_) { return null; }
}

/**
 * Whether the page no longer answers at its URL: 404 / 410, or it loaded but ended on another page (a redirect away).
 * Returns {status, finalUrl, now, still} (now / still: how the reasons say it) or null when the page is there.
 */
function goneOf(cap, url) {
  if (cap.status === 404 || cap.status === 410) {
    return { status: cap.status, finalUrl: null, now: `returns ${cap.status}`, still: `still returns ${cap.status}` };
  }
  if (cap.status > 0 && cap.status < 400 && cap.finalUrl) {
    const final = String(cap.finalUrl).split("?")[0];
    const a = pageKey(url), b = pageKey(final);
    if (a && b && a !== b) return { status: cap.status, finalUrl: final, now: `redirects to ${final}`, still: null };
  }
  return null;
}

/**
 * The guard: an issue a 404 may close must say, in its own words, that the page exists / is reachable when it should
 * not be. Anything else (text, images, links, tags on the page) is never "fixed" because the page is gone.
 */
const REACHABLE_RE = new RegExp([
  "publicly (?:reachable|accessible|available|visible|live)",
  "(?:is|are|still|remains?) (?:live|published|public|reachable|accessible)\\b",
  "should(?: not|n't) (?:exist|be (?:live|public|published|reachable|accessible|indexed))",
  "left-?over", "orphan(?:ed)? page", "(?:test|staging|draft|duplicate|placeholder|unused|demo|sample) page",
  "still returns 200",
].join("|"), "i");

function reachabilityIssue(item) {
  return REACHABLE_RE.test(`${item.problem} ${item.evidence || ""}`);
}

const GONE_KINDS = ["should_not_exist", "page_broken", "content"];

const GONE_SCHEMA = {
  type: "object",
  properties: {
    verdicts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          issue_key: { type: "string" },
          kind: { type: "string", enum: GONE_KINDS },
          reason: { type: "string" },
        },
        required: ["issue_key", "kind", "reason"],
      },
    },
  },
  required: ["verdicts"],
};

const GONE_SYSTEM = [
  "You recheck website issues that a support team says they fixed. The page the issues were raised on no longer answers",
  "at its address (it returns 404 / 410, or it now redirects to another page). Sort each listed issue by what its problem is about:",
  "- should_not_exist: the problem IS that this page or URL exists or can be reached, and it should not (a public checkout or cart page",
  "  on a site that does not sell online, a leftover / test / staging / draft / duplicate page that is live, an orphan page that is indexed).",
  "- page_broken: the problem is that this page itself is broken: it returns 404 / an error, or it is a dead page visitors are sent to.",
  "- content: the problem is about something ON the page (text, spelling, images, links, buttons, forms, SEO tags, layout, speed).",
  "  If unsure, choose content.",
  "The reason is ONE sentence, under 200 characters, saying which part of the problem decided the category.",
].join("\n");

function gonePrompt(url, gone, items) {
  return [
    `Page: ${url}`,
    gone.finalUrl ? `Now: HTTP ${gone.status}, the page redirects to ${gone.finalUrl}` : `Now: HTTP ${gone.status} (the page is not there any more)`,
    "",
    "Issues raised on this page (as the scan bot reported them before the fix):",
    ...items.map((i) => [
      `### ${i.key} (check ${i.checkId || "?"})`,
      `Problem: ${i.problem}`,
      i.evidence ? `Evidence then: ${i.evidence}` : "",
    ].filter(Boolean).join("\n")),
    "",
    `Answer with one category per issue key: ${items.map((i) => i.key).join(", ")}.`,
  ].join("\n");
}

/**
 * Claude's categories -> verdicts for a gone page. Fixed only for should_not_exist AND the guard; still there only for
 * page_broken while the page still 404s / 410s; everything else (content, missing, unknown) is couldn't check.
 */
function goneVerdicts(items, answer, gone) {
  const byKey = new Map();
  for (const v of (answer && Array.isArray(answer.verdicts) ? answer.verdicts : [])) {
    if (v && v.issue_key) byKey.set(String(v.issue_key).trim().toUpperCase(), v);
  }
  return items.map((i) => {
    const kind = (byKey.get(i.key.toUpperCase()) || {}).kind;
    if (kind === "should_not_exist" && reachabilityIssue(i)) {
      return { key: i.key, verdict: "fixed", reason: `Page now ${gone.now}, so it is no longer reachable.` };
    }
    if (kind === "page_broken" && gone.still) {
      return { key: i.key, verdict: "still_present", reason: `Page ${gone.still}, so it is still broken.` };
    }
    return { key: i.key, verdict: "unsure", reason: gone.finalUrl
      ? `The page now redirects to ${gone.finalUrl}, so the fix could not be checked.`
      : `The page answered HTTP ${gone.status}, so the fix could not be checked.` };
  });
}

// ---- Claude ----------------------------------------------------------------------------------------------------------

const SCHEMA = {
  type: "object",
  properties: {
    verdicts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          issue_key: { type: "string" },
          verdict: { type: "string", enum: VERDICTS },
          reason: { type: "string" },
        },
        required: ["issue_key", "verdict", "reason"],
      },
    },
  },
  required: ["verdicts"],
};

const SYSTEM = [
  "You recheck website issues that a support team says they fixed. For each listed issue decide, from the page evidence only:",
  "- fixed: the evidence clearly shows the problem is gone (the wrong text is no longer in the page, the missing element is now there, the broken link now points somewhere else).",
  "- still_present: the evidence clearly shows the problem is still there.",
  "- unsure: the evidence cannot settle it (the issue is about something this page read cannot show, like speed, analytics, behaviour after a click, or another page).",
  "Rules: judge only the listed issues; never mention new problems. Do not assume a fix because nothing looks wrong: 'fixed' needs positive proof.",
  "The reason is ONE sentence, under 200 characters, and must quote or name what you saw on the page now (for example: title now reads \"Office Tour of Smiles of Chandler\"; \"Tuseday\" is still in the Opening Hours list).",
].join("\n");

function prompt(capture, items) {
  return [
    `Page: ${capture.url}`,
    "",
    "Issues to recheck (as the scan bot reported them before the fix):",
    ...items.map((i) => [
      `### ${i.key} (check ${i.checkId || "?"})`,
      `Problem: ${i.problem}`,
      i.evidence ? `Evidence then: ${i.evidence}` : "",
      i.fix ? `Fix asked for: ${i.fix}` : "",
    ].filter(Boolean).join("\n")),
    "",
    "What the page shows now:",
    evidenceText(capture, items),
    "",
    `Answer with one verdict per issue key: ${items.map((i) => i.key).join(", ")}.`,
  ].join("\n");
}

/** Claude's answer → one verdict per item. Anything missing, unknown or without a reason is unsure. */
function normalizeVerdicts(items, answer) {
  const byKey = new Map();
  for (const v of (answer && Array.isArray(answer.verdicts) ? answer.verdicts : [])) {
    if (v && v.issue_key) byKey.set(String(v.issue_key).trim().toUpperCase(), v);
  }
  return items.map((i) => {
    const v = byKey.get(i.key.toUpperCase());
    if (!v) return { key: i.key, verdict: "unsure", reason: "Claude gave no verdict for this issue." };
    const verdict = VERDICTS.includes(v.verdict) ? v.verdict : "unsure";
    const reason = str(v.reason, 300);
    if (!reason) return { key: i.key, verdict: "unsure", reason: "Claude gave a verdict without saying what it saw, so it is not counted." };
    return { key: i.key, verdict, reason };
  });
}

/** One verdict across the bases checked (live, and beta when given): fixed only when fixed everywhere. */
function combine(perBase) {
  if (perBase.length === 1) return { verdict: perBase[0].verdict, reason: perBase[0].reason };
  const still = perBase.find((x) => x.verdict === "still_present");
  if (still) return { verdict: "still_present", reason: `${still.label}: ${still.reason}` };
  if (perBase.every((x) => x.verdict === "fixed")) return { verdict: "fixed", reason: perBase.map((x) => `${x.label}: ${x.reason}`).join(" ") };
  const u = perBase.find((x) => x.verdict !== "fixed");
  return { verdict: "unsure", reason: `${u.label}: ${u.reason}` };
}

// ---- the run --------------------------------------------------------------------------------------------------------

/**
 * Rechecks one TED request. deps:
 *   capture(url) -> {url, status, finalUrl, html, views:{desktop, mobile}, error?}
 *   judge(parts, schema, opts) -> Claude's structured answer
 *   progress({stage, stageLabel, pagesDone, pagesTotal, currentPage, message})  (errors are ignored)
 * Returns TED's result body.
 */
async function runRecheck(req, deps) {
  const verdicts = new Map();   // key -> [{label, verdict, reason}]
  const add = (key, label, verdict, reason) => { if (!verdicts.has(key)) verdicts.set(key, []); verdicts.get(key).push({ label, verdict, reason }); };
  const checkable = [];
  for (const i of req.items) {
    const why = uncheckable(i);
    if (why) add(i.key, "", "unsure", why); else checkable.push(i);
  }
  const byPage = new Map();
  for (const i of checkable) { if (!byPage.has(i.pagePath)) byPage.set(i.pagePath, []); byPage.get(i.pagePath).push(i); }
  const bases = [{ label: "Live", url: req.siteUrl }, ...(req.betaUrl ? [{ label: "Beta", url: req.betaUrl }] : [])];
  const total = byPage.size * bases.length;
  const pages = [];
  let done = 0;
  const tell = (p) => Promise.resolve().then(() => deps.progress(p)).catch(() => {});

  for (const [path, items] of byPage) {
    for (const base of bases) {
      const url = pageUrl(base.url, path);
      await tell({ stage: "capture", stageLabel: "Reading the page", pagesDone: done, pagesTotal: total, currentPage: url,
        message: `Opening ${url} (desktop and mobile)` });
      let cap;
      try { cap = await deps.capture(url); } catch (e) { cap = { url, status: 0, error: String(e.message || e).slice(0, 200), views: {} }; }
      const gone = cap.error ? null : goneOf(cap, url);
      const loaded = !cap.error && cap.status > 0 && cap.status < 400 && cap.views.desktop && !cap.views.desktop.error;
      pages.push({ url, status: cap.status || 0, ...(gone && gone.finalUrl ? { finalUrl: gone.finalUrl } : {}),
        ...(loaded ? {} : { error: cap.error || `HTTP ${cap.status}` }) });
      if (gone) {
        // The page is not there: Claude sorts the issues by what they are about; goneVerdicts decides the verdict.
        await tell({ stage: "judge", stageLabel: "Claude is comparing", pagesDone: done, pagesTotal: total, currentPage: url,
          message: `The page ${gone.now}: checking what that means for ${items.length} issue${items.length === 1 ? "" : "s"}` });
        try {
          const answer = await deps.judge([{ text: gonePrompt(url, gone, items) }], GONE_SCHEMA,
            { system: GONE_SYSTEM, lane: "background", label: "cro-recheck", timeoutMs: 300000 });
          goneVerdicts(items, answer, gone).forEach((v) => add(v.key, base.label, v.verdict, v.reason));
        } catch (e) {
          const why = `The page ${gone.now} and Claude could not judge what that means (${String(e.message || e).slice(0, 120)}).`;
          items.forEach((i) => add(i.key, base.label, "unsure", why));
        }
      } else if (!loaded) {
        const why = cap.status >= 400 ? `The page answered HTTP ${cap.status}, so the fix could not be checked.`
          : `The page did not load (${cap.error || (cap.views.desktop && cap.views.desktop.error) || "no answer"}), so the fix could not be checked.`;
        items.forEach((i) => add(i.key, base.label, "unsure", why));
      } else {
        await tell({ stage: "judge", stageLabel: "Claude is comparing", pagesDone: done, pagesTotal: total, currentPage: url,
          message: `Checking ${items.length} issue${items.length === 1 ? "" : "s"} on ${url}` });
        try {
          const answer = await deps.judge([{ text: prompt(cap, items) }], SCHEMA,
            { system: SYSTEM, lane: "background", label: "cro-recheck", timeoutMs: 300000 });
          normalizeVerdicts(items, answer).forEach((v) => add(v.key, base.label, v.verdict, v.reason));
        } catch (e) {
          const why = `Claude could not judge this page (${String(e.message || e).slice(0, 120)}).`;
          items.forEach((i) => add(i.key, base.label, "unsure", why));
        }
      }
      done++;
    }
  }

  const rechecked = req.items.map((i) => {
    const c = combine(verdicts.get(i.key));
    return {
      issue_key: i.key, verdict: c.verdict, reason: c.reason,
      // TED fixes an issue only on an explicit false; unsure is null, which TED records as "couldn't check".
      still_present: c.verdict === "fixed" ? false : c.verdict === "still_present" ? true : null,
      page_path: i.pagePath,
    };
  });
  return { status: "done", site: req.siteUrl, pages, issues: [], rechecked, reporter: "buildtool" };
}

/** Summary line for logs and the last progress message. */
function summary(result) {
  const n = (v) => result.rechecked.filter((r) => r.verdict === v).length;
  return `${n("fixed")} fixed, ${n("still_present")} still there, ${n("unsure")} couldn't check`;
}

// ---- queue ----------------------------------------------------------------------------------------------------------

/**
 * One recheck at a time, in arrival order. A scan TED already sent is not queued twice. While a request waits or
 * runs, a heartbeat keeps TED's 10-minute stall timer from failing it. A result TED cannot take right now (TED restarting
 * or deploying: network error, HTTP 5xx / 429) is posted again a few times instead of being lost; a 4xx is not retried.
 * deps: run(request) -> result, post(path, body) -> Promise, heartbeatMs, resultRetryMs (waits between tries), log
 */
function createQueue(deps) {
  const waiting = [];
  const known = new Set();
  let current = null;
  const beatMs = deps.heartbeatMs || 60000;
  const log = deps.log || (() => {});

  const progress = (scanId, p) => deps.post(`/api/cro-scans/${scanId}/progress`, { status: "running", ...p });
  const retryMs = deps.resultRetryMs || [5000, 15000, 30000, 60000, 60000];

  async function postResult(scanId, body) {
    for (let i = 0; ; i++) {
      try {
        return await deps.post(`/api/cro-scans/${scanId}/result`, body);
      } catch (e) {
        if (i >= retryMs.length || /^HTTP 4\d\d/.test(String(e && e.message))) throw e;
        log(`cro recheck: scan ${scanId}: TED did not take the result (${e.message}), trying again in ${Math.round(retryMs[i] / 1000)}s`);
        await new Promise((r) => setTimeout(r, retryMs[i]));
      }
    }
  }

  async function pump() {
    if (current || !waiting.length) return;
    current = waiting.shift();
    const req = current;
    let last = { stage: "capture", stageLabel: "Starting", pagesDone: 0, pagesTotal: 0, message: "Recheck started in the build tool" };
    const beat = setInterval(() => progress(req.scanId, last).catch(() => {}), beatMs);
    try {
      const result = await deps.run(req, (p) => { last = p; return progress(req.scanId, p); });
      await postResult(req.scanId, result);
      log(`cro recheck: scan ${req.scanId} ${req.siteUrl}: ${summary(result)}`);
    } catch (e) {
      log(`cro recheck: scan ${req.scanId} failed: ${e.message}`);
      await postResult(req.scanId,
        { status: "failed", error: `The build tool could not finish the recheck: ${String(e.message || e).slice(0, 200)}` }).catch(() => {});
    } finally {
      clearInterval(beat);
      known.delete(req.scanId);
      current = null;
      setImmediate(pump);
    }
  }

  return {
    /** Adds a parsed request; false when that scan is already waiting or running. */
    add(req) {
      if (known.has(req.scanId)) return false;
      known.add(req.scanId);
      waiting.push(req);
      progress(req.scanId, { stage: "queued", stageLabel: "Waiting in the build tool", pagesDone: 0, pagesTotal: 0,
        message: waiting.length > 1 || current ? `Waiting behind ${waiting.length - 1 + (current ? 1 : 0)} recheck(s)` : "Starting" }).catch(() => {});
      // While it waits, the heartbeat of the running one does not cover it: give it its own until it starts.
      const waitBeat = setInterval(() => {
        if (!waiting.includes(req)) return clearInterval(waitBeat);
        progress(req.scanId, { stage: "queued", stageLabel: "Waiting in the build tool", pagesDone: 0, pagesTotal: 0,
          message: "Waiting for the recheck ahead of it" }).catch(() => {});
      }, beatMs);
      setImmediate(pump);
      return true;
    },
    status() { return { running: current ? current.scanId : null, waiting: waiting.map((r) => r.scanId) }; },
  };
}

module.exports = {
  checkSecret, parseRequest, pageUrl, uncheckable, quotesOf, quoteHits, headInfo, outline, evidenceText, prompt,
  normalizeVerdicts, combine, runRecheck, summary, createQueue, SCHEMA, SYSTEM, MAX_ITEMS,
  goneOf, goneVerdicts, gonePrompt, reachabilityIssue, GONE_SCHEMA, GONE_SYSTEM,
};
