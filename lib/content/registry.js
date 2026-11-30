"use strict";
// The page content registry: what pages a client's beta site has, what each says (as sections,
// per version), and what the content team has approved. Written whenever a job stores a page
// (lib/history/db.js savePage), read by TED through two views (migrations/009), and changed by
// TED only through approve / unapprove here.
//
// Measurement, not writing: this file extracts and compares text. It never writes copy — the
// agents do, from prompts that are handed the approved content (approvedContent below).

const crypto = require("crypto");
const { isPlaceholderHtml } = require("../placeholder");

const CORE = new Set(["home", "index", "about", "contact", "services"]);

/** Which group a page belongs to. Decided here, by the tool that built it. */
function groupOf(slug) {
  const s = String(slug || "").toLowerCase();
  if (CORE.has(s)) return "core";
  if (/(^|-)blog(-|$)|^post-|^article-/.test(s)) return "blog";
  if (/before-?(and-)?after|results-gallery/.test(s)) return "before_after";
  if (/(^|-)treatments?(-|$)/.test(s)) return "treatments";
  return "services";
}

// The named entities page builders write for typography. Until 2026-11-21 every one of them became a space,
// so TED showed "Laura s transition" for Laura&rsquo;s and dropped &reg; (Contour content test).
const ENTITIES = {
  rsquo: "’", lsquo: "‘", sbquo: "‚", rdquo: "”", ldquo: "“", bdquo: "„",
  reg: "®", trade: "™", copy: "©", hellip: "…", ndash: "–", mdash: "—",
  bull: "•", middot: "·", laquo: "«", raquo: "»", deg: "°", times: "×",
  frac12: "½", frac14: "¼", frac34: "¾", prime: "′", Prime: "″",
};
// Symbols the old decoder read as a space: a stored text and a new reading that differ only in these (and in
// spacing) are the same words — see sameWords in recordPage.
const TYPOGRAPHY = new RegExp(`[\\s'"${Object.values(ENTITIES).join("")}]+`, "g");
const decode = (s) => String(s)
  .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&quot;/gi, "\"").replace(/&#0?39;|&apos;/gi, "'")
  .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&([a-z][a-z0-9]*);/gi, (_, name) => ENTITIES[name] || " ");
