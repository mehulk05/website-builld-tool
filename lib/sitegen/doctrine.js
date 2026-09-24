"use strict";
/**
 * The craft direction. What a good page does, as opposed to what a broken one
 * does.
 *
 * Everything else in sitegen is a negative constraint — the render gate catches
 * broken, untraceableClaims catches invented, images.js catches faces, maxVh
 * catches too-tall, the `never` lists forbid. An optimiser made only of
 * prohibitions converges on the safest output that breaks no rule, and the
 * safest output is plain. That is exactly what sitegen-1790067141230 produced:
 * four pages with nothing wrong with them and nothing much to look at.
 *
 * This is the only file in the engine that asks for something rather than
 * forbidding it.
 */

/**
 * Composition. Goes into whole-page generation, where it can actually be acted
 * on — a section written alone cannot decide that IT is the page's one loud
 * moment, because it does not know what the others are doing.
 */
const COMPOSITION = [
  "COMPOSITION — this is what separates a designed page from a correct one.",
  "",
  "Spend your boldness in ONE place. Pick the single moment on this page that a",
  "visitor will remember — usually the hero, sometimes one full-bleed band — and",
  "commit to it. Everything around it stays quiet and disciplined. A page where",
  "every band shouts reads as a page where nothing was decided.",
  "",
  "Vary the shape of consecutive bands. Two dark bands in a row read as one band.",
  "So do two centred text blocks, or two identical card grids. Alternate: full-bleed",
  "against contained, image-led against text-led, light ground against dark.",
  "",
  "Let photography run large. A photograph at a third of the band's width is a",
  "thumbnail; the same photograph full-bleed, or filling half the viewport, is the",
  "reason someone believes the clinic is expensive. If a band has a photograph, the",
  "photograph should be the first thing you see in it.",
  "",
  "Typography carries the page. Set a real scale — a display heading should be",
  "several times the body size, not one step up. Use the display face with intent",
  "and the body face for everything else. Keep running text near 65 characters.",
  "",
  "Say each thing once. A call to action repeated in four consecutive bands is not",
  "four opportunities, it is one message that has stopped meaning anything. Decide",
  "where the page asks, and let the other bands do their own job.",
].join("\n");

/**
 * Defaults to avoid. These are the tells of generated design; they are not
 * wrong, but they arrive by inertia rather than by choice, and they arrive
 * whatever the subject.
 */
const AVOID = [
  "AVOID, unless this page genuinely calls for it:",
  "  - an ALL-CAPS tracked-out eyebrow label above every single heading",
  "  - numbered markers (01 / 02 / 03) on content that is not actually a sequence",
  "  - every section centred, so the page is one long centred column",
  "  - identical rounded cards with the same soft grey shadow used for every kind of content",
  "  - accenting one word of a headline in the brand colour as the only typographic idea",
  "  - meta strings joined with middle dots, and '→' appended to link text",
  "  - a gradient wash used as decoration rather than to carry meaning",
].join("\n");

/** The floor. Not aspiration — the things that must simply be true. */
const FLOOR = [
  "QUALITY FLOOR:",
  "  - works at 1440px and does not break at 390px",
  "  - keyboard focus is visible; images carry meaningful alt text",
  "  - text meets 4.5:1 contrast against whatever sits behind it, including over photographs",
  "  - no horizontal scrolling at any width",
].join("\n");

/**
 * The reference's role, stated once and unambiguously. Every earlier version of
 * this engine leaked the reference's CONTENT because the prompt said "use the
 * reference" without saying for what.
 */
function referenceRole(tokens) {
  if (!tokens.shots || !tokens.shots.length) return "";
  return [
    "THE REFERENCE:",
    "The screenshot(s) at the top of this message are a different clinic's website,",
    `at ${tokens.source.url || "the reference"}. Match its LEVEL OF CRAFT — how large it lets`,
    "photography run, how much air surrounds a headline, the scale contrast between",
    "display and body type, how confidently it commits to a full-bleed band.",
    "",
    "Take nothing else from it. Not its sections, not its wording, not its people, not",
    "its treatments, not its address, not its opening hours. Those belong to that",
    "clinic. You are borrowing the eye, not the content.",
  ].join("\n");
}

module.exports = { COMPOSITION, AVOID, FLOOR, referenceRole };
