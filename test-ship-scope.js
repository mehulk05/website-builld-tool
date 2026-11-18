// A ship changes only what it ships (White Orchid live test, 17 Nov 2026: a Contact-only ship opened a PR rewriting
// About, Home, six service pages, the kit and four templates).
"use strict";
const fs = require("fs");
const assert = require("assert");
const { shipScope } = require("./lib/gitops/siteStandard");
let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.stack); } }
const before = () => new Map([
  ["resources/pages/contact/elementor.json", "contact v1"],
  ["resources/pages/g99-media/elementor.json", "media anchors v1"],
]);
const afterPass = (b) => { const f = new Map(b);
  f.set("resources/pages/contact/elementor.json", "contact v2");
  f.set("resources/pages/g99-media/elementor.json", "media anchors v2");
  f.set("resources/pages/about/elementor.json", "about rewritten by a site-wide pass");
  f.set("resources/pages/services/elementor.json", "services rewritten");
  f.set("resources/templates/default-kit/elementor.json", "kit rewritten");
  f.set("resources/templates/g99-header/elementor.json", "header rewritten");
  f.set("resources/menus.json", "menus rewritten");
  f.set("resources/media/mark-gold.webp", "bytes");
  return f; };

t("a ship of Contact only: Contact, the media and the media anchors change; nothing else", () => {
  const b = before(), f = afterPass(b);
  const put = shipScope(f, b, { pages: [{ slug: "contact" }] });
  assert.deepStrictEqual([...f.keys()].sort(), ["resources/media/mark-gold.webp", "resources/pages/contact/elementor.json", "resources/pages/g99-media/elementor.json"]);
  assert.strictEqual(f.get("resources/pages/contact/elementor.json"), "contact v2");
  assert.ok(put.includes("pages/about") && put.includes("templates/default-kit") && put.includes("menus.json"), put.join(", "));
});
t("a ship with the home page: the kit, templates and menus may change; other pages still do not", () => {
  const b = before(), f = afterPass(b);
  const repo = fs.mkdtempSync(require("path").join(require("os").tmpdir(), "scope-"));
  for (const sl of ["about", "services"]) fs.mkdirSync(require("path").join(repo, "resources", "pages", sl), { recursive: true });
  f.set("resources/pages/blog/resource.json", "a new page the ship adds");
  shipScope(f, b, { pages: [{ slug: "home" }, { slug: "contact" }] }, repo);
  assert.ok(f.has("resources/templates/default-kit/elementor.json") && f.has("resources/templates/g99-header/elementor.json") && f.has("resources/menus.json"));
  assert.ok(!f.has("resources/pages/about/elementor.json") && !f.has("resources/pages/services/elementor.json"), "the team's pages stay");
  assert.ok(f.has("resources/pages/blog/resource.json"), "a new page may be added");
});
t("a page that ships under another WordPress slug is in the ship", () => {
  const b = new Map(), f = new Map([["resources/pages/our-services/elementor.json", "x"]]);
  shipScope(f, b, { pages: [{ slug: "services", wpSlug: "our-services" }] });
  assert.ok(f.has("resources/pages/our-services/elementor.json"));
});
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
