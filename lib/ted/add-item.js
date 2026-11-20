"use strict";
/**
 * "Add Kate Brown, CRNP to the team, with this bio", "add these four testimonials",
 * "add one more package card": one more of something the page already has, with
 * the words the sender gave.
 *
 * Until now that was a person's job ("new team cards with photos and bios") — the
 * request survey of 30 Oct counted ~60 such asks in 327 sub-tasks. It is not design
 * work: the page already has the card. So the card is copied in code, with fresh
 * ids, right after the one it follows, and the sender's words go into the copy's
 * fields. A model only decides which card to copy, where, and which words go in
 * which field; it never rewrites the page.
 *
 * Every word field of the copy must get new words or be named as kept (a "Book
 * Now" button). One left alone would show the copied card's words — someone
 * else's name or bio — so the item is refused instead, with the reason.
 *
 * A list row (an FAQ question, an icon-list line) is a new row of that list.
 *
 * The copy keeps the copied card's picture. A photo the sender attached is put on
 * it by the normal picture step afterwards (the item stays for the planner, told
 * which element is the new card); without one, the reply flags it.
 *
 * applyTedItems(root, items, call, opts) -> { swaps, handled, declared }
 *   declared: [{ rel, added: [ids] }] for the commit gate.
 */
const fs = require("fs");
const path = require("path");
const GJ = require("../../gitops-json");
const LAYOUT = require("../../gitops-layout");

const MAX_ADDS = 8;

const strip = (s) => String(s == null ? "" : s).replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ")
  .replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

