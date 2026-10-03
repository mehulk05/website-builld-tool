"use strict";
// Code checks on one filled section. No model involved, so the result can't be
// argued with: these are the checks that decide whether Writer copy is accepted
// or handed to Claude.
//
// "Made-up" = a concrete detail (phone, email, price, year, a "Dr. Name", a
// street address, an "N years" claim) that appears nowhere in the facts sheet.

const { textsOf } = require("./pack-schema.js");

const digits = (s) => String(s).replace(/\D/g, "");
const norm = (s) => String(s).toLowerCase().replace(/\s+/g, " ");

function concreteDetails(text) {
  const found = [];
  const add = (kind, m) => found.push({ kind, value: m.trim() });
  for (const m of text.match(/\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g) || []) add("phone", m);
  for (const m of text.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) || []) add("email", m);
  for (const m of text.match(/\$\s?\d[\d,]*(\.\d+)?/g) || []) add("price", m);
  for (const m of text.match(/\b(19|20)\d{2}\b/g) || []) add("year", m);
  for (const m of text.match(/\b\d+\+?\s+(years|yrs)\b/gi) || []) add("years-claim", m);
  for (const m of text.match(/\b\d{2,6}\s+[A-Z][a-z]+(\s[A-Z][a-z]+)*\s(Road|Rd|Street|St|Avenue|Ave|Blvd|Drive|Dr|Lane|Ln|Way|Suite|Pike|Parkway|Pkwy)\b/g) || []) add("address", m);
  for (const m of text.match(/\b(Dr|Doctor)\.?\s+[A-Z][a-z]+(\s[A-Z]\.)?(\s[A-Z][a-z]+)?/g) || []) add("person", m);
  // A web address is as concrete as a phone number: the Writer offered "https://nvoa.com/" for NUVO.
  for (const m of text.match(/\b(https?:\/\/)?(www\.)?[a-z0-9-]+\.(com|net|org|co|io|us|clinic|health)\b(\/\S*)?/gi) || []) add("url", m);
  return found;
}

function inFacts(d, factsBlob, factsDigits) {
  if (d.kind === "phone") return factsDigits.includes(digits(d.value).slice(-10));
  if (d.kind === "price" || d.kind === "year") return factsDigits.includes(digits(d.value)) && factsBlob.includes(digits(d.value));
  if (d.kind === "years-claim") return factsBlob.includes(norm(d.value).replace(/\s+/, " "));
  if (d.kind === "url") {
    const host = d.value.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
    return factsBlob.includes(host);
  }
  if (d.kind === "person") {
    const surname = d.value.replace(/^(Dr|Doctor)\.?\s+/, "").split(/\s+/).pop().toLowerCase();
    return factsBlob.includes(surname);
  }
  return factsBlob.includes(norm(d.value));
}

/**
 * Returns { pass, parseOk, fieldsTotal, fieldsFilled, overLimit[], madeUp[], missingMentions[],
 *           instructionScore (0-100), coverageScore (0-100) }.
 */
function gate(section, result, facts) {
  const factsBlob = norm(facts.formText + " " + facts.siteText);
  const factsDigits = digits(facts.formText + " " + facts.siteText);
  const texts = textsOf(section, result.content);
  const filled = texts.filter(([, t]) => t.trim());
  const overLimit = texts.filter(([, t, max]) => t.split(/\s+/).filter(Boolean).length > max).map(([p]) => p);
  const allText = texts.map(([, t]) => t).join("\n");
  const madeUp = concreteDetails(allText).filter((d) => !inFacts(d, factsBlob, factsDigits));
  const missingMentions = (section.mustMention || []).filter((m) => !norm(allText).includes(norm(m)));
  // Three things the length check used to hide (B4, 2026-10-02): our own request lines copied into
  // the copy ("…At most 6 words. Use only the facts above…"), repeated items that are the same
  // sentence (all three "reasons" identical), and a question field that is not a question.
  const echoed = texts.filter(([, t]) => /\b(at most \d+ words|use only the facts|reply with (only|one)|the facts above|hard gate)\b/i.test(t)).map(([p]) => p);
  const duplicates = [];
  for (const g of section.groups || []) {
    const seen = new Map();
    for (const [i, item] of (result.content[g.name + "s"] || []).entries()) {
      const key = norm(item.title || item.question || "").replace(/[^a-z0-9 ]/g, "").trim();
      if (!key) continue;
      if (seen.has(key)) duplicates.push(`${g.name}${i + 1}`); else seen.set(key, i);
    }
  }
  const notQuestions = texts.filter(([p, t]) => /\.question$/.test(p) && t.trim() && !t.trim().endsWith("?")).map(([p]) => p);
  // Once Writer copy can pass, it ships without Claude, so these have to fail here too: a heading
  // stuffed like a page title ("Nuvo aesthetics clinic | lehi ut | (801) 514-7650"), and a service
  // page whose opening paragraph is about something else (the Botox page opened on skincare).
  const stuffed = texts.filter(([p, t]) => /(^|\.)(headline|heading|title|cta_label)$/.test(p) && /\||\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/.test(t)).map(([p]) => p);
  const offTopic = section.service && result.content.intro && !norm(result.content.intro).includes(norm(section.service).split(/\s+and\s+|\s*&\s*|\s*,\s*/)[0])
    ? ["intro"] : [];

  const fillRate = filled.length / texts.length;
  const limitRate = 1 - overLimit.length / texts.length;
  const instructionScore = Math.round(100 * (0.5 * fillRate + 0.3 * limitRate + 0.2 * (result.parseOk ? 1 : 0)));
  const coverageScore = section.mustMention?.length
    ? Math.round(100 * (1 - missingMentions.length / section.mustMention.length)) : 100;

  return {
    pass: result.parseOk && fillRate === 1 && madeUp.length === 0 && overLimit.length === 0
      && echoed.length === 0 && duplicates.length === 0 && notQuestions.length === 0
      && stuffed.length === 0 && offTopic.length === 0,
    parseOk: result.parseOk, fieldsTotal: texts.length, fieldsFilled: filled.length,
    overLimit, madeUp, missingMentions, echoed, duplicates, notQuestions, stuffed, offTopic, instructionScore, coverageScore,
  };
}

module.exports = { gate, concreteDetails };

// ---------------------------------------------------------- preservation ---
// How much of an edited section is the Writer's own wording (PLAN.md row 24).
// words: share of the edited text's words that appear in the draft.
// phrases: share of the edited text's word pairs (bigrams) that appear in the
// draft — a paraphrase can keep the words and lose every phrase, so both count.
// Recorded only; nothing is rejected on it yet.
function preservation(section, draft, edited) {
  const toks = (c) => textsOf(section, c).map(([, t]) => t).join(" ").toLowerCase()
    .replace(/[^a-z0-9$%+'\s-]/g, " ").split(/\s+/).filter(Boolean);
  const d = toks(draft), e = toks(edited);
  if (!e.length) return { words: null, phrases: null, editedWords: 0, draftWords: d.length };
  const dSet = new Set(d);
  const pairs = (a) => a.slice(1).map((w, i) => a[i] + " " + w);
  const dPairs = new Set(pairs(d));
  const ePairs = pairs(e);
  return {
    words: Math.round(100 * e.filter((w) => dSet.has(w)).length / e.length),
    phrases: ePairs.length ? Math.round(100 * ePairs.filter((p) => dPairs.has(p)).length / ePairs.length) : null,
    editedWords: e.length, draftWords: d.length,
  };
}

module.exports.preservation = preservation;
