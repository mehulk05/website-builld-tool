"use strict";
/**
 * One content document for several new service pages (TED Website tab > New page > Service, "One file for all
 * pages"): Claude copies each page's part out of the document, word for word. Nothing is rewritten here; the batch
 * writer decides per page whether the words are used as written ("My file") or rewritten ("AI writes").
 */

/** The JSON schema of the answer: one string per page slug. */
function schemaFor(pages) {
  const properties = Object.fromEntries(pages.map((p) => [p.slug, { type: "string" }]));
  return { type: "object", properties, required: pages.map((p) => p.slug), additionalProperties: false };
}

function prompt(doc, pages) {
  return [
    "This document holds the website copy for several service pages. Copy out, for each page below, the part of the",
    "document that is about that page: its headings, paragraphs, lists and FAQs, word for word, in the document's order.",
    "Do not rewrite, summarise or add anything. Text that is about the clinic in general (not one page) goes to no page.",
    "A page the document says nothing about gets an empty string.",
    "", "PAGES (key = slug):", ...pages.map((p) => `- ${p.slug}: ${p.title}`),
    "", "DOCUMENT:", doc,
  ].join("\n");
}

/**
 * @param {{doc: string, pages: {slug: string, title: string}[], callJSON: (parts, schema) => Promise<object>}} o
 * @returns {Promise<Record<string, string>>} slug -> that page's part ("" when none)
 */
async function splitDoc(o) {
  const got = await o.callJSON([{ text: prompt(o.doc, o.pages) }], schemaFor(o.pages));
  const out = {};
  for (const p of o.pages) out[p.slug] = typeof (got || {})[p.slug] === "string" ? got[p.slug].trim() : "";
  return out;
}

module.exports = { splitDoc, schemaFor, prompt };
