// Understand a TED change request before touching anything.
//
// The edit pipeline used to read a request once, with the lightest model, in
// about a second, and act on whatever it made of it. A real task is not one
// change: 74386 was thirty, of a dozen kinds — wording, a store link, a section
// to hide on some pages and not others, a photo to retouch, copy for the
// content team, a question for the client — with five screenshots pasted in
// between the sentences they explain. Read that way, the parts the tool cannot
// do were attempted anyway, and the parts it could do were half done.
//
// So a separate, slower step reads the whole request — the text, every
// screenshot, and the list of pages the site actually has — and returns a
// checklist. Each item says what to change, on exactly which pages, and whether
// the tool will do it, or a person must, or someone has to answer a question
// first. Nothing downstream guesses what the sender meant; it works this list.
//
// The model call is injected (`call(parts, opts)`), so this file is pure and
// testable: no network, no TED, no repository.
"use strict";

const KINDS = ["text", "link", "menu", "section", "style", "layout", "image-swap", "image-edit",
  "video", "content-writing", "question", "not-website", "other"];
const ACTIONS = ["do", "person", "question"];
const OWNERS = ["engineer", "content", "design", "client", "team"];
// Kinds the tool can never do by itself, whatever the model says. A retouched
// photo or new marketing copy needs a person; saying "done" to either would be
// the exact failure this step exists to stop.
const NEVER_DO = { "image-edit": "design", "content-writing": "content", "not-website": "engineer", video: "engineer", question: "engineer" };
const MAX_ITEMS = 60;

