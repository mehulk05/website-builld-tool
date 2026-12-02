"use strict";
// Site design v5 (SITE-DESIGN-CONTRACT.md): the one inventory TED shows on its Website › Design tab, the kind of
// every page, the same-kind rule for templates and references, and when a migration counts as stuck.
//
// Words (Mehul, 26 Nov 2026): only "new design" (the one the client approved last) and "old design" — no numbers.

const KINDS = ["home", "service", "service-hub", "contact", "about", "location", "blog", "other"];
const KIND_LABEL = { home: "Home", service: "Service", "service-hub": "Services hub", contact: "Contact", about: "About",
  location: "Location", blog: "Blog", other: "Other" };
const STALE_MS = 6 * 60 * 60 * 1000;

const SERVICE_TYPE = /service|treatment|condition|therap|procedure|concern/i;
const NOT_A_SERVICE = /^(privacy|terms|policy|disclaimer|accessibility|sitemap|html-sitemap|custom-404|404|thank-you|thanks|faq|faqs|reviews?|testimonials?|gallery|results|before-after|membership|memberships|specials?|offers?|pricing|financing|payment-plans|careers|shop|cart|checkout|my-account|book|book-now|booking|appointments?|new-patients?|blog|news|sample-page|condition|conditions|concerns)$/;

