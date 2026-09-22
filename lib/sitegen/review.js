"use strict";
/**
 * Look at the section and say what is wrong with it.
 *
 * This replaces render-gate.js, which measured thirteen geometric properties and
 * never saw anything. On 2026-09-22 it scored rumafix-1790051570's contact.html
 * as passing; one vision call on a screenshot of that same file came back in 26
 * seconds with twelve defects, including unstyled browser-default form inputs,
 * literal garbage text reading "Tri g Ti", a full-viewport empty band, and a
 * clipped rotated label left over from another section. No arrangement of
 * geometric assertions finds any of those.
 *
 * The output contract is strict on purpose: a reviewer that can return prose
 * cannot drive a loop.
 */

const { trimToJsonValue } = require("../llm/claude-parts.js");

const MAX_DEFECTS = 12;

/** The reviewer is told to be a reviewer, not a collaborator. Praise is useless here. */
function prompt(spec) {
  return [
    "You are reviewing a single section of a web page, rendered at 1440px wide.",
    "The screenshot is the whole section. Judge ONLY what you can see.",
    "",
    "This section is supposed to be:",
    `  purpose: ${spec.intent}`,
    `  layout:  ${spec.shape}`,
    spec.must.length ? "  it must have: " + spec.must.join("; ") : "",
    spec.never.length ? "  it must NOT have: " + spec.never.join("; ") : "",
    "",
    "Report every visible defect. A defect is anything that would embarrass us in",
    "front of a paying client: broken or overlapping layout, unstyled controls,",
    "text that is clipped or unreadable, placeholder or garbage text, an image at",
    "the wrong size or aspect, a large dead area, elements marooned in empty space,",
    "inconsistent spacing between sibling items, low contrast, or anything the",
    "section was told not to have.",
    "",
    "Do not report things you merely suspect about the code. Do not suggest",
    "improvements or restyling — only defects. If it is genuinely fine, say so by",
    "returning an empty defect list; do not invent a defect to seem thorough.",
    "",
    "Reply with JSON and nothing else, in exactly this shape:",
    '{"defects":[{"where":"<where on the section>","what":"<the defect, one sentence>","severity":"high|low"}]}',
    "",
    'Use severity "high" for anything broken, unreadable, or forbidden above.',
    'Use "low" for cosmetic imperfection that a client would not reject the page over.',
  ].filter(Boolean).join("\n");
}

function parse(raw) {
  const text = trimToJsonValue(String(raw || ""));
  let obj;
  try {
    obj = JSON.parse(text);
  } catch (e) {
    // A reviewer whose answer cannot be read must not be silently treated as a
    // pass. designgen turned unreadable model output into score zero and score
    // zero into "carry on", which is how broken pages shipped.
    throw new Error("review: model did not return parseable JSON: " + String(raw).slice(0, 180));
  }
  const list = Array.isArray(obj && obj.defects) ? obj.defects : null;
  if (!list) throw new Error("review: JSON had no 'defects' array");
  const defects = list
    .filter((d) => d && (d.what || d.where))
    .slice(0, MAX_DEFECTS)
    .map((d) => ({
      where: String(d.where || "unspecified").slice(0, 120),
      what: String(d.what || "").slice(0, 300),
      severity: d.severity === "low" ? "low" : "high",
    }));
  return { clean: defects.filter((d) => d.severity === "high").length === 0, defects };
}

/**
 * @param {Buffer} shot  jpeg from render()
 * @param {object} spec  a section spec from blueprint.planPage()
 * @param {function} call  the provider, (parts, opts) => Promise<string>
 * @returns {{clean: boolean, defects: Array}}
 */
async function reviewSection(shot, spec, call, opts = {}) {
  const parts = [
    { inlineData: { mimeType: "image/jpeg", data: shot.toString("base64") } },
    { text: prompt(spec) },
  ];
  return parse(await call(parts, { timeoutMs: opts.timeoutMs || 300000 }));
}

