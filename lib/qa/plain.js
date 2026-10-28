// Names a part of a page the way a person reads it - the "Book An Appointment"
// button, the "Cancellation Policy" heading - for the QA and pre-release reports.
// No Elementor element or template ids (user, 2026-10-27: "no need to include
// technical details like element IDs or container IDs"); the ids still key the
// grouping behind the scenes.
"use strict";

// Widget type (Elementor's data-widget_type) or tag -> the word a person uses.
const KINDS = [
  [/heading|title|animated-headline/, "heading"],
  [/button|call-to-action|cta|price-table/, "button"],
  [/icon-list|list/, "list"],
  [/nav-menu|menu/, "menu"],
  [/image-box|flip-box|icon-box|testimonial|price-list|counter/, "box"],
  [/image|gallery|carousel|slides|slider/, "picture"],
  [/video/, "video"],
  [/form/, "form"],
  [/accordion|toggle/, "accordion"],
  [/tabs/, "tabs"],
  [/text-editor|text|paragraph/, "text"],
];
function kindOf(el) {
  const w = String((el && el.widget) || "").toLowerCase();
  for (const [re, word] of KINDS) if (w && re.test(w)) return word;
  const tag = String((el && el.tag) || "").toLowerCase();
  if (/^h[1-6]$/.test(tag)) return "heading";
  if (tag === "img" || tag === "picture") return "picture";
  if (tag === "button") return "button";
  if (tag === "a") return "link";
  if (tag === "li" || tag === "ul") return "list";
  return "text";
}
// The words shown, cut at a word end so a long paragraph reads as its start.
function shortText(s, max = 50) {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 12)).trim()}...`;
}
/** { text, widget, tag } -> 'the "Book Now" button', or 'a picture' when it has no words. */
function plainElement(el, opts = {}) {
  if (!el) return "";
  const kind = kindOf(el);
  const t = shortText(el.text, opts.max || 50);
  return t ? `the "${t}" ${kind}` : `${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind}`;
}

module.exports = { plainElement, kindOf, shortText };
