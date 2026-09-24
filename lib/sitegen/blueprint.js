"use strict";
/**
 * What sections a page has, and in what order.
 *
 * This is hand-authored code, not model output, and that is the point.
 *
 * In designgen a model wrote the page structure into a "design brief" while
 * looking at the reference site, so it wrote down the reference's structure. The
 * NUVO brief specified a 3x3 photo mosaic for Contact because ruma.com has one.
 * Contact then regenerated that mosaic on every run — I forbade it in the page's
 * content list and it came back anyway, because the brief outranked the list.
 *
 * You cannot prompt your way out of that. The fix is that the structure never
 * passes through a model at all. A page is an ordered list of section types drawn
 * from a fixed vocabulary, and the model's only job is to fill one section at a
 * time with the client's content, in the reference's visual language.
 *
 * Contact has no gallery in its list. There is no prompt that can give it one.
 */

/**
 * The vocabulary. Each entry is a contract for one section:
 *   intent   — what the section is FOR, in one line. Goes into the prompt.
 *   shape    — the layout, named. Stops four sections becoming four stacked bands.
 *   images   — how many images this section may use. 0 means none, and none means none.
 *   must     — things that have to be present. Checked by the reviewer.
 *   never    — things that must not appear. Checked by the reviewer.
 */
const SECTIONS = {
  hero: {
    intent: "The first thing a visitor sees: what this clinic is and where, with one clear action.",
    shape: "full-bleed photograph with an overlaid headline block, or a split with the image on one side",
    images: 1,
    // A hero is one screen. Without this the section inherits the photograph's
    // natural aspect — a 1000x1600 image at 1440px wide makes a 2300px "hero" —
    // and the generator then tries to fill the dead space with more content
    // instead of constraining the height. Measured: four repair rounds, same
    // defect every round, because nothing in the spec said how tall a hero is.
    maxVh: 100,
    minVh: 72,
    must: ["one h1", "one primary call to action", "the city or locality"],
    never: ["a form", "more than two buttons", "body copy longer than two sentences"],
  },

  pageHeader: {
    intent: "A short banded title for an inner page. Orients the visitor, nothing more.",
    shape: "a shallow band, text only or text over a single image, well under a third of the viewport",
    images: 1,
    maxVh: 45,
    must: ["one h1", "one sentence of context at most"],
    never: ["a call to action", "a form", "a grid", "multiple images"],
  },

  intro: {
    intent: "Who this practice is and why someone would choose it, in the practice's own voice.",
    shape: "a split of text against one supporting photograph",
    images: 1,
    must: ["one h2", "two to three short paragraphs"],
    never: ["a grid of cards", "statistics invented from nothing", "named staff"],
  },

  serviceGrid: {
    intent: "The treatments offered, scannable at a glance.",
    shape: "an even grid of cards, every card the same height and the same aspect ratio",
    images: 4,
    must: ["one h2", "at least four cards", "every card has the same structure"],
    never: ["prices unless the client supplied them", "a ragged final row", "cards of differing heights"],
  },

  process: {
    intent: "What actually happens when you book — consultation through aftercare.",
    shape: "a numbered sequence, because this genuinely is a sequence",
    images: 0,
    must: ["one h2", "three or four steps in order"],
    never: ["images", "a card grid", "steps that are not really sequential"],
  },

  story: {
    intent: "How the practice came to be and what it stands for.",
    shape: "generous text against one photograph, reading like prose rather than marketing bullets",
    images: 1,
    must: ["one h2", "continuous paragraphs"],
    never: ["a card grid", "invented founding dates", "fabricated credentials"],
  },

  values: {
    intent: "The handful of commitments that distinguish this practice.",
    shape: "three or four short text blocks in one even row",
    images: 0,
    must: ["one h2", "three or four items of roughly equal length"],
    never: ["images", "numbered markers — these are not a sequence"],
  },

  contactSplit: {
    intent: "Reach the practice: the details on one side, a working enquiry form on the other.",
    shape: "a two-column split, details left and form right",
    images: 0,
    must: [
      { text: "the practice's phone number", needs: "phone" },
      { text: "the practice's email address", needs: "email" },
      { text: "the practice's street address", needs: "address" },
      "a form with name, email, phone, message and a submit button",
      "the message field is a textarea, not a single-line input",
      "every input has a visible label",
    ],
    never: ["a photo gallery", "staff portraits", "testimonials", "a second call-to-action band"],
  },

  visit: {
    intent: "Where to physically go, and the hours.",
    shape: "address and opening hours beside a map or a single exterior photograph, filling the band evenly",
    images: 1,
    // Without a street address this section has nothing to say, and asking for it
    // anyway is what made it invent three different Lehi addresses in four rounds
    // and embed a Google Maps frame that rendered as an empty white panel.
    needs: "address",
    must: [
      { text: "the full street address", needs: "address" },
      { text: "the opening hours", needs: "hours" },
    ],
    never: ["a small card marooned in a wide empty band", "a second enquiry form", "an embedded map frame"],
  },

  // A quiet typographic beat between two dense bands. Carries no new facts — it
  // restates the practice's own positioning at display size — so it adds page
  // rhythm at zero fabrication risk and zero cost in photographs, which is the
  // scarce resource: the face filter leaves a med spa with single digits of
  // usable imagery, so a section that needs none is worth more than one that
  // competes for them.
  statement: {
    intent: "One line of the practice's own positioning, given room to breathe.",
    shape: "a short centred pull-quote at display size, generous space above and below, no photograph",
    images: 0,
    maxVh: 55,
    must: ["one short statement, two lines at most", "set in the display face"],
    never: ["images", "a button", "a heading plus body copy — this is one statement only",
      "a claim that is not already in the client's own description"],
  },

  // Depth the serviceGrid cannot give: the grid says what is offered, this says
  // what two or three of them actually involve. Draws only on services the
  // intake names.
  serviceDetail: {
    intent: "Two or three named treatments explained properly, one at a time.",
    shape: "alternating rows, image on one side and text on the other, sides swapping each row",
    images: 2,
    must: ["one h2", "two or three rows", "every treatment named is one the client listed"],
    never: ["a treatment the client did not list", "prices unless the client supplied them",
      "medical outcome claims", "rows that all put the image on the same side"],
  },

  // Real photographs only, no claims attached — the safest way to add visual
  // weight. Deliberately NOT in the contact plan: a regenerating gallery there
  // was the original failure this file exists to prevent.
  gallery: {
    intent: "A look at the space and the work, in photographs.",
    shape: "an even row or grid of photographs, consistent aspect ratio, no text over them",
    images: 3,
    maxVh: 70,
    must: ["one h2 or a short label", "every tile the same aspect ratio"],
    never: ["captions making claims about results", "before-and-after pairs", "a ragged final row"],
  },

  // Needs-gated, and inert until an intake carries these. Both are bands the
  // references have and sitegen could not express — but a testimonial nobody
  // gave you and a price nobody quoted are the two most damaging things this
  // generator could invent, so they appear only when the facts are supplied.
  testimonial: {
    intent: "What patients actually said, in their own words.",
    shape: "one or two quotations, attributed, with plenty of surrounding space",
    images: 0,
    needs: "testimonials",
    must: [{ text: "quotations reproduced exactly as the client supplied them", needs: "testimonials" }],
    never: ["a quotation the client did not supply", "an invented name", "a star rating the client did not supply"],
  },

  pricing: {
    intent: "What the published packages cost.",
    shape: "an even row of tiers, identical structure in each",
    images: 0,
    needs: "pricing",
    must: [{ text: "only the tiers and figures the client supplied", needs: "pricing" }],
    never: ["a figure the client did not supply", "an invented discount", "tiers of differing structure"],
  },

  ctaBand: {
    intent: "One closing invitation to get in touch.",
    shape: "a single coloured band, centred, short",
    images: 0,
    // The page-level reviewer caught this on the run that passed: the band ran
    // ~500px for three short lines, so the rhythm lurched at that boundary while
    // every other section held the same vertical scale.
    maxVh: 40,
    must: ["one heading", "exactly one button"],
    never: ["images", "a form", "copy repeated verbatim from another section"],
  },
};

