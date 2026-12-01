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
  "new-page", "add-item", "seo", "video", "content-writing", "question", "not-website", "other"];
const ACTIONS = ["do", "person", "question"];
// Screen sizes a change can be limited to, or a screenshot can show.
const DEVICES = ["desktop", "tablet", "mobile"];

// ---- which device: from the words, and from the screenshots ---------------------
// `devices` is where the change must apply ([] = every device). Only the sender's
// words set it: a screenshot taken on a phone does not make a request phone-only.
// `seenOn` is what the screenshots show: the change must at least be checked there,
// and the photo check compares like with like (phone with phone).
const NOT_A_DEVICE = "(?!\\s*(?:number|no\\b|#|phone number|friendly))";
const DEVICE_WORDS = {
  mobile: new RegExp(`\\b(?:(?:on|in|for|from)\\s+(?:the\\s+|a\\s+|your\\s+)?(?:mobile|phone|cell ?phone|iphone|android|smartphone)s?${NOT_A_DEVICE}|(?:mobile|phone|iphone)\\s+(?:view|version|screen|layout|device|only|users)|mobile[- ]only)\\b`, "i"),
  tablet: /\b(?:(?:on|in|for)\s+(?:the\s+|a\s+)?(?:tablet|ipad)s?|(?:tablet|ipad)\s+(?:view|version|screen|layout|only)|tablet[- ]only)\b/i,
  desktop: /\b(?:(?:on|in|for)\s+(?:the\s+|a\s+)?(?:desktop|computer|laptop|pc|big screen)s?|(?:desktop|computer)\s+(?:view|version|screen|layout|only)|desktop[- ]only)\b/i,
};
// "Only on mobile" names the device the change is for; "keep desktop as it is"
// names one it is NOT for, and must not turn into a desktop change.
const DEVICE_NAME = { mobile: "(?:mobile|phone|iphone|android)", tablet: "(?:tablet|ipad)", desktop: "(?:desktop|computer|laptop)" };
const onlyRe = (d) => new RegExp(`\\bonly\\s+(?:on\\s+|for\\s+|in\\s+)?(?:the\\s+)?${DEVICE_NAME[d]}\\b`, "i");
const keepRe = (d) => new RegExp(`\\b(?:keep|leave|don'?t\\s+(?:change|touch)|do\\s+not\\s+(?:change|touch)|no\\s+change\\s+(?:on|to|for))\\s+(?:the\\s+|on\\s+)?${DEVICE_NAME[d]}\\b|\\b${DEVICE_NAME[d]}(?:\\s+(?:view|version|layout))?\\s+(?:stays|remains|should stay|as it is|unchanged)`, "i");
function devicesFromWords(text) {
  const t = String(text || "");
  const kept = DEVICES.filter((d) => keepRe(d).test(t));
  const named = DEVICES.filter((d) => (DEVICE_WORDS[d].test(t) || onlyRe(d).test(t)) && !kept.includes(d));
  // Only told what to leave alone ("desktop stays the same"): every other screen.
  return named.length || !kept.length ? named : DEVICES.filter((d) => !kept.includes(d));
}
// Width and height of a PNG, JPEG, GIF or WebP, from its header.
function imageSize(buf) {
  try {
    if (!buf || buf.length < 24) return null;
    if (buf[0] === 0x89 && buf.toString("ascii", 1, 4) === "PNG") return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (buf.toString("ascii", 0, 3) === "GIF") return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
    if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
      const kind = buf.toString("ascii", 12, 16);
      if (kind === "VP8X") return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
      if (kind === "VP8L") { const b = buf.readUInt32LE(21); return { w: 1 + (b & 0x3fff), h: 1 + ((b >> 14) & 0x3fff) }; }
      if (kind === "VP8 ") return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
    }
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      for (let i = 2; i < buf.length - 9;) {
        if (buf[i] !== 0xff) { i++; continue; }
        const m = buf[i + 1], len = buf.readUInt16BE(i + 2);
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
        i += 2 + len;
      }
    }
  } catch (_) { /* unreadable */ }
  return null;
}
// What a screenshot shows, by its shape. A full phone screen is tall and narrow
// (1170x2532, 1080x2400); a tablet portrait screen is about 3:4 at a tablet width.
// A crop of part of a page can be any shape, so anything else is "unknown".
const TABLET_WIDTHS = [744, 768, 800, 810, 820, 834, 1024, 1488, 1536, 1620, 1640, 1668, 2048];
function screenshotDevice(size) {
  if (!size || !size.w || !size.h) return null;
  const { w, h } = size, tall = h / w;
  if (tall >= 1.75 && w <= 1600) return "mobile";
  if (w <= 500 && tall >= 1.3) return "mobile";
  if (tall >= 1.25 && tall <= 1.45 && TABLET_WIDTHS.some((x) => Math.abs(x - w) <= 8)) return "tablet";
  if (w >= 1200 && w / h >= 1.3) return "desktop";
  return null;
}
const OWNERS = ["engineer", "content", "design", "client", "team"];
// Kinds the tool can never do by itself, whatever the model says. A retouched
// photo or new marketing copy needs a person; saying "done" to either would be
// the exact failure this step exists to stop.
// What the tool may not do, however it is asked (user, 28 Oct 2026).
const GUARD = require("./guardrails");
const NEVER_DO = { "image-edit": "design", "content-writing": "content", "not-website": "engineer", video: "engineer", question: "engineer" };
const MAX_ITEMS = 60;
// New pages built per request (lib/ted/new-page.js holds the same limit).
const MAX_NEW_PAGES = 4;

// What a question needs back, so the Run Automation page shows the right field.
const NEEDS = ["link", "photo", "code", "text", "choice"];

// The site's own booking and call-to-action links (lib/ted/site-facts.js), so a
// request like "make Schedule a Consultation go to the online booking" uses the
// link the site already shows instead of asking (user, 12 Nov 2026).
function siteLinksText(siteFacts) {
  const f = siteFacts || {};
  const line = (l) => `- "${l.label || "(no label)"}" -> ${l.url}${l.where ? ` (${l.where})` : ""}`;
  const booking = (f.booking || []).slice(0, 8).map(line);
  const ctas = (f.ctas || []).slice(0, 12).map(line);
  if (!booking.length && !ctas.length) return "";
  return [
    ``,
    `LINKS THE SITE ALREADY USES (from its home page):`,
    booking.length ? `Online booking:\n${booking.join("\n")}` : `Online booking: none found`,
    ctas.length ? `Other buttons:\n${ctas.join("\n")}` : "",
    `When the request asks to link something to "the online booking", "Book Now", "booking" or "schedule online" and an online booking link is listed above, use that link: put it in "literal" and make the item "do". Ask only when none is listed, or when several different booking links are listed and the request does not say which.`,
  ].filter(Boolean).join("\n");
}

