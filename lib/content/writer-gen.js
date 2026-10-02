"use strict";
// Writer model → one content-pack section.
//
// Measured 2026-10-01: asked for several labelled lines at once, the Writer
// either ran them together on one line or returned nothing (2 of 3 sections
// empty). It does write one plain piece of copy well. So: one call per field,
// plain text back, one retry on an empty reply. Repeated items (reasons, FAQs)
// see the ones already written so they don't repeat.

const { writerCall } = require("../llm/writer-call.js");
const { factsText } = require("./facts.js");

const WHAT = {
  headline: "a headline", subheadline: "a one-sentence subheadline", cta_label: "a button label",
  heading: "a section heading", body: "a paragraph", intro: "an introduction paragraph",
  title: "a short title", blurb: "a one-sentence description", question: "a question a patient would ask",
  answer: "the answer",
};

// Fields that are one line on the page. The Writer runs on past the answer
// (headline, then a paragraph, then more), so only its first line is kept.
const ONE_LINE = new Set(["headline", "subheadline", "cta_label", "heading", "title", "blurb", "question", "name"]);

function clean(text, field) {
  let t = String(text || "").trim();
  if (ONE_LINE.has(field)) t = t.split(/\n+/)[0];
  return t
    .replace(/^\s*["'*#\s]*(headline|subheadline|heading|title|body|cta( label)?|button( label)?|intro|answer|question)\s*[:\-]\s*/i, "")
    .replace(/^["'“]+|["'”]+$/g, "")
    .trim();
}

async function writeField(facts, ask, maxWords, field) {
  const prompt = [
    factsText(facts),
    "",
    ask,
    `At most ${maxWords} words. Use only the facts above; do not invent names, addresses, phone numbers, prices or years.`,
    "Reply with only the text itself.",
  ].join("\n");
  let r;
  for (let attempt = 0; attempt < 2; attempt++) {
    r = await writerCall([{ role: "user", content: prompt }], { maxTokens: Math.max(60, maxWords * 3 + 40) });
    if (clean(r.text, field)) break;
  }
  return { text: clean(r.text, field), raw: r.text, ms: r.ms, finishReason: r.finishReason };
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
      const done = items.slice(0, i).map((x) => Object.values(x).join(" — ")).filter(Boolean);
      const avoid = done.length ? ` It must be different from: ${done.join(" | ")}.` : "";
      for (const f of g.fields) {
        if (g.name === "service" && f.name === "name") { item.name = facts.services[i] || ""; continue; }
        let ask;
        if (g.name === "service") ask = `Write a one-sentence description of the service "${facts.services[i]}" for ${facts.businessName}'s website.`;
        else if (g.name === "faq" && f.name === "answer") ask = `Answer this patient question for ${about}: "${item.question}"`;
        else ask = `Write ${WHAT[f.name] || f.name} for ${g.name} #${i + 1} of ${about}.${f.name === "body" && item.title ? ` The ${g.name} is: "${item.title}".` : ""}${avoid}`;
        item[f.name] = put(await writeField(facts, ask, f.maxWords, f.name));
      }
    }
  }
  // parseOk: every field came back non-empty — the per-field equivalent of "followed the format".
  const parseOk = Object.values(content).every((v) => Array.isArray(v) ? v.every((it) => Object.values(it).every(Boolean)) : !!v);
  return { content, parseOk, raw: raws.join("\n---\n"), ms };
}

module.exports = { writerSection };
