"use strict";
// The facts sheet: the only things copy is allowed to state. Onboarding answers
// win; the client's own published site fills gaps. Both generators get the same
// sheet, and the gate checks every output against it.

const FIELD_LABELS = {
  business_name: "Business name", location: "Location", phone_for_website: "Phone",
  business_hours: "Hours", business_description: "What the business does",
  why_patients_choose: "Why patients choose them", ideal_patient: "Ideal patient",
  services_offered: "Services", revenue_services: "Main revenue services",
  team_roster: "Team", featured_review: "Featured review", financing_offered: "Financing",
  booking_platform: "Booking", primary_cta: "Primary call to action",
  brand_aesthetic: "Brand feel", content_strategy: "Content notes", primary_contact: "Primary contact",
};

function str(v) {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map(str).filter(Boolean).join("; ");
  if (typeof v === "object") return Object.values(v).map(str).filter(Boolean).join(", ");
  return String(v).trim();
}

function splitServices(v) {
  const raw = Array.isArray(v) ? v.map(str) : str(v).split(/[\n;,]|\s•\s/);
  return [...new Set(raw.map((s) => s.replace(/^[-*•\d.)\s]+/, "").trim()).filter((s) => s && s.length < 60))];
}

/**
 * answers: the G99 answers object ({ question_key: value }) or array form.
 * siteText: flattened text of the client's existing site ("" if none).
 *
 * Every non-empty answer goes in (labelled ones first, the rest by key), and the
 * same Growth99 guidelines block the page agent gets (lib/sitegen/guidelines.js:
 * brand profile, writing/SEO rules, compliance, page brief). Writer and Claude
 * get this identical sheet — measured 2026-10-01, the Writer had been getting
 * only 18 labelled answers and 2.5K of site text, and no guidelines at all.
 */
function buildFacts(answers, siteText = "", { guidelines = true } = {}) {
  const a = Array.isArray(answers)
    ? Object.fromEntries(answers.map((x) => [x.question_key || x.key, x.answer ?? x.value]))
    : answers || {};
  const lines = [];
  for (const [k, label] of Object.entries(FIELD_LABELS)) {
    const v = str(a[k]);
    if (v) lines.push(`${label}: ${v}`);
  }
  for (const [k, v] of Object.entries(a)) {
    if (FIELD_LABELS[k] || k.startsWith("tone_")) continue;
    const t = str(v);
    if (t) lines.push(`${k.replace(/_/g, " ")}: ${t}`);
  }
  const services = splitServices(a.services_offered);
  let guide = "";
  if (guidelines) {
    try {
      guide = require("../sitegen/guidelines.js").guidelinesBlock({
        enabled: true, answers: a, client: { name: str(a.business_name) }, pages: ["index", "services", "about", "contact"], services,
      });
    } catch (e) { guide = ""; }
  }
  return {
    businessName: str(a.business_name),
    services,
    tone: Object.entries(a).filter(([k]) => k.startsWith("tone_")).map(([k, v]) => `${k.slice(5)}=${str(v)}`).join(", "),
    formText: lines.join("\n"),
    siteText: String(siteText || "").slice(0, 6000),
    guidelines: guide,
  };
}

/** The sheet as prompt text — the same for the Writer and for Claude. */
function factsText(facts) {
  return [
    facts.guidelines || "",
    "", "FACTS FROM THE ONBOARDING FORM:", facts.formText || "(none)",
    facts.tone ? `Tone: ${facts.tone}` : "",
    "", "TEXT FROM THE BUSINESS'S CURRENT WEBSITE:", facts.siteText || "(none)",
  ].filter((l, i, arr) => l !== "" || (arr[i - 1] && arr[i - 1] !== "")).join("\n").trim();
}

module.exports = { buildFacts, factsText };
