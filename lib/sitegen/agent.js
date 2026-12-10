"use strict";
/**
 * Build the whole site with a tool-enabled agent, then verify it mechanically.
 *
 * The inversion
 * -------------
 * Every other mode here CONSTRAINS generation and then verifies: a fixed section
 * list, a per-section prompt, a repair loop that hands back one band at a time.
 * That was the right answer to a real failure — a model shown the reference and
 * asked to describe it wrote the reference's structure into the brief, and no
 * prompt could talk it out of the gallery it put on Contact.
 *
 * Measured on 2026-09-22 against four free-agent runs over three reference
 * sites, that turned out to be the wrong lesson. Handed only tokens, facts and a
 * list of cleared image URLs — and never shown the reference's structure — the
 * agent invented nothing (4/4), used no image outside the pool (4/4), and left
 * out testimonials, a team grid and pricing precisely because the intake carried
 * none. It also wrote better pages, in 140-180s against the pipeline's 941s.
 *
 * So the constraint that mattered was never "the model may not choose the
 * structure". It was "the model may not see the reference's structure".
 *
 * What is NOT relaxed
 * -------------------
 * Nothing this file verifies. The agent's own account of its work is not
 * evidence — the same four runs repeated the phone number 4 to 5 times each and
 * reported success every time. Every guarantee below is measured from the file
 * it actually wrote:
 *
 *   untraceableClaims   invented numbers, emails, addresses
 *   strayImages         anything outside the cleared pool — the SHELBY case
 *   repeatedCopy        the phone in half the bands (0/4 runs passed this)
 *   hiddenCopy          copy behind a reveal-on-scroll (2/4 runs did this)
 *   render              broken images, horizontal overflow
 *   chromeIdentical     one header and one footer across all four pages
 *
 * A failure goes back to the agent as a numbered list with the file to fix, and
 * it edits in place. That is the loop: generate freely, verify mechanically,
 * hand back what is measurably wrong.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const { untraceableClaims } = require("./section.js");
const { repeatedCopy, hiddenCopy } = require("./compose.js");
const { render } = require("./render.js");
const { PAGE_TITLES } = require("./blueprint.js");
const { guidelinesBlock } = require("./guidelines.js");

const DEFAULT_ROUNDS = 3;
const PAGES = ["index", "services", "about", "contact"];

/** Header and footer of one document, for the byte-compare. */
function chromeOf(html) {
  const grab = (tag) => {
    const open = html.toLowerCase().indexOf("<" + tag);
    const close = html.toLowerCase().lastIndexOf("</" + tag + ">");
    return open >= 0 && close > open ? html.slice(open, close + tag.length + 3) : "";
  };
  return { header: grab("header"), footer: grab("footer") };
}

/**
 * Class names the WordPress theme (Hello Elementor) styles itself. A page that uses one inherits the
 * theme's rule — on 2026-10-05 White Orchid's services page wrote <header class="site-header"> and the
 * theme boxed it at 1140px with white bands either side. Named in the brief; measured in checkPage().
 */
const THEME_RESERVED_CLASSES = ["site-header", "site-footer", "site-main", "site-content", "site-branding",
  "site-navigation", "page-header", "page-content", "entry-title", "entry-content", "main-navigation", "dynamic-header", "dynamic-footer"];

/** Theme-reserved class names used in a page's class/id attributes or CSS selectors. */
function themeClassesUsed(html) {
  const s = String(html);
  // Whole names only: "g99-site-header-inner" is ours, not the theme's (\b would split on the hyphen).
  const own = (c) => `(?<![\\w-])${c}(?![\\w-])`;
  return THEME_RESERVED_CLASSES.filter((c) =>
    new RegExp(`(?:class|id)\\s*=\\s*["'][^"']*${own(c)}|[.#]${own(c)}`, "i").test(s));
}

/** The client's own logo, from onboarding. The agent engine never had it, so it drew a text wordmark. */
function logoBlock(client) {
  const url = String(client.logoUrl || "").trim();
  if (!url) return "";
  return [
    "=== LOGO ===",
    `The client's own logo: ${url}`,
    `Use it in the header and the footer as an <img> with alt="${client.name || "logo"}" — it is the only logo`,
    "on the site; do not draw a wordmark instead. Look at it first: if it is dark artwork on a white or light",
    "background, never set it straight onto a dark band, where it shows as a white box. Put it on a light",
    "surface — a light header, or a light badge behind it — with mix-blend-mode: multiply so the white",
    "disappears. Keep it legible: about 56-72px tall in the header.",
  ].join("\n");
}