// What the pages the request points at show now (lib/ted/site-facts.js
// siteFactsFor): links, pictures with the heading above them, opening hours,
// phone numbers, addresses. Bounded: it goes into every check of the request.
function sitePagesText(siteFacts) {
  const pages = ((siteFacts && siteFacts.pages) || []).slice(0, 6);
  if (!pages.length) return "";
  const q = (s) => `"${String(s || "").replace(/\s+/g, " ").trim()}"`;
  const links = (arr, n) => (arr || []).slice(0, n).map((l) => `${q(l.label || "(no words)")} -> ${l.url}`).join("; ");
  const out = [``, `WHAT THE SITE SHOWS NOW (read from the beta site just before this check; each page's own content, the header and footer once):`];
  let room = 14000;
  for (const p of pages) {
    const lines = [`PAGE ${p.path}${p.title ? ` (${p.title})` : ""}:`];
    if (p.header && p.header.links.length) lines.push(`  header links: ${links(p.header.links, 30)}`);
    if (p.footer) {
      if (p.footer.links.length) lines.push(`  footer links: ${links(p.footer.links, 20)}`);
      if (p.footer.hours.length) lines.push(`  footer opening hours: ${p.footer.hours.map(q).join("; ")}`);
      if (p.footer.phones.length) lines.push(`  footer phone: ${p.footer.phones.join(", ")}`);
    }
    if (p.headings.length) lines.push(`  headings: ${p.headings.slice(0, 12).map(q).join("; ")}`);
    // Said outright, so hours printed only in the footer are never credited to this page.
    lines.push(p.hours.length ? `  opening hours: ${p.hours.map(q).join("; ")}` : `  opening hours: none in this page's own content${p.footer ? "" : " (the footer's are listed under PAGE /)"}`);
    if (p.phones.length) lines.push(`  phone: ${p.phones.join(", ")}`);
    if ((p.emails || []).length) lines.push(`  email: ${p.emails.join(", ")}`);
    if ((p.addresses || []).length) lines.push(`  address: ${p.addresses.map(q).join("; ")}`);
    if (p.images.length) lines.push(`  pictures (in page order): ${p.images.slice(0, 14).map((i, k) => `[${k + 1}] ${i.src}${i.alt ? ` alt ${q(i.alt)}` : ""}${i.under ? ` under ${q(i.under)}` : ""}`).join("; ")}`);
    if (p.links.length) lines.push(`  links in the page: ${links(p.links, 25)}`);
    const block = lines.join("\n");
    if (block.length > room) { out.push(block.slice(0, Math.max(0, room)) + " …"); break; }
    room -= block.length;
    out.push(block);
  }
  return out.join("\n");
}

