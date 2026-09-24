"use strict";
/**
 * Build one section: generate, render, look at it, repair, repeat.
 *
 * One section per model call — roughly 3-5KB of output. designgen asked for four
 * complete ~70KB pages in four parallel calls and then tried to repair them with
 * two rounds of instructions, which is why a defect in one band meant
 * regenerating an entire page and rolling the dice on every other band in it.
 *
 * At this granularity a repair is cheap and local: the thing that was wrong is
 * the only thing rebuilt.
 */

const { render } = require("./render.js");
const { reviewSection, reviewQuality } = require("./review.js");

const DEFAULT_ROUNDS = 4;

/** Facts the model is allowed to state. Anything not here, it must not invent. */
function factsBlock(client) {
  const c = client || {};
  const rows = [
    ["practice name", c.name],
    ["city", [c.city, c.state].filter(Boolean).join(", ")],
    ["phone", c.phone],
    ["email", c.email],
    ["address", c.address],
    ["hours", c.hours],
    ["services", Array.isArray(c.services) ? c.services.join(", ") : c.services],
    ["about", c.about],
  ].filter(([, v]) => v);
  return rows.map(([k, v]) => `  ${k}: ${v}`).join("\n");
}

function imagesBlock(images) {
  if (!images || !images.length) return "  (this section uses no images)";
  return images.map((im, i) => `  [${i + 1}] ${im.src}${im.alt ? `  (alt: ${im.alt})` : ""}`).join("\n");
}

function buildPrompt(spec, ctx) {
  const t = ctx.tokens;
  return [
    "Write ONE section of a web page. Output raw HTML only — no markdown fence, no",
    "commentary, no <html>, <head> or <body>.",
    "",
    `Start with a single <${spec.tag || "section"}> element and end with </${spec.tag || "section"}>.`,
    "You may include one <style> block inside it for styles specific to it.",
    "",
    "=== WHAT THIS SECTION IS ===",
    `purpose: ${spec.intent}`,
    `layout:  ${spec.shape}`,
    spec.must.length ? "must have: " + spec.must.join("; ") : "",
    spec.never.length ? "must NOT have: " + spec.never.join("; ") : "",
    spec.maxVh
      ? `height: this section must be at most ${spec.maxVh}% of the viewport height`
        + (spec.minVh ? ` and at least ${spec.minVh}%` : "")
        + ". Set that height on the section and let any photograph fill it with object-fit:cover."
        + " Do not let the image's own proportions decide how tall the section is."
      : "",
    spec.extra || "",
    "",
    "=== THE PRACTICE (use these facts and no others) ===",
    factsBlock(ctx.client),
    "",
    "Never invent a fact. No made-up statistics, founding dates, credentials, award",
    "names, staff names or testimonials. If you would need a fact that is not listed",
    "above, write the section without it.",
    "",
    "In particular: do NOT write any number that is not in the list above. No years",
    "in practice, no patients treated, no star rating, no counts of any kind. A stat",
    "row of invented figures is the single most common way this goes wrong, and it is",
    "checked automatically — the section will be rejected and sent back to you.",
    "",
    "=== IMAGES (use exactly these URLs, all of them, none others) ===",
    imagesBlock(ctx.images),
    "Every <img> needs a meaningful alt attribute.",
    "",
    "=== DESIGN SYSTEM ===",
    "A stylesheet is already loaded. Use these and do not redefine them:",
    `  colours:   var(--ink) var(--bg) var(--cream) var(--brand) var(--on-brand) var(--ink-band)`,
    `  type:      var(--font-display) for headings, var(--font-body) for text`,
    `  sizes:     var(--fs-h1) var(--fs-h2) var(--fs-h3) var(--fs-body) var(--fs-small)`,
    `  spacing:   var(--section-y) var(--gutter) var(--gap) var(--maxw)`,
    "Ready-made classes: .wrap .split .grid .grid--2 .grid--3 .grid--4 .stack .row",
    "  .on-cream .on-ink .on-brand .btn .btn--ghost .field .field--check .eyebrow",
    "Put the content inside a <div class='wrap'> so it lines up with the rest of the site.",
    (spec.tag || "section") === "section"
      ? "The <section> element already carries the site's vertical rhythm — do not add your own padding-block to it."
      : `A <${spec.tag}> gets no padding from the stylesheet, so set its own vertical padding.`,
    "Never hardcode a colour or a font family; always go through the tokens.",
    "",
    `The visual language is taken from ${t.source.url || "the reference"}: `
      + `${t.fonts.display} for display, ${t.fonts.body} for text, ${t.colors.brand} as the accent.`,
    (t.shots && t.shots.length)
      ? [
          "",
          "The screenshot(s) above this message are that reference site.",
          "Match its LEVEL OF CRAFT: how large it lets photography run, how much air it",
          "leaves around a headline, the weight and scale contrast between display and body",
          "type, how confidently it uses full-bleed colour. Aim for that standard of",
          "composition rather than a safe, evenly-spaced stack of centred text.",
          "",
          "Take NOTHING else from it. Not its sections, not its wording, not its people,",
          "not its treatments, not its address. Those belong to a different clinic. You are",
          "borrowing the eye, not the content.",
        ].join("\n")
      : "",
    "",
    "The result must look considered at 1440px and must not break at 390px.",
  ].filter(Boolean).join("\n");
}

