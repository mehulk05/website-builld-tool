"use strict";
/**
 * Generate a page's sections in ONE call, then repair them one at a time.
 *
 * Two combinations have been tried and both failed, in opposite directions:
 *
 *   designgen  generate whole page → repair whole page
 *              A defect anywhere meant regenerating everything, so every repair
 *              rolled the dice on the bands that were already fine.
 *
 *   sitegen    generate per section → repair per section
 *              Nothing broke, and nothing knew about anything else. The phone
 *              number appeared five times on one Home page because five sections
 *              each independently decided to ask for the call, and a reviewer
 *              looking at one section can never see that.
 *
 * This is the third: composition comes from writing the page as a whole, and
 * repair stays local so fixing one band cannot damage another.
 *
 * The chrome is NOT generated here. It is built once by chrome.js and injected,
 * which is what makes the header and footer byte-identical across four pages —
 * the one thing the previous architecture got right and the one before it did
 * not.
 */

const path = require("path");
const { planPage } = require("./blueprint.js");
const { render } = require("./render.js");
const { reviewSection, reviewPage } = require("./review.js");
const { mechanicalDefects, factsBlock, imagesBlock } = require("./section.js");
const { COMPOSITION, AVOID, FLOOR, referenceRole } = require("./doctrine.js");

const DEFAULT_ROUNDS = 3;

/** Visible text, with markup and scripts removed. */
function textOf(html) {
  return String(html)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ");
}

/**
 * C1 — the same call to action, over and over.
 *
 * Every run so far has shipped the phone number three to five times: the header
 * button, the hero, a mid-page band, and twice more in the footer. The page
 * reviewer reports it every time, at "low", and low does not gate the build, so
 * it ships every time. It is also the one page-level fault that needs no
 * judgement at all — it is counting.
 *
 * Two is the allowance, not one: a number in the header and again in the footer
 * is normal practice, and forbidding that would push the generator into removing
 * a contact detail people actually look for.
 */
function repeatedCopy(html, client) {
  const text = textOf(html);
  const out = [];
  const digits = (s) => String(s).replace(/\D/g, "");
  const checks = [
    ["phone number", client && client.phone && digits(client.phone)],
    ["street address", client && client.address && client.address.split(",")[0].trim()],
    ["email address", client && client.email],
  ];
  for (const [label, needle] of checks) {
    if (!needle || String(needle).length < 4) continue;
    const hay = label === "phone number" ? digits(text) : text.toLowerCase();
    const hunt = label === "phone number" ? String(needle) : String(needle).toLowerCase();
    let n = 0, at = 0;
    while ((at = hay.indexOf(hunt, at)) !== -1) { n++; at += hunt.length; }
    if (n > 2) {
      out.push({
        severity: "high",
        where: "across the page",
        what: `The ${label} appears ${n} times in the visible copy. Keep it in at most two `
          + `places — the closing band and the footer are enough. Remove the others and give `
          + `those sections a different next step, or no call to action at all.`,
      });
    }
  }
  return out;
}

/**
 * C1, fixed rather than reported. The self-audit build has no repair round, so the count above
 * only ever became a warning, and every page of 2026-10-02's 1534 build shipped the number 3-5
 * times. This trims it without a model: in the body (never the header or footer, which must stay
 * byte-identical on every page), a tel: link keeps its link and says "Call us", and "call
 * (801) 514-7650 to book" becomes "call us to book". The last mention(s) stay while the page
 * total is within two. Anything worded otherwise is left alone — not ours to rewrite blind.
 * @returns {{ html: string, removed: number }}
 */
