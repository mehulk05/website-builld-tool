// literalPresent decodes HTML entities on both sides (Elevate, request #56, 2026-10-21: a section
// written "Before &amp; After Care Tips" was on the page as "Before & After Care Tips" and was
// reported as not made). The function is taken from server.js itself.
"use strict";
const assert = require("assert");
const src = require("fs").readFileSync(__dirname + "/server.js", "utf8");
const i = src.indexOf("function literalPresent(");
let depth = 0, body = null;
for (let k = src.indexOf(") {", i) + 2; k < src.length; k++) {
  if (src[k] === "{") depth++;
  else if (src[k] === "}" && --depth === 0) { body = src.slice(i, k + 1); break; }
}
const literalPresent = new Function(body + ";return literalPresent")();

// The page as published: "&" and a curly apostrophe, tags stripped.
const page = "Before & After Care Tips Before your first session, avoid sun exposure. If your plan hasn’t changed, keep going.";
assert.ok(literalPresent("<h2>Before &amp; After Care Tips</h2><h3>Before your first session, avoid sun exposure.</h3>", page), "&amp; vs &");
assert.ok(literalPresent("If your plan hasn&#8217;t changed, keep going.", page), "&#8217; vs ’");
assert.ok(literalPresent("If your plan hasn't changed, keep going.", page), "straight vs curly apostrophe");
assert.ok(!literalPresent("<h2>Before &amp; After Laser Pricing</h2>", page), "text that is not on the page is still not found");
console.log("ok test-literal-entities (4 checks)");