/**
 * Whole-page review. Sections can each be clean and still not add up to a page —
 * repeated copy across two of them, a rhythm that lurches, the same photograph
 * twice. Only a full-page screenshot shows that.
 */
async function reviewPage(shot, pageKey, call, opts = {}) {
  const text = [
    `You are reviewing a complete '${pageKey}' page of a med spa website, rendered at 1440px.`,
    "The screenshot is the full page, top to bottom.",
    "",
    "The individual sections have already been reviewed on their own and passed.",
    "Look ONLY for problems that exist between sections, not within them:",
    "  - the same sentence, heading or call to action appearing twice",
    "  - the same photograph used more than once",
    "  - vertical spacing that lurches between sections instead of holding a rhythm",
    "  - two adjacent sections that look like the same band repeated",
    "  - a section that is obviously out of place in the page's order",
    "  - the header or footer rendering differently from a normal site's",
    "",
    "Reply with JSON and nothing else:",
    '{"defects":[{"where":"<which section or boundary>","what":"<the defect>","severity":"high|low"}]}',
    "Return an empty list if the page holds together.",
  ].join("\n");

  const parts = [
    { inlineData: { mimeType: "image/jpeg", data: shot.toString("base64") } },
    { text },
  ];
  return parse(await call(parts, { timeoutMs: opts.timeoutMs || 300000 }));
}

/**
 * The second axis: not "what is broken" but "is this good enough".
 *
 * A loop that only removes defects converges on the safest thing with no defects,
 * which is plain. Milestone B's contact page passed every check and read as
 * basic, and that was not an accident — nothing in the loop had ever been asked
 * whether the work was any good.
 *
 * Bounded to concrete, local changes on purpose. "Make it more premium" is not an
 * instruction a generator can act on without rebuilding the section and rolling
 * the dice on everything that already passed.
 */
async function reviewQuality(shot, spec, tokens, call, opts = {}) {
  const refs = (tokens.shots || []).map((b64) => ({ inlineData: { mimeType: "image/jpeg", data: b64 } }));
  const text = [
    refs.length
      ? "The FIRST image(s) are a reference site whose visual standard we are matching. The LAST image is a section we have built."
      : "The image is a section we have built.",
    "",
    `That section's job: ${spec.intent}`,
    `Its intended layout: ${spec.shape}`,
    "",
    "It already has no functional defects. The question now is whether it is any GOOD.",
    refs.length
      ? "Judged against the reference: is the photography given enough room, is there enough"
        + " contrast between display and body type, does it use its band confidently or does"
        + " it sit timidly in the middle, is there real composition or just a centred stack?"
      : "Is the photography given enough room, is there real contrast between display and body"
        + " type, is there composition or just a centred stack?",
    "",
    "Name at most three changes that would raise it. Each must be CONCRETE and local —",
    "something that can be changed without rebuilding the section: a size, a weight, a",
    "crop, an alignment, a proportion, a band colour, an amount of space.",
    "",
    "Do NOT ask for new content, new facts, new images, or a different structure. Do not",
    "ask for anything the section was told not to have. If it is already strong, return",
    "an empty list — an unnecessary change costs more than it gains.",
    "",
    "Reply with JSON and nothing else:",
    '{"upgrades":[{"what":"<the change, one sentence>","why":"<what it buys, few words>"}]}',
  ].join("\n");

  const raw = await call([...refs, { inlineData: { mimeType: "image/jpeg", data: shot.toString("base64") } }, { text }],
    { timeoutMs: opts.timeoutMs || 300000 });
  let list;
  try {
    list = JSON.parse(trimToJsonValue(String(raw))).upgrades;
  } catch (e) {
    // Elevation is optional polish. A verdict we cannot read means no polish this
    // round — it must never block a section that is already defect-free.
    return [];
  }
  return (Array.isArray(list) ? list : []).slice(0, 3)
    .filter((u) => u && u.what)
    .map((u) => ({ what: String(u.what).slice(0, 240), why: String(u.why || "").slice(0, 120) }));
}

module.exports = { reviewSection, reviewPage, reviewQuality, parse, prompt };
