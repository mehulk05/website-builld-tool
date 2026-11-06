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

t("a removal that also asks for other photos stays the model's call", () => {
  for (const q of [
    "In all service pages, remove the top banner photos and use the ones from our Drive",
    "Remove the banner photos on all service pages and replace them with the attached ones",
    "Remove all service pages' hero images, new photos here: https://example.com/photos",
  ]) assert.strictEqual(U.normalize({ items: [{ ...modelItem, quote: q }] }, pages).items[0].action, "person", q);
});

t("the images view marks the page's own featured-image banner and SVG logos", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ted-service-hero-"));
  try {
    const rel = "resources/astra-portfolios/botox-in-raleigh-nc/elementor.json";
    fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
    const tag = '[elementor-tag id="1" name="post-featured-image" settings="%7B%7D"]';
    fs.writeFileSync(path.join(root, rel), JSON.stringify({ elements: [
      { id: "crumb", elType: "container", settings: { _title: "Breadcumb" }, elements: [{ id: "tpl", elType: "widget", widgetType: "template", settings: {} }] },
      { id: "intro", elType: "container", settings: { __dynamic__: { background_image: tag } }, elements: [{ id: "h", elType: "widget", widgetType: "heading", settings: { title: "Smooth Lines" } }] },
      { id: "cta", elType: "container", settings: { background_image: { url: "https://x.test/Logo-BG.svg", id: "media:logo-bg" } }, elements: [{ id: "h2", elType: "widget", widgetType: "heading", settings: { title: "Book" } }] },
    ] }));
    const view = require("./gitops-json").readVirtual(root, `${rel}::images`);
    assert.match(view, /\[intro\] HERO\/BANNER PHOTO at the top of this page: .*featured image/);
    assert.match(view, /\[cta\] .*Logo-BG\.svg.*\[SVG graphic or logo, not a photo\]/);
    assert.doesNotMatch(view, /\[cta\] HERO/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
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

t("a removal over many pages keeps only the pages that hold the words", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ted-service-hero-"));
  try {
    const many = ["home", "about-us", "kelly", "contact-us", "reviews"].map((slug) => ({ path: slug === "home" ? "/" : `/${slug}/`, slug }));
    for (const p of many) {
      const dir = path.join(root, "resources", "pages", p.slug);
      fs.mkdirSync(dir, { recursive: true });
      const words = p.slug === "about-us" ? "Dr. Roger Collins, MD" : "Kelly - Founder";
      fs.writeFileSync(path.join(dir, "elementor.json"), JSON.stringify({ elements: [{ id: "a", elType: "widget", widgetType: "heading", settings: { title: words } }] }));
    }
    const it = { kind: "section", replaces: "Dr. Roger Collins", literal: "", pages: many.map((p) => p.path), quote: "Remove Dr. Roger Collins from the site" };
    const files = S.tedItemFiles(root, it, many);
    assert.ok(files.length && files.every((f) => f.startsWith("resources/pages/about-us/")), files.join(", "));
    assert.ok(S.tedItemFiles(root, { ...it, replaces: "Nobody Here" }, many).some((f) => f.includes("/kelly/")), "nothing found: list unchanged");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