const clean = (s) => decode(String(s).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
/** Formatting-insensitive form: the same words read the same whatever the markup or punctuation. */
const norm = (s) => String(s).toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9$%]+/g, " ").trim();
/** A table row (or a fragment of one) as text: its cells, joined. */
function rowText(html) {
  const cells = [...String(html).matchAll(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => clean(m[2])).filter(Boolean);
  return cells.length ? cells.join(" · ") : clean(html);
}

/** What a plan's before/after says as page text: agents sometimes quote the HTML they edit. */
function asText(s) {
  const v = String(s || "");
  if (!/<[a-z][^>]*>/i.test(v)) return v.trim();
  return /<(td|th)\b/i.test(v) ? rowText(v) : clean(v);
}

const hash = (s) => crypto.createHash("sha1").update(norm(s)).digest("hex").slice(0, 16);

/**
 * A page's content as ordered sections: TITLE, then H1/H2 headings and the paragraphs and list
 * items under them. Header, footer, nav, scripts and styles are not content.
 * section_id = kind + position among its kind + heading words; a paragraph's id hangs off the
 * heading it sits under, so an edit to one paragraph does not shift every id after it.
 */
const contentOnly = (html) => String(html || "")
  .replace(/<!--[\s\S]*?-->/g, " ")
  .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ")
  .replace(/<(header|footer|nav)\b[\s\S]*?<\/\1>/gi, " ");

/**
 * Every word the page shows (header, footer and nav aside), as one BODY section — the live side of
 * missingOnLive. Page builders put text in <div>/<span> widgets that extractSections does not read
 * (Elementor turned a table into heading widgets on tedtest's About page), so comparing against the
 * extracted sections called words missing that the page plainly shows.
 */
function pageText(html) {
  return [{ kind: "BODY", text: clean(contentOnly(html)) }];
}

/**
 * Whether a live page read by a sync can be recorded as the next version of the registry page `slug`: the address it
 * ended on (after redirects) is that slug, plain or under a prefix such as /portfolio/; it is a real page (an H1 and at
 * least three sections), not an empty placeholder. Anything else keeps the old behaviour: flagged, not recorded.
 */
function recordableFromBeta(slug, got) {
  if (!got || !got.html || !got.url) return false;
  let landed;
  try { landed = new URL(got.url).pathname.replace(/\/+$/, "").split("/").pop() || "home"; } catch { return false; }
  if (landed !== String(slug)) return false;
  if (isPlaceholderHtml(got.html)) return false;
  const sections = extractSections(got.html);
  return sections.length >= 3 && sections.some((s) => s.kind === "H1");
}

/**
 * Whether a page's stored sections and a new reading of it are the same words in the same places, differing only in
 * spacing and the typographic symbols the old decoder blanked. Commas, periods, digits and letters must match, so a
 * real edit ("$1,500" → "$15.00", a reworded line) is still a new version.
 */
function sameWords(before, sections) {
  if (!before.length || before.length !== sections.length) return false;
  const bare = (t) => String(t == null ? "" : t).replace(TYPOGRAPHY, "");
  return before.every((r, k) => r.section_id === sections[k].section_id && bare(r.text) === bare(sections[k].text));
}

function extractSections(html) {
  const doc = contentOnly(html);
  const out = [];
  const seen = new Set();
  const push = (kind, id, text) => {
    let sid = id, n = 2;
    while (seen.has(sid)) sid = `${id}-${n++}`;
    seen.add(sid);
    out.push({ position: out.length, section_id: sid, kind, text, text_hash: hash(text) });
  };
  const title = (String(html || "").match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  if (title && clean(title)) push("TITLE", "title", clean(title));
  let heading = "top", hCount = 0, pCount = 0;
  const lastText = new Set();
  for (const m of doc.matchAll(/<(h1|h2|h3|h4|p|li|blockquote|tr)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const tag = m[1].toLowerCase();
    // A table row is one section, its cells joined — prices and comparisons live in tables.
    const text = tag === "tr" ? rowText(m[2]) : clean(m[2]);
    if (text.length < 2) continue;
    if (/^h[1-4]$/.test(tag)) {
      const kind = tag === "h1" ? "H1" : "H2";
      hCount++; pCount = 0;
      heading = `${kind.toLowerCase()}-${String(hCount).padStart(2, "0")}-${slugify(text)}`;
      push(kind, heading, text);
    } else {
      // A paragraph that only repeats the previous one (nested <li><p>) is one section, not two.
      const k = norm(text);
      if (lastText.has(k)) continue;
      lastText.add(k);
      pCount++;
      push("BODY", `${heading}-p${pCount}`, text);
    }
  }
  return out;
}

function titleOf(html, slug) {
  const h1 = (String(html || "").match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || [])[1];
  const t = (String(html || "").match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  const pick = clean(t || "").split(/\s[|–—-]\s/)[0] || clean(h1 || "");
  return pick || String(slug || "").replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function pageUrl(betaSiteUrl, slug) {
  const base = String(betaSiteUrl || "").replace(/\/+$/, "");
  if (!base) return "";
  return slug === "home" || slug === "index" ? `${base}/` : `${base}/${slug}/`;
}

/**
 * Recorded sections that the live page no longer shows. A section counts as shown when at least
 * `threshold` of its word pairs appear on the live page, in any section — the live page also has
 * the theme's menus and widgets, so only this direction means anything.
 * Measured 2026-10-03 on tedtest (10 pages, 510 sections, nobody had edited): 504 matched at 0.90
 * or more; a rewritten paragraph matched at 0.00 in all 10 trials. 0.5 sits well between.
 */
function missingOnLive(recorded, liveSections, threshold = 0.5) {
  const words = (s) => norm(s).split(" ").filter(Boolean);
  const pairsOf = (s) => { const w = words(s); return new Set(w.slice(1).map((x, i) => w[i] + " " + x)); };
  const live = new Set();
  for (const s of liveSections) for (const p of pairsOf(s.text)) live.add(p);
  return recorded.filter((s) => s.kind !== "TITLE" && words(s.text).length >= 4).filter((s) => {
    const p = pairsOf(s.text);
    let n = 0;
    for (const x of p) if (live.has(x)) n++;
    return n / p.size < threshold;
  });
}

/** Share of the live page's word pairs that the recorded version also has (0..1). */
function similarity(aSections, bSections) {
  const pairs = (secs) => {
    const w = norm(secs.map((s) => s.text).join(" ")).split(" ").filter(Boolean);
    return new Set(w.slice(1).map((x, i) => w[i] + " " + x));
  };
  const a = pairs(aSections), b = pairs(bSections);
  if (!a.size && !b.size) return 1;
  let both = 0;
  for (const p of b) if (a.has(p)) both++;
  return both / Math.max(a.size, b.size);
}

/**
 * @param {object} d
 * @param {Function} d.q             (sql, params) => Promise<{rows}> | null — lib/history/db.js q
 * @param {Function} [d.onEvent]     ({event, clientKey, tedClientId, jobId, source, pages}) => void
 * @param {number}   [d.quietMs]     how long after a generation's last page its event goes out
 */
function createRegistry(d) {
  const { q } = d;
  let onEvent = d.onEvent || (() => {});
  const pending = new Map();   // genId -> { meta, added: Map, changed: Map, timer }

  async function genMeta(genId) {
    const r = await q(
      `SELECT g.id, g.version, g.engine, g.job_draft_id, c.id AS client_id, c.client_key, c.beta_site_url, c.ted_client_id
         FROM generations g JOIN clients c ON c.id = g.client_id WHERE g.id = $1`, [genId]);
    return r && r.rows[0] ? r.rows[0] : null;
  }

  /**
   * Record one page's content as a version of its registry page. The registry counts its own
   * versions: a new one only when the words change (a restyle that keeps every word adds none).
   * Approval follows the words: a section whose text was approved before stays approved, even if
   * it moved; a changed or new section goes back to review.
   * meta: generation info (from genId), or given directly for pages read off the beta site.
   */
  async function recordPage({ genId, slug, html, meta: given, source, batch }) {
    // The Design Agent's brand guide page shows the design; it has no content to approve.
    if (slug === "brand-guide") return null;
    const meta = given || await genMeta(genId);
    if (!meta || !slug) return null;
    const sections = extractSections(html);
    const by = source || `${meta.engine || "job"}:${meta.job_draft_id || ""}`;
    const up = await q(
      `INSERT INTO content_pages (client_id, slug, title, url, group_key, current_version, created_by)
       VALUES ($1, $2, $3, $4, $5, 0, $6)
       ON CONFLICT (client_id, slug) DO UPDATE SET title = EXCLUDED.title, url = EXCLUDED.url
       RETURNING id, current_version, status, (xmax = 0) AS inserted`,
      [meta.client_id, slug, titleOf(html, slug), pageUrl(meta.beta_site_url, slug), groupOf(slug), by]);
    if (!up || !up.rows[0]) return null;
    const page = up.rows[0];
    const prev = await q(
      `SELECT section_id, text, text_hash, approved, approved_by_email, approved_at FROM content_page_sections
        WHERE page_id = $1 AND version = $2 ORDER BY position`, [page.id, page.current_version]);
    const before = prev ? prev.rows : [];
    const sig = (list) => list.map((s) => s.text_hash).join(",");
    const unchanged = !page.inserted && page.current_version > 0 && (sig(before) === sig(sections) || sameWords(before, sections));
    // Same words, but stored as the old decoder read them ("Laura s", "Botox "): correct the text where it is, in every
    // version of the page that holds it. A new version would send an approved page back to review for a punctuation fix.
    if (unchanged) await respellInPlace(page.id, before, sections);
    const row = { kind: page.inserted ? "added" : unchanged ? "unchanged" : "changed", pageId: Number(page.id), slug,
      title: titleOf(html, slug), group: groupOf(slug), version: page.current_version };
    if (!unchanged) {
      const version = page.current_version + 1;
      const approvedByHash = new Map(before.filter((r) => r.approved).map((r) => [r.text_hash, r]));
      let all = sections.length > 0;
      for (const s of sections) {
        const was = approvedByHash.get(s.text_hash);
        if (!was) all = false;
        await q(
          `INSERT INTO content_page_sections (page_id, version, position, section_id, kind, text, text_hash, approved, approved_by_email, approved_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (page_id, version, section_id) DO NOTHING`,
          [page.id, version, s.position, s.section_id, s.kind, s.text, s.text_hash, !!was, was ? was.approved_by_email : null, was ? was.approved_at : null]);
      }
      await q(
        `UPDATE content_pages SET current_version = $2, updated_at = now(), removed_at = NULL, outside_edit_detected_at = NULL,
                status = $3::text, created_by = CASE WHEN current_version = 0 THEN $4 ELSE created_by END,
                approved_by_email = CASE WHEN $3::text = 'approved' THEN approved_by_email END,
                approved_at = CASE WHEN $3::text = 'approved' THEN approved_at END
          WHERE id = $1`,
        [page.id, version, all ? "approved" : "pending_review", by]);
      await noteVersion(page.id, version, by);
      row.version = version;
    } else if (page.status === "removed" || page.status === "outside_edit") {
      // The page is back, or the beta site matches what the tools wrote again.
      await q("UPDATE content_pages SET status = CASE WHEN (SELECT bool_and(approved) FROM content_page_sections WHERE page_id = $1 AND version = current_version) THEN 'approved' ELSE 'pending_review' END, removed_at = NULL, outside_edit_detected_at = NULL, updated_at = now() WHERE id = $1", [page.id]);
    }
    const key = batch || genId;
    if (key && row.kind !== "unchanged") queue(key, meta, row, by);
    return row;
  }

  function queue(key, meta, row, source) {
    let p = pending.get(key);
    if (!p) { p = { meta, source, genId: typeof key === "number" ? key : null, added: new Map(), changed: new Map(), timer: null }; pending.set(key, p); }
    (row.kind === "added" ? p.added : p.changed).set(row.slug, row);
    if (row.kind === "added") p.changed.delete(row.slug);
    clearTimeout(p.timer);
    // Service pages are saved onto the core build's generation after it finished, so there is no
    // second finishGeneration to flush on: go out once the batch has been quiet a while.
    p.timer = setTimeout(() => flush(key).catch(() => {}), d.quietMs || 20000);
    if (p.timer.unref) p.timer.unref();
  }

  /** One event per kind per batch (a generation, or one refresh), so TED posts one summary, not one per page. */
  async function flush(key) {
    const p = pending.get(key);
    if (!p) return;
    pending.delete(key);
    clearTimeout(p.timer);
    const fresh = p.genId ? await genMeta(p.genId).catch(() => null) : null;
    const meta = fresh || p.meta;
    const base = { clientKey: meta.client_key, tedClientId: meta.ted_client_id ? Number(meta.ted_client_id) : null,
      jobId: meta.job_draft_id || null, source: p.source };
    const strip = (r) => ({ page_id: r.pageId, slug: r.slug, title: r.title, group_key: r.group });
    if (p.added.size) await onEvent({ ...base, event: "pages.added", pages: [...p.added.values()].map(strip) });
    if (p.changed.size) await onEvent({ ...base, event: "pages.changed", pages: [...p.changed.values()].map(strip) });
  }

  /** Why this version exists (migration 011); never fails the write that made the version. */
  async function noteVersion(pageId, version, source) {
    try {
      await q("INSERT INTO content_page_versions (page_id, version, source) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
        [pageId, version, source || null]);
    } catch (e) { /* the version itself is what matters */ }
  }

  /**
   * The stored text of a page where `sections` (a new reading of it) differs only in spelling — same section count,
   * same section ids, and sameWords — corrected in every version that holds the old spelling. Approvals, versions and
   * status are untouched. Returns how many sections were corrected (0 when the words differ: that is a real edit).
   */
  async function respellInPlace(pageId, before, sections) {
    if (before.length !== sections.length) return 0;
    if (!before.every((r, k) => r.section_id === sections[k].section_id && (r.text_hash === sections[k].text_hash || sameWords([r], [sections[k]])))) return 0;
    let n = 0;
    for (const [k, s] of sections.entries()) {
      const old = before[k];
      if (old.text === s.text) continue;
      await q(`UPDATE content_page_sections SET text = $1, text_hash = $2 WHERE page_id = $3 AND text_hash = $4 AND text = $5`,
        [s.text, s.text_hash, pageId, old.text_hash, old.text]);
      n++;
    }
    return n;
  }

  async function currentSections(pageId) {
    const r = await q(
      `SELECT s.* FROM content_page_sections s JOIN content_pages p ON p.id = s.page_id AND s.version = p.current_version
        WHERE p.id = $1 ORDER BY s.position`, [pageId]);
    return r ? r.rows : [];
  }

  /**
   * onSite(text) — optional: does the live beta page show this text? Lets a change the registry
   * cannot place still land when the site confirms it (see insertAfter).
   *
   * The Content Agent changed a page in the repo: apply its approved plan (each change's exact
   * `before` → `after`) to the page's reviewed text as the next version. Not read back from the
   * live WordPress page, whose theme puts menus, breadcrumbs and footer columns in plain divs that
   * would all land in review as new text. A change whose `before` is in no section is returned in
   * `unplaced` (nothing is guessed); an empty `after` removes the text.
   */
  /**
   * A page as the beta site shows it now, recorded as its next version. After a Content Agent edit
   * the live page is the truth: replaying the edit's before → after on the stored text missed
   * whenever the stored text was not what the site showed (Elevate /aesthetics, 2026-10-20: the
   * registry held a 13 Oct draft saying "in Zionsville"; the edit changed the site's "Zionsville,
   * Indiana", so TED kept showing Zionsville after the site said Carmel).
   */
  async function recordLive({ clientKey: key, slug, html, source, batch }) {
    const r = await q(
      `SELECT c.id AS client_id, c.client_key, c.beta_site_url, c.ted_client_id
         FROM clients c JOIN content_pages p ON p.client_id = c.id WHERE c.client_key = $1 AND p.slug = $2`, [key, slug]);
    const c = r && r.rows[0];
    if (!c || !html) return null;
    return recordPage({ slug, html, source, batch, meta: { ...c, engine: "content_agent", job_draft_id: source } });
  }

  async function applyChanges({ clientKey: key, slug, changes, source, batch, onSite }) {
    const r = await q(
      `SELECT p.id, p.current_version, p.status, p.title, p.group_key, c.id AS client_id, c.client_key, c.beta_site_url, c.ted_client_id
         FROM content_pages p JOIN clients c ON c.id = p.client_id WHERE c.client_key = $1 AND p.slug = $2`, [key, slug]);
    const page = r && r.rows[0];
    if (!page) return { slug, kind: "unknown", unplaced: changes };
    const before = await currentSections(page.id);
    const next = before.map((s) => ({ ...s }));
    const unplaced = [];
    let added = 0;
    for (const c of changes) {
      const was = asText(c.before);
      const now = asText(c.after);
      // A quote with no words (only punctuation) matches nothing — norm() of it is "", which every text "includes".
      let i = was && norm(was) ? next.findIndex((s) => s.text.includes(was) || norm(s.text).includes(norm(was))) : -1;
      // The agent quotes the paragraph as the beta site shows it. When the registry holds that
      // paragraph split over several sections, or only its start (a sentence added later by a
      // run that did not record it), the whole of what it quoted is still one paragraph: the
      // section it starts with, and any that follow inside the quote, become the new text.
      let span = 1;
      if (i < 0 && was) {
        const W = norm(was);
        i = next.findIndex((s) => norm(s.text).length >= 30 && W.startsWith(norm(s.text)));
        if (i >= 0) {
          while (i + span < next.length && norm(next[i + span].text) && W.includes(norm(next[i + span].text))) span++;
        }
      }
      if (i < 0) {
        // Text the registry never held (a table it did not track, or a run that was not
        // recorded). The beta site shows the new text now, so it goes into the version as
        // its own part, under the heading the change names — dropping it would hide a live
        // change from review.
        // Only when the live page shows the new text: a quote that matches nothing and is not
        // on the site either is a mistake to report, not text to invent.
        if (now && typeof onSite === "function" && onSite(now)) {
          const at = insertAfter(next, c.section);
          // A table row quoted from its second cell on ("'Botox and Dysport' row") reads as nothing
          // without its name: put the row's name first, as the page shows it.
          const label = (String(c.section || "").match(/['"“‘]([^'"”’]{2,60})['"”’]\s+row/i) || [])[1];
          const text = label && now.includes(" · ") && !norm(now).startsWith(norm(label)) ? `${label} · ${now}` : now;
          next.splice(at + 1, 0, { kind: "BODY", section_id: `agent-${hash(text)}`, text, text_hash: hash(text), approved: false });
          added++;
        } else unplaced.push(c);
        continue;
      }
      if (span > 1 || !next[i].text.includes(was) && !norm(next[i].text).includes(norm(was))) {
        if (!now) { next.splice(i, span); continue; }
        next[i].text = now;
        next[i].text_hash = hash(now);
        next.splice(i + 1, span - 1);
        continue;
      }
      if (!now && norm(next[i].text) === norm(was)) { next.splice(i, 1); continue; }
      next[i].text = next[i].text.includes(was) ? next[i].text.replace(was, now) : now;
      next[i].text_hash = hash(next[i].text);
    }
    const sig = (list) => list.map((s) => s.text_hash).join(",");
    if (sig(next) === sig(before)) return { slug, kind: "unchanged", unplaced, added };
    const version = page.current_version + 1;
    const approvedByHash = new Map(before.filter((s) => s.approved).map((s) => [s.text_hash, s]));
    let all = next.length > 0;
    for (const [position, s] of next.entries()) {
      const was = approvedByHash.get(s.text_hash);
      if (!was) all = false;
      await q(
        `INSERT INTO content_page_sections (page_id, version, position, section_id, kind, text, text_hash, approved, approved_by_email, approved_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (page_id, version, section_id) DO NOTHING`,
        [page.id, version, position, s.section_id, s.kind, s.text, s.text_hash, !!was, was ? was.approved_by_email : null, was ? was.approved_at : null]);
    }
    await q(
      `UPDATE content_pages SET current_version = $2, updated_at = now(), outside_edit_detected_at = NULL, status = $3::text,
              approved_by_email = CASE WHEN $3::text = 'approved' THEN approved_by_email END,
              approved_at = CASE WHEN $3::text = 'approved' THEN approved_at END
        WHERE id = $1`, [page.id, version, all ? "approved" : "pending_review"]);
    await noteVersion(page.id, version, source);
    const row = { kind: "changed", pageId: Number(page.id), slug, title: page.title, group: page.group_key, version };
    queue(batch || source, { ...page, job_draft_id: source }, row, source);
    return { ...row, unplaced, added };
  }

  /**
   * Where a new part goes: after the last part under the heading the plan names (its quoted
   * words, e.g. "Compare treatments table, 'Botox and Dysport' row"), else at the end.
   */
  function insertAfter(list, where) {
    const label = String(where || "");
    // "Compare treatments table, 'Botox and Dysport' row": the row's own name says which row,
    // not where the table is — matching it put rows under that treatment's section.
    const rowName = (label.match(/['"“‘]([^'"”’]{2,60})['"”’]\s+row/i) || [])[1] || "";
    const rest = norm(rowName ? label.replace(rowName, " ") : label);
    const GENERIC = new Set(["table", "row", "rows", "column", "cell", "cells", "header", "new", "blank", "the", "and", "for", "under", "after", "before", "with", "section", "page", "text", "paragraph", "line", "part"]);
    const words = [...new Set(rest.split(" ").filter((w) => w.length > 2 && !GENERIC.has(w)))];
    const quoted = [...label.matchAll(/['"“‘]([^'"”’]{3,})['"”’]/g)].map((m) => norm(m[1])).filter((q) => q !== norm(rowName));
    let h = -1, best = 0;
    list.forEach((s, k) => {
      if (s.kind !== "H1" && s.kind !== "H2") return;
      const n = norm(s.text);
      // A heading the plan quotes wins outright; otherwise the heading sharing the most words.
      const score = quoted.some((q) => n.includes(q) || q.includes(n)) ? 100 : words.filter((w) => n.split(" ").includes(w)).length;
      if (score > best || (score === best && score >= 100)) { best = score; h = k; }
    });
    if (best < 2) h = -1;
    if (h < 0) return list.length - 1;
    let k = h;
    while (k + 1 < list.length && list[k + 1].kind !== "H1" && list[k + 1].kind !== "H2") k++;
    return k;
  }

  async function pageRow(pageId) {
    const r = await q("SELECT * FROM ted_content_pages_v WHERE page_id = $1", [pageId]);
    return r && r.rows[0] ? r.rows[0] : null;
  }

  /**
   * Approve the page (no sectionIds) or some sections, at the version the person was looking at.
   * A page whose sections are all approved is approved.
   */
  async function approve({ pageId, version, sectionIds, byEmail }) {
    const page = await pageRow(pageId);
    if (!page) throw Object.assign(new Error("page not found"), { status: 404 });
    if (page.status === "removed") throw Object.assign(new Error("this page was removed from the beta site"), { status: 409 });
    if (Number(version) !== Number(page.current_version)) {
      throw Object.assign(new Error(`content changed since you opened it (v${version} → v${page.current_version}) — review the new version`), { status: 409 });
    }
    const ids = Array.isArray(sectionIds) && sectionIds.length ? sectionIds.map(String) : null;
    await q(
      `UPDATE content_page_sections SET approved = true, approved_by_email = $3, approved_at = now()
        WHERE page_id = $1 AND version = $2 AND approved = false ${ids ? "AND section_id = ANY($4)" : ""}`,
      ids ? [pageId, page.current_version, byEmail || null, ids] : [pageId, page.current_version, byEmail || null]);
    return settle(pageId, byEmail);
  }

  /** Back to review so it can be edited. No sectionIds = the whole page. */
  async function unapprove({ pageId, sectionIds }) {
    const page = await pageRow(pageId);
    if (!page) throw Object.assign(new Error("page not found"), { status: 404 });
    const ids = Array.isArray(sectionIds) && sectionIds.length ? sectionIds.map(String) : null;
    await q(
      `UPDATE content_page_sections SET approved = false, approved_by_email = NULL, approved_at = NULL
        WHERE page_id = $1 AND version = $2 ${ids ? "AND section_id = ANY($3)" : ""}`,
      ids ? [pageId, page.current_version, ids] : [pageId, page.current_version]);
    return settle(pageId, null);
  }

  async function settle(pageId, byEmail) {
    const secs = await currentSections(pageId);
    const all = secs.length > 0 && secs.every((s) => s.approved);
    await q(
      `UPDATE content_pages SET status = $2, updated_at = now(),
              approved_by_email = CASE WHEN $2 = 'approved' THEN COALESCE($3, approved_by_email) END,
              approved_at = CASE WHEN $2 = 'approved' THEN COALESCE(approved_at, now()) END
        WHERE id = $1 AND status <> 'removed'`,
      [pageId, all ? "approved" : "pending_review", byEmail || null]);
    return pageRow(pageId);
  }

  /** A page or section the content team locked: agents must not change it. */
  async function lockedSlugs(clientKey, slugs) {
    const r = await q(
      `SELECT p.slug, p.status, count(*) FILTER (WHERE s.approved) AS approved
         FROM content_pages p JOIN clients c ON c.id = p.client_id
         LEFT JOIN content_page_sections s ON s.page_id = p.id AND s.version = p.current_version
        WHERE c.client_key = $1 ${slugs && slugs.length ? "AND p.slug = ANY($2)" : ""}
        GROUP BY p.slug, p.status`, slugs && slugs.length ? [clientKey, slugs] : [clientKey]);
    return (r ? r.rows : []).filter((x) => x.status === "approved" || Number(x.approved) > 0)
      .map((x) => ({ slug: x.slug, whole: x.status === "approved" }));
  }

  /** Approved sections per page, in page order — handed to the agent as copy to keep word for word. */
  async function approvedContent(clientKey) {
    const r = await q(
      `SELECT p.slug, p.title, p.status, s.kind, s.text, s.position
         FROM content_pages p JOIN clients c ON c.id = p.client_id
         JOIN content_page_sections s ON s.page_id = p.id AND s.version = p.current_version AND s.approved
        WHERE c.client_key = $1 AND p.status <> 'removed'
        ORDER BY p.slug, s.position`, [clientKey]);
    const pages = new Map();
    for (const x of (r ? r.rows : [])) {
      if (!pages.has(x.slug)) pages.set(x.slug, { slug: x.slug, title: x.title, whole: x.status === "approved", sections: [] });
      pages.get(x.slug).sections.push({ kind: x.kind, text: x.text });
    }
    return [...pages.values()];
  }

  async function linkTedClient(clientKeyStr, tedClientId) {
    await q("UPDATE clients SET ted_client_id = $2 WHERE client_key = $1", [clientKeyStr, tedClientId]);
  }

  /**
   * Fill the registry from pages already stored (clients built before the registry existed). Only
   * pages it does not have yet: a page it has may be newer than any stored generation (the Content
   * Agent changes pages outside the page history).
   */
  async function backfill(clientKeyStr) {
    const r = await q(
      `SELECT DISTINCT ON (p.slug) p.slug, p.html_gz, g.id AS gen_id
         FROM pages p JOIN generations g ON g.id = p.generation_id JOIN clients c ON c.id = g.client_id
        WHERE c.client_key = $1
          AND NOT EXISTS (SELECT 1 FROM content_pages cp WHERE cp.client_id = c.id AND cp.slug = p.slug)
        ORDER BY p.slug, g.version DESC`, [clientKeyStr]);
    const zlib = require("zlib");
    const done = [];
    for (const x of (r ? r.rows : [])) {
      done.push(await recordPage({ genId: x.gen_id, slug: x.slug, html: zlib.gunzipSync(x.html_gz).toString("utf8") }));
    }
    return done.filter(Boolean);
  }

  /**
   * Compare each page with what the beta site shows now. Gone → removed. Different words →
   * changed outside the tools (someone edited in WordPress), flagged for review — not recorded,
   * because nobody here wrote it. `threshold` is the share of word pairs that must match.
   */
  async function reconcile(clientKeyStr, fetchHtml, { threshold = 0.5 } = {}) {
    const r = await q(
      `SELECT p.id, p.slug, p.url, p.status, p.live_seen_at, c.ted_client_id FROM content_pages p JOIN clients c ON c.id = p.client_id
        WHERE c.client_key = $1`, [clientKeyStr]);
    const removed = [], outside = [], same = [], notLive = [], fromBeta = [];
    const batch = `sync:${clientKeyStr}:${Date.now()}`;
    let tedClientId = null;
    for (const p of (r ? r.rows : [])) {
      tedClientId = p.ted_client_id;
      const got = await fetchHtml(p.url).catch((e) => ({ status: 0, error: e.message }));
      if (got.status === 404 || got.status === 410) {
        if (p.status === "removed") continue;
        // A page never seen on the beta site is a preview not shipped yet (build missing pages), not removed.
        if (!p.live_seen_at) { notLive.push(p); continue; }
        await q("UPDATE content_pages SET status = 'removed', removed_at = now(), updated_at = now() WHERE id = $1", [p.id]);
        removed.push(p); continue;
      }
      if (!got.html) continue;   // unreachable: say nothing rather than guess
      if (!p.live_seen_at) await q("UPDATE content_pages SET live_seen_at = now() WHERE id = $1", [p.id]);
      if (p.status === "removed") {
        // Back on the beta site (restored in WordPress): review it like any other page again.
        await q("UPDATE content_pages SET status = 'pending_review', removed_at = NULL, updated_at = now() WHERE id = $1", [p.id]);
        p.status = "pending_review";
      }
      const gone = missingOnLive(await currentSections(p.id), pageText(got.html), threshold);
      // Edited outside the tools: TED shows what the beta site shows. The beta's wording becomes the page's next version
      // (changed sections back to review, unchanged ones keep their approval; the old version stays in history). Until
      // Dec 2026 the page was only flagged, so TED kept the old text and reviewers checked words the site no longer had
      // (Contour: About "Laura s transition", H1s already fixed on beta still shown with the street address).
      // Only when it is surely the same page: WordPress answers an unknown address by guessing a page with a similar
      // slug (/botox/ -> /portfolio/botox-dysport-injections/), and a different page must never be recorded as this one.
      if (gone.length && recordableFromBeta(p.slug, got)) {
        const row = await recordLive({ clientKey: clientKeyStr, slug: p.slug, html: got.html, source: "beta site (edited outside TED)", batch });
        if (row) { fromBeta.push({ ...p, version: row.version }); continue; }
      }
      if (gone.length) {
        if (p.status !== "outside_edit") {
          await q("UPDATE content_pages SET status = 'outside_edit', outside_edit_detected_at = now(), updated_at = now() WHERE id = $1", [p.id]);
        }
        outside.push({ ...p, missing: gone.map((s) => ({ section_id: s.section_id, text: s.text.slice(0, 120) })) });
      } else {
        // Same words as stored: correct how they are spelled (text read before the 2026-11-21 entity fix said
        // "Laura s" for Laura's). Nothing else changes; a page whose words differ is left to a real re-record.
        await respellInPlace(p.id, await currentSections(p.id), extractSections(got.html));
        // The beta site shows the reviewed words again (the edit was undone): back to where it was.
        if (p.status === "outside_edit") {
          await q("UPDATE content_pages SET status = CASE WHEN (SELECT bool_and(approved) FROM content_page_sections WHERE page_id = $1 AND version = current_version) THEN 'approved' ELSE 'pending_review' END, outside_edit_detected_at = NULL, updated_at = now() WHERE id = $1", [p.id]);
        }
        same.push(p);
      }
    }
    const pg = (x) => ({ page_id: Number(x.id), slug: x.slug });
    const base = { clientKey: clientKeyStr, tedClientId: tedClientId ? Number(tedClientId) : null, jobId: null, source: "scan" };
    // Only news is announced: a page flagged on an earlier scan is reported back, not announced again.
    const newlyOutside = outside.filter((x) => x.status !== "outside_edit");
    if (removed.length) await onEvent({ ...base, event: "pages.removed", pages: removed.map(pg) });
    if (newlyOutside.length) await onEvent({ ...base, event: "pages.outside_edit", pages: newlyOutside.map(pg) });
    return { removed: removed.map(pg), outside: outside.map((x) => ({ ...pg(x), missing: x.missing })), same: same.map(pg), notLive: notLive.map(pg),
      fromBeta: fromBeta.map((x) => ({ ...pg(x), version: x.version })) };
  }

  /**
   * Only whether each page is on the beta site, run after every ship: an answering page is marked seen,
   * a seen page now answering 404/410 is marked removed (and announced, like reconcile), a removed page
   * answering again is back in review. Words are not compared — a new design reshapes a page's markup,
   * so the outside-edit check stays on the sync a person presses.
   */
  async function presence(clientKeyStr, fetchHtml) {
    const r = await q(
      `SELECT p.id, p.slug, p.url, p.status, p.live_seen_at, c.ted_client_id FROM content_pages p JOIN clients c ON c.id = p.client_id
        WHERE c.client_key = $1`, [clientKeyStr]);
    const removed = [], seen = [], notLive = [], back = [];
    let tedClientId = null;
    for (const p of (r ? r.rows : [])) {
      tedClientId = p.ted_client_id;
      const got = await fetchHtml(p.url).catch(() => ({ status: 0 }));
      if (got.status === 404 || got.status === 410) {
        if (p.status === "removed") continue;
        if (!p.live_seen_at) { notLive.push(p); continue; }
        await q("UPDATE content_pages SET status = 'removed', removed_at = now(), updated_at = now() WHERE id = $1", [p.id]);
        removed.push(p); continue;
      }
      if (!got.html) continue;   // unreachable: say nothing rather than guess
      if (!p.live_seen_at) { await q("UPDATE content_pages SET live_seen_at = now() WHERE id = $1", [p.id]); seen.push(p); }
      if (p.status === "removed") {
        await q("UPDATE content_pages SET status = 'pending_review', removed_at = NULL, updated_at = now() WHERE id = $1", [p.id]);
        back.push(p);
      }
    }
    const pg = (x) => ({ page_id: Number(x.id), slug: x.slug });
    if (removed.length) {
      await onEvent({ clientKey: clientKeyStr, tedClientId: tedClientId ? Number(tedClientId) : null, jobId: null, source: "scan",
        event: "pages.removed", pages: removed.map(pg) });
    }
    return { removed: removed.map(pg), seen: seen.map(pg), back: back.map(pg), notLive: notLive.map(pg) };
  }

  return {
    recordPage, recordLive, applyChanges, flush, approve, unapprove, lockedSlugs, approvedContent, linkTedClient, backfill, reconcile, presence,
    currentSections, pageRow, setOnEvent: (fn) => { onEvent = fn || (() => {}); },
  };
}

module.exports = { createRegistry, asText, extractSections, pageText, groupOf, titleOf, pageUrl, similarity, missingOnLive, hash, recordableFromBeta };