/**
 * Page plans. Order matters and is fixed.
 *
 * Contact is deliberately the shortest list in the file. It is the page that
 * failed every run — it kept growing a gallery, a team grid and a second CTA
 * because the brief let it. Four sections is all a contact page is.
 */
const PAGES = {
  // statement and serviceDetail were added after a same-reference comparison
  // against a hand-built clone: the clone ran twelve bands, this ran five, and
  // five bands is what "correct but thin" looks like. statement costs no
  // photographs, which is why it can appear on three pages — the curated pool
  // is single digits on a med spa reference, and it is the pool, not the
  // vocabulary, that caps how rich a page can get.
  //
  // gallery exists in the vocabulary but is in no plan yet, deliberately: at
  // three photographs a band it would outrun the pool and force the duplicates
  // site.js is there to prevent. Put it in a plan when the pool can feed it.
  index: ["hero", "intro", "serviceGrid", "statement", "serviceDetail", "process", "ctaBand"],
  services: ["pageHeader", "serviceGrid", "serviceDetail", "statement", "process", "ctaBand"],
  about: ["pageHeader", "story", "values", "statement", "ctaBand"],
  // Contact ends at the form. The page-level reviewer found a ctaBand sitting
  // directly under contactSplit, asking for contact a second time with the same
  // phone number, immediately below the enquiry form. A contact page should not
  // close by inviting you to make contact.
  contact: ["pageHeader", "contactSplit", "visit"],
};