function buildPrompt({ title, text, imageCount, imageNumbers, inventory, businessName, liveUrl, links, shots, referenceContext, siteFacts, relaxed }) {
  // Attached pictures numbered 1, 2, 3 ... unless some are photos shown only on a contact sheet.
  const skips = Array.isArray(imageNumbers) && imageNumbers.some((n, i) => n !== i + 1);
  const attachedOrder = skips ? ` (they are, in order: ${imageNumbers.map((n) => `Screenshot ${n}`).join(", ")} - the numbers missing from that list are photos shown on a contact sheet)` : "";
  const shotLines = (shots || []).filter((s) => s && s.w)
    .map((s) => `Screenshot ${s.n}: ${s.w}x${s.h}${s.device ? ` - looks like a ${s.device === "mobile" ? "phone" : s.device} screen` : ""}`);
  // A person started this run and answers before it runs: legal wording is
  // allowed, and code they paste goes on the page (user, 12 Nov 2026).
  const mustNot = relaxed
    ? `- It MUST NOT, however the request asks: delete a page, post, product or the media library; delete the header, footer, menu or a template (removing one menu item or one section is fine); remove a form, the booking or the chat; add a redirect or a tracking pixel; hide a page (private, draft, noindex) or change robots or canonical tags. Each of those is a "person" item, owner "engineer", reason "Not allowed for the tool - a person must make this change".
- Legal wording (disclaimers, privacy text, policies, terms) is ordinary text on this run: change it like any other text when the sender gives the words.
- A third-party button, widget or embed (an "Apply with Cherry" button, a self-assessment tool, a booking or review widget) needs its embed code. When the request or the ANSWERS do not contain that code, make it a "question" asking for it, with "needs": {"type": "code"}. When the ANSWERS contain the code, make it a "do" item with "embed": true, put the code in "literal" exactly as given, and say in "instruction" where to place it (an HTML widget in that spot).`
    : `- It MUST NOT, however the request asks: delete a page, post, product or the media library; delete the header, footer, menu or a template (removing one menu item or one section is fine); remove a form, the booking or the chat; add a redirect, script, iframe, tracking pixel or popup; hide a page (private, draft, noindex) or change robots or canonical tags; change a legal page or legal wording (privacy policy, terms, disclaimers). Each of those is a "person" item, owner "engineer", reason "Not allowed for the tool - a person must make this change".`;
  return [
    `You are the first step of a website change pipeline for Growth99, a web agency that builds WordPress (Elementor) websites for medical spas and clinics.`,
    `Your ONLY job is to understand a change request completely and turn it into a precise checklist. You do not edit anything. Another step will make the changes, working ONLY from your checklist, so anything you get wrong or leave vague will be done wrong.`,
    ``,
    `The website: "${businessName || "the client"}", beta site ${liveUrl || "(unknown)"}.`,
    ``,
    `THE REQUEST (from a TED task). Screenshots the sender pasted are marked [Screenshot N] exactly where they sat in the text, and ${imageCount} of them are attached to this message in order${attachedOrder || " (Screenshot 1 is the first image, and so on)"}. A screenshot usually shows the CURRENT site: "the section below" or "the image above" means the section in the nearest screenshot.`,
    `----- TITLE: ${title || "(none)"}`,
    text,
    `-----`,
    referenceContext ? `\nEARLIER IN THIS TASK AND ITS EARLIER RUN (reference only: never turn its contents into checklist items of their own - but DO use it to settle what the request leaves open, see FACTS FIRST). "earlierInTask" is the task's description and people's earlier comments; the screenshots it names are attached after the request's own, with the same numbers:\n${referenceContext}\nEND EARLIER CONTEXT` : "",
    links && links.length ? `\nURLs in the request: ${links.join("  ")}` : "",
    shotLines.length ? `\nScreenshot sizes (a phone screenshot shows the site's PHONE layout, which can differ from the desktop one):\n${shotLines.join("\n")}` : "",
    ``,
    `EVERY PAGE THE SITE HAS (use these exact paths):`,
    inventory,
    siteLinksText(siteFacts),
    sitePagesText(siteFacts),
    // Menus and page facts read from WordPress through Novamira (lib/novamira/run.js factsText).
    (siteFacts && siteFacts.wordpressText) || "",
    ``,
    `FACTS FIRST - before any "question" or "person" item a person would have to answer:`,
    `- When the request points at something that ALREADY EXISTS - on the site (a page to link to, a picture on another page, a booking or other link, opening hours, a phone number, an address, text on another page) or earlier in this task (the description, an earlier comment, a picture or file shared earlier: "as shared previously", "the image I sent", "same as the pages in the description") - find it in WHAT THE SITE SHOWS NOW, EVERY PAGE THE SITE HAS and EARLIER IN THIS TASK, and use it. Make the item "do", put the exact value in "literal" - copied character for character from where it is shown, never reworded, combined or completed (a value that is not there word for word is not a fact; the tool checks) (the address, the picture's URL, the hours word for word) or name it precisely in "instruction", and write in "source" where it came from: "site /contact/: opening hours 'Mon-Fri: 9AM-5PM'", "site header: Book Now -> https://...", "site /about/ picture [1] https://...", "task: Screenshot 4, from Jefferson's comment of 4 Nov".`,
    `- "source" names the exact place the value is printed: "site footer" for what is in the footer (it shows on every page), "site header" for the header, "site /contact/" only for that page's own content. Never credit a page with what only its header or footer shows.`,
    `- Use only what is there. Never guess, never pick: when nothing there fits for certain, when two places disagree (the footer and the Contact page show different hours), or when several things match and the request does not say which (two booking links, three pictures on the page), make it a "question" and say in it what you found ("The Contact page shows Mon-Fri 9-5 and the footer shows Mon-Sat 9-6 - which should it be?").`,
    `- Ask for something only when it exists nowhere: a new photo, embed code, new words, a document nobody has shared.`,
    `- A picture from the site goes on the page the same way as a picture already on the site (kind "image-swap"; its URL in "literal"). A picture from earlier in the task is a photo to publish (its screenshot number in "publish").`,
    ``,
    `HOW TO BUILD THE CHECKLIST`,
    `- One item per distinct change. A bullet that asks for two things is two items. Headings like "HOMEPAGE" or "NAD+ PAGE (BOTH LOCATIONS)" are not items; they tell you where the items under them apply.`,
    `- "quote": the sender's own words for this item, copied exactly.`,
    `- "title": a short plain-English label (under 12 words) a non-technical person understands.`,
    `- "pages": the exact paths from the list above that WILL BE EDITED for this item — only those. The editor opens these pages and no others. Use "header" or "footer" for the site-wide header or footer (the main menu lives in the header). Expand "both locations" to every location's version of the page, and "all service pages" to every matching page. If a page exists once per location and the sender did not say which, include every version and say so in "assumption".`,
    `  When the sender says where something should STAY ("only keep the financing section on pages A, B and C"), the pages to edit are all the OTHER pages it appears on — list those, never the ones that keep it.`,
    `- "screenshots": the numbers of the screenshots that belong to this item.`,
    `- "replaces" / "literal": only when the sender dictated exact wording: the text on the site now, and the exact new text. Copy them character for character, in full however long. Leave both empty otherwise — never invent wording.`,
    `  Removing words or every mention of something ("remove the word complimentary", "remove any references to IV Therapy"): "replaces" holds those words as the site shows them, "literal" stays empty.`,
    `  "Edit text below" (or "change this text", "update the text") followed by screenshots and text: a SCREENSHOT followed by text means that text is the NEW text ("literal") for the spot the screenshot shows - one item per screenshot, and "replaces" is the text on the page now in that spot (read it from the screenshot and the page). Several screenshot + text pairs are several separate edits, never old then new of one passage. Only TWO versions of the SAME passage with NO screenshot between them are old ("replaces") then new ("literal") - even with no "to" or "with" between them; check the first against the page and do it, never ask which is old and which is new. (Gig Harbor TED 95343: screenshot 5 then "We offer RESTYLANE® and JUVÉDERM® dermal fillers..." is the new intro text; screenshot 6 then "The fillers we use at Gig Harbor Aesthetics..." is the new text for the FAQ answer in screenshot 6 - two edits, not one.)`,
    `  A screenshot with something circled, boxed or highlighted next to "remove the highlighted text" means ALL of the marked text, read from the screenshot: "replaces" holds all of it, not only the words the sender complained about. The text the sender copied after that screenshot is the passage AS IT IS on the site, never new text: "replaces" holds the marked words and "literal" stays EMPTY. (Gig Harbor TED 95343 item 9: "Remove highlited text in the screenshot attached in the sculptra FAQ (saying it looks more natural than filler...)" followed by the whole FAQ answer - remove the marked words; the answer is not new text.)`,
    `- "whole": true when the sender wants a whole text block replaced ("replace that whole content", "the entire paragraph") and "replaces" holds only some of its words. Otherwise false.`,
    `- "instruction": a complete, self-contained instruction for the developer who will edit these pages and sees nothing but this sentence. Name the element precisely (its heading, button text, position on the page), say exactly what to change, and describe what the screenshot shows when the sender relied on one ("the 'OPTIMIZE NOW. PAY LATER.' section with the 'APPLY WITH CHERRY' button").`,
    `- "assumption": anything you had to decide that the sender did not say. Empty if nothing.`,
    ``,
    `WHAT THE EDITOR CAN AND CANNOT DO — decide "action" with this in mind:`,
    `- It CAN change any visible text (headings, paragraphs, buttons, menu labels), change the Elementor style settings of existing elements on any page and in the header and footer (font, size, weight, colour, spacing, alignment - kind "style"), and point an image at another image that is ALREADY on the website.
- A style setting covers a whole element: a heading, button or text block changes as a whole. When the request names only some of the words inside one element (the plan name in a heading "Basic - $99 per month"), say in "assumption" that the whole element will change - never promise the rest of it stays as it is.
- The SETTINGS of what is already on the page are style changes too (kind "style"), not a redesign: side by side or stacked, how many per row, "a 2 x 2 grid on mobile", wrapping, gaps, widths, a carousel's arrows, dots, autoplay and speed ("remove the auto-scrolling, arrows only", "slide after 3 seconds"), a video's autoplay, mute and loop, a sticky header. A new layout, a new section or a redesign is still a person's.
- It CAN set a page's SEO title and meta description, and a picture's alt text, when the sender gives the words (kind "seo"; the words in "literal"). New SEO copy with no words given is "person" (owner "content"); noindex, robots, canonical and redirects stay a person's (see MUST NOT).
- It CAN rename, relink, remove, add and REORDER menu items ("put Facial Aesthetics first, next to the logo" - kind "menu", pages ["header"]). Moving a menu item and restyling it are two items. For a "menu" item also give "menu": {"op": "remove" | "rename" | "relink" | "add" | "move", "label": the menu item's words as the sender names them ("BBL Moxi"), "under": the menu item it sits under when the sender says - "remove X from the Injectables menu" usually means the item "Injectables" that X drops down from, so "under": "Injectables" - "menu": a menu's own name only when the sender clearly means a whole separate menu, "to": the new label (rename) or link (relink), else ""}.
- Write what the sender asks for, not whether it can be done: the editor checks each item against the site and reports back when the site is not the way the sender thinks or a change cannot be made as asked.`,
    `- It CAN change links: where a button, image, card or menu item points — on one page or every page at once ("route all Book Now buttons to …") — open in the same or a new tab, remove a link, fix a broken one when the right target is known, and turn words in a paragraph into a link. Use kind "link". A link whose right target the request does not give and the site does not make obvious is a question.`,
    `- It CAN rearrange what is ALREADY on this site: move, remove, duplicate or reorder existing sections and the elements inside them (a button, a card), hide something on mobile, tablet or desktop only, and copy an existing section from another page of this same site ("use the same design as the West Des Moines page"). For those, use kind "section", and when the section comes from another page, name that page's path in "instruction".`,
    `- It CAN create NEW PAGES on this site (up to ${MAX_NEW_PAGES} per request) when the sender gives what each page must say ("create a Membership page with three plans: Basic includes …, Advanced includes …, Pro includes …"). Each page is built from this site's own sections and design. Only when the sender EXPLICITLY asks to create or add a new page ("create a new page", "add a page called …"): never because content would "fit better" on its own page, and never for a page that might already exist - changes to an existing page are never a new page. Use kind "new-page", ONE item per page: "pages" is [] (the page does not exist yet), and "newPage" is {"title": the page's name, "path": its address like "/membership-plans/" (from the sender, else from the title), "content": EVERY piece of content the sender gave for that page - plan names, prices, what each includes, notes - copied word for word, in the sender's order, "keyTerms": the few names that must appear on the page (each plan's name)}. A new page goes in the menu ONLY when the sender says so for THAT page: then add a SEPARATE "menu" item (pages ["header"]) adding a menu item with that title linking to that path; no menu item for any page the sender did not ask to have in the menu. More than ${MAX_NEW_PAGES} new pages in one request: still one item per page (the tool asks which ${MAX_NEW_PAGES} come first). A new page with no content given ("add a page about lasers") is "person" (owner "content").`,
    `- It CAN copy a page from the client's OWN current live website onto the beta site when the sender asks to migrate, move or copy it and gives its address ("migrate /wellness-center/peptide-therapy/bpc-157/ to the beta site"): kind "new-page", ONE item per page, "newPage": {"fromUrl": the full address of the live page (the live site's domain plus the path the sender gave), "title": the page's name if the sender gives one, else ""}. The tool reads that page's words itself, so "content" may be empty. Blog posts and pictures from the old site are "person" (owner "content").`,
    `- It CANNOT design or build anything new beyond that: a new layout or a redesign, a layout "inspired by" another website, content migrated from another website (a competitor, a mockup; the client's own live site only as described above), a new page whose words were not given, shop/product changes, or a new team member, testimonial or card whose words were not given. Those are "person" items even when they mention moving or arranging things.`,
    `- It CAN add ONE MORE of something the page already has - a team member, a testimonial, a card, a package, an FAQ question, a list line - when the sender gives its words ("add Kate Brown, CRNP, Aesthetic & Wellness Provider, with this bio: ...", "add these testimonials: ..."). The tool copies an existing one and puts the sender's words in it. Use kind "add-item", ONE item per new thing, "pages" = the page it goes on, and "newItem" = {"content": EVERY word the sender gave for it, copied word for word}. A photo for it is used only when attached (list it in "publish"). Without its words ("add the rest of the team", "grab 5 Google reviews") it is "person" (owner "content").`,
    `- It CAN change pictures: swap one picture for another already on this site (the same page, another page, the other location's page), exchange two pictures, remove a picture while keeping its surrounding content (including a service-page banner photo), move which part of a picture stays in view ("heads are cut off"), and put on the site a PHOTO the sender attached when they ask for it to be used. Use kind "image-swap". Removing a banner or hero photo needs no replacement photo: make it a "do" item and include every service page when the sender says "all service pages".`,
    `- An attached image is a PHOTO TO PUBLISH only when BOTH hold: the sender asks for it to be used ("use this photo", "update the headshot with this", "add these to the gallery", "replace it with the attached"), and it is a photograph or graphic — NOT a screenshot of a web page (browser bars, a website layout, text blocks, arrows, circles, highlights, a cursor). List its number in the item's "publish", and describe it in "photos". When in doubt it is a screenshot: publishing a screenshot of the client's own site as their team photo is far worse than asking.`,
    `- A photo the sender linked on Google Drive was downloaded and attached: the text says "[Screenshot N] is the photo downloaded from <link>". It is a PHOTO TO PUBLISH for the item that names that link - list N in "publish".
- It CANNOT use a picture it has not got: one behind a link that was not downloaded (a Drive folder, Dropbox, Instagram, the old site), a stock image number (Adobe Stock "File #" — it must be licensed by a person first), one described but not attached, or "something else". Those need a person to supply the image.`,
    `- It CANNOT edit a photo (crop out a person, recolour clothing, blur) and cannot write new marketing copy.`,
    mustNot,
    ``,
    `"action" — who does this item:`,
    `- "do": the tool can do it from what the task already contains — dictated wording, a given link, removing or hiding an identified section, a style change to existing elements, moving or reordering existing elements, showing content fully instead of behind "show more".`,
    `- "person": it needs something the tool does not have or cannot make — a new photo that was not provided (a stock number, "something else"), editing or retouching a photo, writing or rewriting copy when no exact wording was given, anything addressed to the content team, video or speed problems, anything outside the website. Set "owner" (engineer, content, design, client or team) and "reason" in one plain sentence.`,
    `- "question": it cannot be done until someone answers something — the request is unclear, contradicts itself, or is marked as needing clarification. Put the exact question in "question" and set "owner".`,
    `A "do" item must never depend on something you had to guess. When in doubt, make it a question.`,
    ``,
    `"needs" — for a "question" item, and for a "person" item whose only gap is something the team can hand over, what the answer is: {"type": one of ${NEEDS.join(", ")}, "what": what exactly to provide in a few words, "options": the choices when type is "choice"}.`,
    `- "link": a missing address (where a button should go). "photo": a missing picture (a new team member's headshot). "code": a missing embed code for a third-party button or widget. "text": missing exact wording. "choice": the sender must pick between options you can name.`,
    `- One question per missing thing, asked plainly so a person can answer it in one go. Leave "needs" null on "do" items and on "person" items no answer can fix (a redesign, a retouched photo).`,
    `- Information the sender already gave earlier in the request or the task, or that the site already shows (see LINKS THE SITE ALREADY USES and WHAT THE SITE SHOWS NOW), is never a question - see FACTS FIRST.`,
    `"source" - for an item that uses a value found on the site or earlier in the task: where exactly it came from, in a few words a person can check. Empty when the request itself gave everything.`,
    ``,
    `"kind" — one of: ${KINDS.join(", ")}.`,
    ``,
    `"devices" — the screen sizes the change is FOR, from: ${DEVICES.join(", ")}. Fill it ONLY when the sender limits the change to some screens ("on mobile", "phone view only", "on iPad", "keep desktop as it is"). Leave it [] when the change is for every screen - also when the screenshot happens to be taken on a phone. Say in "assumption" when a phone or tablet screenshot left this open.`,
    ``,
    `"notes": anything the pipeline could not take in, e.g. a video link it cannot watch.`,
    ``,
    `Return ONLY JSON, no markdown:`,
    `{"summary":"one sentence","items":[{"quote":"","title":"","kind":"","action":"do|person|question","owner":"","reason":"","question":"","pages":[""],"screenshots":[1],"publish":[],"replaces":"","literal":"","whole":false,"instruction":"","assumption":"","devices":[],"newPage":null,"newItem":null,"menu":null,"needs":null,"embed":false,"source":""}],"photos":[{"n":1,"what":"what the photo shows, in a few words"}],"notes":[""]}`,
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
    || pages.find((x) => x.slug && x.slug === q.replace(/^\/|\/$/g, "").split("/").pop())
    // "/" is the home page even when the inventory lists it by its own address
    // ("/home/", a static front page): Beyond Aesthetics TED 90873 was asked
    // 'Which page is meant? "/" is not a page on the site.'
    || (q === "/" ? pages.find((x) => x.type === "home") || pages.find((x) => /^home(?:[-_]?page)?(?:-\d+)?$/i.test(x.slug || "")) : null);
  return hit ? hit.path : null;
}

const REMOVE_ASK = /\b(remove|delete|take out|get rid of)\b/i;
// "highlited" too (TED 95343).
const MARKED = /\bhighl\w*|\b(circled|marked|boxed|underlined)\b/i;
const sameWords = (a, b) => {
  const w = (x) => String(x || "").replace(/<[^>]*>/g, " ").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return w(a) === w(b);
};
const str = (v, n = 600) => String(v == null ? "" : v).trim().slice(0, n);
// The exact old and new words are swapped as they are, so they are never cut:
// cut at 400, the old text of TED 95015 ended "…incididunt ut la" and the rest of
// its Lorem paragraph stayed on the site. Longer than this, there is no exact
// pair at all and the editor works from the instruction.
const EXACT_MAX = 4000;
// "replace that whole content", "the entire paragraph", "not just the first words".
const WHOLE_WORDS = /\b(?:whole|entire|full|complete)\s+(?:content|text|paragraph|copy|block|description|element|blurb|section text)\b|\b(?:all|entirety)\s+of\s+(?:th(?:at|is|e)\s+)?(?:content|text|paragraph|copy|block)\b|\bnot just the (?:first|opening) words\b/i;
// A model sometimes calls photo removal "person" because it expects a new
// image. This exact request needs no new asset; the existing image view removes
// the banner binding from each service page.
const SERVICE_BANNER_REMOVAL = /\b(?:remove|delete|take\s+off|get\s+rid\s+of)\b[^.\n]{0,100}\b(?:banner|hero|top)\b[^.\n]{0,60}\b(?:photos?|images?|pictures?)\b|\b(?:remove|delete|take\s+off|get\s+rid\s+of)\b[^.\n]{0,100}\b(?:photos?|images?|pictures?)\b[^.\n]{0,60}\b(?:banner|hero|top)\b/i;
const ALL_SERVICE_PAGES = /\b(?:all|every|each|any)\s+(?:of\s+the\s+)?service\s+pages\b/i;
// ...but never when the sender also wants something in the photo's place or
// points at photos elsewhere ("use the ones from our Drive"): the model decides.
const BANNER_HAS_REPLACEMENT = /\b(?:replac(?:e|ed|ing)|swap|instead|new\s+(?:photos?|images?|pictures?)|use\s+(?:the|these|those|our|this|that)\b|drive|dropbox|google\s*photos|wetransfer|attached|attachments?)|https?:\/\/|www\./i;
// "/Membership Plans/", "membership-plans", "https://x.com/membership-plans/"
// -> "membership-plans": one lowercase-hyphen segment, the last one given.
function slugOf(v) {
  const last = String(v || "").replace(/^https?:\/\/[^/]+/i, "").split("/").filter(Boolean).pop() || "";
  return last.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

/**
 * The model's answer, made safe to act on: unknown pages dropped (and said so),
 * kinds and actions forced into the known sets, and any "do" item that cannot
 * be done — no page it can find, or a kind the tool never does — turned into
 * something a person sees instead of something the tool attempts.
 */
// What the answer to an item must be: { type, what, options } or null.
function needsOf(raw) {
  if (!raw || typeof raw !== "object") return null;
  const type = String(raw.type || "").toLowerCase();
  if (!NEEDS.includes(type)) return null;
  const options = type === "choice" ? (Array.isArray(raw.options) ? raw.options : []).map((o) => str(o, 160)).filter(Boolean).slice(0, 8) : [];
  return { type: type === "choice" && options.length < 2 ? "text" : type, what: str(raw.what, 200), options: options.length >= 2 ? options : [] };
}
// A question the code asked has no "needs" from the model: a link item wants an
// address, anything else words.
const defaultNeeds = (it) => ({ type: it.kind === "link" ? "link" : "text", what: "", options: [] });

// relaxed: a manual run from the Run Automation page (lib/ted/guardrails.js).
function normalize(parsed, pages, imageCount = 0, shots = [], { relaxed = false, answers = [] } = {}) {
  const shotDevice = new Map((shots || []).filter((x) => x && x.device).map((x) => [x.n, x.device]));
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
      replaces: str(raw.replaces, EXACT_MAX),
      literal: str(raw.literal, EXACT_MAX),
      instruction: str(raw.instruction, 1500),
      assumption: str(raw.assumption, 400),
      // Where a value the request left open was found: the site or earlier in the task.
      source: str(raw.source, 300),
      screenshots: (Array.isArray(raw.screenshots) ? raw.screenshots : []).map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 8),
      // Attached photos the sender wants ON the site, never screenshots of it.
      publish: (Array.isArray(raw.publish) ? raw.publish : []).map(Number).filter((x) => Number.isInteger(x) && x > 0 && (!imageCount || x <= imageCount)).slice(0, 60),   // a zip of before/afters can hold dozens (lib/ted/archive-photos.js MAX_PHOTOS)
      pages: [],
      unknownPages: [],
      needs: needsOf(raw.needs),
      // Places code the team pasted as an answer: only on a manual run.
      embed: relaxed && raw.embed === true,
    };
    // Where the change applies ([] = every device): the model's reading of the
    // sender's words, or the words themselves. And what its screenshots show.
    it.devices = (Array.isArray(raw.devices) ? raw.devices : []).map((d) => String(d).toLowerCase().replace(/^phone$/, "mobile")).filter((d) => DEVICES.includes(d));
    if (!it.devices.length) it.devices = devicesFromWords(`${it.quote} ${it.title} ${it.instruction}`);
    it.devices = [...new Set(it.devices)];
    if (it.devices.length === DEVICES.length) it.devices = [];
    it.seenOn = [...new Set(it.screenshots.map((n) => shotDevice.get(n)).filter(Boolean))];
    if ([raw.replaces, raw.literal].some((v) => String(v == null ? "" : v).trim().length > EXACT_MAX)) { it.replaces = ""; it.literal = ""; }
    // Only an exact pair can be widened to its whole block; the sender's words or
    // the model's own reading ("Replace the ENTIRE content", TED 95015) say so.
    it.whole = !!(it.replaces && it.literal && (raw.whole === true
      || WHOLE_WORDS.test([raw.quote, raw.instruction, raw.assumption].map((v) => String(v == null ? "" : v)).join(" "))));
    // "Please underline these words and add hyperlink": the link alone was made and
    // reported done (test bank, 4 Nov). The sender's word is the requirement.
    it.underline = /\bunderline(?:d|s)?\b/i.test(String(raw.quote || "")) && !/\b(?:remove|no|without|take off)\b[^.]{0,20}\bunderline/i.test(String(raw.quote || ""));
    if (it.underline && !/<u>/i.test(it.instruction)) it.instruction = `${it.instruction} Underline those words too: wrap them in <u>…</u> (inside the link when there is one).`.trim();
    const serviceBanner = SERVICE_BANNER_REMOVAL.test(it.quote) && ALL_SERVICE_PAGES.test(it.quote)
      && !BANNER_HAS_REPLACEMENT.test(it.quote) && !it.publish.length
      && pages.some((p) => p.type === "service");
    if (serviceBanner) {
      it.kind = "image-swap";
      it.action = "do";
      it.owner = "";
      it.reason = "";
      it.instruction = "Remove the top banner or hero photo from every service page, keeping its other pictures and content. " + it.instruction;
    }
    for (const p of (serviceBanner ? pages.filter((p) => p.type === "service").map((p) => p.path)
      : (Array.isArray(raw.pages) ? raw.pages : [])).slice(0, 80)) {
      const m = matchPage(p, pages);
      if (m) { if (!it.pages.includes(m)) it.pages.push(m); } else if (str(p)) it.unknownPages.push(str(p, 120));
    }
    // A new page has no page to match yet: its address is checked against the
    // site instead - taken already means it is not new.
    if (it.kind === "new-page") {
      const np = raw.newPage && typeof raw.newPage === "object" ? raw.newPage : {};
      // A page copied from the client's own live site: its address names it, and
      // its words are read in code before the page is built (lib/ted/live-copy.js).
      const fromUrl = /^https?:\/\//i.test(String(np.fromUrl || "")) ? str(np.fromUrl, 400) : "";
      const fromSlug = fromUrl ? slugOf(String(fromUrl).replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop()) : "";
      const title = str(np.title, 120) || (fromUrl ? "" : it.title);
      const slug = slugOf(np.path) || fromSlug || slugOf(title);
      it.newPage = { title, path: slug ? `/${slug}/` : "", content: str(np.content || (fromUrl ? "" : it.instruction), 8000),
        keyTerms: (Array.isArray(np.keyTerms) ? np.keyTerms : []).map((t) => str(t, 80)).filter(Boolean).slice(0, 12),
        ...(fromUrl ? { fromUrl } : {}) };
      it.pages = [];
      if (it.action === "do") {
        const taken = slug && pages.find((x) => x.slug === slug || x.path === `/${slug}/`);
        if (!slug) { it.action = "question"; it.owner = "engineer"; it.question = "What should the new page be called?"; }
        else if (taken) { it.action = "question"; it.owner = "engineer"; it.question = `A page already exists at ${taken.path} ("${taken.title || slug}"). Should that page be changed instead, or the new page get another address?`; }
        else if (!it.newPage.fromUrl && it.newPage.content.length < 40) { it.action = "person"; it.owner = "content"; it.reason = "The new page's content was not given - someone needs to write it."; }
      }
      if (it.action !== "do" && !it.owner) it.owner = "engineer";
      if (it.action === "question" && !it.question) it.question = it.reason || `Please clarify: ${it.quote.slice(0, 200)}`;
      if (it.action === "person" && !it.reason) it.reason = "Needs a person.";
      finishNeeds(it);
      items.push(it);
      continue;
    }
    // One more of something the page has: the sender's own words, or a person writes them.
    if (it.kind === "add-item") {
      const ni = raw.newItem && typeof raw.newItem === "object" ? raw.newItem : {};
      it.newItem = { content: str(ni.content || "", 4000) };
      if (it.action === "do" && it.newItem.content.length < 3) { it.action = "person"; it.owner = "content"; it.reason = "The words for the new item were not given - someone needs to write them."; it.needs = it.needs || { type: "text", what: "the words for the new item", options: [] }; }
    }
    // Which menu item, by name, and what happens to it: the editor finds it in code
    // (lib/gitops/menu-ops.js) instead of a model rewriting every menu on the site.
    if (it.kind === "menu" && raw.menu && typeof raw.menu === "object") {
      const op = str(raw.menu.op, 20).toLowerCase();
      if (["remove", "rename", "relink", "add", "move"].includes(op)) {
        it.menu = { op, label: str(raw.menu.label, 120), under: str(raw.menu.under, 120), menu: str(raw.menu.menu, 120), to: str(raw.menu.to, 300) };
      }
    }
    // "Remove the highlighted text" + the passage copied as it is: read as new text it is
    // the same as the old, and the run would call it already done (Gig Harbor TED 95343
    // item 9, Sculptra FAQ). Removing the whole passage is not what was asked either, so
    // without the marked words it is a question. With no highlight, the passage goes.
    if (it.action === "do" && it.literal && REMOVE_ASK.test(it.quote) && it.replaces && sameWords(it.replaces, it.literal)) {
      if (MARKED.test(it.quote)) {
        it.action = "question"; it.owner = "engineer";
        it.question = `Which words of this passage should be removed - the whole passage, or only the highlighted part? Please quote them: "${it.literal.slice(0, 160)}${it.literal.length > 160 ? "..." : ""}"`;
      } else {
        it.replaces = it.literal; it.literal = "";
      }
    }
    if (NEVER_DO[it.kind] && it.action === "do") {
      it.action = it.kind === "question" ? "question" : "person";
      it.owner = it.owner || NEVER_DO[it.kind];
      it.reason = it.reason || "This needs a person — the tool does not make this kind of change.";
    }
    // Checked in code too, because the model can be talked round: a blocked
    // item is for a person, with the reason; a risky allowed one is flagged
    // for the task's creator to check.
    const blocked = GUARD.blockedReason(it, { relaxed });
    if (blocked) { it.action = "person"; it.owner = "engineer"; it.reason = blocked; it.blocked = true; it.needs = null; it.embed = false; }
    else if (it.action === "do") { const flag = GUARD.flagReason(it); if (flag) it.flag = flag; }
    if (it.action === "do" && !it.pages.length) {
      it.action = "question";
      it.owner = it.owner || "engineer";
      it.question = it.unknownPages.length
        ? `Which page is meant? "${it.unknownPages.join('", "')}" is not a page on the site.`
        : "Which page should this change be made on?";
      if (it.unknownPages.length) it.codeAsk = "page";
    }
    if (it.action !== "do" && !it.owner) it.owner = NEVER_DO[it.kind] || "engineer";
    if (it.action === "question" && !it.question) it.question = it.reason || `Please clarify: ${it.quote.slice(0, 200)}`;
    if (it.action === "person" && !it.reason) it.reason = "Needs a person.";
    finishNeeds(it);
    items.push(it);
  }
  // New pages: up to four per request, each at its own address. More than four -
  // none is built and the sender picks four first; two at one address - asked.
  const newPages = items.filter((i) => i.kind === "new-page" && i.action === "do");
  if (newPages.length > MAX_NEW_PAGES) {
    for (const it of newPages) {
      it.action = "question"; it.owner = "engineer";
      it.question = `This request asks for ${newPages.length} new pages; up to ${MAX_NEW_PAGES} are created per request. Which ${MAX_NEW_PAGES} should be created first?`;
      it.needs = defaultNeeds(it);
      it.codeAsk = "new-pages";
    }
    // Nor a menu link to a page that is not being built.
    const paths = newPages.map((i) => i.newPage.path).filter(Boolean);
    for (const it of items) {
      if (it.kind !== "menu" || it.action !== "do") continue;
      const said = `${it.quote} ${it.instruction} ${it.literal} ${it.title}`;
      if (!paths.some((p) => said.includes(p) || said.includes(p.replace(/\/$/, "")))) continue;
      it.action = "question"; it.owner = "engineer";
      it.question = "The menu link waits for the new pages: which pages should be created first?";
      it.needs = defaultNeeds(it);
      it.codeAsk = "menu-wait";
    }
  } else {
    const seen = new Map();
    for (const it of newPages) {
      const first = seen.get(it.newPage.path);
      if (!first) { seen.set(it.newPage.path, it); continue; }
      for (const x of [first, it]) {
        x.action = "question"; x.owner = "engineer";
        x.question = `"${first.newPage.title}" and "${it.newPage.title}" would both be at ${it.newPage.path}. What address should each page have?`;
        x.needs = defaultNeeds(x);
      }
    }
  }
  settleCodeQuestions(items, pages, answers);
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

