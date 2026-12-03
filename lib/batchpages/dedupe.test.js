// node lib/batchpages/dedupe.test.js — one page per treatment (cases from aiviaesthetics, 2026-12-01)
"use strict";
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const D = require("./dedupe");
const L = require("./listing");

const LOC = "Agoura Hills, CA";
const P = D.placeWords(LOC);

// Treatment keys: place words and marks go, names stay whole.
assert.strictEqual(D.treatmentKey("HydraFacial® in Agoura Hills, CA", P), "hydrafacial");
assert.strictEqual(D.treatmentKey("hydrafacial-in-agoura-hills-ca", P), "hydrafacial");
assert.strictEqual(D.treatmentKey("rejuran-healer-in-agoura-hills", P), "rejuran healer");
assert.strictEqual(D.treatmentKey("sculptra-and-radiesse-in-agoura-hills-ca", P), D.treatmentKey("sculptra-radiesse", P));
assert.strictEqual(D.treatmentKey("Neurotoxins (Botox®, Dysport®, Xeomin®) in Agoura Hills, CA", P), "neurotoxins");
assert.notStrictEqual(D.treatmentKey("Facials", P), D.treatmentKey("AIVI Deep Cleansing Facials", P), "different pages, never merged");

// A small site repo on disk: pages + one portfolio item + menu.
const repo = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-"));
const put = (kind, slug, res, doc) => {
  const d = path.join(repo, "resources", kind, slug); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "resource.json"), JSON.stringify({ git_id: `page-${slug}-g99gen`, slug, status: "publish", ...res }));
  fs.writeFileSync(path.join(d, "elementor.json"), JSON.stringify(doc || { elements: [] }));
};
put("pages", "services", { title: "Services" });
put("pages", "hydrafacial", { title: "HydraFacial" });
put("pages", "hydrafacial-in-agoura-hills-ca", { title: "HydraFacial® in Agoura Hills, CA" });
put("pages", "microneedling", { title: "Microneedling" });
put("pages", "facials-rejuvenation", { title: "Facials & Rejuvenation" });
put("astra-portfolios", "botox-dysport", { title: "Botox® in Agoura Hills, CA", public_url: "{{SITE_URL}}/portfolio/botox-dysport/" });
const pages = D.readPages(repo);
assert.strictEqual(pages.find((p) => p.slug === "botox-dysport").url, "/portfolio/botox-dysport/");

// Batch targets: Botox replaces the portfolio item in place; HydraFacial replaces /hydrafacial/ and drafts the
// suffixed copy; a brand-new treatment is new; two targets for one treatment → the second is skipped.
const { plan, notes } = D.planTargets(pages, [
  { slug: "botox-dysport-in-agoura-hills-ca", title: "Botox® and Dysport® in Agoura Hills, CA" },
  { slug: "hydrafacial-in-agoura-hills-ca", title: "HydraFacial® in Agoura Hills, CA" },
  { slug: "pdo-thread-lift-in-agoura-hills-ca", title: "PDO Thread Lift in Agoura Hills, CA" },
  { slug: "hydrafacial-md", title: "HydraFacial" },
], LOC, ["home", "services"]);
const by = Object.fromEntries(plan.map((p) => [p.target.slug, p]));
assert.deepStrictEqual([by["botox-dysport-in-agoura-hills-ca"].url, by["botox-dysport-in-agoura-hills-ca"].kind], ["/portfolio/botox-dysport/", "astra-portfolios"]);
assert.strictEqual(by["hydrafacial-in-agoura-hills-ca"].url, "/hydrafacial/");
assert.deepStrictEqual(by["hydrafacial-in-agoura-hills-ca"].drafts, ["hydrafacial-in-agoura-hills-ca"]);
assert.strictEqual(by["pdo-thread-lift-in-agoura-hills-ca"].replaces, null);
assert.strictEqual(by["hydrafacial-md"], undefined, "second page for the same treatment is not written");
assert.ok(notes.some((n) => /same treatment as another page in this batch/.test(n)));

// Site duplicates: plain slug kept with the TED page's content.
const dups = D.siteDuplicates(pages, LOC, ["services"]);
assert.deepStrictEqual(dups.map((g) => [g.url, g.from && g.from.slug, g.drafts]), [["/hydrafacial/", "hydrafacial-in-agoura-hills-ca", ["hydrafacial-in-agoura-hills-ca"]]]);