/** Human titles for the nav and the <title>, kept next to the plans they belong to. */
const PAGE_TITLES = { index: "Home", services: "Services", about: "About", contact: "Contact" };

/** Does the intake actually carry this fact? */
function has(client, field) {
  const v = client && client[field];
  return Array.isArray(v) ? v.length > 0 : Boolean(v && String(v).trim());
}

/**
 * Resolve a spec against the facts we actually hold.
 *
 * A requirement the client cannot satisfy is worse than no requirement at all.
 * Milestone B asked contactSplit for "the client's real phone, email and address"
 * when the intake supplied only a phone, and the section spent four rounds in a
 * loop: invent an email, get rejected for inventing it, remove it, get rejected
 * for omitting it, invent a different one. The reviewer was right both times —
 * the spec was asking for something impossible.
 *
 * So an unmet requirement is not just dropped. It is turned into an explicit
 * prohibition, because otherwise the generator fills the gap on its own.
 */
function resolveRequirements(spec, client) {
  const must = [];
  const never = spec.never.slice();
  for (const m of spec.must) {
    if (typeof m === "string") { must.push(m); continue; }
    if (!m.needs || has(client, m.needs)) { must.push(m.text); continue; }
    never.push(`${m.text} — the client did not supply one, so leave it out entirely rather than inventing it`);
  }
  return { must, never };
}

/**
 * Build the ordered section specs for one page, against one client's facts.
 * Sections whose subject the client cannot supply are dropped, not faked.
 */
function planPage(pageKey, client) {
  const order = PAGES[pageKey];
  if (!order) throw new Error(`sitegen: no plan for page '${pageKey}'`);
  const kept = order.filter((type) => {
    const s = SECTIONS[type];
    if (!s) throw new Error(`sitegen: page '${pageKey}' asks for unknown section '${type}'`);
    return !s.needs || has(client, s.needs);
  });
  return kept.map((type, i) => {
    const s = SECTIONS[type];
    const { must, never } = resolveRequirements(s, client);
    return {
      id: `${pageKey}-${i + 1}-${type}`,
      page: pageKey,
      index: i,
      type,
      intent: s.intent,
      shape: s.shape,
      images: s.images,
      maxVh: s.maxVh || 0,
      minVh: s.minVh || 0,
      must,
      never,
    };
  });
}

/** Total image slots a page will ask for, so allocation can be done up front. */
function imageBudget(pageKey, client) {
  return planPage(pageKey, client).reduce((n, s) => n + s.images, 0);
}

module.exports = { SECTIONS, PAGES, PAGE_TITLES, planPage, imageBudget, has, resolveRequirements };