function buildPrompt({ title, text, imageCount, inventory, businessName, liveUrl, links }) {
  return [
    `You are the first step of a website change pipeline for Growth99, a web agency that builds WordPress (Elementor) websites for medical spas and clinics.`,
    `Your ONLY job is to understand a change request completely and turn it into a precise checklist. You do not edit anything. Another step will make the changes, working ONLY from your checklist, so anything you get wrong or leave vague will be done wrong.`,
    ``,
    `The website: "${businessName || "the client"}", beta site ${liveUrl || "(unknown)"}.`,
    ``,
    `THE REQUEST (from a TED task). Screenshots the sender pasted are marked [Screenshot N] exactly where they sat in the text, and ${imageCount} of them are attached to this message in order (Screenshot 1 is the first image, and so on). A screenshot usually shows the CURRENT site: "the section below" or "the image above" means the section in the nearest screenshot.`,
    `----- TITLE: ${title || "(none)"}`,
    text,
    `-----`,
    links && links.length ? `\nURLs in the request: ${links.join("  ")}` : "",
    ``,
    `EVERY PAGE THE SITE HAS (use these exact paths):`,
    inventory,
    ``,
    `HOW TO BUILD THE CHECKLIST`,
    `- One item per distinct change. A bullet that asks for two things is two items. Headings like "HOMEPAGE" or "NAD+ PAGE (BOTH LOCATIONS)" are not items; they tell you where the items under them apply.`,
    `- "quote": the sender's own words for this item, copied exactly.`,
    `- "title": a short plain-English label (under 12 words) a non-technical person understands.`,
    `- "pages": the exact paths from the list above that WILL BE EDITED for this item — only those. The editor opens these pages and no others. Use "header" or "footer" for the site-wide header or footer (the main menu lives in the header). Expand "both locations" to every location's version of the page, and "all service pages" to every matching page. If a page exists once per location and the sender did not say which, include every version and say so in "assumption".`,
    `  When the sender says where something should STAY ("only keep the financing section on pages A, B and C"), the pages to edit are all the OTHER pages it appears on — list those, never the ones that keep it.`,
    `- "screenshots": the numbers of the screenshots that belong to this item.`,
    `- "replaces" / "literal": only when the sender dictated exact wording: the text on the site now, and the exact new text. Copy them character for character. Leave both empty otherwise — never invent wording.`,
    `- "instruction": a complete, self-contained instruction for the developer who will edit these pages and sees nothing but this sentence. Name the element precisely (its heading, button text, position on the page), say exactly what to change, and describe what the screenshot shows when the sender relied on one ("the 'OPTIMIZE NOW. PAY LATER.' section with the 'APPLY WITH CHERRY' button").`,
    `- "assumption": anything you had to decide that the sender did not say. Empty if nothing.`,
    ``,
    `WHAT THE EDITOR CAN AND CANNOT DO — decide "action" with this in mind:`,
    `- It CAN change any visible text (headings, paragraphs, buttons, menu labels), add page CSS (colour, shadow, spacing, alignment), and point an image at another image that is ALREADY on the website.`,
    `- It CAN change links: where a button, image, card or menu item points — on one page or every page at once ("route all Book Now buttons to …") — open in the same or a new tab, remove a link, fix a broken one when the right target is known, and turn words in a paragraph into a link. Use kind "link". A link whose right target the request does not give and the site does not make obvious is a question.`,
    `- It CAN rearrange what is ALREADY on this site: move, remove, duplicate or reorder existing sections and the elements inside them (a button, a card), hide something on mobile, tablet or desktop only, and copy an existing section from another page of this same site ("use the same design as the West Des Moines page"). For those, use kind "section", and when the section comes from another page, name that page's path in "instruction".`,
    `- It CANNOT design or build anything new: a new layout or a redesign, a layout "inspired by" another website, content migrated from another website (the live site, a competitor, a mockup), new pages, shop/product changes, or new team cards with photos and bios. Those are "person" items even when they mention moving or arranging things.`,
    `- It CAN change pictures: swap one picture for another already on this site (the same page, another page, the other location's page), exchange two pictures, move which part of a picture stays in view ("heads are cut off"), and put on the site a PHOTO the sender attached when they ask for it to be used. Use kind "image-swap".`,
    `- An attached image is a PHOTO TO PUBLISH only when BOTH hold: the sender asks for it to be used ("use this photo", "update the headshot with this", "add these to the gallery", "replace it with the attached"), and it is a photograph or graphic — NOT a screenshot of a web page (browser bars, a website layout, text blocks, arrows, circles, highlights, a cursor). List its number in the item's "publish", and describe it in "photos". When in doubt it is a screenshot: publishing a screenshot of the client's own site as their team photo is far worse than asking.`,
    `- It CANNOT use a picture it has not got: one behind a link (Google Drive, Dropbox, Instagram, the old site), a stock image number, one described but not attached, or "something else". Those need a person to supply the image.`,
    `- It CANNOT edit a photo (crop out a person, recolour clothing, blur) and cannot write new marketing copy.`,
    ``,
    `"action" — who does this item:`,
    `- "do": the tool can do it from what the task already contains — dictated wording, a given link, removing or hiding an identified section, a style change to existing elements, moving or reordering existing elements, showing content fully instead of behind "show more".`,
    `- "person": it needs something the tool does not have or cannot make — a new photo that was not provided (a stock number, "something else"), editing or retouching a photo, writing or rewriting copy when no exact wording was given, anything addressed to the content team, video or speed problems, anything outside the website. Set "owner" (engineer, content, design, client or team) and "reason" in one plain sentence.`,
    `- "question": it cannot be done until someone answers something — the request is unclear, contradicts itself, or is marked as needing clarification. Put the exact question in "question" and set "owner".`,
    `A "do" item must never depend on something you had to guess. When in doubt, make it a question.`,
    ``,
    `"kind" — one of: ${KINDS.join(", ")}.`,
    ``,
    `"notes": anything the pipeline could not take in, e.g. a video link it cannot watch.`,
    ``,
    `Return ONLY JSON, no markdown:`,
    `{"summary":"one sentence","items":[{"quote":"","title":"","kind":"","action":"do|person|question","owner":"","reason":"","question":"","pages":[""],"screenshots":[1],"publish":[],"replaces":"","literal":"","instruction":"","assumption":""}],"photos":[{"n":1,"what":"what the photo shows, in a few words"}],"notes":[""]}`,
  ].filter((l) => l !== null && l !== undefined).join("\n");
}

function parseJsonLoose(raw) {
  const s = String(raw || "").replace(/^\s*```(?:json)?/i, "").replace(/```\s*$/, "").trim();
  try { return JSON.parse(s); } catch (e) { /* fall through */ }
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { /* fall through */ } }
  return null;
}

// A path the model gave, matched against the page list. It may add the domain,
// drop a slash, or name the page by slug alone.
function matchPage(p, pages) {
  const raw = String(p || "").trim();
  if (!raw) return null;
  if (/^(header|footer)$/i.test(raw)) return raw.toLowerCase();
  let q = raw.replace(/^https?:\/\/[^/]+/i, "");
  if (!q.startsWith("/")) q = "/" + q;
  if (!q.endsWith("/")) q += "/";
  if (q === "//") q = "/";
  const hit = pages.find((x) => x.path === q)
    || pages.find((x) => x.slug && x.slug === q.replace(/^\/|\/$/g, "").split("/").pop());
  return hit ? hit.path : null;
}

const str = (v, n = 600) => String(v == null ? "" : v).trim().slice(0, n);

/**
 * The model's answer, made safe to act on: unknown pages dropped (and said so),
 * kinds and actions forced into the known sets, and any "do" item that cannot
 * be done — no page it can find, or a kind the tool never does — turned into
 * something a person sees instead of something the tool attempts.
 */
