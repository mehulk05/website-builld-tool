"use strict";
// Writer model → one content-pack section.
//
// Measured 2026-10-01: asked for several labelled lines at once, the Writer
// either ran them together on one line or returned nothing (2 of 3 sections
// empty). It does write one plain piece of copy well. So: one call per field,
// plain text back, one retry on an empty reply. Repeated items (reasons, FAQs)
// see the ones already written so they don't repeat.

const { writerCall } = require("../llm/writer-call.js");

const WHAT = {
  headline: "a headline", subheadline: "a one-sentence subheadline", cta_label: "a button label",
  heading: "a section heading", body: "a paragraph", intro: "an introduction paragraph",
  title: "a short title", blurb: "a one-sentence description", question: "a question a patient would ask",
  answer: "the answer",
};

// Fields that are one line on the page. The Writer runs on past the answer
// (headline, then a paragraph, then more), so only its first line is kept.
const ONE_LINE = new Set(["headline", "subheadline", "cta_label", "heading", "title", "blurb", "question", "name"]);

// Measured 2026-10-02 (B4, 12 sections for client 1534): every section failed the gate, and only
// on length — 83 of 108 fields over their limit, not one invented fact. Each field had been sent
// ~14.6K chars (the page agent's whole guidelines block + 6K of site text) with a one-line request
// at the end, and this model ignores long instruction lists: it wrote paragraphs for 5-word
// buttons, and 17 fields quoted the guidelines or our own "At most N words" line back. So the
// Writer gets a short sheet — the form answers and some site text — and the limit is part of the
// request. Claude's edit step still gets the full guidelines.
function writerSheet(facts, oneLine) {
  return [
    "FACTS FROM THE ONBOARDING FORM:", facts.formText || "(none)",
    facts.tone ? `Tone: ${facts.tone}` : "",
    "", "TEXT FROM THE BUSINESS'S CURRENT WEBSITE:", String(facts.siteText || "(none)").slice(0, oneLine ? 1500 : 3500),
  ].filter((l, i, arr) => l !== "" || (arr[i - 1] && arr[i - 1] !== "")).join("\n").trim();
}

// Our own request lines, which the Writer sometimes copies into its copy. Only those exact
// sentences: a broader match ("…the facts above…") deleted real copy that merely started with
// "Based on the facts above," and left the field empty.
const ECHO = /\b(at most \d+ words|use only the facts above|reply with (only|one)\b)[^.?!]*[.?!]?/gi;
const META_PREFIX = /^(based on|according to|using) (only )?the facts( above)?,?\s*/i;
const ITEM_LABEL = /^(reason|benefit|faq|item|service)\s*#?\d+\s*[:.\-–—]\s*/i;   // "Reason #2: Physician-led care…"

/**
 * A one-line field that came back as a sentence ("Botox & Dysport in Lehi | Smooth Wrinkles Naturally -
 * Book Consultation Now" for a 6-word title): keep its first clause when that alone fits.
 */
function firstClause(text, maxWords) {
  if (wordCount(text) <= maxWords) return text;
  const head = text.split(/\s[|—–-]\s|:\s|,\s/)[0].replace(/[.!]+$/, "").trim();
  return wordCount(head) >= 2 && wordCount(head) <= maxWords ? head : text;
}

const wordCount = (s) => String(s).split(/\s+/).filter(Boolean).length;

