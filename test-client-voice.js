// The Content Agent's request carries the client's voice from onboarding (2026-10-21: it had none,
// so "make it warmer" was written in a generic voice). Sliders are 0–100, 0 = the first word, as the
// brand guide reads them. voiceSection is taken from lib/ted/content-agent/index.js itself.
"use strict";
const assert = require("assert");
const src = require("fs").readFileSync(__dirname + "/lib/ted/content-agent/index.js", "utf8");
const i = src.indexOf("function voiceSection(");
let depth = 0, body = null;
for (let k = src.indexOf(") {", i) + 2; k < src.length; k++) {
  if (src[k] === "{") depth++;
  else if (src[k] === "}" && --depth === 0) { body = src.slice(i, k + 1); break; }
}
const voiceSection = new Function(body + ";return voiceSection")();

// SkinSculpt's saved answers (build history, 2026-10-21), the description shortened.
const md = voiceSection({ tone_clinical_warm: "65", tone_lux_approachable: "79", tone_bold_understated: "85",
  tone_playful_serious: "50", business_description: "SkinSculpt Aesthetics is a modern medical aesthetics practice.\n\nOur approach is centered around you." }).join("\n");
assert.ok(md.includes("clinical ←→ warm: 65/100 (leans warm)"), md);
assert.ok(md.includes("bold ←→ understated: 85/100 (leans understated)"));
assert.ok(md.includes("playful ←→ serious: 50/100 (in between)"));
assert.ok(md.includes("- What they do: SkinSculpt Aesthetics is a modern medical aesthetics practice. Our approach"), "one line per answer");
assert.ok(voiceSection({ tone_clinical_warm: "10" }).join("\n").includes("(leans clinical)"));
assert.deepStrictEqual(voiceSection({}), [], "no answers: no section");
assert.deepStrictEqual(voiceSection(null), []);
console.log("ok test-client-voice (7 checks)");
