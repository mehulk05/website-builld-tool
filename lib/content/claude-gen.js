"use strict";
// Claude → one content-pack section, as structured JSON. Same facts and same
// limits as the Writer gets, so the two are scored on equal terms.

const { claudeCallJSON } = require("../llm/claude-call.js");
const { factsText } = require("./facts.js");
const { jsonSchemaFor, textsOf } = require("./pack-schema.js");

async function claudeSection(section, facts, opts = {}) {
  const limits = textsOf(section, {}).map(([p, , max]) => `- ${p}: at most ${max} words`);
  const names = section.id === "services_overview"
    ? `Use these service names exactly, in this order: ${facts.services.join(", ")}.` : "";
  const prompt = [
    factsText(facts),
    "",
    `Write ${section.purpose} for ${facts.businessName}'s website.`,
    section.service ? `This is about the service: ${section.service}.` : "",
    names,
    "Use only the facts above. Do not invent names, addresses, phone numbers, prices or years.",
    "Word limits:", ...limits,
  ].filter(Boolean).join("\n");
  const started = Date.now();
  const content = await claudeCallJSON([{ text: prompt }], jsonSchemaFor(section), { model: opts.model });
  return { content, parseOk: true, ms: Date.now() - started };
}

module.exports = { claudeSection };