/**
 * The prompt as message parts: the reference screenshots first, then the brief.
 * Images lead because the text refers back to them.
 */
function buildParts(spec, ctx) {
  const shots = (ctx.tokens.shots || []).map((b64) => ({ inlineData: { mimeType: "image/jpeg", data: b64 } }));
  return [...shots, { text: buildPrompt(spec, ctx) }];
}

/**
 * Numbers a visitor will read, so they can be checked against what the client
 * actually told us.
 *
 * This exists because the reviewer structurally cannot catch invented facts. On
 * the first Milestone A run the hero shipped "12+ YEARS IN PRACTICE", "20k
 * TREATMENTS DELIVERED" and "4.9 AVERAGE PATIENT RATING". All three are
 * fabricated, the prompt explicitly forbade them, and the vision reviewer passed
 * them without comment — correctly, because no photograph of a page can tell you
 * whether 20,000 treatments happened.
 *
 * A claim that cannot be traced to the intake is a claim the clinic may have to
 * defend, so this is a hard defect rather than a note.
 */
function untraceableClaims(html, client) {
  // Entities go before tags do. Stripping tags alone leaves "&#9679;" as the
  // literal characters "9679", which the number scan below then reports as a
  // fabricated figure — a decorative bullet accused of being an invented
  // statistic. Measured on a free-agent page that had invented nothing at all.
  // The value does not matter here, only that it stops looking like a number.
  const ENTITY = /&(?:#x?[0-9a-f]+|[a-z][a-z0-9]*);/gi;
  const src = String(html)
    .replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, " ")
    .replace(ENTITY, " ");
  const text = src.replace(/<[^>]+>/g, " ");
  const factsRaw = JSON.stringify(client || {}).toLowerCase();
  const factsDigits = factsRaw.replace(/[^0-9]/g, "");
  const out = [];
  const seen = new Set();
  const flag = (raw, kind) => {
    if (seen.has(raw)) return;
    seen.add(raw);
    out.push({
      where: "copy",
      severity: "high",
      what: `"${raw}" is ${kind} the client never supplied — remove it, or leave the detail out entirely. Do not substitute a different invented one.`,
    });
  };

  for (const m of text.matchAll(/\b\d[\d,]*(?:\.\d+)?\s*(?:\+|k\b|%|★)?/gi)) {
    const raw = m[0].trim();
    const digits = raw.replace(/[^0-9]/g, "");
    // Single digits are ordinals, list markers and step numbers, not claims.
    if (digits.length < 2 || factsDigits.includes(digits)) continue;
    // Nor are zero-padded ones. "01"/"02"/"03" are how a numbered sequence or a
    // card index is written, and flagging them cost real rounds: the checker made
    // the generator strip the step numbers, the reviewer then reported that the
    // steps were not numbered, and the section ping-ponged until it ran out.
    if (/^0\d$/.test(digits) && digits.length === 2) continue;
    // Nor is the copyright year. Every footer carries one, no intake ever lists
    // it, and flagging it made four otherwise-clean pages fail at once — the
    // generator's only way to comply is to ship a footer with no copyright line.
    // Anything from 2000 to a year ahead of now is a date, not a claim.
    if (/^(?:20[0-9]{2})$/.test(digits) && +digits <= new Date().getFullYear() + 1) continue;
    flag(raw, "a number");
  }

  // Added after Milestone A: the number check caught a fabricated street address
  // and ZIP mid-loop, but "hello@nuvoaesthetics.com" shipped inside a section that
  // passed, because an invented email contains no digits at all. A plausible
  // address on a clinic's live site is worse than an obviously missing one.
  for (const m of src.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi)) {
    const raw = m[0];
    if (factsRaw.includes(raw.toLowerCase())) continue;
    flag(raw, "an email address");
  }

  for (const m of text.matchAll(/\b\d{1,6}\s+[A-Z][A-Za-z.]*(?:\s+[A-Z][A-Za-z.]*){0,4}\s+(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Way|Pkwy|Parkway|Ct|Court|Ste|Suite|Hwy|Highway)\b\.?/g)) {
    const raw = m[0].trim();
    if (factsRaw.includes(raw.toLowerCase())) continue;
    flag(raw, "a street address");
  }

  return out.slice(0, 6);
}

