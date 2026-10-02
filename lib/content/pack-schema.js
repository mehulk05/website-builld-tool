"use strict";
// The content pack: every piece of copy a beta site needs, split into small
// sections so each one can be written (and rejected) on its own. Both the Writer
// and Claude fill the same shape, which is what makes them comparable.
//
// A section has plain `fields` and optional repeated `groups` (benefits, FAQs…).
// maxWords is a hard limit used by the gate, not a hint.

/** One service page's copy. `page` is the slug the services job writes (<slug>.html). */
function serviceSection(name, pageSlug) {
  return {
    id: `service:${pageSlug}`, page: pageSlug, service: name,
    purpose: `the service page for "${name}"`,
    fields: [{ name: "intro", maxWords: 80 }],
    groups: [
      { name: "benefit", count: 3, fields: [{ name: "title", maxWords: 6 }, { name: "body", maxWords: 30 }] },
      { name: "faq", count: 3, fields: [{ name: "question", maxWords: 15 }, { name: "answer", maxWords: 50 }] },
    ],
    mustMention: [name],
  };
}

/**
 * The sections of one pack.
 *   part "core"     — home / about / contact copy, for the core build's 4 pages
 *   part "services" — one section per entry of opts.services ([{ name, slug }]),
 *                     for the service-pages job (it builds those exact pages)
 *   no part         — core + the first 2 services (the eval scripts' shape)
 */
function sectionsFor(facts, opts = {}) {
  if (opts.part === "services") return (opts.services || []).map((s) => serviceSection(s.name, s.slug || slug(s.name)));
  const services = facts.services.slice(0, 6);
  const sections = [
    { id: "home_hero", page: "home", purpose: "the top banner of the home page",
      fields: [{ name: "headline", maxWords: 12 }, { name: "subheadline", maxWords: 30 }, { name: "cta_label", maxWords: 5 }] },
    { id: "home_intro", page: "home", purpose: "a short welcome paragraph under the banner",
      fields: [{ name: "heading", maxWords: 10 }, { name: "body", maxWords: 90 }] },
    { id: "why_choose", page: "home", purpose: "three reasons patients choose this business",
      groups: [{ name: "reason", count: 3, fields: [{ name: "title", maxWords: 6 }, { name: "body", maxWords: 35 }] }] },
    { id: "services_overview", page: "home", purpose: "a list of the services offered, one short blurb each",
      fields: [{ name: "heading", maxWords: 10 }, { name: "intro", maxWords: 40 }],
      groups: [{ name: "service", count: services.length, fields: [{ name: "name", maxWords: 6 }, { name: "blurb", maxWords: 30 }] }],
      mustMention: services },
    { id: "about_page", page: "about", purpose: "the main text of the About Us page",
      fields: [{ name: "heading", maxWords: 10 }, { name: "body", maxWords: 150 }] },
    { id: "contact_cta", page: "contact", purpose: "a closing call to action that invites people to book or call",
      fields: [{ name: "heading", maxWords: 10 }, { name: "body", maxWords: 40 }, { name: "cta_label", maxWords: 5 }] },
  ];
  if (opts.part === "core") return sections;
  for (const svc of services.slice(0, 2)) sections.push(serviceSection(svc, slug(svc)));
  return sections;
}

function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }

/** JSON schema for one section — used for Claude's structured output. */
function jsonSchemaFor(section) {
  const props = {};
  const required = [];
  for (const f of section.fields || []) { props[f.name] = { type: "string" }; required.push(f.name); }
  for (const g of section.groups || []) {
    const itemProps = {};
    for (const f of g.fields) itemProps[f.name] = { type: "string" };
    props[g.name + "s"] = {
      type: "array", minItems: g.count, maxItems: g.count,
      items: { type: "object", properties: itemProps, required: g.fields.map((f) => f.name), additionalProperties: false },
    };
    required.push(g.name + "s");
  }
  return { type: "object", properties: props, required, additionalProperties: false };
}

/** Every string in a filled section, flattened as [path, text]. */
function textsOf(section, content) {
  const out = [];
  for (const f of section.fields || []) out.push([f.name, content?.[f.name] || "", f.maxWords]);
  for (const g of section.groups || []) {
    const items = content?.[g.name + "s"] || [];
    for (let i = 0; i < g.count; i++) for (const f of g.fields) out.push([`${g.name}${i + 1}.${f.name}`, items[i]?.[f.name] || "", f.maxWords]);
  }
  return out;
}

module.exports = { sectionsFor, jsonSchemaFor, textsOf, slug };
