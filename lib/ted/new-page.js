// A new page on a client's beta site, made from the site's own sections.
//
// "Create a Membership page: Basic includes …, Advanced includes …, Pro
// includes …" used to be a person's job: the revision pipeline could only
// change what a page already had. A new page is now built the way a person in
// Elementor would build it on a site that already has a design: copy sections
// that already exist on the site (a banner, a row of cards, the closing call to
// action) and put the new words in them. Nothing is designed from scratch, so
// the page is in the site's own fonts, colours, buttons and spacing - copied
// elements keep their Style settings. Only when no section on the site can hold
// part of the content does one new section get written, in the home page's
// fonts and colours.
//
// Three steps, each through a view the edit pipeline already validates:
//   1. structure - the new (empty) page's ::layout view, with the home page and
//      a few related pages as references: COPY <page>:<id> AT END, in order;
//   2. fit       - DUPLICATE / REMOVE so a row of four cards holds three plans;
//   3. words     - the page's ::doc view, every copied block rewritten with the
//      sender's content (never invented - no prices or claims not given).
// Then a check: the page's title and every key term (each plan's name) must be
// in the page's words, or the page is not offered as done.
//
// The model call is injected (`call(parts, opts)` -> text), so this file has no
// network and no TED; the caller commits, deploys and reports.
"use strict";
const fs = require("fs");
const path = require("path");
const GJ = require("../../gitops-json");
const LAYOUT = require("../../gitops-layout");

const RES = "resources";
const readJson = (abs) => JSON.parse(fs.readFileSync(abs, "utf8"));
const writeJson = (abs, obj) => { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, JSON.stringify(obj, null, 4) + "\n"); };

// Every page in the repository: { dir (repo-relative), slug, title, gitId }.
function sitePages(root) {
  const out = [];
  const base = path.join(root, RES, "pages");
  let dirs = [];
  try { dirs = fs.readdirSync(base); } catch (_) { return out; }
  for (const d of dirs) {
    try {
      const r = readJson(path.join(base, d, "resource.json"));
      if (String(r.status || "publish") !== "publish") continue;
      if (!fs.existsSync(path.join(base, d, "elementor.json"))) continue;
      out.push({ dir: `${RES}/pages/${d}`, slug: d, title: String(r.title || d), gitId: String(r.git_id || "") });
    } catch (_) { /* unreadable page: not offered */ }
  }
  return out;
}

// The front page's folder name (site.json's front_page_git_id, else "home").
function frontSlug(root, pages = sitePages(root)) {
  let front = "";
  try { front = String(readJson(path.join(root, RES, "site.json")).front_page_git_id || ""); } catch (_) { /* no site.json */ }
  const hit = front && pages.find((p) => p.gitId === front);
  return hit ? hit.slug : (pages.find((p) => p.slug === "home") || {}).slug || "";
}

