// node lib/batchpages/designs.test.js — designs and rebuildable pages from a site repo
"use strict";
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { listDesigns, textOf } = require("./designs");

const repo = fs.mkdtempSync(path.join(os.tmpdir(), "designs-"));
const big = (title) => ({ elements: [{ id: "c", elType: "container", elements: Array.from({ length: 45 }, (_, i) => ({ id: "w" + i, elType: "widget", widgetType: "heading", settings: { title: i ? "x" : title } })) }] });
const put = (kind, slug, res, doc) => {
  const d = path.join(repo, "resources", kind, slug); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "resource.json"), JSON.stringify({ slug, status: "publish", ...res }));
  fs.writeFileSync(path.join(d, "elementor.json"), JSON.stringify(doc));
};
put("astra-portfolios", "botox-dysport", { title: "Botox®", public_url: "{{SITE_URL}}/portfolio/botox-dysport/" }, big("Botox"));
put("pages", "hydrafacial-in-agoura-hills-ca", { title: "HydraFacial in Agoura Hills, CA" }, big("HydraFacial"));
put("astra-portfolios", "xeomin", { title: "Xeomin" }, { elements: [{ id: "a", elType: "widget", widgetType: "heading", settings: { title: "Xeomin" } }] });
put("pages", "home", { title: "Home" }, big("Home"));
put("pages", "old-copy", { title: "Old", status: "draft" }, big("Old"));

const r = listDesigns(repo);
assert.deepStrictEqual(r.designs.map((d) => d.url), ["/portfolio/botox-dysport/", "/hydrafacial-in-agoura-hills-ca/"], "real layouts only, core and drafts left out");
assert.deepStrictEqual(r.pages.map((d) => d.url).sort(), ["/hydrafacial-in-agoura-hills-ca/", "/portfolio/botox-dysport/", "/portfolio/xeomin/"]);
assert.strictEqual(r.pages.find((p) => p.slug === "xeomin").kind, "astra-portfolios");
assert.ok(textOf(big("Botox")).startsWith("Botox"));
fs.rmSync(repo, { recursive: true, force: true });
console.log("designs: all tests pass");