/** Whole sentences only, up to the limit. Never cut mid-sentence: such copy stays long, fails the gate, and goes to Claude. */
function toSentences(text, maxWords) {
  if (wordCount(text) <= maxWords) return text;
  const sentences = text.match(/[^.!?]+[.!?]+["')\]]*\s*/g) || [];
  let out = "";
  for (const s of sentences) {
    if (wordCount(out + s) > maxWords) break;
    out += s;
  }
  return out.trim() || text;
}

function clean(text, field, maxWords) {
  let t = String(text || "").trim();
  // The first line that is copy: the Writer sometimes puts "Reason #2:" or "Button label:" on a
  // line of its own, and keeping that line left the field empty.
  if (ONE_LINE.has(field)) t = t.split(/\n+/).find((l) => l.replace(ITEM_LABEL, "").replace(/^\s*[\w ]{0,20}:\s*$/, "").trim()) || "";
  else t = t.split(/\n\s*\n/)[0];                 // asked for one paragraph: the first one is it
  t = t
    .replace(/^\s*["'*#\s]*(headline|subheadline|heading|title|body|cta( label)?|button( label)?|intro|answer|question)\s*[:\-]\s*/i, "")
    .replace(ECHO, "")
    .replace(/^[-*•\s]+/, "")
    .replace(META_PREFIX, "")
    .replace(ITEM_LABEL, "")
    .replace(/^["'“]+|["'”]+$/g, "")
    .trim();
  // A question often comes back with its answer on the same line.
  if (field === "question" && t.includes("?")) t = t.slice(0, t.indexOf("?") + 1);
  // A dangling dash or bar the reply ended on ("Book Your Consultation Today -", a body ending "\n-").
  t = t.replace(/(\s*\n\s*[-–—|•*]+\s*)+$/, "").replace(/\s+[-–—|]+\s*$/, "").trim();
  // Headings came back shaped like the site's <title> tags ("Nuvo aesthetics clinic | lehi ut |
  // (801) 514-7650"): the first part is the heading.
  if (ONE_LINE.has(field) && field !== "question" && /\s\|\s/.test(t)) {
    const head = t.split(/\s\|\s/)[0].trim();
    if (wordCount(head) >= 2) t = head;
  }
  t = t.replace(/^./, (c) => c.toUpperCase());
  if (!maxWords) return t;
  t = toSentences(t, maxWords);
  return ONE_LINE.has(field) && field !== "question" ? firstClause(t, maxWords) : t;
}

async function writeField(facts, ask, maxWords, field) {
  const oneLine = ONE_LINE.has(field);
  const shape = field === "question" ? `Reply with only the question (at most ${maxWords} words), ending in "?".`
    // Asked for "a short title" it wrote a 13-word sentence; a phrase with a word range it mostly keeps to.
    : ["title", "heading", "headline", "cta_label"].includes(field) ? `Reply with a phrase of ${Math.min(3, maxWords)} to ${maxWords} words — not a sentence, no full stop.`
    : oneLine ? `Reply with one line of at most ${maxWords} words, nothing else.`
    : `Reply with one paragraph of at most ${maxWords} words, nothing else.`;
  const prompt = [
    writerSheet(facts, oneLine),
    "",
    `${ask} Use only the facts above; do not invent names, addresses, phone numbers, prices or years.`,
    shape,
  ].join("\n");
  // Two tries: again when the reply is empty OR over the limit (one in three over-long replies comes
  // back within it the second time); keep the one that fits, else the shorter.
  let best = null, ms = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    // Room for the limit and a little over, not 3x: a 5-word button had 60 tokens and used them all.
    const r = await writerCall([{ role: "user", content: prompt }], { maxTokens: Math.max(24, Math.ceil(maxWords * 1.8) + 12) });
    ms += r.ms;
    const text = clean(r.text, field, maxWords);
    const fits = !!text && wordCount(text) <= maxWords;
    if (!best || (text && (!best.text || fits || wordCount(text) < wordCount(best.text)))) best = { text, raw: r.text, finishReason: r.finishReason, fits };
    if (fits) break;
  }
  return { text: best.text, raw: best.raw, ms, finishReason: best.finishReason };
}

async function writerSection(section, facts) {
  const content = {};
  const raws = [];
  let ms = 0;
  const about = `${section.purpose} on ${facts.businessName}'s website${section.service ? ` (service: ${section.service})` : ""}`;
  const put = (r) => { raws.push(r.raw); ms += r.ms; return r.text; };

  for (const f of section.fields || []) {
    content[f.name] = put(await writeField(facts, `Write ${WHAT[f.name] || f.name} for ${about}.`, f.maxWords, f.name));
  }
  for (const g of section.groups || []) {
    const items = (content[g.name + "s"] = []);
    for (let i = 0; i < g.count; i++) {
      const item = (items[i] = {});
      // Only the earlier titles/questions, kept short. Passing whole earlier items (their stray
      // instruction text included) got them copied back: three "reasons" were the same sentence.
      const done = items.slice(0, i).map((x) => String(x.title || x.question || x.name || "").split(/\s+/).slice(0, 12).join(" ")).filter(Boolean);
      const avoid = done.length ? ` Pick a different point from: ${done.map((d) => `"${d}"`).join(", ")}.` : "";
      for (const f of g.fields) {
        if (g.name === "service" && f.name === "name") { item.name = facts.services[i] || ""; continue; }
        let ask;
        if (g.name === "service") ask = `Write a one-sentence description of the service "${facts.services[i]}" for ${facts.businessName}'s website.`;
        else if (g.name === "faq" && f.name === "answer") ask = `Answer this patient question for ${about}: "${item.question}"`;
        else ask = `Write ${WHAT[f.name] || f.name} for ${g.name} #${i + 1} of ${about}.${f.name === "body" && item.title ? ` The ${g.name} is: "${item.title}".` : ""}${f.name === "body" ? "" : avoid}`;
        item[f.name] = put(await writeField(facts, ask, f.maxWords, f.name));
      }
    }
  }
  // parseOk: every field came back non-empty — the per-field equivalent of "followed the format".
  const parseOk = Object.values(content).every((v) => Array.isArray(v) ? v.every((it) => Object.values(it).every(Boolean)) : !!v);
  return { content, parseOk, raw: raws.join("\n---\n"), ms };
}

module.exports = { writerSection, clean, writerSheet };