// Menu: the item for the drafted copy is re-pointed in place (keeps its spot), never added twice.
const menus = { menus: [{ slug: "main-menu", items: [
  { source_id: 10, parent_source_id: 0, title: "Services", url: "{{SITE_URL}}/services/" },
  { source_id: 11, parent_source_id: 10, menu_order: 1, title: "HydraFacial® in Agoura Hills, CA", url: "{{SITE_URL}}/hydrafacial-in-agoura-hills-ca/" },
  { source_id: 12, parent_source_id: 10, menu_order: 2, title: "Microneedling", url: "{{SITE_URL}}/microneedling/" },
] }] };
const m = D.fixMenu(menus, plan.filter((p) => p.target.slug !== "pdo-thread-lift-in-agoura-hills-ca"), LOC).doc.menus[0].items;
assert.deepStrictEqual(m.map((i) => [i.source_id, i.url]), [
  [10, "{{SITE_URL}}/services/"], [11, "{{SITE_URL}}/hydrafacial/"], [12, "{{SITE_URL}}/microneedling/"], [13, "{{SITE_URL}}/portfolio/botox-dysport/"]]);
assert.strictEqual(m[3].parent_source_id, 10, "new item under Services");

// Cards: in a grid, the drafted copy's card goes when the kept page has one; a section that links to many
// treatments is never taken for a card (aivi /services/: 136 kB → 55 kB before this rule).
const card = (slug, id) => ({ id, elType: "container", elements: [{ id: id + "h", elType: "widget", widgetType: "heading", settings: { title: slug, link: { url: `{{SITE_URL}}/${slug}/` } } }] });
const grid = { elements: [{ id: "s", elType: "container", elements: [
  { id: "g", elType: "container", elements: [card("hydrafacial", "c1"), card("hydrafacial-in-agoura-hills-ca", "c2"), card("microneedling", "c3")] },
  { id: "intro", elType: "container", elements: [{ id: "t", elType: "widget", widgetType: "text-editor", settings: { editor: '<a href="/hydrafacial-in-agoura-hills-ca/">x</a> and <a href="/microneedling/">y</a>' } }] },
] }] };
const r = L.fixLinks(grid, [{ from: "hydrafacial-in-agoura-hills-ca", to: "hydrafacial", toUrl: "/hydrafacial/" }], ["hydrafacial", "microneedling"]);
const g = r.doc.elements[0].elements[0].elements;
assert.deepStrictEqual(g.map((c) => c.id), ["c1", "c3"], "only the duplicate card goes");
assert.ok(r.doc.elements[0].elements[1], "the section linking to many treatments stays");
assert.ok(/href=\\"\/hydrafacial\/\\"/.test(JSON.stringify(r.doc)), "other links re-pointed to the kept page");
assert.ok(!L.linksTo(r.doc, "hydrafacial-in-agoura-hills-ca"));

// Re-pointing to a portfolio item keeps the address form and never turns /portfolio/x/ into /portfolio/portfolio/x/.
assert.strictEqual(L.repoint({ u: "{{SITE_URL}}/botox-dysport-in-agoura-hills-ca/" }, "botox-dysport-in-agoura-hills-ca", "/portfolio/botox-dysport/").u, "{{SITE_URL}}/portfolio/botox-dysport/");
assert.strictEqual(L.repoint({ u: "https://x.test/portfolio/xeomin/" }, "xeomin", "/neurotoxins/").u, "https://x.test/neurotoxins/");
assert.ok(!L.linksTo({ u: "/xeomin-and-more/" }, "xeomin"), "a longer slug is not a link to the shorter one");

fs.rmSync(repo, { recursive: true, force: true });
console.log("dedupe: all tests pass");

