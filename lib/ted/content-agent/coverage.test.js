// node lib/ted/content-agent/coverage.test.js
"use strict";
const assert = require("assert");
const { requestPoints, uncoveredPoints } = require("./index");

const copy = `# Hero
Glow from within at NUVO Aesthetics
- Botox from $12 per unit for new patients
- Free consultation with our nurse injector
1. Results in 3 to 5 days
ok`;
const pts = requestPoints(copy);
assert.deepStrictEqual(pts.length, 4, "bullets and lines are points; one-word labels (Hero, ok) are not: " + JSON.stringify(pts));
const plan = { changes: [{ before: "Old hero", after: "Glow from within at NUVO Aesthetics", section: "Hero" },
  { action: "add", after: "Botox from $12 per unit for new patients" }],
  notApplied: ["'Free consultation with our nurse injector' has no matching section."] };
assert.deepStrictEqual(uncoveredPoints(pts, plan), ["Results in 3 to 5 days"], "only the unplanned point is missing");
assert.deepStrictEqual(uncoveredPoints(pts, { changes: [] }).length, 4, "an empty plan covers nothing");
console.log("coverage: 3 passed");