/** The last path segment: "/service-areas/encino/x/" → "x"; "/" → "home". */
function slugOf(pathOrSlug) {
  const s = String(pathOrSlug || "").replace(/^https?:\/\/[^/]+/i, "").split(/[?#]/)[0];
  const parts = s.split("/").filter(Boolean);
  return parts.length ? parts[parts.length - 1].toLowerCase() : "home";
}

/**
 * The kind of a page, from its address first and its scan category second.
 * The scan's category is too coarse on its own: Aivi's Home and Botox were both filed under "Locations" (26 Nov
 * 2026), which split the service pages across two kinds.
 * @param {{slug?: string, path?: string, type?: string, title?: string}} p
 */
function kindOf(p) {
  const path = String(p.path || "").toLowerCase();
  const slug = p.slug ? String(p.slug).toLowerCase() : slugOf(path);
  const type = String(p.type || "");
  if (slug === "home" || slug === "" || path === "/") return "home";
  if (/^(about|about-us|our-story|our-team|team|meet-the-team|meet-our-team)$/.test(slug)) return "about";
  if (/^(contact|contact-us|location|locations|visit-us)$/.test(slug)) return "contact";
  if (/^(blog|news|articles|resources|insights|med-spa-blog)$/.test(slug)) return "blog";
  if (/^(services|treatments|our-services|all-services|service-menu)$/.test(slug)) return "service-hub";
  if (/\/service-areas\//.test(path) || /^service-areas$/.test(slug)) return "location";
  if (/\/(med-spa-blog|blog|news)\/[^/]+/.test(path)) return "blog";
  if (NOT_A_SERVICE.test(slug)) return "other";
  // A city landing page ("calabasas-med-spa-services") is a location; a treatment with a city in its title is a service.
  if (/^(locations?|proof|legal|offers|forms)/i.test(type) && /-(med-spa|medspa)(-services)?$|^med-spa-/.test(slug)) return "location";
  // The scan's vague buckets (Pages, Locations, Other) say nothing: Aivi's Skin Tightening was "Other", Botox
  // "Locations". A page that is none of the kinds above is a service page.
  if (SERVICE_TYPE.test(type) || /^(locations?|pages?|other)$/i.test(type) || !type) return "service";
  return "other";
}

// For the same-kind rule a services hub and a service page are one family: Magnolia's service-hub pages follow
// /services/ (13 Nov 2026). Home, Contact, About, Location and Blog stay apart (Home never takes a Service page's sections).
const FAMILY = { "service-hub": "service" };
const familyOf = (k) => FAMILY[k] || k;

/** Same-kind rule: a page may only take its layout from a page of its own kind (or family). */
function sameKind(a, b) { return familyOf(kindOf(a)) === familyOf(kindOf(b)); }

/**
 * A template or layout reference for `kind`: allowed, or refused with the reference's kind.
 * @returns {{ok: true}|{ok: false, error: "kind_mismatch", refKind: string, message: string}}
 */
function checkReference(kind, ref) {
  if (!KINDS.includes(kind)) return { ok: false, error: "bad_kind", refKind: null, message: `unknown kind "${kind}"` };
  const refKind = kindOf({ slug: ref.slug || null, path: ref.slug ? null : ref.url, type: ref.type || "" });
  if (familyOf(refKind) === familyOf(kind)) return { ok: true, refKind };
  return { ok: false, error: "kind_mismatch", refKind,
    message: `${KIND_LABEL[kind]} pages can only follow a ${KIND_LABEL[kind]} page. This is a ${KIND_LABEL[refKind]} page: use it for colours and fonts only.` };
}

/** Stuck = still "running" but no heartbeat (else no page change) for 6 hours. */
function isStale(run, now = Date.now()) {
  if (!run || run.status !== "running") return false;
  const beat = run.heartbeatAt || run.lastPageAt || run.createdAt;
  return !!beat && now - new Date(beat).getTime() > STALE_MS;
}

/**
 * The Website › Design payload (the contract's GET /api/theme/website), from the migration engine's status()
 * plus the templates, page contexts and the designs list. Pure: everything it needs is passed in.
 */
function buildWebsite({ status, templates = [], contexts = [], designs = [], now = Date.now() }) {
  const m = status.migration || null;
  const pageState = new Map(((m && m.pages) || []).map((p) => [p.slug, p]));
  const lastPageAt = m && (m.pages || []).reduce((a, p) => (p.updatedAt && (!a || p.updatedAt > a) ? p.updatedAt : a), null);
  const run = m && ["running", "paused", "awaiting_ok"].includes(m.status) ? {
    id: m.id, status: m.status, phase: m.phase, startedAt: m.createdAt, heartbeatAt: m.heartbeatAt || null,
    pilotSlug: m.pilotSlug || null, contentMode: m.contentMode || "write", pauseReason: m.pauseReason || null,
    pages: m.counts || {}, stale: false } : null;
  if (run) run.stale = isStale({ status: run.status, heartbeatAt: run.heartbeatAt, lastPageAt, createdAt: run.startedAt }, now);
  const ctx = new Map(contexts.map((c) => [c.slug, c.context]));
  const pages = (status.pages || []).filter((p) => !p.empty).map((p) => {
    const mp = run ? pageState.get(p.slug) : null;
    // "missing": the beta answers 404 (only a stored copy is left) — not a page to move (liveDesign.js).
    let design = ["new", "missing", "empty"].includes(p.design) ? p.design : "old", note = "";
    if (mp && ["pending", "running", "checked", "shipping"].includes(mp.status)) {
      design = run.stale ? "stuck" : "moving";
      note = run.stale ? "no report since " + new Date(run.heartbeatAt || lastPageAt || run.startedAt).toISOString().slice(0, 10)
        : run.status === "awaiting_ok" ? "waiting for your OK on the first page" : mp.status === "pending" ? "waiting" : "moving now";
    } else if (mp && mp.status === "failed") { design = "failed"; note = mp.reason || "could not be moved"; }
    const tpl = templates.find((t) => t.ref_slug && slugOf(t.ref_slug) === p.slug);
    return { slug: p.slug, path: p.path || (p.slug === "home" ? "/" : `/${p.slug}/`), title: p.title, kind: kindOf({ slug: p.slug, path: p.path, type: p.type }),
      design, note: note || (tpl ? `${KIND_LABEL[tpl.kind]} template` : ""), context: ctx.get(p.slug) || null, source: p.source || null,
      // Found in the new design on the live beta, not moved by TED (edited outside TED); why a page reads as old.
      outside: !!p.outside, liveWhy: p.liveWhy || null,
      // When it was built and how long it took (buildTimes.js); only for a page in the new design.
      build: design === "new" ? p.build || null : null };
  });
  const count = (d) => pages.filter((p) => p.design === d).length;
  const cur = designs[0] || null;
  return {
    clientKey: status.clientKey, betaUrl: status.betaUrl || null,
    ...(status.betaError ? { betaError: status.betaError } : {}),
    design: {
      new: cur ? { jobId: cur.job_id, name: cur.name || "New design", approvedAt: cur.created_at, approvedBy: cur.by || null, mockups: cur.mockups || null } : null,
      old: designs.slice(1).map((x) => ({ jobId: x.job_id, name: x.name || "Old design", at: x.created_at })),
    },
    counts: { total: pages.length, inNew: count("new"), moving: count("moving"), inOld: count("old"), missing: count("missing"), empty: count("empty"), attention: count("stuck") + count("failed") },
    templates: templates.map((t) => ({ kind: t.kind, slug: t.ref_slug || null, url: t.ref_url || null,
      title: (pages.find((p) => t.ref_slug && p.slug === slugOf(t.ref_slug)) || {}).title || t.ref_url || null,
      auto: !!t.auto, note: t.note || null, setBy: t.set_by || null, setAt: t.set_at || null })),
    run, pages, buildSummary: status.buildSummary || null,
  };
}

module.exports = { KINDS, KIND_LABEL, STALE_MS, kindOf, sameKind, checkReference, isStale, buildWebsite, slugOf };