// Cards in different rows of one section: the duplicate's card goes even when the kept card is in another row
// (aivi "Explore every treatment": repointing it showed HydraFacial twice).
{
  const L2 = require("./listing");
  const card = (slug, id) => ({ id, elType: "container", elements: [{ id: id + "b", elType: "widget", widgetType: "button", settings: { text: slug, link: { url: `/${slug}/` } } }] });
  const row = (id, ...cards) => ({ id, elType: "container", elements: cards });
  const doc = { elements: [
    { id: "explore", elType: "container", elements: [row("r1", card("hydrafacial", "a"), card("microneedling", "b")), row("r2", card("hydrafacial-in-agoura-hills-ca", "c"), card("daxxify", "d"))] },
    { id: "only", elType: "container", elements: [row("r3", card("hydrafacial-in-agoura-hills-ca", "e"), card("daxxify", "f"))] },
  ] };
  const r = L2.fixLinks(doc, [{ from: "hydrafacial-in-agoura-hills-ca", to: "hydrafacial", toUrl: "/hydrafacial/" }], ["hydrafacial", "microneedling", "daxxify"]);
  const ids = (n) => { const o = []; const w = (e) => { o.push(e.id); (e.elements || []).forEach(w); }; w(n); return o; };
  assert.ok(!ids(r.doc.elements[0]).includes("c"), "duplicate card in another row of the same section is removed");
  assert.ok(ids(r.doc.elements[1]).includes("e"), "a section without the kept page keeps the card, re-pointed");
  assert.ok(L2.linksTo(r.doc.elements[1], "hydrafacial") && !L2.linksTo(r.doc, "hydrafacial-in-agoura-hills-ca"));
  console.log("dedupe: cross-row card test passes");
}

// One card per page per section: a second card for the same page (left by an earlier run) goes.
{
  const L3 = require("./listing");
  const card = (slug, id) => ({ id, elType: "container", elements: [{ id: id + "b", elType: "widget", widgetType: "button", settings: { text: slug, link: { url: `/${slug}/` } } }] });
  const doc = { elements: [{ id: "s", elType: "container", elements: [
    { id: "r1", elType: "container", elements: [card("hydrafacial", "a"), card("daxxify", "b")] },
    { id: "r2", elType: "container", elements: [card("hydrafacial", "c"), card("microneedling", "d")] }] }] };
  const r = L3.fixLinks(doc, [], ["daxxify", "microneedling"], ["hydrafacial"]);
  const ids = []; const w = (e) => { ids.push(e.id); (e.elements || []).forEach(w); }; r.doc.elements.forEach(w);
  assert.deepStrictEqual(["a", "b", "c", "d"].filter((x) => ids.includes(x)), ["a", "b", "d"], "second HydraFacial card removed, others kept");
  console.log("dedupe: one-card-per-section test passes");
}

// The template's own treatment in a batch: the template is the page replaced (never drafted).
{
  const pagesT = [{ slug: "dermaplaning-facials-in-agoura-hills-ca", dir: "dermaplaning-facials-in-agoura-hills-ca", kind: "pages", url: "/dermaplaning-facials-in-agoura-hills-ca/", title: "Dermaplaning Facials in Agoura Hills, CA", status: "publish" },
    { slug: "dermaplaning-facials", dir: "dermaplaning-facials", kind: "pages", url: "/dermaplaning-facials/", title: "Dermaplaning Facials", status: "publish" }];
  const r = D.planTargets(pagesT, [{ slug: "dermaplaning-facials-in-agoura-hills-ca", title: "Dermaplaning Facials in Agoura Hills, CA" }], LOC, ["home"], ["dermaplaning-facials-in-agoura-hills-ca"]);
  assert.strictEqual(r.plan[0].slug, "dermaplaning-facials-in-agoura-hills-ca", "template wins");
  assert.deepStrictEqual(r.plan[0].drafts, ["dermaplaning-facials"]);
  console.log("dedupe: template-treatment test passes");
}

// A service TED flags as probably built as an existing page ("Hydrafacial MD" → /hydrafacial/) replaces that page.
{
  const pagesL = [{ slug: "hydrafacial", dir: "hydrafacial", kind: "pages", url: "/hydrafacial/", title: "HydraFacial® in Agoura Hills, CA", status: "publish" }];
  const r = D.planTargets(pagesL, [{ slug: "hydrafacial-md-in-agoura-hills-ca", title: "Hydrafacial MD in Agoura Hills, CA", like: "hydrafacial" }], LOC, ["home"]);
  assert.strictEqual(r.plan[0].slug, "hydrafacial", "replaces the flagged page, no second HydraFacial page");
  const r2 = D.planTargets(pagesL, [{ slug: "hydrafacial-md-in-agoura-hills-ca", title: "Hydrafacial MD in Agoura Hills, CA" }], LOC, ["home"]);
  assert.strictEqual(r2.plan[0].replaces, null, "without the flag the strict match keeps them apart");
  console.log("dedupe: probably-built-as test passes");
}