// Pages a new page may take sections from: the front page first, then pages
// whose name shares words with the new page's, then the usual content pages.
// Legal, test and thank-you pages carry nothing worth copying.
const SKIP_PAGE = /privacy|terms|policy|polic|thank|404|test|cart|checkout|account|shop|sitemap|g99-media/i;
const USEFUL_PAGE = /about|service|treatment|membership|pricing|price|package|special|offer|plan|faq|contact|wellness|skin|laser|injectable/i;
function referencePages(root, title, max = 6) {
  const pages = sitePages(root);
  const front = frontSlug(root, pages);
  const words = new Set(String(title || "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));
  const score = (p) => {
    const t = `${p.slug} ${p.title}`.toLowerCase();
    let s = 0;
    for (const w of words) if (t.includes(w)) s += 5;
    if (USEFUL_PAGE.test(t)) s += 2;
    return s;
  };
  const rest = pages.filter((p) => p.slug !== front && !SKIP_PAGE.test(`${p.slug} ${p.title}`))
    .map((p) => ({ p, s: score(p) })).sort((a, b) => b.s - a.s || a.p.slug.localeCompare(b.p.slug));
  return [front, ...rest.slice(0, Math.max(0, max - 1)).map((x) => x.p.slug)].filter(Boolean);
}

// The site's look in a few lines: the kit's global colours and fonts, and what
// the front page actually uses most (a site whose globals were never set still
// has a home page). For the model, and for the one section written from scratch.
function siteStyle(root) {
  const facts = { colors: {}, fonts: {}, used: { fonts: {}, colors: {}, buttons: {} } };
  try {
    const tdir = path.join(root, RES, "templates");
    for (const d of fs.readdirSync(tdir)) {
      let r; try { r = readJson(path.join(tdir, d, "resource.json")); } catch (_) { continue; }
      if (!r.is_active_kit) continue;
      const s = (readJson(path.join(tdir, d, "elementor.json")).document_settings) || {};
      for (const c of s.system_colors || []) if (c && c.color) facts.colors[c.title || c._id] = c.color;
      for (const t of s.system_typography || []) if (t && t.typography_font_family) facts.fonts[t.title || t._id] = t.typography_font_family;
    }
  } catch (_) { /* no kit */ }
  const front = frontSlug(root);
  const f = front && LAYOUT.docFileFor(root, front);
  if (f) {
    const bump = (m, k) => { if (k) m[k] = (m[k] || 0) + 1; };
    (function walk(list) {
      for (const el of list || []) {
        const s = el && el.settings && typeof el.settings === "object" ? el.settings : {};
        for (const [k, v] of Object.entries(s)) {
          if (typeof v !== "string") continue;
          if (/typography_font_family$/.test(k)) bump(facts.used.fonts, v);
          else if (/(^|_)(title_color|text_color|color)$/.test(k) && /^#[0-9a-f]{3,8}$/i.test(v)) bump(facts.used.colors, v.toUpperCase());
          if (el.widgetType === "button" && /^(background_color|button_text_color)$/.test(k)) bump(facts.used.buttons, `${k}=${v}`);
        }
        walk(el && el.elements);
      }
    })(readJson(f).elements);
  }
  const top = (m, n) => Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n).map((x) => x[0]);
  return {
    colors: facts.colors, fonts: facts.fonts,
    homeFonts: top(facts.used.fonts, 3), homeColors: top(facts.used.colors, 6), homeButtons: top(facts.used.buttons, 4),
    text() {
      const lines = [];
      if (Object.keys(this.colors).length) lines.push("Global colours: " + Object.entries(this.colors).map(([k, v]) => `${k} ${v}`).join(", "));
      if (Object.keys(this.fonts).length) lines.push("Global fonts: " + Object.entries(this.fonts).map(([k, v]) => `${k} ${v}`).join(", "));
      if (this.homeFonts.length) lines.push("Fonts the home page uses most: " + this.homeFonts.join(", "));
      if (this.homeColors.length) lines.push("Text colours the home page uses most: " + this.homeColors.join(", "));
      if (this.homeButtons.length) lines.push("Home page buttons: " + this.homeButtons.join(", "));
      return lines.join("\n") || "(no style facts could be read - use the reference pages' own sections)";
    },
  };
}

// The new page's two files, with no sections yet. The page settings follow the
// site's other pages (most hide the WordPress title, the design shows its own).
function createShell(root, { title, slug }) {
  const pages = sitePages(root);
  const dir = `${RES}/pages/${slug}`;
  if (fs.existsSync(path.join(root, dir))) throw new Error(`a page folder "${slug}" already exists`);
  const sample = pages.find((p) => p.slug !== frontSlug(root, pages) && !SKIP_PAGE.test(p.slug)) || pages[0];
  let ds = {}, version = "3";
  if (sample) {
    try {
      const d = readJson(path.join(root, sample.dir, "elementor.json"));
      ds = { ...(d.document_settings || {}) };
      delete ds.custom_css;            // copied sections bring the CSS they need
      version = d.elementor_version || version;
    } catch (_) { /* defaults */ }
  }
  writeJson(path.join(root, dir, "resource.json"), {
    schema_version: 1, git_id: `page-${slug}-g99new`, type: "page", slug, public_url: `{{SITE_URL}}/${slug}/`,
    title, status: "publish", publication_approved: true, excerpt: "", menu_order: 0, content: "", builder: "elementor",
  });
  writeJson(path.join(root, dir, "elementor.json"), { schema_version: 1, elementor_version: version, document_settings: ds, elements: [] });
  return dir;
}

const fence = (t) => String(t || "").replace(/^\s*```[a-z]*\s*\n?/i, "").replace(/\n?```\s*$/, "").trim();

function structurePrompt(np, view, style) {
  return [
    "You are building ONE NEW PAGE on an existing Elementor website, using ONLY sections that already exist on the site.",
    `The new page: "${np.title}" at ${np.path}. What it must say (the sender's own words - all of it must fit on the page):`,
    "-----", np.content, "-----",
    "",
    "Below is the new page's layout view. The page has NO sections yet. Under it are REFERENCE pages of this site: their sections, each with an id.",
    "Choose sections to copy, top to bottom, and write one command per section at the end:",
    "  COPY <page>:<id> AT END",
    "Rules:",
    "- Copy TOP-LEVEL sections only (the lines that are not indented), from the reference pages.",
    "- Order: a banner/heading section that suits a page title first; then, if the content opens with an introduction, a heading-and-text section for it; then the plans; the closing call to action last.",
    "- Start with a banner/heading section that suits a page title. Then sections that can hold the content: for N plans or packages, ONE row of cards (any row of 2 or more similar boxes - service cards, icon boxes, price boxes) - pick the one whose card count is closest to N. For plain text, a heading-and-text section. End with the site's closing call-to-action section if the pages use one.",
    "- ALL the plans or packages go in that ONE row, all looking the same. If it has fewer boxes than plans, still copy it: the next step adds boxes. Never put a leftover plan into a second, different section.",
    "- Never copy: the header or footer, forms, maps, team bios, reviews/testimonial sliders, galleries, or sections that only make sense on their own page.",
    "- Copy as few sections as the content needs (usually 2 to 5). Words and card counts are fixed in later steps - choose by SHAPE, not by what they say now.",
    "- If NO section on any reference page can hold part of the content (for example no row of boxes for the plans), add the line  NONE: <what is missing>  instead of a COPY for that part.",
    "",
    "The site's look, for judging which sections suit:", style.text(),
    "",
    "Return the view exactly as given with your commands under COMMANDS:.",
    "",
    view,
  ].join("\n");
}

function fitPrompt(np, view) {
  return [
    `This is the structure of the new page "${np.title}", made of sections copied from other pages. Make it hold exactly this content:`,
    "-----", np.content, "-----",
    "Fix the COUNTS only: one card/box per plan or item, ALL plans as cards in the SAME row. To get another card, DUPLICATE an existing card in that row (the copy goes right after it). To drop a card or a section the content does not need (e.g. one that was meant to hold a plan but is a different design), REMOVE it with CONTAINING \"words inside it\".",
    "Write ids without brackets: DUPLICATE 32b4376, not DUPLICATE [32b4376].",
    "Do not change words here - they are rewritten next. If the counts already fit, write the single line NO CHANGES under COMMANDS:.",
    "Return the view with your commands under COMMANDS:.",
    "",
    view,
  ].join("\n");
}

function wordsPrompt(np, view) {
  return [
    `This is the editable text of a NEW page, "${np.title}" (${np.path}). It was built by copying sections from other pages of the same website, so every block still holds THOSE pages' words.`,
    "Rewrite the words so the whole page presents this content - the sender's own words:",
    "-----", np.content, "-----",
    "Rules:",
    "- Use ONLY the content above. Never invent prices, numbers, benefits, claims, reviews or names that are not in it. Tidy wording into headings, short paragraphs and lists; do not add marketing copy.",
    `- The page's main heading is "${np.title}".`,
    "- Each card/box gets one plan or item: its name as the card heading, its price if given, what it includes as its text or list. Every card is filled the same way.",
    "- Something that applies to ALL plans (a commitment, terms, how to join) is said ONCE - in the section's heading/intro text or a text below the cards - never inside one plan's card and never repeated per card.",
    "- A divider is a line: never write words into it. A plan's price goes in its card heading (\"Basic - $99 per month\").",
    "- A card's list holds only that plan's own items - never the note for all plans, never a button label.",
    "- Every block that still talks about another page's subject must be rewritten with this page's content - or, if nothing in the content fits it, replaced with a short line taken from the content (e.g. the page title or \"Choose the plan that suits you\" only when that is in the spirit of the content).",
    "- Buttons: keep a general label that still fits (\"Book Now\", \"Contact Us\", \"Book a Consultation\"); change one that names another service.",
    "- Inside a block whose key is \"html\", change only the visible words.",
    "- Return the WHOLE view, every marker exactly as given.",
    "",
    view,
  ].join("\n");
}

// One new section, for content no section on the site could hold: an HTML
// widget in a full-width container, written in the site's fonts and colours.
async function writeFallbackSection(np, missing, style, call) {
  const html = fence(await call([{ text: [
    `Write ONE responsive HTML section (no <html>/<head>/<body>, no <script>, inline <style> scoped to a class "g99np-${np.path.replace(/[^a-z0-9]/g, "")}") for a page "${np.title}" on an existing website.`,
    `It must present this part of the content: ${missing}. The sender's content:`,
    "-----", np.content, "-----",
    "Use ONLY that content - never invent prices, benefits or claims. Plans or packages: one card each, side by side on desktop, stacked on phones.",
    "Match the website exactly - use these fonts and colours, nothing else:", style.text(),
    "Return only the HTML.",
  ].join("\n") }], { temperature: 0.2, maxOutputTokens: 8000 }));
  if (!/<[a-z]/i.test(html) || /<script/i.test(html)) throw new Error("the new section came back without usable HTML");
  return html;
}

// ---- one card per plan, in code ---------------------------------------------------
// The count is known (one card per key term: Basic, Advanced, Pro), so it is
// fixed here, not by a model: on the trial a right REMOVE was refused for
// quoting "flip-box" instead of words inside the card, and six flip boxes
// carried three plans and three fillers.
// A card's shape: its element types, top to bottom. Cards in one row share it.
const shapeOf = (el) => `${el.elType}:${el.widgetType || ""}(${(el.elements || []).map(shapeOf).join(",")})`;
// The row that holds the cards: the element with the most children of one shape
// (two or more), the one nearest the wanted count winning a tie.
function cardRow(elements, want) {
  let best = null;
  (function walk(list, parent) {
    for (const el of list || []) {
      const kids = el.elements || [];
      if (kids.length >= 2) {
        const groups = new Map();
        for (const k of kids) { const s = shapeOf(k); groups.set(s, (groups.get(s) || 0) + 1); }
        const [shape, n] = [...groups.entries()].sort((a, b) => b[1] - a[1])[0];
        if (n >= 2) {
          const cand = { el, shape, n, cards: kids.filter((k) => shapeOf(k) === shape) };
          if (!best || Math.abs(n - want) < Math.abs(best.n - want) || (Math.abs(n - want) === Math.abs(best.n - want) && n > best.n)) best = cand;
        }
      }
      walk(kids, el);
    }
  })(elements, null);
  return best;
}
function fitCards(doc, want) {
  const row = cardRow(doc.elements, want);
  if (!row || row.n === want) return row ? { row: row.el.id, from: row.n, to: want } : null;
  const taken = new Set((JSON.stringify(doc).match(/"id"\s*:\s*"([^"]+)"/g) || []).map((s) => s.replace(/.*"([^"]+)"$/, "$1")));
  const fresh = () => { let x; do { x = Math.random().toString(16).slice(2, 9); } while (taken.has(x) || !/[a-f]/.test(x)); taken.add(x); return x; };
  const kids = row.el.elements;
  if (row.n > want) {
    for (const c of row.cards.slice(want)) kids.splice(kids.indexOf(c), 1);
  } else {
    const last = row.cards[row.cards.length - 1];
    for (let i = row.n; i < want; i++) {
      const copy = JSON.parse(JSON.stringify(last));
      (function renew(n) { n.id = fresh(); (n.elements || []).forEach(renew); })(copy);
      kids.splice(kids.indexOf(last) + 1 + (i - row.n), 0, copy);
    }
  }
  return { row: row.el.id, from: row.n, to: want };
}

// A copied list keeps its row count: Basic's two features in a box that had five
// left three rows with an icon and no words (trial, 2026-10-12). After the words
// step, a list row whose text fields are all empty goes. Accordions, tabs and
// carousels pair each row with a child element, so they are never touched here.
const ROW_TEXT = ["text", "title", "item_title", "item_description", "description", "content", "tab_title", "tab_content", "price", "item_text"];
const PAIRED_WIDGET = /^nested-/;
function pruneEmptyRows(doc) {
  let removed = 0;
  (function walk(list) {
    for (const el of list || []) {
      const s = el && el.settings;
      if (el && el.elType === "widget" && s && typeof s === "object" && !PAIRED_WIDGET.test(el.widgetType || "")) {
        for (const [k, v] of Object.entries(s)) {
          if (!Array.isArray(v) || !v.length || !v.every((r) => r && typeof r === "object" && !Array.isArray(r))) continue;
          const fields = ROW_TEXT.filter((f) => v.some((r) => typeof r[f] === "string"));
          if (!fields.length) continue;
          const kept = v.filter((r) => fields.some((f) => String(r[f] || "").replace(/<[^>]*>|&nbsp;/g, "").trim()));
          if (kept.length && kept.length < v.length) { removed += v.length - kept.length; s[k] = kept; }
        }
      }
      walk(el && el.elements);
    }
  })(doc.elements);
  return removed;
}

// Two cards in one row with the very same words are never what was asked:
// "Bridal Party Package - $1,200" twice on /bridal-packages/ (TED 92869, 28 Oct),
// a fourth card for three packages, filled with the last one again. After the
// words step, a card that repeats an earlier card of its row word for word goes.
function dropDuplicateCards(doc) {
  const textOf = (el) => {
    const out = [];
    (function w(n) {
      const s = (n && n.settings) || {};
      for (const k of ["title", "editor", "text", "title_text", "description_text", "price"]) if (typeof s[k] === "string") out.push(s[k]);
      for (const c of (n && n.elements) || []) w(c);
    })(el);
    return norm(out.join(" "));
  };
  let removed = 0;
  (function walk(list) {
    for (const el of list || []) {
      const kids = (el && el.elements) || [];
      const cards = kids.filter((k) => k && k.elType === "container" && (k.elements || []).length);
      if (cards.length >= 2) {
        const seen = new Set();
        for (const c of cards) {
          const t = textOf(c);
          if (t.length < 8) continue;
          if (seen.has(t)) { kids.splice(kids.indexOf(c), 1); removed++; } else seen.add(t);
        }
      }
      walk(kids);
    }
  })(doc.elements);
  return removed;
}

// ---- rules the model was told and broke, kept in code (prodteam run, 2026-10-12) ----
const norm = (s) => String(s || "").toLowerCase().replace(/<[^>]*>|&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/[^a-z0-9$%]+/g, " ").trim();
const wordsOf = (s) => norm(s).split(" ").filter((w) => w.length >= 3 || /\d/.test(w));

// The plans to make cards for: the key terms that are not the page's own name
// ("Membership Plans" came back as a key term next to Basic, Advanced and Pro,
// and the page got four cards - the fourth filled with the terms).
function planNames(np) {
  // A page copied from the live site (lib/ted/live-copy.js) has no plans: its key
  // terms are the headings it must show, not cards to make.
  if (np && np.copiedFrom) return [];
  const title = norm(np && np.title);
  return [...new Set(((np && np.keyTerms) || []).map((t) => String(t).trim()).filter(Boolean))]
    .filter((t) => { const n = norm(t); return n && n !== title && !title.includes(n) && !n.includes(title); });
}

// Prices and percentages the sender gave: each must be readable on the page.
function figuresOf(content) {
  return [...new Set((String(content || "").match(/\$\s?\d[\d,]*(?:\.\d+)?|\d+(?:\.\d+)?\s?%/g) || []).map((x) => x.replace(/\s+/g, "")))];
}

// A divider shows its words only in its "line with text" look. "$99 per month"
// written into a plain line divider was in the file and on no screen; it goes
// into the heading above it in the same box ("Basic - $99 per month").
function dividerTextToHeading(doc) {
  let moved = 0;
  (function walk(list) {
    for (const el of list || []) {
      const kids = (el && el.elements) || [];
      kids.forEach((d, i) => {
        if (!d || d.widgetType !== "divider" || !d.settings) return;
        const text = String(d.settings.text || "").trim();
        if (!text || /^divider$/i.test(text) || d.settings.look === "line_text") return;
        const h = kids.slice(0, i).reverse().find((x) => x && x.widgetType === "heading" && x.settings);
        if (h && !norm(h.settings.title).includes(norm(text))) h.settings.title = `${String(h.settings.title || "").trim()} - ${text}`;
        delete d.settings.text;
        moved++;
      });
      walk(kids);
    }
  })(doc.elements);
  return moved;
}

// Each card's list says only what the sender wrote for THAT plan: Basic's card
// carried "12-month commitment", "Cancel anytime after 12 months" (the note for
// all plans) and a "Book Now" row from the copied list. A row stays when most of
// its words are in the plan's own part of the content.
function groundCardRows(doc, np) {
  const plans = planNames(np);
  if (!plans.length) return 0;
  const lines = String(np.content || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const partFor = (plan) => {
    const p = norm(plan);
    const i = lines.findIndex((l) => norm(l).startsWith(p) || new RegExp(`(^| )${p.replace(/[$%]/g, "\\$&")}( |$)`).test(norm(l).slice(0, p.length + 40)));
    return i >= 0 ? lines[i] : "";
  };
  let removed = 0;
  const row = cardRow(doc.elements, plans.length);
  for (const card of (row && row.cards) || []) {
    const text = JSON.stringify(card);
    const heading = (function find(list) { for (const e of list || []) { if (e.widgetType === "heading" && e.settings) return e.settings.title; const f = find(e.elements); if (f) return f; } return ""; })(card.elements);
    const plan = plans.find((p) => norm(heading).includes(norm(p))) || plans.find((p) => norm(text).includes(norm(p)));
    const part = plan && partFor(plan);
    if (!part) continue;
    const have = new Set(wordsOf(part));
    (function walk(list) {
      for (const el of list || []) {
        const s = el && el.settings;
        if (el && el.elType === "widget" && s && Array.isArray(s.icon_list)) {
          const kept = s.icon_list.filter((r) => {
            const w = wordsOf(r && r.text);
            if (!w.length) return true;                       // empty rows: pruneEmptyRows
            return w.filter((x) => have.has(x)).length / w.length >= 0.6;
          });
          if (kept.length && kept.length < s.icon_list.length) { removed += s.icon_list.length - kept.length; s.icon_list = kept; }
        }
        walk(el && el.elements);
      }
    })(card.elements);
  }
  return removed;
}

// ---- the page's order, its notes and its buttons (prodteam run 2, 2026-10-12) ------
// The plans come straight after the banner (the user: the image-and-text section
// should come later). Done in code: the model put the intro before the plans.
// Only a title banner stays above the plans: a section with an image widget in
// it is a picture-and-words section, the one the user wants below them
// (membership-plans-3 started with the photo + "Choose the plan" + JOIN NOW
// section, and the plans came second).
const hasWidget = (el, type) => (el.elements || []).some((k) => k.widgetType === type || hasWidget(k, type));
const isBanner = (el) => !!el && !hasWidget(el, "image");
function orderPlansFirst(doc, want) {
  const row = cardRow(doc.elements, want);
  if (!row) return false;
  const top = doc.elements.findIndex((s) => s === row.el || JSON.stringify(s).includes(`"id":"${row.el.id}"`));
  const at = isBanner(doc.elements[0]) && top !== 0 ? 1 : 0;
  if (top <= at) return false;
  const [plans] = doc.elements.splice(top, 1);
  doc.elements.splice(at, 0, plans);
  return true;
}

// Every plan in one row on a computer. The site's own row may be built to wrap:
// prodteam's has three 40% boxes, so Pro sat alone under Basic and Advanced
// (runs 2 and 3) - with or without a change in the number of cards. Widths are
// set so the cards and the gaps between them fit; tablet and phone keep the
// site's own widths.
function fitDesktopRow(doc, want) {
  const row = cardRow(doc.elements, want);
  if (!row || row.n < 2) return null;
  const pct = row.cards.map((c) => c.settings && c.settings.width).filter((w) => w && w.unit === "%" && Number(w.size));
  if (pct.length !== row.cards.length) return null;
  const rs = row.el.settings || {};
  const gapPx = Number((rs.flex_gap && (rs.flex_gap.size ?? rs.flex_gap.column)) ?? 20) || 0;
  const rowPx = Number(rs.boxed_width && rs.boxed_width.size) || 1140;
  const gapsPct = (gapPx * (row.n - 1)) / rowPx * 100;
  if (pct.reduce((a, w) => a + Number(w.size), 0) + gapsPct <= 100.5) return null;
  const size = Math.floor(((100 - gapsPct) / row.n) * 100) / 100;
  for (const c of row.cards) c.settings.width = { ...c.settings.width, size };
  return { row: row.el.id, size };
}

// Lines of the content that belong to no plan and are not instructions to the
// tool: "All plans: 12-month commitment. Cancel anytime after 12 months." was
// nowhere on membership-plans-2. Each must be readable on the page.
const INSTRUCTION = /\b(please|create|page called|new page|do not add|don'?t add|add (it|this)|menu|should follow|existing design|beta site|at \/)/i;
function noteLines(np) {
  const plans = planNames(np).map(norm);
  const title = norm(np.title);
  return String(np.content || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    .filter((l) => !INSTRUCTION.test(l))
    .filter((l) => { const n = norm(l); return !plans.some((p) => new RegExp(`^(\\S+ )?${p.replace(/[$%]/g, "\\$&")}( |$)`).test(n)); })
    .filter((l) => { const w = wordsOf(l).filter((x) => !wordsOf(title).includes(x)); return w.length >= 2; });
}
const shownOn = (pageText, line) => { const have = new Set(wordsOf(pageText)); const w = wordsOf(line); return w.length && w.filter((x) => have.has(x)).length / w.length >= 0.6; };
// A missing note goes in a text block right after the plans, styled like the
// page's own text outside the cards.
function addMissingNotes(doc, np, pageText) {
  const missing = noteLines(np).filter((l) => !shownOn(pageText, l));
  if (!missing.length) return 0;
  const row = cardRow(doc.elements, planNames(np).length || 2);
  const cardIds = new Set(((row && row.cards) || []).flatMap((c) => JSON.stringify(c).match(/"id":"[^"]+"/g) || []));
  let sample = null;
  (function walk(list) { for (const e of list || []) { if (sample) return; if (e.widgetType === "text-editor" && !cardIds.has(`"id":"${e.id}"`)) sample = e; walk(e.elements); } })(doc.elements);
  const taken = new Set((JSON.stringify(doc).match(/"id"\s*:\s*"([^"]+)"/g) || []).map((s) => s.replace(/.*"([^"]+)"$/, "$1")));
  const fresh = () => { let x; do { x = Math.random().toString(16).slice(2, 9); } while (taken.has(x) || !/[a-f]/.test(x)); taken.add(x); return x; };
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const settings = { ...((sample && sample.settings) || {}), editor: missing.map((l) => `<p>${esc(l)}</p>`).join(""), align: "center" };
  const block = { id: fresh(), elType: "container", settings: { content_width: "boxed", padding: { unit: "px", top: "20", right: "20", bottom: "40", left: "20", isLinked: false } },
    elements: [{ id: fresh(), elType: "widget", widgetType: "text-editor", settings, elements: [] }] };
  const top = row ? doc.elements.findIndex((s) => s === row.el || JSON.stringify(s).includes(`"id":"${row.el.id}"`)) : -1;
  doc.elements.splice(top >= 0 ? top + 1 : doc.elements.length, 0, block);
  return missing.length;
}

// A button keeps a label that is general ("Book Now", "Join Now") or comes from
// the sender's content; one the model made up goes back to the copied label.
const GENERAL_BUTTON = /^(book|schedule|contact|call|learn more|read more|get started|join|sign up|request|view|see|shop|buy|enquire|inquire)\b/i;
function buttonLabels(doc) {
  const m = new Map();
  (function walk(list) { for (const e of list || []) { if (e.widgetType === "button" && e.settings) m.set(e.id, String(e.settings.text || "")); walk(e.elements); } })(doc.elements);
  return m;
}
function guardButtons(doc, before, content) {
  let reset = 0;
  const have = new Set(wordsOf(content));
  (function walk(list) {
    for (const e of list || []) {
      if (e.widgetType === "button" && e.settings && before.has(e.id)) {
        const now = String(e.settings.text || "").trim(), was = before.get(e.id);
        const w = wordsOf(now);
        const grounded = w.length && w.filter((x) => have.has(x)).length / w.length >= 0.6;
        if (now !== was && !GENERAL_BUTTON.test(now) && !grounded) { e.settings.text = was; reset++; }
      }
      walk(e.elements);
    }
  })(doc.elements);
  return reset;
}

const visibleWords = (root, rel) => String(GJ.readVirtual(root, `${rel}::doc`) || "").replace(/<!--[\s\S]*?-->/g, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");

// Words for the "does the page show it" check: "$ 1,250.00" -> "$1250", "3 %" -> "3%",
// "PRF/PRP" -> "prf prp", "treatments" -> "treatment".
function checkTokens(s) {
  const flat = String(s || "").toLowerCase().replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/\$\s+(?=\d)/g, "$").replace(/(\d)\s+%/g, "$1%");
  return norm(flat).split(" ").filter(Boolean).map((w) => (w.length > 3 && /^[a-z]+s$/.test(w) && !/ss$/.test(w) ? w.slice(0, -1) : w));
}
// A term shows when its words are on the page close together, in any order and
// split across elements: "Microneedling face 3 treatments" is shown by a
// "Microneedling Face" heading over a "3 Treatments" line (TED, The Dexter
// Aesthetic Club, 2026-11-20: the exact-phrase check failed on that and the page was deleted).
function pageShows(textTokens, term) {
  const want = [...new Set(checkTokens(term))];
  if (!want.length) return true;
  const at = new Map(want.map((w) => [w, []]));
  // "Under-eye" / "under eye" on the page is "undereye" in the request.
  textTokens.forEach((w, i) => {
    if (at.has(w)) at.get(w).push(i);
    const two = w + (textTokens[i + 1] || "");
    if (i + 1 < textTokens.length && at.has(two)) at.get(two).push(i);
  });
  if (want.some((w) => !at.get(w).length)) return false;
  const span = want.length + 8;
  const [rare, ...rest] = [...want].sort((a, b) => at.get(a).length - at.get(b).length);
  return at.get(rare).some((i) => rest.every((w) => at.get(w).some((j) => Math.abs(j - i) <= span)));
}
// What the page should show and does not: its title, the plan names and every price given.
function missingOnPage(text, np) {
  const tokens = checkTokens(text);
  return [...new Set([np.title, ...(np.keyTerms || []), ...figuresOf(np.content)].filter(Boolean))].filter((t) => !pageShows(tokens, t));
}

/**
 * Builds the page for one "new-page" checklist item. Writes only inside
 * resources/pages/<slug>/; on any failure the folder is removed again.
 * @returns {{ dir, url, files: string[], copied: number, fallback: boolean }}
 */
async function buildPage(root, item, call, opts = {}) {
  const np = item.newPage || {};
  const slug = String(np.path || "").replace(/^\/|\/$/g, "");
  if (!slug || !/^[a-z0-9-]+$/.test(slug)) throw new Error("the new page has no usable address");
  const dir = createShell(root, { title: np.title, slug });
  const rel = `${dir}/elementor.json`;
  const log = opts.log || (() => {});
  try {
    const style = siteStyle(root);
    // Never the new page itself: its folder exists now, empty.
    // Nor a page this same request created a moment ago (up to four per request).
    const skip = new Set([slug, ...(opts.exclude || [])]);
    const refs = referencePages(root, np.title, 6 + skip.size).filter((s) => !skip.has(s) && LAYOUT.docFileFor(root, s)).slice(0, 6);
    if (!refs.length) throw new Error("the site has no pages to take sections from");

    // 1. structure
    const layoutRel = `${rel}::layout@${refs.join(",")}`;
    const view = GJ.readVirtual(root, layoutRel);
    const answer = fence(await call([{ text: structurePrompt(np, view, style) }], { temperature: 0.2, maxOutputTokens: 6000 }));
    // Counted by the layout parser itself: the view's own header shows example
    // commands ("COPY <page>:<id> …"), which are not answers.
    const body = answer.replace(/<!--[\s\S]*?-->/g, "");
    const missing = [...body.matchAll(/^\s*NONE\s*:\s*(.+)$/gim)].map((m) => m[1].trim()).filter(Boolean);
    const copies = LAYOUT.parseCommands(answer).cmds.filter((c) => c.op === "COPY").length;
    if (copies) GJ.writeVirtual(root, layoutRel, answer);
    log(`${copies} section(s) copied from ${refs.join(", ")}${missing.length ? `; nothing on the site fits: ${missing.join("; ")}` : ""}`);

    // The part no section could hold: one section written in the site's style.
    let fallback = false;
    if (missing.length || !copies) {
      const html = await writeFallbackSection(np, missing.join("; ") || "the whole content", style, call);
      const doc = readJson(path.join(root, rel));
      const taken = new Set(JSON.stringify(doc).match(/"id"\s*:\s*"([^"]+)"/g) || []);
      const id = () => { let x; do { x = Math.random().toString(16).slice(2, 9); } while (taken.has(x) || !/[a-f]/.test(x)); taken.add(x); return x; };
      const section = { id: id(), elType: "container", settings: { content_width: "boxed", padding: { unit: "px", top: "60", right: "20", bottom: "60", left: "20", isLinked: false } },
        elements: [{ id: id(), elType: "widget", widgetType: "html", settings: { html }, elements: [] }] };
      // After the opening banner when there is one, so the page still starts with its title.
      doc.elements.splice(Math.min(1, doc.elements.length), 0, section);
      writeJson(path.join(root, rel), doc);
      fallback = true;
    }
    if (!readJson(path.join(root, rel)).elements.length) throw new Error("no section could be placed on the page");

    // 2. fit the counts: in code when the plans are named, else by the model.
    const want = planNames(np).length;
    let fitted = null;
    if (copies && want >= 2) {
      const doc = readJson(path.join(root, rel));
      fitted = fitCards(doc, want);
      if (fitted) { writeJson(path.join(root, rel), doc); log(`cards: ${fitted.from} -> ${fitted.to} in row ${fitted.row}`); }
    }
    if (copies && !fitted) {
      const fitRel = `${rel}::layout`;
      const fit = fence(await call([{ text: fitPrompt(np, GJ.readVirtual(root, fitRel)) }], { temperature: 0.1, maxOutputTokens: 3000 }));
      if (LAYOUT.parseCommands(fit).cmds.some((c) => c.op === "DUPLICATE" || c.op === "REMOVE")) {
        try { GJ.writeVirtual(root, fitRel, fit); } catch (e) { log(`card counts left as copied: ${String(e.message).slice(0, 120)}`); }
      }
    }
    // The plans straight after the banner.
    if (copies && want >= 2) {
      const doc = readJson(path.join(root, rel));
      const moved = orderPlansFirst(doc, want);
      const fit = fitDesktopRow(doc, want);
      if (moved || fit) writeJson(path.join(root, rel), doc);
      if (moved) log("plans moved up to the top of the page (after a title banner, if there is one)");
      if (fit) log(`plan cards set to ${fit.size}% wide on computers, all in one row`);
    }

    // 3. the words
    const docView = GJ.readVirtual(root, `${rel}::doc`);
    if (docView && docView.trim()) {
      const labelsBefore = buttonLabels(readJson(path.join(root, rel)));
      const words = fence(await call([{ text: wordsPrompt(np, docView) }], { temperature: 0.2, maxOutputTokens: 16000 }));
      GJ.writeVirtual(root, `${rel}::doc`, words);
      // What the model was told and may not have done, made true in code.
      const doc = readJson(path.join(root, rel));
      const moved = dividerTextToHeading(doc);
      const grounded = groundCardRows(doc, np);
      const pruned = pruneEmptyRows(doc);
      const buttons = guardButtons(doc, labelsBefore, np.content);
      const twins = dropDuplicateCards(doc);
      if (moved + grounded + pruned + buttons + twins) {
        writeJson(path.join(root, rel), doc);
        log(`${moved} divider text(s) moved into headings, ${grounded} list row(s) not in the plan's own content removed, ${pruned} empty row(s) removed, ${buttons} made-up button label(s) reset, ${twins} repeated card(s) removed`);
      }
    }
    // Every note for all plans readable on the page (added under the plans if the model dropped it).
    {
      const doc = readJson(path.join(root, rel));
      const added = addMissingNotes(doc, np, visibleWords(root, rel));
      if (added) { writeJson(path.join(root, rel), doc); log(`${added} note line(s) the page was missing added under the plans`); }
    }

    // The check: the title, every plan name and every price/percentage given should be
    // on the page. A miss no longer deletes the page (the header link it came with
    // went out to a 404): the page ships, and the check after deploy calls it
    // "unsure" with what it does not show, for a person to look at.
    const notShown = missingOnPage(visibleWords(root, rel), np);
    if (notShown.length) log(`the page may not show ${notShown.map((t) => `"${t}"`).join(", ")} - kept; the check after deploy reports it`);

    return { dir, url: np.path, files: [`${dir}/resource.json`, rel], copied: copies, fallback, refs, missing: notShown };
  } catch (e) {
    fs.rmSync(path.join(root, dir), { recursive: true, force: true });
    throw e;
  }
}

/**
 * The checklist's "new-page" items, built before the planner runs (as the head
 * verification items are). Returns { swaps, handled } in the same shape.
 */
const MAX_NEW_PAGES = 4;
async function applyTedItems(root, items, call, opts = {}) {
  const swaps = [], handled = new Set();
  const wanted = (items || []).map((item, i) => ({ item, n: i + 1 })).filter(({ item }) => item && item.kind === "new-page" && item.action === "do");
  // More than four in one request: none is built; the sender picks four first
  // (understand.js asks already - this holds if a checklist arrives otherwise).
  if (wanted.length > MAX_NEW_PAGES) {
    for (const { item, n } of wanted) {
      handled.add(n);
      item.action = "question";
      item.question = `This request asks for ${wanted.length} new pages; up to ${MAX_NEW_PAGES} are created per request. Which ${MAX_NEW_PAGES} should be created first?`;
      item.owner = item.owner || "engineer";
    }
    return { swaps, handled };
  }
  const made = [];
  for (const [k, { item, n }] of wanted.entries()) {
    handled.add(n);
    const log = opts.log || (() => {});
    if (wanted.length > 1) log(`new page ${k + 1} of ${wanted.length}: ${item.newPage && item.newPage.path}`);
    try {
      const built = await buildPage(root, item, call, { ...opts, exclude: made });
      made.push(String(built.url || "").replace(/^\/|\/$/g, ""));
      item.newPageUrl = String(opts.liveUrl || "").replace(/\/+$/, "") + built.url;
      item.newPageBuilt = { copied: built.copied, fallback: built.fallback, refs: built.refs, missing: built.missing };
      swaps.push({ n, what: item.title, replaces: "", literal: item.newPage.title, files: built.files.map((rel) => ({ rel, count: 1 })) });
    } catch (e) {
      item.result = { status: "not_done", note: `The new page was not created: ${String(e.message).slice(0, 200)}` };
    }
  }
  return { swaps, handled };
}

// After deploy: the page answers at its address and shows its title and terms.
async function verifyLivePage(url, item, fetcher = globalThis.fetch) {
  try {
    const r = await fetcher(url + (url.includes("?") ? "&" : "?") + "g99=" + Date.now(), { headers: { "Cache-Control": "no-cache" }, redirect: "follow", signal: AbortSignal.timeout(30000) });
    if (r.status === 404) return { status: "not_done", note: `The new page was merged but ${url} answers 404 - the deployment may still be running.` };
    if (!r.ok) return { status: "unsure", note: `The new page is merged; ${url} answered HTTP ${r.status}.` };
    const text = (await r.text()).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#8217;/g, "'");
    // Prices and percentages too: on the first prodteam run "$99 per month" sat in
    // plain dividers - in the file, on no screen - and the page was called done.
    const gone = missingOnPage(text, item.newPage || {});
    if (gone.length) return { status: "unsure", note: `New page published: ${url} - but it does not show ${gone.map((t) => `"${t}"`).join(", ")} yet.` };
    return { status: "done", note: `New page published: ${url}` };
  } catch (e) {
    return { status: "unsure", note: `The new page is merged; ${url} could not be read (${String(e.message).slice(0, 80)}).` };
  }
}

module.exports = { applyTedItems, buildPage, verifyLivePage, pageShows, checkTokens, missingOnPage,fitCards, cardRow, pruneEmptyRows, dropDuplicateCards, planNames, figuresOf, dividerTextToHeading, groundCardRows,
  orderPlansFirst, fitDesktopRow, noteLines, addMissingNotes, guardButtons, buttonLabels, MAX_NEW_PAGES, createShell, referencePages, siteStyle, sitePages, frontSlug, structurePrompt, fitPrompt, wordsPrompt };
