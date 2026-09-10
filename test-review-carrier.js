// The content-review carrier: how the widget reaches a GitOps site.
//
// A GitOps site cannot take a plugin. Its deployer promotes only g99-control and
// its loader (MuPluginUpdater::managesRepoPath), so the mu-plugin that carries
// the widget on a classic site merges into git and never runs — which is why
// installReviewPlugin() refuses such a site outright. The widget is delivered as
// page content instead, which the reconciler does promote.
//
// Verified end to end on 2026-09-09 against a local WordPress running the real
// reconciler, with the mu-plugin removed so the site matched a real GitOps one:
// the carrier reconciled intact, stayed inert for an ordinary visitor, and on a
// review link redeemed the token, loaded review-widget.js from the tool and put
// the widget on the page in its direct-to-tool transport.
//
//   node test-review-carrier.js
"use strict";
const assert = require("assert");
const C = require("./lib/gitops/compile.js");

let pass = 0, failed = 0;
const ok = (name, fn) => {
  try { fn(); pass++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String(e.message).split("\n")[0]); }
};

const TOOL = "https://buildtool.gogroth.com";
const carrier = C.reviewCarrier(TOOL);
const innerJs = (h) => h.replace(/^[^>]*><script>/, "").replace(/<\/script><\/div>$/, "");

// ---- when it exists at all --------------------------------------------------
// Off unless asked for: a build naming no tool must be byte-for-byte what it was
// before this feature existed.
ok("no tool means no carrier", () => {
  assert.strictEqual(C.reviewCarrier(""), null);
  assert.strictEqual(C.reviewCarrier(undefined), null);
  assert.strictEqual(C.reviewCarrier(null), null);
});

// A bare host would produce a script src relative to the CLIENT site, which 404s
// quietly and looks exactly like the feature being broken.
ok("a tool without a scheme is refused, not guessed at", () => {
  assert.strictEqual(C.reviewCarrier("buildtool.gogroth.com"), null);
  assert.strictEqual(C.reviewCarrier("/api"), null);
});

ok("a trailing slash never becomes a double slash", () => {
  const h = C.reviewCarrier("https://x.test/");
  assert.ok(!h.includes("x.test//"), "double slash in " + h.slice(0, 120));
});

// ---- the shape that reaches the page ----------------------------------------
ok("it is a hidden, named carrier", () => {
  assert.match(carrier, /^<div hidden data-g99-review><script>/);
  assert.match(carrier, /<\/script><\/div>$/);
});

// The whole thing becomes a JSON string inside every page, so a syntax error
// here is a syntax error on every page of the site.
ok("the embedded script is valid JavaScript", () => {
  new Function(innerJs(carrier));
});

// A closing tag inside the script would end it early and spill the rest of the
// loader into the page as visible text. review-plugin.js guards the same way.
ok("the script body carries no closing script tag", () => {
  assert.strictEqual((innerJs(carrier).match(/<\/script/gi) || []).length, 0);
});

ok("it stays small enough to sit on every page", () => {
  assert.ok(carrier.length < 1500, "carrier is " + carrier.length + " bytes");
});

// ---- what it hands the widget -----------------------------------------------
// The tool is baked in once as T and every URL is built from it at runtime, so
// these assert the composition rather than a joined literal that never appears.
ok("the tool origin is baked in exactly once", () => {
  assert.ok(carrier.includes('var T="' + TOOL + '"'), "tool origin not baked in");
  assert.strictEqual(carrier.split(TOOL).length - 1, 1, "tool origin repeated");
});

// review-widget.js builds every URL as CFG.rest + "/feedback" and refuses to
// start without CFG.rest, so the base has to be the review webhook root exactly.
ok("rest is the review webhook root the widget expects", () => {
  assert.match(carrier, /rest:T\+'\/api\/webhook\/review'/);
});

// CFG.token is what selects the direct-to-tool transport: credentials omitted,
// no WordPress REST proxy and no nonce — the only transport a plugin-free site
// can offer.
ok("it sets token, which is what selects the direct transport", () => {
  assert.match(carrier, /token:t/);
});

ok("it loads the widget from the tool, not the client site", () => {
  assert.match(carrier, /s\.src=T\+'\/review-widget\.js'/);
});

// The token rides the URL for one request only, then moves to sessionStorage and
// is scrubbed from the address bar, so it stays out of history and referrers.
ok("the token is redeemed out of the url and kept for the session", () => {
  assert.match(carrier, /sessionStorage\.setItem/);
  assert.match(carrier, /history\.replaceState/);
});

ok("an unverified token renders nothing and is discarded", () => {
  assert.match(carrier, /!d\.ok/);
  assert.match(carrier, /sessionStorage\.removeItem/);
});

// ---- how it lands in a document ---------------------------------------------
const doc = (tool) => C.elementorDoc("home", ".a{color:red}", "<p>hello</p>", false, tool);
const htmlOf = (d) => d.elements.map((c) => ((c.elements[0] || {}).settings || {}).html || "");

ok("no carrier in the document when no tool is given", () => {
  const parts = htmlOf(doc(""));
  assert.ok(!parts.some((h) => h.includes("data-g99-review")), "carrier present with no tool");
});

// Last, so the widget it loads finds a finished page.
ok("the carrier is the final section, and there is only one", () => {
  const parts = htmlOf(doc(TOOL));
  assert.ok(parts[parts.length - 1].includes("data-g99-review"), "carrier is not last");
  assert.strictEqual(parts.filter((h) => h.includes("data-g99-review")).length, 1);
});

ok("page content is untouched by adding one", () => {
  const without = htmlOf(doc("")).join("");
  const with_ = htmlOf(doc(TOOL));
  assert.strictEqual(with_.slice(0, -1).join(""), without);
});

// The CSS carrier goes first and the review carrier last; adding one must not
// disturb the other.
ok("it coexists with the inline css carrier", () => {
  const parts = htmlOf(C.elementorDoc("home", ".a{color:red}", "<p>hello</p>", true, TOOL));
  assert.match(parts[0], /data-g99-css/);
  assert.match(parts[parts.length - 1], /data-g99-review/);
});

console.log("\n" + pass + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