// Exact duplicate menu items (same link, same parent) go; the first stays; a parent item is never removed.
{
  const menus = { menus: [{ slug: "main", items: [
    { source_id: 1, parent_source_id: 0, title: "Services", url: "{{SITE_URL}}/services/" },
    { source_id: 2, parent_source_id: 1, title: "Cherry", url: "{{SITE_URL}}/cherry/" },
    { source_id: 3, parent_source_id: 1, title: "Cherry again", url: "{{SITE_URL}}/cherry/" },
    { source_id: 4, parent_source_id: 0, title: "Cherry top", url: "{{SITE_URL}}/cherry/" },
  ] }] };
  const r = D.fixMenu(menus, [], LOC);
  assert.deepStrictEqual(r.doc.menus[0].items.map((i) => i.source_id), [1, 2, 4], "same link under another parent stays");
  assert.ok(r.notes.some((n) => /removed 1 duplicate item/.test(n)));
  console.log("dedupe: duplicate menu item test passes");
}

// fresh (TED New service pages): always a new page at the typed address, never a same-treatment replacement (2026-12-02).
{
  const D2 = require("./dedupe");
  const site = [{ slug: "lip-filler-in-agoura-hills-ca", title: "Lip Filler in Agoura Hills, CA", url: "/lip-filler-in-agoura-hills-ca/", dir: "lip-filler-in-agoura-hills-ca", kind: "pages", status: "publish" }];
  const r = D2.planTargets(site, [{ slug: "lip-filler", title: "Lip Filler", fresh: true }], "Agoura Hills, CA");
  require("assert").strictEqual(r.plan[0].replaces, null, "fresh never replaces the same treatment");
  require("assert").strictEqual(r.plan[0].slug, "lip-filler");
  const old = D2.planTargets(site, [{ slug: "lip-filler", title: "Lip Filler" }], "Agoura Hills, CA");
  require("assert").strictEqual(old.plan[0].replaces, "lip-filler-in-agoura-hills-ca", "without fresh: one page per treatment (unchanged)");
  require("assert").throws(() => D2.planTargets(site, [{ slug: "lip-filler-in-agoura-hills-ca", title: "X", fresh: true }], ""), /already a page/);
  console.log("dedupe: fresh test passes");
}