function limitRepeatedPhone(html, phone) {
  const d = String(phone || "").replace(/\D/g, "").slice(-10);
  if (d.length !== 10) return { html, removed: 0 };
  const src = String(html);
  const headEnd = (() => { const m = /<\/header>/i.exec(src); return m ? m.index + m[0].length : 0; })();
  const footStart = (() => { const i = src.search(/<footer\b[\s\S]*$/i); return i >= headEnd ? i : src.length; })();
  const count = (s) => { let n = 0, at = 0; const hay = textOf(s).replace(/\D/g, ""); while ((at = hay.indexOf(d, at)) !== -1) { n++; at += d.length; } return n; };
  const outside = count(src.slice(0, headEnd)) + count(src.slice(footStart));
  let body = src.slice(headEnd, footStart);
  let keep = Math.max(0, 2 - outside);
  const num = `(?:\\+?1[\\s.-]?)?\\(?${d.slice(0, 3)}\\)?[\\s.-]?${d.slice(3, 6)}[\\s.-]?${d.slice(6)}`;
  // Work from the end of the body so the closing band is the one that keeps its number.
  const hits = [];
  const telRe = new RegExp(`(<a\\b[^>]*href=["']tel:[^"']*["'][^>]*>)([\\s\\S]*?)(</a>)`, "gi");
  for (const m of body.matchAll(telRe)) if (new RegExp(num).test(m[2])) hits.push({ at: m.index, len: m[0].length, rep: m[1] + m[2].replace(new RegExp(`(?:\\bcall\\s+(?:us\\s+)?(?:at\\s+|on\\s+)?)?${num}`, "gi"), "Call us") + m[3] });
  // "by calling (801) 514-7650" was the one the home page kept.
  const textRe = new RegExp(`\\b(call(?:ing)?|phon(?:e|ing)|text(?:ing)?|ring)(\\s+(?:us\\s+)?(?:at|on))?\\s+${num}`, "gi");
  for (const m of body.matchAll(textRe)) if (!hits.some((h) => m.index >= h.at && m.index < h.at + h.len)) hits.push({ at: m.index, len: m[0].length, rep: `${m[1]} us` });
  hits.sort((a, b) => b.at - a.at);
  let removed = 0;
  for (const h of hits) {
    if (keep > 0) { keep--; continue; }
    body = body.slice(0, h.at) + h.rep + body.slice(h.at + h.len);
    removed++;
  }
  return { html: src.slice(0, headEnd) + body + src.slice(footStart), removed };
}

/**
 * C3 — is the copy actually visible when the page loads?
 *
 * A reveal-on-scroll effect sets a band to opacity:0 and animates it in from an
 * IntersectionObserver. It looks good in a browser and it is invisible to every
 * other check here, because the markup is perfect — the words are simply not
 * painted. Two of four free-agent pages did this, and their screenshots were
 * coloured bands containing nothing.
 *
 * Three ways that hurts: the vision reviewer judges an empty page, a reader
 * whose script fails or who prints the page gets nothing, and a crawler may
 * index a page with no copy on it.
 *
 * A little is fine — a hero line fading in is normal. A third of the page is
 * not a transition, it is a page that does not render.
 */
function hiddenCopy(hiddenText) {
  const h = hiddenText || {};
  if (!h.total || h.total < 200) return [];
  const share = h.hidden / h.total;
  if (share < 0.3) return [];
  return [{
    severity: "high",
    where: "the page at load",
    what: `${Math.round(share * 100)}% of the visible copy is inside elements that are transparent or `
      + `hidden when the page loads — a reveal-on-scroll effect. Render the content visible by default. `
      + `If you want it to animate, animate from a visible state, or gate the effect behind `
      + `@media (prefers-reduced-motion: no-preference) with the content readable without it.`,
  }];
}

/**
 * C2 — the cadence, measured rather than eyeballed.
 *
 * The section-level quality pass judges a band alone and asks for more air; the
 * page reviewer then reports that same padding as a rhythm that lurches. Both
 * are right about what they can see, and the argument never resolves because
 * neither holds a number. This does: compare every band's vertical padding to
 * the page median and name the ones that are out, with the value to move to.
 *
 * A band with its own maxVh — a hero, a cta — is exempt: those are deliberately
 * not the same height as the bands around them.
 */
