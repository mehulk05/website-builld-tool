// The 1125 request: no replacement photo is needed to remove service banners.
// Scripted checklist and temporary GitOps fixture; no model or network call.
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const U = require("./lib/ted/understand");
const S = require("./server");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  ok  " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.stack); }
}

const quote = "In regards to all service pages:\nPlease remove all banner photos. Client does not want photo at top of any of the pages, please remove these photos:";
const pages = [
  { path: "/", slug: "home", type: "home", title: "Home" },
  { path: "/services/botox-in-raleigh-nc/", slug: "botox-in-raleigh-nc", type: "service", title: "Botox" },
  { path: "/services/facial-in-raleigh-nc/", slug: "facial-in-raleigh-nc", type: "service", title: "Facial" },
];
const modelItem = { quote, title: "Remove top banner photo from all service pages", kind: "image-swap",
  action: "person", reason: "Needs a replacement photo", pages: [pages[1].path], instruction: "Remove the banner photo." };

t("a model's person label becomes a do item on every service page", () => {
  const it = U.normalize({ items: [modelItem] }, pages).items[0];
  assert.strictEqual(it.action, "do");
  assert.strictEqual(it.kind, "image-swap");
  assert.deepStrictEqual(it.pages, [pages[1].path, pages[2].path]);
  assert.strictEqual(it.reason, "");
});

t("other removals keep their original action", () => {
  const item = { ...modelItem, quote: "Please remove all service pages", title: "Remove all service pages" };
  assert.strictEqual(U.normalize({ items: [item] }, pages).items[0].action, "person");
});

t("the planner receives each service page's images view, not the home page", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ted-service-hero-"));
  try {
    for (const p of pages.slice(1)) {
      const dir = path.join(root, "resources", "astra-portfolios", p.slug);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "elementor.json"), JSON.stringify({ elements: [] }));
    }
    const it = U.normalize({ items: [modelItem] }, pages).items[0];
    const files = S.tedItemFiles(root, it, pages);
    for (const p of pages.slice(1)) assert.ok(files.includes(`resources/astra-portfolios/${p.slug}/elementor.json::images`));
    assert.ok(!files.some((f) => f.includes("resources/pages/home")));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