// menuPath (TED Import from content, 2026-12-03): each page goes under its folder's menu group; a missing group (or
// a missing "Concerns" top item) is added once; an item already linking the address is reused, nothing else moves.
{
  const menus = { menus: [{ name: "Main", location: "primary", items: [
    { source_id: 1, parent_source_id: 0, menu_order: 1, title: "Home", url: "{{SITE_URL}}/" },
    { source_id: 2, parent_source_id: 0, menu_order: 2, title: "Services", url: "{{SITE_URL}}/services/" },
    { source_id: 3, parent_source_id: 2, menu_order: 1, title: "Fillers", url: "#" },
    { source_id: 4, parent_source_id: 3, menu_order: 1, title: "Dermal Fillers", url: "{{SITE_URL}}/dermal-fillers/" },
  ] }] };
  const plan = [
    { slug: "facial-balancing-in-agoura-hills-ca", url: "/facial-balancing-in-agoura-hills-ca/", drafts: [],
      target: { title: "Facial Balancing in Agoura Hills, CA", menuTitle: "Facial Balancing", menuPath: ["Services", "Fillers"] } },
    { slug: "rha-fillers-in-agoura-hills-ca", url: "/rha-fillers-in-agoura-hills-ca/", drafts: [],
      target: { title: "RHA Fillers in Agoura Hills, CA", menuTitle: "RHA Fillers", menuPath: ["Services", "Fillers"] } },
    { slug: "scalp-micro", url: "/scalp-micro/", drafts: [], target: { title: "Scalp Micro", menuPath: ["Services", "Hair Restoration"] } },
    { slug: "acne-scars", url: "/acne-scars/", drafts: [], target: { title: "Acne Scars", menuPath: ["Concerns", "Acne"] } },
    { slug: "melasma", url: "/melasma/", drafts: [], target: { title: "Melasma", menuPath: ["Concerns", "Pigment"] } },
  ];
  const m = D.fixMenu(menus, plan, LOC);
  const items = m.doc.menus[0].items;
  const t = (title) => items.find((i) => i.title === title);
  const assert2 = require("assert");
  assert2.strictEqual(t("Facial Balancing").parent_source_id, 3, "under the existing Fillers group");
  assert2.strictEqual(t("RHA Fillers").parent_source_id, 3, "a similar treatment's item is not re-pointed");
  assert2.strictEqual(t("Dermal Fillers").url, "{{SITE_URL}}/dermal-fillers/", "existing item keeps its link");
  assert2.strictEqual(t("Hair Restoration").parent_source_id, 2, "new group under Services");
  assert2.strictEqual(t("Scalp Micro").parent_source_id, t("Hair Restoration").source_id);
  assert2.strictEqual(items.filter((i) => i.title === "Concerns").length, 1, "Concerns added once");
  assert2.strictEqual(t("Concerns").parent_source_id, 0);
  assert2.strictEqual(t("Acne").parent_source_id, t("Concerns").source_id);
  assert2.strictEqual(t("Melasma").parent_source_id, t("Pigment").source_id);
  assert2.strictEqual(new Set(items.map((i) => i.source_id)).size, items.length, "ids unique");
  // Run again with the result: nothing is added twice.
  const again = D.fixMenu(m.doc, plan, LOC).doc.menus[0].items;
  assert2.strictEqual(again.length, items.length, "a re-run adds nothing");
  console.log("dedupe: menuPath test passes");
}

// menu_order is global in WordPress (tedtest, 2026-12-03): new items numbered 1, 2 inside a group numbered 6 lost their
// parent on deploy and showed at the top level. After an add, every item comes after its parent and the old order holds.
{
  const menus = { menus: [{ name: "Main", location: "primary", items: [
    { source_id: 90011, parent_source_id: 0, menu_order: 1, title: "Home", url: "{{SITE_URL}}/" },
    { source_id: 90012, parent_source_id: 0, menu_order: 3, title: "Services", url: "{{SITE_URL}}/services/" },
    { source_id: 90013, parent_source_id: 90012, menu_order: 4, title: "Botox", url: "{{SITE_URL}}/botox/" },
    { source_id: 90015, parent_source_id: 90012, menu_order: 6, title: "Biostimulators", url: "{{SITE_URL}}/biostimulators/" },
    { source_id: 90016, parent_source_id: 90015, menu_order: 7, title: "Sculptra", url: "{{SITE_URL}}/sculptra/" },
    { source_id: 90020, parent_source_id: 0, menu_order: 9, title: "About", url: "{{SITE_URL}}/about/" },
  ] }] };
  const plan = [
    { slug: "rejuran", url: "/rejuran/", drafts: [], target: { title: "Rejuran", menuPath: ["Services", "Biostimulators"] } },
    { slug: "tca-cross", url: "/tca-cross/", drafts: [], target: { title: "TCA CROSS", menuPath: ["Services", "Chemical Peel"] } },
  ];
  const items = D.fixMenu(menus, plan, LOC).doc.menus[0].items;
  const by = new Map(items.map((i) => [i.source_id, i]));
  const assert3 = require("assert");
  for (const i of items) if (i.parent_source_id) assert3.ok(by.get(i.parent_source_id).menu_order < i.menu_order, `${i.title} after its parent`);
  assert3.strictEqual(new Set(items.map((i) => i.menu_order)).size, items.length, "orders unique");
  const order = [...items].sort((a, b) => a.menu_order - b.menu_order).map((i) => i.title);
  assert3.deepStrictEqual(order, ["Home", "Services", "Botox", "Biostimulators", "Sculptra", "Rejuran", "Chemical Peel", "TCA CROSS", "About"]);
  console.log("dedupe: global menu_order test passes");
}