/** Image URLs in the markup that were never cleared for use. */
function strayImages(html, pool) {
  // The match below stops at the extension, so compare without the query string too: a cleared
  // "…/photo.jpeg?w=1600" is the same photo as the "…/photo.jpeg" the regex reads out of it.
  const bare = (u) => String(u).split("?")[0];
  const allowed = new Set(pool.flatMap((p) => [p.src, bare(p.src)]));
  const used = [...String(html).matchAll(/https?:\/\/[^"')\s]+\.(?:webp|jpe?g|png|svg|avif)/gi)].map((m) => m[0]);
  return [...new Set(used)].filter((u) => !allowed.has(u) && !/fonts\.(googleapis|gstatic)/.test(u));
}

function factsBlock(client) {
  const f = (label, v) => `${label.padEnd(10)}${v && String(v).trim() ? v : "(not supplied)"}`;
  const lines = [
    f("name:", client.name),
    f("city:", [client.city, client.state].filter(Boolean).join(", ")),
    f("phone:", client.phone),
    f("email:", client.email),
    f("address:", client.address),
    f("hours:", client.hours),
    f("services:", (client.services || []).join(", ")),
    f("about:", client.about),
  ];
  // Everything below is optional and only present when the onboarding form supplied
  // it — the form is the client-confirmed source of truth, so it's listed with the
  // core facts rather than folded into the free-text reference block further down.
  if (client.whyPatientsChoose) lines.push(f("why patients choose them:", client.whyPatientsChoose));
  if (client.idealPatient) lines.push(f("ideal patient:", client.idealPatient));
  if (client.featuredReview) lines.push(f("client-given review:", client.featuredReview));
  if (client.team && client.team.length) {
    lines.push(f("team (use exactly these, no invented people):",
      client.team.map((t) => (t.role ? `${t.name} — ${t.role}` : t.name)).join("; ")));
  }
  return lines.join("\n");
}

/** The client's own instruction for how to treat the reference's copy. */
function contentStrategyBlock(client) {
  if (!client.contentStrategy) return "";
  return [
    "=== CONTENT STRATEGY ===",
    `The client's instruction for this build: "${client.contentStrategy}".`,
    "Follow it. If it says to rewrite, write fresh copy in your own words from the",
    "facts and reference text here — do not reuse the reference site's sentences.",
  ].join("\n");
}

/**
 * Copy already written and checked for this build (CONTENT_SOURCE=writer-first:
 * our Writer model per section, Claude where the Writer failed the fact gate —
 * see lib/content/pack.js). The agent places it; it does not rewrite it. Empty
 * in every other mode, so the prompt is exactly what it was before.
 */
function contentPackBlock(client) {
  const cp = client.contentPack;
  if (!cp || !cp.sections || !Object.keys(cp.pack || {}).length) return "";
  const { textsOf } = require("../content/pack-schema.js");
  const out = [
    "=== APPROVED COPY (use these words as written) ===",
    "This copy was written for this build and checked against the facts above.",
    "Use it word for word in the matching place on the matching page. Do not reword,",
    "shorten or extend it. Write your own copy only for parts of a page it does not cover.",
  ];
  for (const s of cp.sections) {
    const content = cp.pack[s.id];
    if (!content) continue;
    out.push("", `--- ${s.id} (page: ${s.page}; ${s.purpose}) ---`);
    for (const [p, t] of textsOf(s, content)) if (t) out.push(`${p}: ${t}`);
  }
  return out.join("\n");
}

/**
 * Content the content team approved in TED (lib/content/registry.js approvedContent). It is
 * locked: a rebuild, a new mockup or a theme change keeps these words, and only what is not
 * here gets new copy. Given to the agent as text to keep, in page order — the agent places it.
 */
function approvedPagesBlock(client) {
  const pages = (client.approvedPages || []).filter((p) => p.sections && p.sections.length);
  if (!pages.length) return "";
  const out = [
    "=== CONTENT LOCKED BY THE CONTENT TEAM (keep word for word) ===",
    "These pages, or these parts of them, were reviewed and approved. Use every line below",
    "exactly as written, in this order, on the page named. Do not reword, shorten, extend or",
    "reorder them. Where this block and the approved copy above cover the same place, this",
    "block wins. You may design around the text freely; you may not change the text.",
  ];
  for (const p of pages) {
    out.push("", `--- page: ${p.slug} (${p.whole ? "whole page approved" : "these parts approved; write the rest"}) ---`);
    for (const s of p.sections) out.push(`${s.kind}: ${s.text}`);
  }
  return out.join("\n");
}

/**
 * Real, already-published text about this same business — used to fill gaps the
 * form above left blank (testimonials, provider credentials, pricing) and to
 * supplement team members the form named but didn't fully describe. Not a
 * license to invent: every added fact must trace back to this text.
 */
function referenceTextBlock(client) {
  if (!client.rawText) return "";
  return [
    "=== THE BUSINESS'S OWN PUBLISHED TEXT (scraped from their site — real, not invented) ===",
    "Use this to fill gaps the facts above don't cover, and nothing else:",
    "- real testimonials/reviews beyond the one given above",
    "- a team member's title or credentials, if the roster above lists them by name only",
    "- pricing, hours or address details, if any of those above say '(not supplied)'",
    "Do not use this to override any fact given above — the form facts win on conflict.",
    "",
    client.rawText.slice(0, 9000),
  ].join("\n");
}

/** The reference site's own nav, mapped onto the pages this build actually writes. */
function navBlock(nav, dir, markup) {
  if (markup) return navFromMarkup(nav, markup);
  if (!nav || !nav.length) return "";
  // Bare filenames, NOT the write path. Job 233 shipped a nav of
  // href="/tmp/g99-agent-site/run-1790296358902/botox.html" because this block
  // handed over absolute paths and the model, reasonably, linked to the thing it
  // had been told the page was. Where a file is WRITTEN and how it is LINKED are
  // two different questions; only the first one wants a path.
  const p = (n) => n + ".html";
  return [
    "=== NAVIGATION ===",
    "Build the FULL nav below in the header, and the same links in the footer —",
    "every item, same order, same labels. Where the target is \"#\", the link exists",
    "but there is no page for it yet — keep the label, set href=\"#\".",
    "",
    ...nav.map((l) => `  ${l.label}  →  ${l.page ? p(l.page) : "#"}`),
  ].join("\n");
}

/**
 * The navigation, built from the reference's real menu MARKUP (crawl.navMarkup)
 * rather than a flattened list. The flat list lost the dropdown parents and kept
 * screen-reader text and mobile "Back" links as if they were pages (dripdocx:
 * "Folder: Skin Treatments", 22 items in one row). Reading a menu's structure is
 * a judgement across whatever builder made it, so it is the model's to make.
 */
function navFromMarkup(nav, markup) {
  return [
    "=== NAVIGATION ===",
    "Below is the current site's menu markup, cleaned to tags, href and class. It is",
    "source material, not a spec — read it for what a visitor actually sees:",
    "- It may contain the same menu more than once (desktop and mobile). Use one.",
    "- Drop menu controls and screen-reader-only text: Back, Menu, Close, Open, Toggle,",
    "  and anything inside an element whose class says visually-hidden / sr-only / screen-reader.",
    "  \"Folder: Skin Treatments\" is the folder \"Skin Treatments\" — never show the prefix.",
    "- A button or folder that opens a submenu is a DROPDOWN: its title is the parent",
    "  label and the links inside it are its items. Keep that grouping.",
    "- Top level: 5 to 7 items. Put the treatments/services under one Treatments or",
    "  Services dropdown; Home, About and Contact are always top level, even if the",
    "  old menu buried or omitted them — every page this build writes is in the menu.",
    "- Two levels at most: a dropdown holds links, never another dropdown. Where the",
    "  old site nested groups inside Treatments, keep the group names as small",
    "  headings inside the one dropdown, not as nested menus.",
    "- Every service page listed further down appears in the menu, under Treatments.",
    "- Keep the old labels (minus the junk above) and their order within a group.",
    "- The header must be identical on every page: same items, same dropdowns.",
    "",
    // The four pages, not bucketNav()'s label→page list: that list is built from
    // the same flattened scrape and carried "Folder: …" and "Back" straight back
    // in, and a reference with no About link left About pointing at "#".
    "Link targets: the pages this build writes — index.html (Home), services.html,",
    "about.html, contact.html — or a service page from the list further down, or \"#\"",
    "when an old menu item has no page yet (keep the label, href=\"#\").",
    "",
    "--- current menu markup ---",
    markup,
    "--- end menu markup ---",
  ].join("\n");
}

/**
 * The client's real services and the real page each one WILL have, even
 * though those pages aren't built in this run — a separate job builds them
 * later (see runServicesJob in server.js). Given alongside the nav above so
 * the judgment call — "does 'Injectables' in the reference's nav mean the
 * same thing as our service 'Botox & Dysport'?" — is the model's to make
 * while it's already reading both lists, not a string-match heuristic in
 * code guessing at it separately.
 */
/** Notes the content team gave for a page when building it from TED (typed, or text from a file they attached). */
function pageNotesBlock(client, pages) {
  const notes = (client && client.pageNotes) || {};
  const lines = (pages || []).filter((p) => notes[p]).map((p) => `--- ${p}.html ---\n${notes[p]}`);
  if (!lines.length) return "";
  return [
    "=== NOTES FROM THE CONTENT TEAM FOR THESE PAGES (follow them. Facts written here, or in a file the team attached, come from the clinic and may be used on the page; add nothing beyond them and the client facts, and still no prices unless they are given here) ===",
    ...lines,
  ].join("\n");
}

function knownServicesBlock(services, dir) {
  if (!services || !services.length) return "";
  const p = (n) => n + ".html";   // a link target, not a write path — see navBlock
  return [
    "=== THIS CLIENT'S REAL SERVICES (pages built separately, right after this) ===",
    "Where a nav item above clearly refers to one of these — by name, or close enough",
    "that a visitor would read it as the same thing — use that service's real page",
    "below instead of \"#\". If nothing in the nav matches a service, that's fine,",
    "leave the nav as it is; do not invent a new nav item for it.",
    "",
    ...services.map((s) => `  ${s.name}  →  ${p(s.slug)}`),
  ].join("\n");
}

/**
 * When this run is adding pages to a site that already exists (service pages
 * bolted onto the 4 core pages, for example), the header and footer are not the
 * agent's to design — they already shipped. Paste the real markup in and make
 * it a hard requirement, instead of leaving the model to invent new chrome that
 * would drift from what the client's site actually looks like.
 */
function existingChromeBlock(client) {
  const c = client.existingChrome;
  if (!c || !c.header || !c.footer) return "";
  return [
    "=== HEADER AND FOOTER (already live on this site — do not redesign them) ===",
    "Copy the exact markup below into every page you write, byte for byte, unchanged.",
    "This is not a starting point — it is the site's real, already-shipped header and",
    "footer, and every page must match it exactly so nothing looks inconsistent between",
    "this build and the rest of the site.",
    "",
    c.header,
    "",
    c.footer,
  ].join("\n");
}

/**
 * The whole instruction, and deliberately short.
 *
 * Earlier versions of this grew a rule for every fault a run produced: which
 * image kind belongs in which section, how many times the phone may appear, a
 * numbered self-audit, what to do when the pool runs short. Each one was written
 * after seeing the fault it describes, which is how a prompt turns into a
 * rulebook that mostly restates the last mistake.
 *
 * What is left is the job, the facts, the visual language, the photographs, and
 * the two things that are not negotiable because they cannot be undone: do not
 * invent a fact, and do not use an image nobody cleared. Everything else the
 * agent decides.
 */
/** "botox" -> "Botox". Only used when a page key has no entry in PAGE_TITLES —
 * i.e. anything beyond the 4 core pages, like a service-page slug. */
const prettify = (k) => String(k).replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/**
 * Layout inspiration from the reference site the client named. Deliberately narrow:
 * the lesson in this file's header still holds — a model shown a reference's
 * STRUCTURE copies its sections onto pages where they don't belong. So this hands
 * over the look of the layout (composition, rhythm, density, component styling)
 * and says in plain words that the section list, text, photos, colours and fonts
 * are NOT to be taken from it.
 */
//
// fromLiveSite=false: the client has no usable site of their own, so the palette and fonts in the
// VISUAL LANGUAGE block were read off this reference; only its text and photos stay off limits.
function layoutReferenceBlock(layoutFiles, fromLiveSite = true) {
  if (!layoutFiles || !layoutFiles.length) return "";
  const sites = [...new Set(layoutFiles.map((f) => f.site).filter(Boolean))];
  const offLimits = fromLiveSite
    ? ["Do NOT take from them: any text, any photograph, any colour or any font —",
       "those come only from the sections above and below (the client's own site)."]
    : ["Do NOT take from them: any text, any business name, any photograph or logo —",
       "they belong to another business. Copy comes only from the facts above; the colours",
       "and fonts are the ones listed under VISUAL LANGUAGE."];
  return [
    fromLiveSite
      ? `=== LAYOUT INSPIRATION (reference site${sites.length > 1 ? "s" : ""} the client loves: ${sites.join(", ")}) ===`
      : `=== LAYOUT INSPIRATION (layout reference${sites.length > 1 ? "s" : ""}: ${sites.join(", ")} — the client has no usable website of their own) ===`,
    "Open these screenshots with your Read tool BEFORE you write any page:",
    ...layoutFiles.map((f) => `  ${f.file}   (${f.site} · ${f.kind})`),
    "",
    "Take ONLY the layout from them:",
    "- hero composition (split vs full-bleed, text placement, image treatment)",
    "- section rhythm, spacing, density and grid (columns, alternating bands, whitespace)",
    "- component styling: cards, buttons, dividers, header/footer arrangement",
    ...offLimits,
    "Do not add a section just because the reference has one: include a section",
    "only when the facts above support it. Never reference these files in the markup.",
  ].join("\n");
}

function firstBrief(client, tokens, pool, dir, nav, pages = PAGES, services, guidelines, extra = {}) {
  const p = (n) => path.join(dir, n + ".html").replace(/\\/g, "/");
  const n = pages.length;
  const countWord = { 1: "one", 2: "two", 3: "three", 4: "four", 5: "five", 6: "six" }[n] || String(n);
  return [
    [
      `Build a ${countWord}-page website for the business below, as ${countWord} self-contained HTML files:`,
      ...pages.map((k) => `    ${(PAGE_TITLES[k] || prettify(k)).padEnd(9)} ${p(k)}`),
      "",
      "Inline all CSS in each file.",
      "",
      "The paths above are WHERE TO WRITE the files. They are not URLs. Every link",
      "in the markup — href and src alike — uses the bare filename and nothing else:",
      'href="services.html", never href="/tmp/.../services.html" and never a leading',
      "slash. The pages ship in one flat directory and are served from a URL that has",
      "nothing to do with where you wrote them.",
      client.existingChrome
        ? `Link the ${countWord} pages together in the navigation.`
        : `Link the ${countWord} pages together in the navigation. Use the same <header> and <footer> `
          + `markup, character for character, in all ${countWord === "one" ? "the page" : countWord}.`,
      "",
      "The pages are shown inside a WordPress theme that styles its own class names. Do not use any of",
      `these as a class or id: ${THEME_RESERVED_CLASSES.join(", ")}. Prefix your own instead`,
      "(g99-header, g99-footer, …) — on a theme class the header and footer come out boxed at 1140px.",
    ].join("\n"),
    logoBlock(client),
    existingChromeBlock(client),
    navBlock(nav, dir, nav && nav.markup),
    knownServicesBlock(services, dir),
    pageNotesBlock(client, pages),
    [
      "=== THE BUSINESS ===",
      factsBlock(client),
      "",
      "These are the only confirmed facts you have. Where something says '(not supplied)',",
      "the site does not mention it — do not invent it and do not write a placeholder.",
      "Invent no figure, price, review, rating or person not written above or in the",
      "reference text below.",
    ].join("\n"),
    contentStrategyBlock(client),
    contentPackBlock(client),
    approvedPagesBlock(client),
    referenceTextBlock(client),
    [
      extra.brandFromLiveSite
        ? "=== VISUAL LANGUAGE — BRAND (from the client's own live site; use exactly these) ==="
        : "=== VISUAL LANGUAGE (from the client's reference site) ===",
      `display font: ${tokens.fonts.display}`,
      `body font:    ${tokens.fonts.body}`,
      `brand:    ${tokens.colors.brand}`,
      `ink:      ${tokens.colors.ink}`,
      `cream:    ${tokens.colors.cream}`,
      `page bg:  ${tokens.colors.bg}`,
      `ink band: ${tokens.colors.inkBand}`,
      "Load the fonts from Google Fonts.",
    ].join("\n"),
    layoutReferenceBlock(extra.layoutFiles, extra.brandFromLiveSite !== false),
    client.houseBrief || "",
    [
      "=== PHOTOGRAPHS ===",
      "Use these and no others — every image URL on the site must come from this list.",
      "Reuse them as often as you like. Judge for yourself which suits which section.",
      tokens.stockPhotos
        ? "These are licensed stock photographs, not the client's own (the client has none yet). Use them for "
          + "atmosphere — treatments, textures, rooms. Never present one as this clinic, its rooms, its team, its "
          + "patients or its results: no 'our clinic', 'meet our team' or 'before/after' caption on them."
        : "",
      client.skipTeamPhotos ? "Do not build a team-photo grid or headshots — describe the team in text only." : "",
      ...(pool.length ? pool.map((im, i) => `  ${i + 1}. ${im.src}`)
        : ["  (none — build a site that works without photographs)"]),
    ].filter(Boolean).join("\n"),
    // Growth99's content guidelines (lib/sitegen/guidelines.js, from the docs in
    // /content-guidelines): brand profile, writing and SEO rules, compliance, and
    // a per-page target. Empty when a build turns them off.
    guidelinesBlock({ ...(guidelines || {}), client, pages, services }),
    [
      "=== ===",
      "Make pages worth scrolling. Check your own work before you reply, and say what",
      "you built and what you left out.",
    ].join("\n"),
  ].filter(Boolean).join("\n\n");
}

/** Map the reference's own nav paths onto the four pages this build writes. */
/** Map the reference's own nav paths onto the four pages this build writes.
 * Deliberately does NOT try to match nav items against the client's service
 * names — matching "Botox & Dysport" against a nav label like "Injectables"
 * is a judgment call, not a routing fact, and belongs in the prompt (see
 * knownServicesBlock()), not in a string-matching heuristic here. */
function bucketNav(navRaw) {
  const bucket = (p) => {
    const s = (p || "").toLowerCase();
    if (!s || s === "/") return "index";
    if (/services?(\/|$)/.test(s)) return "services";
    if (/about|our-story|team/.test(s)) return "about";
    if (/contact|location|visit|find-us/.test(s)) return "contact";
    return null;
  };
  return (navRaw || []).filter((l) => l.sameOrigin).map((l) => ({ label: l.label, page: bucket(l.path) }));
}

function repairBrief(faults, dir) {
  const lines = [];
  lines.push("The site you wrote has failed mechanical checks. Fix the files in place.");
  lines.push("");
  lines.push("These are measurements taken from the files you wrote, not opinions.");
  lines.push("Do not argue with them and do not rewrite the pages from scratch —");
  lines.push("edit only what each item names.");
  lines.push("");
  for (const [file, list] of Object.entries(faults)) {
    lines.push(`  ${path.join(dir, file).replace(/\\/g, "/")}`);
    list.forEach((d, i) => lines.push(`    ${i + 1}. ${d}`));
    lines.push("");
  }
  // The header and footer are one block shown on every page. Fixing "the phone appears 6 times"
  // page by page, the agent edited contact.html's header differently from the rest, and the site
  // came back with a header that changed between pages (2026-10-03, 1534: faults 5 → 2, chrome
  // DIFFERS). Say so: a change there is made once, the same way, on every page.
  lines.push("The <header> and <footer> are shared by every page and must stay byte-identical. If a fix");
  lines.push("touches them, make exactly the same change in every page's header/footer — or, better,");
  lines.push("fix it in the page body and leave the header and footer alone.");
  lines.push("");
  lines.push("Do not introduce a fact that was not in the original brief while fixing these.");
  lines.push("Reply with one short paragraph saying what you changed.");
  return lines.join("\n");
}

/**
 * Turn any link that points at a file ON DISK into the bare filename it will be
 * served as.
 *
 * The prompt now asks for bare filenames, and that is the right place to ask.
 * This is here because asking is not the same as guaranteeing, and the failure
 * is silent: job 233 shipped a services nav where every entry read
 * href="/tmp/g99-agent-site/run-1790296358902/botox.html". Every page was
 * written correctly and the site looked fine until someone clicked a service.
 *
 * Deterministic and total — a path either sits inside the work directory or it
 * does not — so it belongs in code rather than in a repair round.
 */
function localiseLinks(html, workDir) {
  const dir = String(workDir).replace(/\\/g, "/").replace(/\/+$/, "");
  const esc = dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let n = 0;
  const pat = new RegExp("(href|src)\\s*=\\s*([\"'])(?:file://)?" + esc + "/([^\"']*)\\2", "gi");
  const out = String(html).replace(pat, (_m, attr, q, rest) => {
    n++;
    return attr + "=" + q + rest.split("/").pop() + q;
  });
  return { html: out, rewritten: n };
}

/**
 * Is this image really broken, or did the render just look too early? The render calls an image
 * broken when it is not `complete` at the moment it checks. On 2026-10-02's 1534 build it flagged
 * five ruma.com photos on every page; all five load in a browser and from the build tool itself
 * (image-audit on prod measured every one), so they were still loading, not missing. A URL is
 * reported only if fetching it directly does not return an image. Unreachable counts as broken.
 */
async function reallyBroken(url, fetchImpl = fetch) {
  if (!/^https?:\/\//i.test(String(url))) return true;
  try {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 15000);
    const r = await fetchImpl(url, { redirect: "follow", signal: ctl.signal,
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", Range: "bytes=0-2047" } });
    clearTimeout(timer);
    if (r.body && r.body.cancel) r.body.cancel().catch(() => {});
    // A dead photo often redirects to the site's 404 page: 200, but HTML.
    return !(r.ok || r.status === 206) || !/^image\//i.test(r.headers.get("content-type") || "");
  } catch (e) { return true; }
}

/** Every guarantee, measured against one page's markup and its render. */
async function checkPage(key, html, ctx) {
  const r = await render(html, ctx.tokens, { full: true });
  const out = [];
  for (const c of untraceableClaims(html, ctx.client)) out.push(c.what);
  for (const c of repeatedCopy(html, ctx.client)) out.push(c.what);
  // Backstop for navFromMarkup(): menu controls and screen-reader text are never
  // a page, whatever the old site's markup looked like.
  const head = (html.match(/<header\b[\s\S]*?<\/header>/i) || [""])[0];
  const junk = [...head.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)]
    .map((m) => m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
    .filter((t) => /^(folder:|back$|menu$|close$|open menu$|toggle)/i.test(t));
  if (junk.length) {
    out.push(`The header menu contains menu controls or screen-reader text as links: ${[...new Set(junk)].slice(0, 5).map((t) => `"${t}"`).join(", ")}. `
      + `Remove them; a "Folder: X" item is the dropdown "X".`);
  }
  for (const c of hiddenCopy(r.hiddenText)) out.push(c.what);
  const reserved = themeClassesUsed(html);
  if (reserved.length) {
    out.push(`Uses class/id names the WordPress theme styles itself: ${reserved.join(", ")}. Rename each `
      + `(e.g. g99-header) in the markup and the CSS, the same way on every page.`);
  }
  // The client's own logo is cleared too (logoBlock() asks for it).
  const logo = ctx.client && ctx.client.logoUrl ? [{ src: String(ctx.client.logoUrl) }] : [];
  const stray = strayImages(html, [...(ctx.tokens.images || []), ...logo]);
  if (stray.length) {
    out.push(`${stray.length} image URL(s) are not in the cleared list and must be removed or replaced `
      + `with one that is: ${stray.slice(0, 3).join(", ")}`);
  }
  const suspect = [...new Set(r.brokenImages || [])];
  const flags = await Promise.all(suspect.map((u) => reallyBroken(u)));
  const broken = suspect.filter((_, i) => flags[i]);
  if (broken.length) {
    out.push(`${broken.length} image(s) fail to load: ${broken.slice(0, 3).join(", ")}`);
  }
  if (r.overflowPx > 0) {
    out.push(`The page scrolls ${r.overflowPx}px sideways at 1440px wide. Something is wider than its `
      + `container — find it and constrain it.`);
  }
  return { faults: out, height: r.height, imageCount: r.imageCount, shot: r.shot };
}

/**
 * @param {object} ctx { tokens, client, call, log, siteDir, shotDir, rounds, pages }
 */
async function buildSiteAgent(ctx) {
  const log = ctx.log || (() => {});
  const rounds = ctx.rounds || DEFAULT_ROUNDS;
  const pages = ctx.pages && ctx.pages.length ? ctx.pages : PAGES;
  const work = path.join(os.tmpdir(), "g99-agent-site", "run-" + Date.now());
  fs.mkdirSync(work, { recursive: true });
  fs.mkdirSync(ctx.siteDir, { recursive: true });
  log(`agent: working in ${work}`);

  /**
   * Say something while the agent is thinking.
   *
   * One callAgent() writes four pages and takes five to ten minutes, and it
   * emits nothing until it returns — so a UI wired to this log sat on "writing
   * 4 page(s)…" for the whole build and looked hung. The pages appear on disk
   * one at a time, so watch for them: that is real progress, observed rather
   * than guessed, and it costs a directory listing every few seconds.
   */
  const onPage = ctx.onPage || (() => {});
  for (const k of pages) onPage(k, "running");   // one call writes all four at once — there is no per-page "queued"

  const watchPages = () => {
    const seen = new Set();
    const tick = () => {
      for (const k of pages) {
        if (seen.has(k)) continue;
        const f = path.join(work, k + ".html");
        try {
          const st = fs.statSync(f);
          if (!st.size) continue;
          seen.add(k);
          log(`wrote ${k}.html (${Math.round(st.size / 1024)}KB) — ${seen.size}/${pages.length} pages`);
          onPage(k, "done", { bytes: st.size });
        } catch (e) { /* not there yet */ }
      }
    };
    const id = setInterval(tick, 4000);
    if (id.unref) id.unref();   // never hold the process open on this
    return () => { clearInterval(id); tick(); };
  };

  const callAgent = (text) => ctx.call([{ text }], {
    tools: "Read,Write,Edit,Glob,Grep",   // deliberately no Bash and no WebFetch:
    permissionMode: "acceptEdits",        // it needs to write files, not to browse
    addDir: work,
    timeoutMs: 1800000,
  });

  // Layout-inspiration screenshots go into the agent's own work dir so its Read tool can
  // open them (it has no network access). Only paths reach the prompt, never pixels.
  const layoutFiles = [];
  if (Array.isArray(ctx.layoutShots) && ctx.layoutShots.length) {
    const ldir = path.join(work, "_layout-reference");
    fs.mkdirSync(ldir, { recursive: true });
    ctx.layoutShots.forEach((s, i) => {
      const f = path.join(ldir, `${String(i + 1).padStart(2, "0")}-${(s.site || "ref").replace(/[^a-z0-9.-]+/gi, "-")}-${(s.kind || "shot").replace(/[^a-z0-9-]+/gi, "-")}.jpg`);
      try { fs.writeFileSync(f, Buffer.from(s.b64, "base64")); layoutFiles.push({ file: f.replace(/\\/g, "/"), site: s.site, kind: s.kind }); }
      catch (e) { log(`layout screenshot write failed (ignored): ${e.message}`); }
    });
    log(`layout reference: ${layoutFiles.length} screenshot(s) staged for the agent`);
  }

  // One agent call wrote every page in turn: 10 min for the 4 core pages, 15 for 6 service pages
  // (prod, 2026-10-03), the largest phase left in a build. The pages are now written by parallel
  // calls, the way the design agent restyles (lib/design-agent PER_CALL/PARALLEL). What keeps
  // them one site is in the briefs, not in code: the core build first writes index.html alone —
  // it sets the design, the header/footer and the shared CSS — and every other call copies that
  // header/footer byte for byte (existingChrome, the same block service pages already get from
  // the core site) and reuses its <style>. A service-pages job already has the chrome, so all its
  // pages start at once. At most 3 calls run together: Claude serves about four agents at a time
  // (7 parallel conversions split 4 fast, 3 at double time). SITEGEN_PARALLEL_PAGES=off: one call.
  const PAGES_PER_CALL_SET = Number(process.env.SITEGEN_PAGES_PER_CALL) > 0;
  const PAGES_PER_CALL = Math.max(1, Number(process.env.SITEGEN_PAGES_PER_CALL) || 1);
  const PARALLEL_CALLS = Math.max(1, Number(process.env.SITEGEN_PARALLEL_CALLS) || 3);
  const writePages = async () => {
    const briefFor = (client, list) => firstBrief(client, ctx.tokens, ctx.tokens.images || [], work, ctx.nav, list, ctx.services, ctx.guidelines,
      { layoutFiles, brandFromLiveSite: !!ctx.brandFromLiveSite });
    if (pages.length < 3 || /^(0|off|false|no)$/i.test(process.env.SITEGEN_PARALLEL_PAGES || "")) {
      log(`agent: writing ${pages.length} page(s) with self-audit, one call…`);
      return String(await callAgent(base));
    }
    let chrome = ctx.client.existingChrome && ctx.client.existingChrome.header ? ctx.client.existingChrome : null;
    let rest = pages, styleNote = "", replies = [];
    if (!chrome) {
      const first = pages[0];
      const file = path.join(work, first + ".html").replace(/\\/g, "/");
      log(`agent: writing ${first} first — it sets the design, header and footer for the other ${pages.length - 1}…`);
      replies.push(String(await callAgent(base + "\n\n" + [
        "=== THIS CALL ===",
        `Write ONLY ${file} in this call. The other pages listed above are written right after this, by`,
        "copying from your file, so give it the site's complete <header> (its navigation links every page",
        "listed above) and <footer>, and put every style the site shares in its <style> block.",
      ].join("\n"))));
      if (!fs.existsSync(file)) throw new Error(`agent: never wrote ${first}`);
      const html = fs.readFileSync(file, "utf8");
      chrome = chromeOf(html);
      styleNote = [
        "=== STYLE (shared by the whole site — reuse it) ===",
        `${file} is the first page of this site. Read it before you write. Copy its <head> fonts and its`,
        "<style> block verbatim into every page you write, and build sections with the same classes and",
        "patterns. Add rules for this page after the shared ones; never change a shared rule.",
      ].join("\n");
      rest = pages.slice(1);
    }
    // Even groups, one per call slot: a fixed 2 per call made the core build wait on a 2-page call
    // (services, then about) after the 1-page call had long finished (local, 2026-10-03).
    const calls = PAGES_PER_CALL_SET ? Math.ceil(rest.length / PAGES_PER_CALL) : Math.min(PARALLEL_CALLS, rest.length);
    const groups = Array.from({ length: calls }, () => []);
    rest.forEach((k, i) => groups[i % calls].push(k));   // sizes differ by at most one
    log(`agent: writing ${rest.length} page(s) in ${groups.length} parallel call(s) (up to ${PARALLEL_CALLS} at once)…`);
    const client = { ...ctx.client, existingChrome: chrome };
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(PARALLEL_CALLS, groups.length) }, async () => {
      while (next < groups.length) {
        const g = groups[next++];
        replies.push(String(await callAgent([briefFor(client, g), styleNote].filter(Boolean).join("\n\n"))));
      }
    }));
    return replies.join("\n\n---\n\n");
  };

  const base = firstBrief(ctx.client, ctx.tokens, ctx.tokens.images || [], work, ctx.nav, pages, ctx.services, ctx.guidelines,
    { layoutFiles, brandFromLiveSite: !!ctx.brandFromLiveSite });

  // Self-audit mode: one call. The agent writes the pages, runs the checklist on
  // itself, fixes what it finds, and only then replies. The checks below still
  // run afterwards — but they REPORT, they do not drive a repair loop. The point
  // is to learn how much of the loop the prompt can absorb, and a loop would
  // hide the answer.
  if (ctx.selfAudit) {
    const stopWatch = watchPages();
    let reply;
    try { reply = await writePages(); }
    finally { stopWatch(); }
    const missing = pages.filter((k) => !fs.existsSync(path.join(work, k + ".html")));
    if (missing.length) throw new Error(`agent: never wrote ${missing.join(", ")}`);

    const audit = async () => {
      const faults = {};
      const per = {};
      for (const k of pages) {
        const html = fs.readFileSync(path.join(work, k + ".html"), "utf8");
        const c = await checkPage(k, html, ctx);
        per[k] = c;
        if (c.faults.length) faults[k + ".html"] = c.faults;
      }
      const chromes = pages.map((k) => ({ k, ...chromeOf(fs.readFileSync(path.join(work, k + ".html"), "utf8")) }));
      const first = chromes[0];
      const differing = chromes.filter((c) => c.header !== first.header || c.footer !== first.footer);
      const chromeOk = differing.length === 0 && Boolean(first.header) && Boolean(first.footer);
      if (!chromeOk) {
        const note = `The header and/or footer differ from ${first.k}.html. They must be byte-identical across all pages — copy the exact markup from ${first.k}.html.`;
        for (const c of differing.length ? differing : chromes) (faults[c.k + ".html"] ||= []).push(note);
      }
      return { faults, per, chromeOk, total: Object.values(faults).reduce((n, l) => n + l.length, 0) };
    };
    let a = await audit();
    log(`agent: self-audit done — ${a.total} fault(s) the agent did NOT catch · chrome ${a.chromeOk ? "identical" : "DIFFERS"}`);
    // One repair turn with what the checks measured. The agent's self-audit missed these every
    // run (2026-10-02, 1534: the phone number 4-7 times on every page), and the checks only
    // reported them, so they shipped. The agent fixes them in its own words — a regex rewriting
    // its copy was code doing its job. Off with SITEGEN_REPAIR_TURN=off.
    let rounds = 1;
    if (a.total && !/^(0|off|false|no)$/i.test(process.env.SITEGEN_REPAIR_TURN || "")) {
      const t0 = Date.now();
      for (const [f, list] of Object.entries(a.faults)) list.slice(0, 3).forEach((d) => log(`    ${f}: ${d.slice(0, 96)}`));
      log(`agent: repair turn for ${a.total} fault(s)…`);
      const stopRepair = watchPages();
      try { reply = String(await callAgent(repairBrief(a.faults, work))); }
      finally { stopRepair(); }
      const before = a.total;
      a = await audit();
      rounds = 2;
      log(`agent: repair turn done in ${Math.round((Date.now() - t0) / 1000)}s — faults ${before} → ${a.total} · chrome ${a.chromeOk ? "identical" : "DIFFERS"}`);
    }
    const { faults, per, chromeOk, total } = a;

    const result = { pages, per, chromeOk, faults, rounds, clean: total === 0, work, reply, selfAudit: true };
    for (const k of pages) {
      {
        const raw = fs.readFileSync(path.join(work, k + ".html"), "utf8");
        const fixed = localiseLinks(raw, work);
        if (fixed.rewritten) log(`${k}: rewrote ${fixed.rewritten} link(s) that pointed at the work directory`);
        fs.writeFileSync(path.join(ctx.siteDir, k + ".html"), fixed.html);
      }
      if (ctx.shotDir && per[k] && per[k].shot) {
        fs.mkdirSync(ctx.shotDir, { recursive: true });
        fs.writeFileSync(path.join(ctx.shotDir, k + ".jpg"), per[k].shot);
      }
    }
    return result;
  }

  log(`agent: writing ${pages.length} page(s)…`);
  let reply;
  {
    const stopWatch = watchPages();
    try { reply = String(await callAgent(base)); }
    finally { stopWatch(); }
  }

  let result = null;
  for (let round = 1; round <= rounds; round++) {
    const missing = pages.filter((k) => !fs.existsSync(path.join(work, k + ".html")));
    if (missing.length) {
      if (round === rounds) throw new Error(`agent: never wrote ${missing.join(", ")}`);
      log(`agent: round ${round} — ${missing.join(", ")} missing, asking again`);
      reply = String(await callAgent(`These files are missing and must exist: `
        + missing.map((k) => path.join(work, k + ".html").replace(/\\/g, "/")).join(", ")
        + `. Write them now, with the same header and footer as the pages you already wrote.`));
      continue;
    }

    const faults = {};
    const per = {};
    for (const k of pages) {
      const html = fs.readFileSync(path.join(work, k + ".html"), "utf8");
      const c = await checkPage(k, html, ctx);
      per[k] = c;
      if (c.faults.length) faults[k + ".html"] = c.faults;
    }

    // Site-level: one header, one footer, byte for byte.
    const chromes = pages.map((k) => ({ k, ...chromeOf(fs.readFileSync(path.join(work, k + ".html"), "utf8")) }));
    const first = chromes[0];
    const differing = chromes.filter((c) => c.header !== first.header || c.footer !== first.footer);
    const chromeOk = differing.length === 0 && Boolean(first.header) && Boolean(first.footer);
    if (!chromeOk) {
      const which = differing.length ? differing.map((c) => c.k + ".html").join(", ") : "(header or footer missing)";
      const note = `The header and/or footer differ from ${first.k}.html. They must be byte-identical across `
        + `all pages — copy the exact markup from ${first.k}.html into ${which}.`;
      for (const c of differing.length ? differing : chromes) (faults[c.k + ".html"] ||= []).push(note);
    }

    const total = Object.values(faults).reduce((n, l) => n + l.length, 0);
    log(`agent: round ${round} — ${total} fault(s) across ${Object.keys(faults).length} page(s)`
      + ` · chrome ${chromeOk ? "identical" : "DIFFERS"}`
      + ` · ${pages.map((k) => `${k} ${per[k].height}px`).join(", ")}`);

    result = { pages, per, chromeOk, faults, rounds: round, clean: total === 0, work, reply };
    if (total === 0) break;
    if (round === rounds) break;

    for (const [f, list] of Object.entries(faults)) list.slice(0, 3).forEach((d) => log(`    ${f}: ${d.slice(0, 96)}`));
    reply = String(await callAgent(repairBrief(faults, work)));
  }

  // Ship whatever the last round produced, clean or not, plus its screenshots.
  for (const k of pages) {
    {
        const raw = fs.readFileSync(path.join(work, k + ".html"), "utf8");
        const fixed = localiseLinks(raw, work);
        if (fixed.rewritten) log(`${k}: rewrote ${fixed.rewritten} link(s) that pointed at the work directory`);
        fs.writeFileSync(path.join(ctx.siteDir, k + ".html"), fixed.html);
      }
    if (ctx.shotDir && result && result.per[k] && result.per[k].shot) {
      fs.mkdirSync(ctx.shotDir, { recursive: true });
      fs.writeFileSync(path.join(ctx.shotDir, k + ".jpg"), result.per[k].shot);
    }
  }
  return result;
}

/**
 * The shape server.js's job pipeline expects, mirroring generateDesigngenSite().
 *
 * Everything before the agent — scrape, crawl, token derivation, the size/type
 * drop — happens here, so a caller hands over a reference URL and the client's
 * answers and gets four files on disk.
 *
 * `log` is the live wire to the UI: runJob passes one that calls jobStep(), and
 * jobStep saves the job on every call while the page polls. So each line below
 * is a line the user watches appear during a build that runs for several
 * minutes. Say something at every stage, or the UI sits on one message for six
 * minutes and looks hung.
 *
 * Faults do NOT throw. A repeated phone number is worth seeing and not worth
 * losing a build over, and the other engines here ship with warnings too — they
 * come back on `.faults` for the caller to surface.
 *
 * @param {object} o { referenceUrl, siteDir, client, log, call, shotDir, cacheDir }
 */
async function generateAgentSite(o) {
  const log = o.log || (() => {});
  const { scrape } = require("../designgen");
  const { crawlReference } = require("./crawl.js");
  const { deriveTokens, deriveColorsAI, applyConfirmedBrand } = require("./tokens.js");
  const { deterministicDrops } = require("./images.js");
  const { holdBrowser, closeBrowser } = require("./render.js");

  // Two sites, two jobs:
  //   liveUrl      — the client's own site (HubSpot website). CONTENT + BRAND: scraped text,
  //                  photos, nav, colours and fonts all come from here.
  //   referenceUrl — the site the client named on the onboarding form (site_love_1_url).
  //                  LAYOUT only: its screenshots are handed to the agent as layout
  //                  inspiration; nothing else is read off it.
  // With only one of them present, that one does everything (the old behaviour).
  //
  // No usable live site (none given, unreadable, or a placeholder — lib/sitegen/live-site.js):
  // the first layout reference, else ruma.com, stands in for palette, fonts and layout only.
  // Its text, photos and menu are another business's and are never used.
  const LIVE = require("./live-site.js");
  const hostOf = (u) => { try { return new URL(u).host.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };
  const namedRefs = [o.referenceUrl, o.referenceUrl2].filter((u, i, a) => u && hostOf(u) && a.indexOf(u) === i);

  // Cached per host when a cacheDir is given — the same scrape serves every client who
  // names that site, and it is the slowest step here. Each site caches separately.
  const cacheFor = (url) => {
    const slug = (hostOf(url) || "unknown").replace(/[^a-z0-9]+/gi, "-");
    const dir = o.cacheDir ? path.join(o.cacheDir, slug) : "";
    return {
      dir,
      read: (n) => {
        if (!dir) return null;
        const f = path.join(dir, n + ".json");
        try { return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null; } catch { return null; }
      },
      write: (n, v) => {
        if (!dir) return;
        try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, n + ".json"), JSON.stringify(v)); }
        catch (e) { log(`cache write failed (ignored): ${e.message}`); }
      },
    };
  };
  // The scrape cache used to live forever, so whatever the page painted the
  // first time — a popup, a review widget, last month's design — became the
  // brand for every later build of that client: Elevate got the same #65bc7b
  // on 09-24 and 09-27, a colour its live page no longer paints at all. It is
  // there to save minutes inside a day, not to freeze a site: older than
  // SITEGEN_SCRAPE_TTL_HOURS (default 6), or taken before themePalette
  // existed, and it is read again.
  const scrapeCached = async (url, label) => {
    const c = cacheFor(url);
    const ttlMs = (Number(process.env.SITEGEN_SCRAPE_TTL_HOURS) || 6) * 3600 * 1000;
    const scrapeFile = c.dir ? path.join(c.dir, "scrape.json") : "";
    const fresh = (() => { try { return scrapeFile && Date.now() - fs.statSync(scrapeFile).mtimeMs < ttlMs; } catch { return false; } })();
    let s = fresh ? c.read("scrape") : null;
    if (s && !Array.isArray(s.themePalette)) s = null;
    if (s && s.computedPalette && s.computedFonts) { log(`${label}: using cached scrape`); return s; }
    log(`reading ${label} ${String(url).replace(/^https?:\/\//, "")}…`);
    s = await scrape(url, log);
    c.write("scrape", s);
    return s;
  };

  holdBrowser();
  try {
    // The client's own site, when it can be built from.
    let scraped = null, liveProblem = "";
    if (o.liveUrl) {
      try {
        scraped = await scrapeCached(o.liveUrl, "live site");
        liveProblem = await LIVE.judgeLiveSite(scraped, { call: o.call, businessName: o.client && o.client.name, url: o.liveUrl, log });
      } catch (e) { liveProblem = `it could not be read (${String(e.message || e).slice(0, 160)})`; }
      if (liveProblem) { log(`live site ${hostOf(o.liveUrl)} not used: ${liveProblem}`); scraped = null; }
    } else liveProblem = "no existing website was given";

    // Without it, a layout reference stands in for palette, fonts and layout: the client's own
    // named reference first, ruma.com when they named none or none of theirs can be read.
    let fallback = null;
    if (!scraped) {
      // Started in TED "without a reference site": the house layouts stand in. Any other fallback
      // keeps the old default after the client's own named references.
      const stand = o.houseLayout ? LIVE.houseLayoutReferences(o.client) : [LIVE.defaultLayoutReference()];
      const tryRefs = [...namedRefs, ...stand].filter((u, i, a) => a.findIndex((x) => hostOf(x) === hostOf(u)) === i);
      for (const url of tryRefs) {
        try { scraped = await scrapeCached(url, "layout reference"); fallback = { reason: liveProblem, layoutFrom: url }; break; }
        catch (e) { log(`layout reference ${hostOf(url)} could not be read: ${String(e.message || e).slice(0, 120)}`); }
      }
      if (!scraped) throw new Error(`no site could be read for palette and layout: the client's own site — ${liveProblem}; the layout reference(s) ${tryRefs.map(hostOf).join(", ")} failed too`);
      log(`building from the onboarding answers with the layout of ${hostOf(fallback.layoutFrom)} (client's own site ${liveProblem}) — none of its text, photos or menu is used`);
    }
    const contentUrl = fallback ? "" : o.liveUrl;

    // Photos and the menu come only from the client's own site.
    let crawl = { images: [], nav: [], navHtml: "" };
    if (contentUrl) {
      const contentCache = cacheFor(contentUrl);
      crawl = contentCache.read("crawl");
      // nav didn't exist on crawlReference()'s return shape until this session added
      // it — a cache written before that (or from a site whose nav genuinely
      // failed to parse) has no way to distinguish "empty on purpose" from "stale",
      // so treat empty as stale and re-crawl rather than trust it forever.
      // navHtml joined the crawl shape on 2026-09-25; a cache without it would keep
      // building the menu from the flattened list, so it counts as stale too.
      if (crawl && crawl.nav && crawl.nav.length && crawl.navHtml !== undefined) log("live site: using cached crawl");
      else { log("crawling the site's inner pages for photography…"); crawl = await crawlReference(contentUrl, { log, maxPages: 10 }); contentCache.write("crawl", crawl); }
    }

    // Layout inspiration: screenshots of each reference site (home top/middle/bottom and
    // its inner pages). Only the look of the layout is used — never its text, photos,
    // colours or fonts, which all stay the live site's. A failed reference scrape costs
    // the layout hint, never the build. In a fallback the stand-in's own screenshots lead.
    const layoutShots = [], layoutUrls = [];
    const addShots = (ref, url) => {
      layoutUrls.push(url);
      const home = (ref.shots || []).filter((x) => typeof x === "string" && x.length > 1000).slice(0, 3);
      const inner = (ref.subShots || []).filter((x) => x && typeof x.b64 === "string" && x.b64.length > 1000).slice(0, 3);
      home.forEach((b64, i) => layoutShots.push({ site: hostOf(url), kind: ["home-top", "home-middle", "home-bottom"][i] || "home", b64 }));
      inner.forEach((x) => layoutShots.push({ site: hostOf(url), kind: x.kind || "inner", b64: x.b64 }));
      log(`layout reference ${hostOf(url)}: ${home.length + inner.length} screenshot(s)`);
    };
    if (fallback) addShots(scraped, fallback.layoutFrom);
    const usedHost = hostOf(fallback ? fallback.layoutFrom : contentUrl);
    for (const url of namedRefs.filter((u) => hostOf(u) !== usedHost && hostOf(u) !== hostOf(o.liveUrl || ""))) {
      try { addShots(await scrapeCached(url, "layout reference"), url); }
      catch (e) { log(`layout reference ${hostOf(url)} skipped: ${String(e.message || e).slice(0, 120)}`); }
    }

    const t0 = deriveTokens({ ...scraped, images: crawl.images || [], ...(fallback ? { logo: "" } : {}) });
    const { kept, dropped } = deterministicDrops(t0.images || []);
    let colors = t0.colors;
    // Opt-in: let the model look at the actual screenshots and name the brand
    // colors, instead of trusting a numeric chroma/lightness cutoff that has no
    // real concept of "brand color" — see deriveColorsAI()'s comment for why
    // (a near-monochrome reference falls outside the deterministic filter's
    // band entirely and used to fall back to an unrelated preset color).
    // Off by default until proven across more references than the one it was
    // built to fix; falls straight back to the deterministic palette on any
    // failure, so this can never make a build worse, only possibly not better.
    if (String(process.env.SITEGEN_AI_COLORS || "").toLowerCase() === "on") {
      const aiColors = await deriveColorsAI(scraped.shots, o.call);
      if (aiColors) { colors = { ...colors, ...aiColors }; log(`palette (AI): ink ${aiColors.ink} · brand ${aiColors.brand} · cream ${aiColors.cream}`); }
      else log("palette (AI): call failed or returned nothing usable — keeping the deterministic palette");
    }
    // The client's confirmed brand (onboarding step 10) outranks anything read
    // off the reference — see applyConfirmedBrand().
    const tokens = applyConfirmedBrand({ ...t0, colors, images: kept }, o.brand);
    if (tokens.confirmedBrand) log(`palette: using the client-confirmed brand ${tokens.colors.brand}`);
    // No photo of the client's own (their site gave none, or could not be read): licensed stock instead
    // of a site with no photography at all. Never the reference site's photos — those belong to
    // another business. The brief tells the agent what they are (firstBrief, PHOTOGRAPHS).
    if (!(tokens.images || []).length && !/^(0|off|false|no)$/i.test(process.env.STOCK_PHOTOS || "on")) {
      const stock = (require("./stock-photos.json").medspa || []).map((p) => ({ src: p.src, w: p.w, h: p.h, alt: p.subject }));
      if (stock.length) {
        tokens.images = stock;
        tokens.stockPhotos = true;
        log(`photos: none of the client's own — using ${stock.length} licensed stock photo(s) (lib/sitegen/stock-photos.json)`);
      }
    }
    log(`palette ${tokens.colors.brand} · ${tokens.fonts.display}/${tokens.fonts.body} · ${kept.length} photo(s) (${dropped.length} dropped on size/type)`);

    // The flat list still maps labels onto our page files; the markup carries the
    // menu's real structure for navBlock(). Rides on the array so firstBrief()'s
    // signature does not change.
    const nav = Object.assign(bucketNav(crawl.nav), { markup: crawl.navHtml || "" });
    // A stand-in site's text is another business's: never handed over as the client's own.
    const ownText = fallback ? "" : (scraped.text || "");
    const client = o.client.rawText ? o.client : { ...o.client, rawText: ownText };
    // Built from a house layout: the agent also gets the pattern those sites share as its brief.
    if (fallback && LIVE.isHouseLayout(fallback.layoutFrom)) { client.houseBrief = LIVE.HOUSE_BRIEF; fallback.house = true; }
    // Writer/Claude content pack (lib/content/pack.js). The caller decides the
    // mode; it gets the scraped text here because that is the first point it
    // exists. A failure leaves the agent writing its own copy, as before.
    if (o.contentPack) {
      try {
        const cp = await o.contentPack(ownText);
        if (cp) client.contentPack = cp;
      } catch (e) { log(`content pack: skipped (${e.message})`); }
    }
    // One-shot (lib/oneshot, BUILD_ENGINE=oneshot): the same inputs, one agent writes every page — core and
    // service pages — as HTML and native Elementor and checks itself. It reads the client's own site. Without
    // one (fallback), the stand-in is only its layout example — never "the client's site": it used to be handed
    // over as that, with "take the photos and logo from it", i.e. another business's. noWebsite tells it so.
    const r = await (o.oneshot ? require("../oneshot/run").buildOneshotSite : buildSiteAgent)({
      ...(o.oneshot ? { oneshot: { ...o.oneshot,
        clientUrl: fallback ? "" : (contentUrl || o.liveUrl),
        referenceUrl: o.referenceUrl || contentUrl || (fallback ? fallback.layoutFrom : ""),
        noWebsite: fallback ? { reason: fallback.reason || "", layoutFrom: fallback.layoutFrom } : null } } : {}),
      tokens, client, call: o.call, log, nav, onPage: o.onPage, services: o.services,
      guidelines: o.guidelines,
      siteDir: o.siteDir, shotDir: o.shotDir || "",
      rounds: 1, selfAudit: true,
      layoutShots,
      brandFromLiveSite: !fallback,
    });

    const faults = Object.entries(r.faults || {}).flatMap(([f, list]) => list.map((d) => `${f}: ${d}`));
    log(`${r.pages.length} page(s) written · chrome ${r.chromeOk ? "identical" : "DIFFERS"} · ${faults.length} warning(s)`);
    return {
      pages: r.pages, per: r.per, tokens,
      chromeOk: r.chromeOk, faults, clean: r.clean && r.chromeOk,
      reply: r.reply, imageCount: kept.length,
      contentUrl, layoutUrls, layoutShotCount: layoutShots.length,
      fallback,
      docs: r.docs, docReport: r.docReport, pushPages: r.pushPages, oneshotMinutes: r.minutes, oneshotCheck: r.check, menu: r.menu,
      oneshotGiven: r.given,
    };
  } finally {
    await closeBrowser().catch(() => {});
  }
}

module.exports = { pageNotesBlock, contentPackBlock, approvedPagesBlock, reallyBroken, repairBrief, buildSiteAgent, generateAgentSite, strayImages, chromeOf, checkPage, localiseLinks, navFromMarkup, bucketNav,
  themeClassesUsed, logoBlock, THEME_RESERVED_CLASSES };