function spacingRhythm(padding, specs) {
  const bands = (padding || []).map((p, i) => ({ ...p, i, type: specs[i] && specs[i].type }))
    .filter((p) => p.type && !["hero", "pageHeader", "ctaBand", "statement"].includes(p.type));
  if (bands.length < 3) return [];
  const vals = bands.map((b) => b.top + b.bottom).sort((a, b) => a - b);
  const median = vals[Math.floor(vals.length / 2)];
  if (!median) return [];
  const off = bands.filter((b) => Math.abs((b.top + b.bottom) - median) / median > 0.4);
  if (!off.length) return [];
  return [{
    severity: "high",
    where: off.map((b) => b.type).join(", "),
    what: `Vertical rhythm breaks: ${off.map((b) => `${b.type} uses ${b.top}px/${b.bottom}px`).join("; ")}, `
      + `against a page median of ${median}px top+bottom. Bring these to roughly `
      + `${Math.round(median / 2)}px top and ${Math.round(median / 2)}px bottom so the cadence holds down the page.`,
  }];
}

/** One block per planned section, so the model knows the whole shape up front. */
function planBlock(specs, alloc) {
  return specs.map((spec, i) => {
    const imgs = (alloc[i] || []).map((im) => "        " + im.src).join("\n");
    return [
      `  SECTION ${i + 1} — ${spec.type}`,
      `    purpose: ${spec.intent}`,
      `    layout:  ${spec.shape}`,
      spec.must.length ? `    must have: ${spec.must.join("; ")}` : "",
      spec.never.length ? `    must NOT have: ${spec.never.join("; ")}` : "",
      spec.maxVh ? `    height: at most ${spec.maxVh}% of the viewport${spec.minVh ? `, at least ${spec.minVh}%` : ""}` : "",
      (alloc[i] || []).length ? `    photographs (use every one):\n${imgs}` : "    photographs: none",
    ].filter(Boolean).join("\n");
  }).join("\n\n");
}

function composePrompt(pageKey, specs, alloc, ctx) {
  const t = ctx.tokens;
  const allImages = alloc.flat();
  return [
    `Write the ${specs.length} content sections of the ${pageKey.toUpperCase()} page of a website, as one document.`,
    "",
    "Output raw HTML only — no markdown fence, no commentary, no <html>, <head> or",
    `<body>. Exactly ${specs.length} sibling <section> elements, in the order given below,`,
    "and nothing else at the top level. You may put one <style> block inside each.",
    "",
    "Do NOT write a header, a nav or a footer. The site already has them and they are",
    "added around what you write.",
    "",
    "Write all the sections together and design them as one page: this is the whole",
    "point of the exercise. Each band should know what the one above it just did.",
    "",
    "=== THE PAGE ===",
    planBlock(specs, alloc),
    "",
    "=== THE PRACTICE (use these facts and no others) ===",
    factsBlock(ctx.client),
    "",
    "Never invent a fact. No statistics, founding dates, credentials, awards, staff",
    "names, testimonials, email addresses or street addresses beyond what is listed.",
    "Do not write any number that is not above — no years in practice, no patients",
    "treated, no ratings. Numbering a genuine sequence (01, 02, 03) is fine. This is",
    "checked automatically and the page comes back to you if it fails.",
    "",
    "=== PHOTOGRAPHS ===",
    allImages.length
      ? "Every URL listed under a section must appear in that section, in an <img> with\n"
        + "meaningful alt text. Do not use any other image URL, and do not drop any. This is\n"
        + "checked automatically. If a layout does not fit its photographs, change the layout."
      : "This page uses no photographs.",
    "",
    "=== DESIGN SYSTEM ===",
    "A stylesheet is already loaded. Consume these; do not redefine them:",
    "  colours:  var(--ink) var(--bg) var(--cream) var(--brand) var(--on-brand) var(--ink-band)",
    "  type:     var(--font-display) for headings, var(--font-body) for text",
    "  sizes:    var(--fs-h1) var(--fs-h2) var(--fs-h3) var(--fs-body) var(--fs-small)",
    "  spacing:  var(--section-y) var(--gutter) var(--gap) var(--maxw)",
    "Classes ready to use: .wrap .split .grid .grid--2 .grid--3 .grid--4 .stack .row",
    "  .on-cream .on-ink .on-brand .btn .btn--ghost .field .field--check .eyebrow",
    "Content goes inside <div class='wrap'> to line up with the rest of the site.",
    "<section> already carries the vertical rhythm — do not add your own padding-block.",
    "Never hardcode a colour or a font family.",
    `The palette is ${t.colors.brand} on ${t.colors.cream} and ${t.colors.inkBand}; `
      + `${t.fonts.display} for display, ${t.fonts.body} for text.`,
    "",
    COMPOSITION,
    "",
    AVOID,
    "",
    FLOOR,
    "",
    referenceRole(t),
  ].filter(Boolean).join("\n");
}