/**
 * Were the photographs we handed over actually used?
 *
 * The Home page of sitegen-1790067141230 was allocated six images and shipped
 * two: the serviceGrid was given four and wrote an eight-card grid with none.
 * The prompt says "use exactly these URLs, all of them" and nothing checked, so
 * the page came out text-heavy and thin — the identical failure I had criticised
 * designgen for. What is not checked does not happen.
 */
function missingImages(html, images) {
  const src = String(html);
  const out = [];
  const allowed = new Set((images || []).map((im) => im && im.src).filter(Boolean));

  const missing = [...allowed].filter((u) => !src.includes(u));
  if (missing.length) {
    out.push({
      where: "images",
      severity: "high",
      what: `${missing.length} of ${allowed.size} allocated photograph(s) are not in the markup. `
        + `Every one must appear: ${missing.join(" , ")}`,
    });
  }

  // And the inverse. Handed a list of real filenames, the generator will invent a
  // plausible sibling: given Skin-Health-about-section.webp and
  // Aesthetic-injectables-aboutsection.webp it produced
  // Medical-grade-skincare-aboutsection.webp, which does not exist and 404s. The
  // missing-image check above cannot see that, because every allocated URL was
  // present — there was simply an extra one that nobody authorised.
  const used = new Set((src.match(/https?:\/\/[^"'\s)]+\.(?:jpe?g|png|webp|avif|gif)/gi) || []));
  const stray = [...used].filter((u) => !allowed.has(u));
  if (stray.length) {
    out.push({
      where: "images",
      severity: "high",
      what: `${stray.length} image URL(s) were not supplied and must not be used — they do not exist. `
        + `Remove them and use only the allocated photographs: ${stray.join(" , ")}`,
    });
  }
  return out;
}

/** Defects the browser knows and a photograph cannot show. */
function mechanicalDefects(r, spec, client, html, images) {
  const out = [];
  out.push(...missingImages(html, images));
  for (const src of r.brokenImages) {
    out.push({ where: "image", severity: "high", what: `image failed to load: ${String(src).slice(0, 120)}` });
  }
  if (r.overflowPx > 2) {
    out.push({ where: "section", severity: "high", what: `content is ${r.overflowPx}px wider than the viewport, causing a horizontal scrollbar` });
  }
  // Height is measured against the viewport the section is judged at, because
  // "one screen tall" is the actual contract — not a pixel count.
  const vh = (r.height / (r.viewportHeight || 950)) * 100;
  if (spec && spec.maxVh && vh > spec.maxVh + 4) {
    out.push({
      where: "section",
      severity: "high",
      what: `the section is ${Math.round(vh)}% of the viewport height; it must be at most ${spec.maxVh}%. `
        + `Constrain the section's height and let the photograph fill it with object-fit:cover — do not add content to fill the space.`,
    });
  }
  if (spec && spec.minVh && vh < spec.minVh - 4) {
    out.push({ where: "section", severity: "high", what: `the section is only ${Math.round(vh)}% of the viewport height; it should be at least ${spec.minVh}%.` });
  }
  out.push(...untraceableClaims(html, client));
  return out;
}

function repairPrompt(spec, ctx, html, defects) {
  return [
    "This section was rendered and reviewed. These defects were seen in it:",
    "",
    ...defects.map((d, i) => `${i + 1}. [${d.severity}] ${d.where} — ${d.what}`),
    "",
    "Rewrite the section so that every one of those is gone. Keep everything that",
    `was not listed. Same output rules: raw HTML, one <${spec.tag || "section"}> element, no fence.`,
    "",
    "=== THE SECTION AS IT STANDS ===",
    html,
  ].join("\n");
}

/**
 * Trim the model's answer down to the one element we asked for.
 * `tag` is whatever the spec declares — section, header or footer — so chrome can
 * go through the same generate/review/repair loop the body sections do.
 */
function cleanHtml(raw, tag) {
  const t = /^[a-z]+$/i.test(tag || "") ? tag.toLowerCase() : "section";
  let s = String(raw || "").trim();
  s = s.replace(/^```[a-z]*\s*/i, "").replace(/```\s*$/, "").trim();
  const open = "<" + t;
  const close = "</" + t + ">";
  const start = s.toLowerCase().indexOf(open);
  const end = s.toLowerCase().lastIndexOf(close);
  if (start >= 0 && end > start) s = s.slice(start, end + close.length);
  return s.trim();
}

/**
 * One pass to raise a section that is already correct.
 *
 * Strictly one round, and it must earn its place: the result is re-rendered and
 * re-reviewed for defects, and if the polish broke anything the pre-elevation
 * version is what ships. A refinement that trades a clean section for a prettier
 * broken one is a worse outcome than not polishing at all.
 */
async function elevate(spec, ctx, done, log) {
  const upgrades = await reviewQuality(done.shot, spec, ctx.tokens, ctx.call);
  if (!upgrades.length) {
    log(`${spec.id}: quality pass — nothing to raise`);
    return done;
  }
  log(`${spec.id}: raising — ` + upgrades.map((u) => u.what.slice(0, 54)).join(" | "));

  const tag = spec.tag || "section";
  const text = [
    "This section has no defects. These changes would raise its quality:",
    "",
    ...upgrades.map((u, i) => `${i + 1}. ${u.what}${u.why ? `  (${u.why})` : ""}`),
    "",
    "Apply them. Change nothing else — same content, same facts, same images, same",
    "structure. Do not add anything the section was told not to have.",
    `Same output rules: raw HTML, one <${tag}> element, no fence.`,
    "",
    "=== THE SECTION AS IT STANDS ===",
    done.html,
  ].join("\n");

  const html = cleanHtml(await ctx.call([{ text }], { timeoutMs: 300000 }), tag);
  if (!html) { log(`${spec.id}: quality pass returned nothing — keeping the clean version`); return done; }

  const shotPath = ctx.shotDir ? require("path").join(ctx.shotDir, `${spec.id}-raised.jpg`) : null;
  const r = await render(html, ctx.tokens, { shotPath });
  const defects = [...mechanicalDefects(r, spec, ctx.client, html, ctx.images), ...(await reviewSection(r.shot, spec, ctx.call)).defects];
  const high = defects.filter((d) => d.severity === "high");

  if (high.length) {
    log(`${spec.id}: the raised version broke ${high.length} thing(s) — reverting to the clean one`);
    return done;
  }
  log(`${spec.id}: raised, still clean, ${r.height}px`);
  return { ...done, html, defects, shot: r.shot, shotPath, height: r.height, raised: true };
}

/**
 * @param {object} spec  from blueprint.planPage()
 * @param {object} ctx   { tokens, client, images, call, log, shotDir, rounds, elevate }
 * @returns {{html, clean, defects, rounds, shot, shotPath}}
 */
async function buildSection(spec, ctx) {
  const log = ctx.log || (() => {});
  const rounds = ctx.rounds || DEFAULT_ROUNDS;
  const call = ctx.call;

  const tag = spec.tag || "section";
  let html = cleanHtml(await call(buildParts(spec, ctx), { timeoutMs: 300000 }), tag);
  if (!html) throw new Error(`${spec.id}: model returned no <${tag}>`);
  log(`${spec.id}: generated (${html.length} chars)`);

  let last = null;
  for (let round = 1; round <= rounds; round++) {
    const shotPath = ctx.shotDir ? require("path").join(ctx.shotDir, `${spec.id}-r${round}.jpg`) : null;
    const r = await render(html, ctx.tokens, { shotPath });
    const mech = mechanicalDefects(r, spec, ctx.client, html, ctx.images);
    const seen = await reviewSection(r.shot, spec, call);

    const defects = [...mech, ...seen.defects];
    const high = defects.filter((d) => d.severity === "high");
    last = { html, defects, rounds: round, shot: r.shot, shotPath, height: r.height };

    if (!high.length) {
      log(`${spec.id}: clean after ${round} round(s), ${r.height}px${defects.length ? `, ${defects.length} cosmetic note(s)` : ""}`);
      const done = { ...last, clean: true };
      return ctx.elevate === false ? done : await elevate(spec, ctx, done, log);
    }

    log(`${spec.id}: round ${round} — ${high.length} defect(s): ` + high.map((d) => d.what.slice(0, 60)).join(" | "));
    if (round === rounds) break;

    html = cleanHtml(await call([{ text: repairPrompt(spec, ctx, html, high) }], { timeoutMs: 300000 }), tag);
    if (!html) throw new Error(`${spec.id}: repair returned no <${tag}>`);
  }

  // Deliberately not thrown. A section that would not converge is a result the
  // caller has to decide about, and the caller has the screenshot to decide with.
  log(`${spec.id}: did NOT converge in ${rounds} rounds`);
  return { ...last, clean: false };
}

module.exports = { buildSection, buildPrompt, buildParts, cleanHtml, mechanicalDefects, untraceableClaims, missingImages, factsBlock, imagesBlock };
