"use strict";
/**
 * Decide which of the reference's images may actually be used.
 *
 * The scrape hands back everything the page loaded, and a lot of it is not
 * photography. Measured on ruma.com, 17 "usable" images contained a blank
 * data:-URI lazy-load placeholder, a popup graphic, two Elementor thumbnails,
 * and — second largest in the pool, so first in line for a hero-adjacent slot —
 * SHELBY-HEADSHOT.webp, a real named member of the reference clinic's staff.
 *
 * That last one is the reason this file exists. Allocation sorts by area, so
 * without a filter the build would have put an identifiable person from a
 * competitor's team onto the client's live site. No standing rule allows that,
 * and no amount of prompt wording prevents it, because the generator is only
 * ever handed URLs someone else already approved.
 *
 * Two passes: deterministic drops for things we can identify from the URL and
 * dimensions, then ONE vision call over a contact sheet for the rest, because
 * "is this a photograph of a person's face" is not answerable from a filename.
 */

const { render } = require("./render.js");
const { trimToJsonValue } = require("../llm/claude-parts.js");

// A band at 1440px wants something around 700px wide to not look soft. Below
// this an image is a thumbnail, whatever the page called it.
const MIN_W = 400;
const MIN_AREA = 400 * 400;

/** Things we can rule out without looking. */
function deterministicDrops(images) {
  const kept = [];
  const dropped = [];
  for (const im of images) {
    const src = String(im.src || "");
    const why =
      /^data:/i.test(src) ? "data: placeholder, not a photograph"
      : /\/thumbs?\//i.test(src) ? "a generated thumbnail"
      : /pop-?up|popup|logo|icon|favicon|sprite|badge/i.test(src) ? "a graphic, not photography"
      : !im.w || !im.h ? "no dimensions reported"
      : im.w < MIN_W ? `only ${im.w}px wide`
      : im.w * im.h < MIN_AREA ? `only ${im.w}x${im.h}`
      : null;
    if (why) dropped.push({ ...im, why });
    else kept.push(im);
  }
  return { kept, dropped };
}

/** A numbered grid of the candidates, so one screenshot can carry the whole pool. */
function contactSheet(images) {
  const cells = images.map((im, i) => `
    <figure style="margin:0">
      <div style="position:relative;aspect-ratio:1/1;overflow:hidden;background:#eee">
        <img src="${im.src}" alt="" style="width:100%;height:100%;object-fit:cover">
        <span style="position:absolute;top:0;left:0;background:#000;color:#fff;font:700 20px/1 system-ui;padding:6px 10px">${i + 1}</span>
      </div>
    </figure>`).join("");
  return `<section style="padding:16px"><div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px">${cells}</div></section>`;
}

function prompt(n) {
  return [
    `This is a contact sheet of ${n} images taken from a med spa's website, each numbered.`,
    "They are candidates for use on a DIFFERENT clinic's website.",
    "",
    "For each number, decide whether it can be used:",
    '  "ok"       — clinical, interior, product or treatment photography with no identifiable face',
    '  "person"   — any photograph where a person\'s face is identifiable, including staff',
    '               portraits, headshots and posed patient photographs',
    '  "graphic"  — a logo, icon, illustration, screenshot, text panel or blank placeholder',
    '  "poor"     — too soft, too dark, badly cropped, or watermarked',
    "",
    "Be strict about \"person\". A recognisable face belongs to a real human being who did",
    "not agree to appear on another clinic's website. If you are unsure whether a face is",
    "identifiable, answer \"person\".",
    "",
    "Reply with JSON and nothing else:",
    '{"images":[{"n":1,"verdict":"ok|person|graphic|poor","subject":"<three words>"}]}',
  ].join("\n");
}

/**
 * @param {Array} images  tokens.images
 * @param {object} opts   { tokens, call, log }
 * @returns {{usable: Array, rejected: Array}}
 */
async function curatePool(images, opts) {
  const log = opts.log || (() => {});
  const { kept, dropped } = deterministicDrops(images || []);
  log(`images: ${images.length} scraped, ${dropped.length} dropped on sight, ${kept.length} to look at`);
  for (const d of dropped) log(`  drop  ${d.src.slice(-52)}  — ${d.why}`);
  if (!kept.length) return { usable: [], rejected: dropped };

  const r = await render(contactSheet(kept), opts.tokens, { width: 1100, shotPath: opts.shotPath });
  const raw = await opts.call(
    [{ inlineData: { mimeType: "image/jpeg", data: r.shot.toString("base64") } }, { text: prompt(kept.length) }],
    { timeoutMs: 300000 }
  );

  let verdicts;
  try {
    verdicts = JSON.parse(trimToJsonValue(String(raw))).images;
    if (!Array.isArray(verdicts)) throw new Error("no images array");
  } catch (e) {
    // Failing open here would ship the very thing this file exists to stop.
    throw new Error("images: could not read the curation verdict — " + String(raw).slice(0, 160));
  }

  const by = new Map(verdicts.map((v) => [Number(v.n), v]));
  const usable = [];
  const rejected = dropped.slice();
  kept.forEach((im, i) => {
    const v = by.get(i + 1);
    // An image the reviewer did not rule on is not an image we may use.
    const verdict = (v && v.verdict) || "unjudged";
    if (verdict === "ok") usable.push({ ...im, subject: (v && v.subject) || "" });
    else rejected.push({ ...im, why: verdict, subject: (v && v.subject) || "" });
  });

  log(`images: ${usable.length} usable after review`);
  for (const r2 of rejected.filter((x) => !x.why.includes(" "))) {
    log(`  reject ${r2.src.slice(-52)}  — ${r2.why}${r2.subject ? ` (${r2.subject})` : ""}`);
  }
  return { usable, rejected };
}

module.exports = { curatePool, deterministicDrops, contactSheet };