/**
 * Split the returned document back into its sections.
 *
 * Depth-counted rather than regex-split: a section can legitimately contain
 * another <section>, and splitting on the tag would shred it.
 */
function splitSections(html) {
  const out = [];
  const s = String(html);
  const open = /<section\b/gi;
  let m;
  while ((m = open.exec(s))) {
    let depth = 0, i = m.index;
    const scan = /<section\b|<\/section\s*>/gi;
    scan.lastIndex = m.index;
    let hit;
    while ((hit = scan.exec(s))) {
      if (hit[0][1] === "/") { depth--; if (depth === 0) { out.push(s.slice(i, hit.index + hit[0].length)); break; } }
      else depth++;
    }
    if (!hit) break;
    open.lastIndex = scan.lastIndex;
  }
  return out;
}

function stripFence(raw) {
  return String(raw || "").trim().replace(/^```[a-z]*\s*/i, "").replace(/```\s*$/, "").trim();
}

/**
 * Repair one section against its own defects, in isolation, and put it back.
 * Everything else on the page is untouched — which is the half of the old
 * architecture that was worth keeping.
 */
async function repairSection(spec, sectionHtml, defects, ctx) {
  const text = [
    "This section of a page was rendered and reviewed. These defects were seen:",
    "",
    ...defects.map((d, i) => `${i + 1}. [${d.severity}] ${d.where} — ${d.what}`),
    "",
    "Rewrite ONLY this section so every one of them is gone. Keep everything that was",
    "not listed — same content, same facts, same photographs, same role on the page.",
    "It sits among other sections you cannot see, so do not change its ground colour",
    "or its overall proportions unless a defect asks you to.",
    "",
    "Output raw HTML: one <section> element, no fence, no commentary.",
    "",
    "=== THE SECTION AS IT STANDS ===",
    sectionHtml,
  ].join("\n");
  const out = stripFence(await ctx.call([{ text }], { timeoutMs: 300000 }));
  const only = splitSections(out);
  return only.length ? only[0] : "";
}

/**
 * @param {string} pageKey
 * @param {object} ctx { tokens, client, chrome, call, log, shotDir, allocation, rounds }
 */