function normalize(parsed, pages, imageCount = 0) {
  const items = [];
  for (const raw of (parsed && Array.isArray(parsed.items) ? parsed.items : []).slice(0, MAX_ITEMS)) {
    if (!raw || typeof raw !== "object") continue;
    const it = {
      n: items.length + 1,
      quote: str(raw.quote, 800),
      title: str(raw.title, 140) || str(raw.quote, 100),
      kind: KINDS.includes(raw.kind) ? raw.kind : "other",
      action: ACTIONS.includes(raw.action) ? raw.action : "question",
      owner: OWNERS.includes(raw.owner) ? raw.owner : "",
      reason: str(raw.reason, 400),
      question: str(raw.question, 400),
      replaces: str(raw.replaces, 400),
      literal: str(raw.literal, 400),
      instruction: str(raw.instruction, 1500),
      assumption: str(raw.assumption, 400),
      screenshots: (Array.isArray(raw.screenshots) ? raw.screenshots : []).map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 8),
      // Attached photos the sender wants ON the site, never screenshots of it.
      publish: (Array.isArray(raw.publish) ? raw.publish : []).map(Number).filter((x) => Number.isInteger(x) && x > 0 && (!imageCount || x <= imageCount)).slice(0, 20),
      pages: [],
      unknownPages: [],
    };
    for (const p of (Array.isArray(raw.pages) ? raw.pages : []).slice(0, 80)) {
      const m = matchPage(p, pages);
      if (m) { if (!it.pages.includes(m)) it.pages.push(m); } else if (str(p)) it.unknownPages.push(str(p, 120));
    }
    if (NEVER_DO[it.kind] && it.action === "do") {
      it.action = it.kind === "question" ? "question" : "person";
      it.owner = it.owner || NEVER_DO[it.kind];
      it.reason = it.reason || "This needs a person — the tool does not make this kind of change.";
    }
    if (it.action === "do" && !it.pages.length) {
      it.action = "question";
      it.owner = it.owner || "engineer";
      it.question = it.unknownPages.length
        ? `Which page is meant? "${it.unknownPages.join('", "')}" is not a page on the site.`
        : "Which page should this change be made on?";
    }
    if (it.action !== "do" && !it.owner) it.owner = NEVER_DO[it.kind] || "engineer";
    if (it.action === "question" && !it.question) it.question = it.reason || `Please clarify: ${it.quote.slice(0, 200)}`;
    if (it.action === "person" && !it.reason) it.reason = "Needs a person.";
    items.push(it);
  }
  return {
    summary: str(parsed && parsed.summary, 300),
    items,
    notes: (parsed && Array.isArray(parsed.notes) ? parsed.notes : []).map((x) => str(x, 300)).filter(Boolean).slice(0, 10),
    // What each publishable photo shows, only for numbers some item publishes.
    photos: (parsed && Array.isArray(parsed.photos) ? parsed.photos : [])
      .map((p) => ({ n: Number(p && p.n), what: str(p && p.what, 120) }))
      .filter((p) => items.some((i) => i.publish.includes(p.n))),
  };
}

/**
 * @param {object} req
 * @param {string} req.title, req.text   the request, as intake.parseTedHtml produced it
 * @param {{mime:string, buf:Buffer}[]} req.images
 * @param {{path,title,type,slug}[]} req.pages     inventory
 * @param {string} req.inventory                   inventoryText(pages)
 * @param {(parts:object[], opts:object)=>Promise<string>} call
 */
async function understand(req, call) {
  const prompt = buildPrompt({ ...req, imageCount: (req.images || []).length });
  const parts = [{ text: prompt }, ...(req.images || []).map((im) => ({ inlineData: { mimeType: im.mime, data: im.buf.toString("base64") } }))];
  let raw = await call(parts, { json: true, temperature: 0.2, maxOutputTokens: 64000, timeoutMs: 900000 });
  let parsed = parseJsonLoose(raw);
  if (!parsed || !Array.isArray(parsed.items)) {
    // One more try, told plainly what went wrong. A thinking model that ran
    // out of budget mid-answer usually finishes the second time.
    raw = await call([{ text: prompt + "\n\nYour previous answer was not valid JSON. Return ONLY the JSON object." }, ...parts.slice(1)],
      { json: true, temperature: 0.1, maxOutputTokens: 64000, timeoutMs: 900000 });
    parsed = parseJsonLoose(raw);
  }
  if (!parsed || !Array.isArray(parsed.items)) throw new Error("the understanding step did not return a checklist");
  return normalize(parsed, req.pages || [], (req.images || []).length);
}

module.exports = { understand, buildPrompt, normalize, parseJsonLoose, matchPage, KINDS, ACTIONS, OWNERS };