function walk(els, fn, parent = null) {
  for (const el of els || []) {
    if (!el || typeof el !== "object") continue;
    fn(el, parent);
    walk(el.elements, fn, el);
  }
}
function findById(els, id) {
  let hit = null;
  walk(els, (el) => { if (!hit && String(el.id) === String(id)) hit = el; });
  return hit;
}
function idsIn(el) {
  const out = [];
  walk([el], (e) => { if (e.id) out.push(String(e.id)); });
  return out;
}
// The same tree twice, original and copy: their ids in step give old → new.
function zipIds(a, b, map = new Map()) {
  if (!a || !b) return map;
  map.set(String(a.id), String(b.id));
  const ka = a.elements || [], kb = b.elements || [];
  for (let i = 0; i < Math.min(ka.length, kb.length); i++) zipIds(ka[i], kb[i], map);
  return map;
}
// The page's own document an item adds to: its first page, not a shared block.
function docRelOf(item) {
  const real = (item.files || []).map((p) => GJ.realPath(p)).find((p) => /elementor\.json$/.test(p) && !/^resources\/templates\//.test(p));
  return real || null;
}

function prompt(item, layoutView, docView) {
  return [
    `A website page needs ONE MORE of something it already has: a team member, a testimonial, a card, a package, a FAQ question or a list line.`,
    `Copy an existing one and give the copy the sender's words. You choose which existing one to copy, where the copy goes, and which words go into which field of the copy.`,
    ``,
    `THE REQUEST: ${item.title}`,
    `The sender wrote: ${item.quote || ""}`,
    `What to do: ${item.instruction || ""}`,
    item.newItem && item.newItem.content ? `The sender's words for the new one, VERBATIM — use them exactly, never reword, never invent:\n-----\n${item.newItem.content}\n-----` : "",
    ``,
    `THE PAGE'S STRUCTURE (ids in brackets):`,
    layoutView,
    ``,
    `THE PAGE'S WORDS (<!--G99 <id> <key>-->words<!--/G99 <id>--> — the id is the element, the key its field):`,
    docView,
    ``,
    `Answer with ONLY a JSON object, one of these two forms:`,
    `1. A separate card or block (a team member, a testimonial card, a package card): {"copy":"<id of the card to copy — the element holding ALL of one card, e.g. its container>","after":"<id of the card the copy goes right after>","words":[{"id":"<id of a word element INSIDE the card you copy>","key":"<its key>","text":"<the new words>"}],"keep":[{"id":"…","key":"…"}]}`,
    `   - If you cannot see the id of the whole card (a carousel's slides often show none), leave "copy" out: the ids of the card's word fields are enough, the tool finds the card that holds them. "after" can likewise be any id inside the card the copy goes after.`,
    `   - Every word field inside the copied card must appear exactly once, in "words" (new words) or "keep" (stays the same on purpose, like a "Book Now" button or a "Read more" link). A name, title, bio, quote or price is never kept.`,
    `   - A field the sender gave no words for (a bio, when only a name and title were given) goes in "words" with "text":"" - empty, never the copied card's words and never words you write.`,
    `   - Put the new card where the sender says; otherwise right after the last card of the same kind.`,
    `2. A new row of a list (an FAQ question, an icon-list line): {"row":{"id":"<the list widget's id>","list":"<the list key from its markers, e.g. items or tabs or icon_list>","fields":{"<field key, e.g. item_title>":"<new words>","<e.g. content>":"<new words>"}}}`,
    `3. One more picture in an image carousel or gallery whose slides are only pictures (a row of brand logos, a photo gallery): {"picture":{"id":"<the carousel or gallery widget's id>","alt":"<a few words for the picture, e.g. the brand's name>"}}. Words are not needed for these: the attached picture goes on the new slide.`,
    `If the page has nothing of that kind to copy, or the sender's words are missing, answer {"none":"<one plain sentence why>"}. A missing card id is never a reason for "none", and a carousel of pictures with no words is never a reason for "none" - use form 3.`,
  ].filter(Boolean).join("\n");
}

function parseJson(raw) {
  const s = String(raw || "").replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("the answer was not JSON");
  return JSON.parse(s.slice(a, b + 1));
}

/**
 * Applies one answer to the page document. Pure: no model, no disk.
 * Returns { added: [new ids], root: new card id | null, text: first new words, rows: n }
 */
// A list whose rows are pictures only: an image carousel's or gallery's slides.
const IMAGE_LISTS = ["carousel", "gallery", "wp_gallery"];
const isPictureRow = (r) => !!r && typeof r === "object" && ("url" in r || "id" in r) && !Object.values(r).some((v) => v && typeof v === "object");
function pictureList(el, list) {
  const s = (el && el.settings) || {};
  const key = [list, ...IMAGE_LISTS].find((k) => k && Array.isArray(s[k]) && s[k].length && s[k].every(isPictureRow));
  return key || null;
}
// One more slide in a picture carousel: a copy of the last slide, which the
// attached picture then replaces (the picture step, by its ref "<id>.<n>").
// Stay Ageless, 2026-11: six logos for the brand carousel were refused - the
// add step knew only rows of words ("carousel.13.alt could not be written").
function addPictureRow(doc, id, list, alt) {
  const el = findById(doc.elements, id);
  const key = pictureList(el, list);
  if (!key) throw new Error(`there is no carousel or gallery of pictures on ${id} to add a picture to`);
  const rows = el.settings[key];
  const copy = { ...rows[rows.length - 1] };
  if (alt) copy.alt = String(alt).slice(0, 120);
  rows.push(copy);
  return { added: [], root: String(id), text: strip(alt || ""), rows: 1, picture: true, pictureRef: `${id}.${rows.length}` };
}

function applyAnswer(doc, ans) {
  if (ans.none) throw new Error(String(ans.none).slice(0, 200));
  if (ans.picture) return addPictureRow(doc, ans.picture.id, ans.picture.list, ans.picture.alt);
  if (ans.row) {
    const { id, list, fields } = ans.row;
    const el = findById(doc.elements, id);
    // A "row" of a picture carousel is a picture, not words.
    if (el && pictureList(el, list) === list) return addPictureRow(doc, id, list, (fields || {}).alt || Object.values(fields || {})[0]);
    if (!el || !el.settings || !Array.isArray(el.settings[list]) || !el.settings[list].length) throw new Error(`there is no list "${list}" on ${id} to add a row to`);
    const n = el.settings[list].length;
    const view = Object.entries(fields || {}).map(([k, v]) => `<!--G99 ${id} ${list}.${n}.${k}-->${v}<!--/G99 ${id}-->`).join("\n");
    if (!view) throw new Error("no words were given for the new row");
    const r = GJ.applyDoc(doc, view);
    if (!r.updated) throw new Error(`the new row could not be written (${(r.unknown || []).slice(0, 3).join(", ") || "no field matched"})`);
    if (el.settings[list].length !== n + 1) throw new Error("the list did not grow by one row");
    return { added: [], root: String(id), text: strip(Object.values(fields)[0]), rows: 1 };
  }
  // No card id is fine: the words' ids are enough, the card is found from them.
  // The outline of a carousel does not show each slide's id, and the model gave
  // up for want of one (TED 94698, Beauty Co retest, 3 Nov).
  const firstWord = (ans.words || [])[0];
  let orig = findById(doc.elements, ans.copy || (firstWord && firstWord.id));
  if (!orig) throw new Error(ans.copy ? `there is no element ${ans.copy} on the page to copy` : "no card or word field was named to copy");
  // The card is the element the words sit in. A model can name a level off: a
  // part of the card, or the card next to it (Beauty Co retest, TED 93959: the
  // team is a carousel, each person a slide, the name three levels down). When
  // the words are not all inside the named element, the card is the one that
  // holds them all and is one of a row of cards (its parent has two or more).
  const wordIds = [...new Set((ans.words || []).map((w) => String(w.id)))];
  const holds = (el) => { const s = new Set(idsIn(el)); return wordIds.every((id) => s.has(id)); };
  const parent = new Map();
  walk(doc.elements, (el, p) => { if (el.id) parent.set(String(el.id), p); });
  // One of a row of look-alikes: a sibling with the same make-up (the other team
  // members), not just any sibling (the photo next to the text column).
  const shape = (el) => { const out = []; walk([el], (e) => out.push(e.widgetType || e.elType)); return out.join(","); };
  const isCard = (el) => { const p = parent.get(String(el.id)); return !!p && (p.elements || []).some((s) => s !== el && shape(s) === shape(el)); };
  if (wordIds.length && (!holds(orig) || !isCard(orig))) {
    let card = null;
    for (let el = holds(orig) ? orig : findById(doc.elements, wordIds[0]); el; el = parent.get(String(el.id))) {
      if (holds(el) && isCard(el)) { card = el; break; }
    }
    if (card) orig = card;
  }
  // "After" is a card in the same row: an id inside a card means that card.
  let after = ans.after ? findById(doc.elements, ans.after) : orig;
  if (!after) throw new Error(`there is no element ${ans.after} on the page to put the copy after`);
  const row = parent.get(String(orig.id));
  for (let el = after; el && parent.get(String(el.id)) !== row; el = parent.get(String(el.id))) after = parent.get(String(el.id)) || after;
  if (parent.get(String(after.id)) !== row) after = orig;
  // Every word field of the card: new words or kept on purpose, nothing left over.
  const inCard = new Set(idsIn(orig));
  const fields = GJ.collectDoc({ elements: [orig] }).filter((e) => inCard.has(String(e.id)));
  const given = new Map((ans.words || []).map((w) => [`${w.id}\u0000${w.key}`, w]));
  const kept = new Set((ans.keep || []).map((w) => `${w.id}\u0000${w.key}`));
  for (const w of ans.words || []) {
    if (!fields.some((f) => String(f.id) === String(w.id) && f.key === w.key)) throw new Error(`"${w.id} ${w.key}" is not a word field of the card being copied`);
  }
  const left = fields.filter((f) => !given.has(`${f.id}\u0000${f.key}`) && !kept.has(`${f.id}\u0000${f.key}`));
  if (left.length) throw new Error(`the copy would still say "${strip(left[0].value).slice(0, 60)}" from the card it was copied from — no new words were given for it`);
  if (!given.size) throw new Error("no new words were given for the copy");
  const before = new Set(idsIn({ elements: doc.elements }));
  LAYOUT.applyLayout(doc, `DUPLICATE ${orig.id} AFTER ${after.id}`, null, "page");
  const added = idsIn({ elements: doc.elements }).filter((x) => !before.has(x));
  const rootId = added.find((x) => { const e = findById(doc.elements, x); return e && idsIn(e).length === inCard.size; }) || added[0];
  const copy = findById(doc.elements, rootId);
  const map = zipIds(orig, copy);
  const view = [...given.values()].map((w) => `<!--G99 ${map.get(String(w.id))} ${w.key}-->${w.text}<!--/G99 ${map.get(String(w.id))}-->`).join("\n");
  const r = GJ.applyDoc(doc, view);
  if (r.updated < given.size) throw new Error(`only ${r.updated} of ${given.size} new words could be written into the copy`);
  const hasPicture = JSON.stringify(copy).match(/"(image|background_image)":\s*\{[^}]*"url":\s*"[^"]+/);
  return { added, root: rootId, text: strip([...given.values()][0].text), rows: 0, picture: !!hasPicture };
}