// ---- Questions this code asks, and the team's answers to them -----------------
// "Which page is meant? ... is not a page on the site" and "up to 4 new pages per
// request" are asked by the code above, not by the model. The team's answer went
// into the request and the model read it, but the code then asked the same thing
// again whatever the answer said: a blog post (the page list holds pages and
// service pages, not posts) or a page this same request creates is never "a page
// on the site" (TED 100620 c.135931, 1 Dec 2026: "asking the same question again
// and again"). Now an answered question is settled here: the answer names a page,
// or the new pages to make first, and the item runs; otherwise it goes to a
// person with the answer beside it, and is not asked again.

/** The team's answers carried in a request: [{q, a}], from every ANSWERS FROM THE TEAM block. */
function teamAnswers(text) {
  const s = String(text || "");
  const at = s.indexOf("ANSWERS FROM THE TEAM");
  if (at < 0) return [];
  const re = /(?:^|\n)- Question: (.+)\n {2}Answer[^:\n]*: ([\s\S]*?)(?=\n- Question: |\n\nANSWERS FROM THE TEAM|$)/g;
  return [...s.slice(at).matchAll(re)].map((m) => ({ q: m[1].trim(), a: m[2].trim() }));
}
const flat = (v) => String(v || "").toLowerCase().replace(/\s+/g, " ").trim();
// Addresses in an answer: full links and "/some-page/" paths.
const pathsIn = (a) => [...String(a || "").matchAll(/https?:\/\/[^\s"'<>)]+|\/[a-z0-9][a-z0-9\-_/]*\/?/gi)].map((m) => m[0]);

function settleCodeQuestions(items, pages, answers) {
  const newPages = items.filter((i) => i.kind === "new-page" && i.newPage && i.newPage.path);
  const toPerson = (it, reason) => {
    Object.assign(it, { action: "person", owner: it.owner || "engineer", reason, question: "", needs: null, codeAsk: "", embed: false });
  };
  // A change on a page this same request creates is not "which page is meant":
  // it is made once that page exists.
  for (const it of items) {
    if (it.codeAsk !== "page" || it.unknownPages.length !== 1) continue;
    const np = newPages.find((n) => matchPage(it.unknownPages[0], [{ path: n.newPage.path, slug: slugOf(n.newPage.path) }]));
    if (np) toPerson(it, `"${np.newPage.path}" is the new page this request creates. This change is made on it once it exists: run the request again after it is built.`);
  }
  if (!(answers || []).length) return;
  const answerTo = (test) => answers.find((x) => test(flat(x.q)));

  // Which page is meant: a page the answer names runs; anything else is a person's.
  for (const it of items) {
    if (it.codeAsk !== "page") continue;
    const ans = answerTo((q) => q.includes("is not a page on the site") && it.unknownPages.every((u) => q.includes(flat(u))));
    if (!ans) continue;
    const hit = [...new Set(pathsIn(ans.a).map((p) => matchPage(p, pages)).filter(Boolean))];
    if (hit.length) {
      Object.assign(it, { action: "do", owner: "", question: "", pages: hit, unknownPages: [], codeAsk: "",
        assumption: `${it.assumption ? it.assumption + " " : ""}The page, from the team's answer: ${hit.join(", ")}.` });
      finishNeeds(it);
    } else {
      toPerson(it, `"${it.unknownPages.join('", "')}" is not a page the tool can edit (blog posts, and pages not on the beta site, are changed by hand). The team's answer: "${ans.a.slice(0, 240)}"`);
    }
  }

  // Which new pages first: the ones the answer names (else the first ones asked), up to the limit.
  const waiting = items.filter((i) => i.codeAsk === "new-pages");
  const pick = waiting.length ? answerTo((q) => /new pages; up to \d+ are created per request/.test(q)) : null;
  if (!pick) return;
  const a = flat(pick.a);
  const named = waiting.filter((i) => [i.newPage.title, slugOf(i.newPage.path).replace(/-/g, " "), i.newPage.path]
    .some((t) => flat(t).length > 2 && a.includes(flat(t))));
  const chosen = (named.length ? named : waiting).slice(0, MAX_NEW_PAGES);
  for (const it of waiting) {
    if (chosen.includes(it)) {
      Object.assign(it, { action: "do", owner: "", question: "", codeAsk: "",
        assumption: `${it.assumption ? it.assumption + " " : ""}${named.length ? "Chosen by the team to be created first." : `The team's answer named none of the new pages, so the first ${MAX_NEW_PAGES} asked for are created.`}` });
      finishNeeds(it);
    } else {
      toPerson(it, `Not among the ${MAX_NEW_PAGES} new pages chosen to be created first (the team's answer: "${pick.a.slice(0, 200)}"). Run the request again once those are built.`);
    }
  }
  // A menu link that waited for the new pages runs when its page is being made.
  for (const it of items) {
    if (it.codeAsk !== "menu-wait") continue;
    const said = `${it.quote} ${it.instruction} ${it.literal} ${it.title}`;
    if (chosen.some((n) => said.includes(n.newPage.path) || said.includes(n.newPage.path.replace(/\/$/, "")))) {
      Object.assign(it, { action: "do", owner: "", question: "", codeAsk: "" });
      finishNeeds(it);
    } else toPerson(it, "Its page is not among the new pages created first. Run the request again once it is built.");
  }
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
  // im.n: the picture's number in the request. Photos from a zip or Drive folder are
  // not attached one by one (their contact sheet is), so the attached numbers can skip.
  const shots = (req.images || []).map((im, i) => { const size = imageSize(im.buf); return { n: im.n || i + 1, ...(size || {}), device: screenshotDevice(size) }; });
  const prompt = buildPrompt({ ...req, imageCount: (req.images || []).length, shots, imageNumbers: shots.map((s) => s.n) });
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
  const out = normalize(parsed, req.pages || [], Math.max((req.images || []).length, Number(req.maxPicture) || 0), shots, { relaxed: !!req.relaxed, answers: teamAnswers(req.text) });
  const linkText = (req.links || []).map((l) => (typeof l === "string" ? l : (l && (l.url || l.href)) || "")).join("\n");
  checkSourced(out.items, req.siteFacts, [req.title, req.text, req.referenceContext, linkText].filter(Boolean).join("\n"), { pages: req.pages, liveUrl: req.liveUrl });
  out.shots = shots.map(({ n, w, h, device }) => ({ n, w, h, device }));
  return out;
}

// Everything the site was read to show, as one lower-case string, and every address in it.
function siteFactsHaystack(siteFacts) {
  const words = [], urls = new Set();
  const addUrl = (u) => { if (u) urls.add(String(u).replace(/\/+$/, "").toLowerCase()); };
  for (const l of [...((siteFacts && siteFacts.booking) || []), ...((siteFacts && siteFacts.ctas) || [])]) { words.push(l.label); addUrl(l.url); }
  for (const p of (siteFacts && siteFacts.pages) || []) {
    words.push(...(p.headings || []), ...(p.hours || []), ...(p.phones || []), ...(p.emails || []), ...(p.addresses || []));
    for (const l of [...(p.links || []), ...((p.header && p.header.links) || []), ...((p.footer && p.footer.links) || [])]) { words.push(l.label); addUrl(l.url); }
    if (p.footer) words.push(...(p.footer.hours || []), ...(p.footer.phones || []));
    for (const i of p.images || []) { addUrl(i.src); words.push(i.alt); }
  }
  return { text: words.filter(Boolean).join(" \n ").toLowerCase(), urls };
}
const squash = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * A value said to come from the site must be on it. The check made up opening
 * hours and credited the footer ("Mon-Fri: 9AM-6PM, Sat: 10AM-4PM" for a site that
 * shows "Daily: 9AM-6PM" - Fresh Faces, 12 Nov): a "do" item whose "site …" value
 * cannot be found in what was read becomes a question that shows what the site has.
 *
 * A value the sender gave is not made up, whatever the model called its source:
 * the new Podium booking link (Gretchen TED 94688), the Mangomint link (Pure
 * Beauty 97729) were asked about as "not found on the site". So a link or value
 * in the request (requestText, or the item's own quote) passes. "mailto:" and
 * "tel:" are dropped before the compare: the site lists the address itself
 * (Derm Institute 97727, "mailto:info@derminstituteofwmi.com").
 */
const URL_RE = /https?:\/\/[^\s'"<>)\]]+/g;
const normUrl = (u) => String(u).replace(/[.,;]+$/, "").replace(/\/+$/, "").toLowerCase();
/**
 * The site's own pages count too, not only the links on the few pages read
 * (opts.pages: the inventory, opts.liveUrl: the site). Gretchen TED 94688: the
 * Andover menu's Reviews went to /reviews/ - the very bug reported - so
 * /reviews-andover/ was on no page read and was asked about as "not found",
 * though the page exists. A link to a page that is not there but whose words
 * name exactly one page that is ("/andover-reviews/" -> /reviews-andover/) is
 * that page; several such pages are offered as the choices.
 */
function sitePages(pages, liveUrl) {
  let origin = "", host = "";
  try { const u = new URL(liveUrl); origin = u.origin; host = u.host.replace(/^www\./, "").toLowerCase(); } catch (_) { /* no site address */ }
  const listed = (pages || []).filter((p) => p && typeof p.path === "string" && p.path.startsWith("/"));
  const parts = (u) => {
    try { const x = new URL(u); return { host: x.host.replace(/^www\./, "").toLowerCase(), path: (x.pathname.replace(/\/+$/, "") + "/").toLowerCase() }; } catch (_) { return null; }
  };
  const own = (u) => { const p = parts(u); return host && p && p.host === host ? p : null; };
  return {
    has: (u) => { const p = own(u); return !!p && listed.some((x) => x.path.toLowerCase() === p.path); },
    near: (u) => {
      const p = own(u);
      if (!p) return [];
      const want = p.path.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
      if (!want.length) return [];
      return listed.filter((x) => { const have = new Set(x.path.toLowerCase().split(/[^a-z0-9]+/)); return want.every((w) => have.has(w)); })
        .map((x) => origin + x.path);
    },
  };
}
function swapUrl(s, bad, good) {
  return String(s || "").replace(URL_RE, (m) => (normUrl(m) === bad ? good : m));
}
function checkSourced(items, siteFacts, requestText = "", { pages = [], liveUrl = "" } = {}) {
  if (!siteFacts || !(siteFacts.pages || []).length) return items;
  const hay = siteFactsHaystack(siteFacts);
  const flat = squash(hay.text);
  const site = sitePages(pages, liveUrl);
  for (const it of items || []) {
    if (it.action !== "do" || !/^\s*site\b/i.test(it.source || "")) continue;
    const said = `${requestText || ""}\n${it.quote || ""}`;
    const saidUrls = [...said.matchAll(URL_RE)].map((m) => normUrl(m[0]));
    const saidFlat = squash(said);
    // The sender's link, perhaps cut at its query string by the model, or the reverse.
    const given = (u) => saidUrls.some((s) => s === u || s.startsWith(u) || u.startsWith(s));
    const urls = [...`${it.literal} ${it.source}`.matchAll(URL_RE)].map((m) => normUrl(m[0]));
    const badUrl = urls.find((u) => !hay.urls.has(u) && !given(u) && !site.has(u));
    const raw = it.literal && !/^https?:\/\//i.test(it.literal.trim()) ? it.literal : "";
    const value = String(raw).trim().replace(/^(?:mailto|tel|sms):/i, "");
    const badValue = value && squash(value).length >= 4 && !flat.includes(squash(value)) && !saidFlat.includes(squash(value));
    if (!badUrl && !badValue) continue;
    const near = badUrl && !badValue ? site.near(badUrl) : [];
    if (near.length === 1) {
      it.literal = swapUrl(it.literal, badUrl, near[0]);
      if (it.instruction) it.instruction = swapUrl(it.instruction, badUrl, near[0]);
      it.source = `site page list: ${near[0]}`;
      continue;
    }
    const what = badUrl || value;
    it.action = "question";
    it.owner = it.owner || "engineer";
    it.question = `For "${it.title}": "${String(what).slice(0, 160)}" was not found on the site, so it was not used. ${near.length > 1 ? "Which of these pages is it?" : "What should it be?"}`
      + (/hour|timing|open/i.test(`${it.quote} ${it.title}`) ? ` The site shows: ${hoursSeen(siteFacts) || "no opening hours"}.` : "");
    it.needs = near.length > 1 ? { type: "choice", what: "the right page", options: near.slice(0, 8) }
      : { type: badUrl ? "link" : "text", what: "the right value", options: [] };
    it.reason = `the value it found ("${String(what).slice(0, 80)}") is not on the site`;
    it.source = "";
    it.literal = "";
  }
  return items;
}
const hoursSeen = (siteFacts) => [...new Set(((siteFacts && siteFacts.pages) || []).flatMap((p) => [...(p.hours || []), ...((p.footer && p.footer.hours) || [])]))].slice(0, 6).join("; ");

// A "do" item needs nothing; a question always says what its answer is; a
// person item keeps one only when the model named something the team can hand over.
function finishNeeds(it) {
  if (it.action === "do") it.needs = null;
  else if (it.action === "question" && !it.needs) it.needs = defaultNeeds(it);
  if (it.action !== "do") it.embed = false;
}

module.exports = { understand, buildPrompt, normalize, teamAnswers, settleCodeQuestions, checkSourced, NEEDS, parseJsonLoose, matchPage, slugOf, KINDS, ACTIONS, OWNERS, DEVICES, devicesFromWords, imageSize, screenshotDevice };
