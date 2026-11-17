// An uploaded design file named after a page is that page's layout (Magnolia, theme migration 6, 12 Nov 2026).
"use strict";
const assert = require("assert");
const R = require("./lib/theme-migration/references");
let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.stack); } }
const typeOf = (s) => ({ services: "Locations", "integrative-medicine": "Service hubs", home: "Home", about: "Pages" })[s] || null;
const defaults = [{ slug: "integrative-medicine", type: "Service hubs", file: "integrative-medicine.html", from: "migration" }, { slug: "home", type: "Home", file: "home.html", from: "design" }];
const reference = { urls: [], files: [{ name: "services.html", dataBase64: Buffer.from("<html>design</html>").toString("base64") }, { name: "brief.pdf", dataBase64: "AA==" }] };

t("services.html uploaded for /services/ is its template, not another page's layout", () => {
  const refs = R.refsOf(reference, "https://magnoliafammed.gogroth.com/", ["services"], typeOf);
  assert.deepStrictEqual(refs.map((r) => [r.slug, r.file, r.own]), [["services", "ref-file-services.html", true]]);
  const p = R.planPage({ slug: "services", pageType: "Locations" }, { refs, defaults, anchor: "home" });
  assert.strictEqual(p.layout.file, "ref-file-services.html");
  assert.ok(/^- services \(Locations\): TEMPLATE from out\/ref-file-services\.html/.test(p.line), p.line);
});
t("the file is for its own page only: another page in the batch is planned as before", () => {
  const refs = R.refsOf(reference, "https://magnoliafammed.gogroth.com/", ["services", "about"], typeOf);
  const p = R.planPage({ slug: "about", pageType: "Pages" }, { refs, defaults, anchor: "home" });
  assert.ok(!p.layout || p.layout.file !== "ref-file-services.html");
});
t("a file for a page not in the batch, and a non-HTML file, are not plan references", () => {
  assert.deepStrictEqual(R.refsOf(reference, "https://x.gogroth.com/", ["about"], typeOf), []);
});
t("a URL reference to the page itself is still not its layout (it is the page as it is now)", () => {
  const refs = R.refsOf({ urls: [{ url: "/services/" }] }, "https://magnoliafammed.gogroth.com/", ["services"], typeOf);
  const p = R.planPage({ slug: "services", pageType: "Locations" }, { refs, defaults, anchor: "home" });
  assert.ok(!p.layout || p.layout.slug !== "services");
});
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