async function applyTedItems(root, items, call, opts = {}) {
  const swaps = [], handled = new Set(), declared = [];
  const wanted = (items || []).map((item, i) => ({ item, n: i + 1 })).filter(({ item }) => item && item.kind === "add-item" && item.action === "do");
  const log = opts.log || (() => {});
  for (const [k, { item, n }] of wanted.entries()) {
    if (k >= MAX_ADDS) { handled.add(n); item.result = { status: "not_done", note: `up to ${MAX_ADDS} new items are added per request` }; continue; }
    const rel = docRelOf(item);
    if (!rel) { handled.add(n); item.result = { status: "not_done", note: "the page to add it to was not found" }; continue; }
    try {
      const abs = path.join(root, rel);
      const doc = JSON.parse(fs.readFileSync(abs, "utf8"));
      const layoutView = GJ.readVirtual(root, `${rel}${GJ.SEP}layout`) || "";
      const docView = GJ.readVirtual(root, `${rel}${GJ.SEP}doc`) || "";
      const ans = parseJson(await call([{ text: prompt(item, layoutView, docView) }], { temperature: 0.1, maxOutputTokens: 4000, timeoutMs: 180000, json: true }));
      log(`answer for item ${n}: ${JSON.stringify(ans).slice(0, 400)}`);
      const got = applyAnswer(doc, ans);
      // A new picture slide shows the last slide's picture until the attached one
      // replaces it: without an attached picture nothing is added.
      if (got.pictureRef && !(item.publish || []).length) throw new Error("no picture was attached for the new slide - attach the logo or photo and run it again");
      GJ.writeJson(abs, doc);
      log(`added to ${rel}: ${got.rows ? "1 list row" : `${got.added.length} element(s), card ${got.root}`}`);
      item.ids = { changed: got.rows ? [got.root] : [], removed: [], added: got.added };
      item.addedItem = { rel, root: got.root, rows: got.rows };
      if (!item.literal && got.text) item.literal = got.text.slice(0, 80);
      if (got.added.length) declared.push({ rel, added: got.added });
      swaps.push({ n, what: item.title, replaces: "", literal: got.text, files: [{ rel: `${rel}${GJ.SEP}doc`, count: 1 }] });
      // A photo the sender attached goes on the new card through the picture step.
      if (got.pictureRef) {
        item.instruction = `${item.instruction || ""}\n\nThe new slide is already on the page: picture ${got.pictureRef} (the last slide of ${got.root}). Put the attached picture on picture ${got.pictureRef} only; change nothing else.`;
        item.kind = "image-swap";
      } else if ((item.publish || []).length && got.picture) {
        item.instruction = `${item.instruction || ""}\n\nThe new card is already on the page: element ${got.root} (a copy of ${ans.copy}). Put the attached photo on the picture INSIDE element ${got.root} only; change nothing else.`;
        item.kind = "image-swap";
      } else {
        handled.add(n);
        const note = "The new card shows the picture of the card it was copied from - no photo was attached for it.";
        if (got.picture) item.flag = item.flag ? `${item.flag} ${note}` : note;
      }
    } catch (e) {
      handled.add(n);
      item.result = { status: "not_done", note: `could not add it: ${String(e.message).slice(0, 200)}` };
    }
  }
  return { swaps, handled, declared };
}

module.exports = { applyTedItems, applyAnswer, zipIds, docRelOf, prompt, MAX_ADDS };