async function composePage(pageKey, ctx) {
  const log = ctx.log || (() => {});
  const specs = planPage(pageKey, ctx.client);
  const alloc = ctx.allocation || specs.map(() => []);
  const rounds = ctx.rounds || DEFAULT_ROUNDS;

  const parts = [
    ...(ctx.tokens.shots || []).map((b64) => ({ inlineData: { mimeType: "image/jpeg", data: b64 } })),
    { text: composePrompt(pageKey, specs, alloc, ctx) },
  ];
  let sections = splitSections(stripFence(await ctx.call(parts, { timeoutMs: 600000 })));
  log(`${pageKey}: composed ${sections.length} section(s) in one call (asked for ${specs.length})`);

  // A short answer is a failed answer, not a page. Better to say so than to
  // assemble three bands and call it a page.
  if (sections.length < specs.length) {
    log(`${pageKey}: only ${sections.length} of ${specs.length} sections came back — the rest will be missing`);
  }

  const body = () => [ctx.chrome.header, "<main>", ...sections, "</main>", ctx.chrome.footer].join("\n");
  let pageDefects = [];

  for (let round = 1; round <= rounds; round++) {
    const shotPath = ctx.shotDir ? path.join(ctx.shotDir, `${pageKey}-r${round}.jpg`) : null;
    const r = await render(body(), ctx.tokens, { shotPath, title: pageKey });

    // Per-section: render each one alone so the reviewer judges it the way it was
    // judged before, then repair only the ones that fail.
    const perSection = [];
    for (let i = 0; i < sections.length; i++) {
      const spec = specs[i] || specs[specs.length - 1];
      const one = await render(sections[i], ctx.tokens, {});
      const defects = [
        ...mechanicalDefects(one, spec, ctx.client, sections[i], alloc[i]),
        ...(await reviewSection(one.shot, spec, ctx.call)).defects,
      ];
      perSection.push(defects.filter((d) => d.severity === "high"));
    }

    // Measured first, looked at second. Both of these were already being
    // reported by the vision reviewer every single run, at "low", which does not
    // gate the build — so they shipped every single run. As measurements they
    // carry a number the repair can act on, and they count as high.
    const measured = [
      // Sections only, NOT body(): the chrome is injected verbatim and the
      // repair loop cannot edit it. Counting a footer that already prints the
      // phone twice would leave the page an allowance of zero and send the loop
      // into the same unsatisfiable argument that burned four rounds on the
      // contactSplit email. Chrome's own duplication is a chrome bug.
      ...repeatedCopy(sections.join("\n"), ctx.client),
      ...spacingRhythm(r.sectionPadding, specs),
      ...hiddenCopy(r.hiddenText),
    ];
    const page = await reviewPage(r.shot, pageKey, ctx.call);
    pageDefects = [...measured, ...page.defects];
    const pageHigh = pageDefects.filter((d) => d.severity === "high");

    const broken = perSection.filter((d) => d.length).length;
    log(`${pageKey}: round ${round} — ${r.height}px, ${broken}/${sections.length} section(s) with defects, ${pageHigh.length} page-level`);

    if (!broken && !pageHigh.length) {
      return { page: pageKey, sections, body: body(), clean: true, rounds: round, pageDefects, height: r.height, imageCount: r.imageCount, shotPath };
    }
    if (round === rounds) {
      return { page: pageKey, sections, body: body(), clean: false, rounds: round, pageDefects, height: r.height, imageCount: r.imageCount, shotPath };
    }

    // Page-level findings name a section; hand each one to that section rather
    // than to all of them, so a repetition complaint is fixed in one place.
    for (const d of pageHigh) {
      const idx = specs.findIndex((s) => d.where && d.where.toLowerCase().includes(s.type.toLowerCase()));
      const target = idx >= 0 ? idx : sections.length - 1;
      if (perSection[target]) perSection[target].push({ ...d, where: "this section, seen in the context of the whole page" });
    }

    for (let i = 0; i < sections.length; i++) {
      if (!perSection[i] || !perSection[i].length) continue;
      const fixed = await repairSection(specs[i] || specs[0], sections[i], perSection[i], ctx);
      if (fixed) sections[i] = fixed;
      else log(`${pageKey}: section ${i + 1} repair returned nothing — keeping the previous version`);
    }
  }
}

module.exports = { composePage, composePrompt, splitSections, planBlock, repeatedCopy, limitRepeatedPhone, spacingRhythm, hiddenCopy };
