// lib/novamira/run.js: what WordPress tells an edit run. The menus are Gentle Giant
// Care's before and after PR #35 (edit-1794806648873, 16 Nov): HRT was moved first
// under Wellness in the Master Menu only, though the request said "all pages and
// locations", and the peptide links left Regenerative Medicine in all three menus.
"use strict";
const assert = require("assert");
const R = require("./lib/novamira/run");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); pass++; console.log("  ok   " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); }
};

const menu = (name, tree) => ({ name, items: tree.map(([title, kids]) => ({ title, children: (kids || []).map((k) => ({ title: k })) })) });
const regenBefore = ["Peptide Therapy", "Peptide Dosage Calculator", "Exosome Nebulizer &#038; IV", "Stem Cell IV"];
const regenAfter = ["Exosome Nebulizer &#038; IV", "Stem Cell IV"];
const BEFORE = [
  menu("Master Menu", [["Wellness", ["Peptide Therapy", "Peptide Dosage Calculator", "Hormone Replacement Therapy", "Weight Loss"]], ["Regenerative Medicine", regenBefore]]),
  menu("Atlanta Menu", [["Wellness", ["Peptide Therapy", "Hormone Replacement Therapy", "Weight Loss"]], ["Regenerative Medicine", regenBefore]]),
  menu("Beverly Hill Menu", [["Wellness", ["Peptide Therapy", "Hormone Replacement Therapy", "Weight Loss"]], ["Regenerative Medicine", regenBefore]]),
];
const AFTER_PR35 = [
  menu("Master Menu", [["Wellness", ["Hormone Replacement Therapy", "Peptide Therapy", "Weight Loss"]], ["Regenerative Medicine", regenAfter]]),
  menu("Atlanta Menu", [["Wellness", ["Peptide Therapy", "Hormone Replacement Therapy", "Weight Loss"]], ["Regenerative Medicine", regenAfter]]),
  menu("Beverly Hill Menu", [["Wellness", ["Peptide Therapy", "Hormone Replacement Therapy", "Weight Loss"]], ["Regenerative Medicine", regenAfter]]),
];
const hrt = { kind: "menu", quote: "Move HRT as the 1st on the list for all pages and locations", menu: { op: "move", label: "Hormone Replacement Therapy", under: "Wellness" } };
const peptide = { kind: "menu", quote: "Also remove the peptides here", menu: { op: "remove", label: "Peptide Therapy", under: "Regenerative Medicine" } };

(async () => {
  await t("PR #35: HRT moved in one menu of three, request said all -> not done, names the menus", () => {
    const v = R.menuVerdict(hrt, BEFORE, AFTER_PR35);
    assert.strictEqual(v.status, "not_done");
    assert.match(v.note, /moved under Wellness in "Master Menu", but not in "Atlanta Menu", "Beverly Hill Menu"/);
  });
  await t("the same move without 'all' -> done, the other menus noted", () => {
    const v = R.menuVerdict({ ...hrt, quote: "Move HRT first" }, BEFORE, AFTER_PR35);
    assert.strictEqual(v.status, "done");
    assert.ok(v.warn);
  });
  await t("PR #35 + follow-up (PR #36): moved in all three -> done", () => {
    const fixed = AFTER_PR35.map((m) => ({ ...m, items: m.items.map((it) => it.title === "Wellness" ? { ...it, children: ["Hormone Replacement Therapy", "Peptide Therapy", "Weight Loss"].map((title) => ({ title })) } : it) }));
    assert.strictEqual(R.menuVerdict(hrt, BEFORE, fixed).status, "done");
  });
  await t("peptide removed from Regenerative Medicine in every menu -> done, though still under Wellness", () => {
    const v = R.menuVerdict(peptide, BEFORE, AFTER_PR35);
    assert.strictEqual(v.status, "done", v.note);
  });
  await t("a removal that did not happen -> not done", () => {
    assert.strictEqual(R.menuVerdict(peptide, BEFORE, BEFORE).status, "not_done");
  });
  await t("add and rename", () => {
    const add = { kind: "menu", quote: "add Stem Cell Facial", menu: { op: "add", label: "Stem Cell Facial", under: "Regenerative Medicine" } };
    const added = BEFORE.map((m) => ({ ...m, items: m.items.map((it) => it.title === "Regenerative Medicine" ? { ...it, children: [...it.children, { title: "Stem Cell Facial" }] } : it) }));
    assert.strictEqual(R.menuVerdict(add, BEFORE, added).status, "done");
    assert.strictEqual(R.menuVerdict(add, BEFORE, BEFORE).status, "not_done");
    const ren = { kind: "menu", quote: "rename", menu: { op: "rename", label: "Weight Loss", to: "Medical Weight Loss", under: "Wellness" } };
    const renamed = BEFORE.map((m) => ({ ...m, items: m.items.map((it) => it.title === "Wellness" ? { ...it, children: it.children.map((c) => (c.title === "Weight Loss" ? { title: "Medical Weight Loss" } : c)) } : it) }));
    assert.strictEqual(R.menuVerdict(ren, BEFORE, renamed).status, "done");
  });
  await t("cannot say: relink, no menu data, or a parent no menu has", () => {
    assert.strictEqual(R.menuVerdict({ kind: "menu", menu: { op: "relink", label: "X" } }, BEFORE, BEFORE), null);
    assert.strictEqual(R.menuVerdict(peptide, null, AFTER_PR35), null);
    assert.strictEqual(R.menuVerdict({ ...peptide, menu: { ...peptide.menu, under: "Nowhere" } }, BEFORE, AFTER_PR35), null);
  });

  const lit = { kind: "text", literal: "Healthcare without the wait", replaces: "Old words here" };
  const rc = (rows) => ({ results: rows });
  await t("text: saved and served -> done; stale cache noted", () => {
    const v = R.textVerdict(lit, rc([{ text: lit.literal, in_saved_data: true, in_render: true, on_live_page: false, on_live_page_uncached: true, reading: "live only past the cache" }, { text: lit.replaces, in_saved_data: false }]));
    assert.strictEqual(v.status, "done");
    assert.match(v.note, /cached copy/);
  });
  await t("text: saved but not served -> not done with the reason", () => {
    const v = R.textVerdict(lit, rc([{ text: lit.literal, in_saved_data: true, in_render: true, on_live_page: false, on_live_page_uncached: false, reading: "rendered, but the page visitors get does not show it" }]));
    assert.strictEqual(v.status, "not_done");
    assert.match(v.note, /rendered, but/);
  });
  await t("text: old words still saved -> left to the browser", () => {
    assert.strictEqual(R.textVerdict(lit, rc([{ text: lit.literal, in_saved_data: true, in_render: true, on_live_page: true, on_live_page_uncached: true }, { text: lit.replaces, in_saved_data: true }])), null);
  });
  await t("text: live page unreadable -> left to the browser", () => {
    assert.strictEqual(R.textVerdict(lit, rc([{ text: lit.literal, in_saved_data: true, in_render: true, on_live_page: null, on_live_page_uncached: null }])), null);
  });

  await t("factsText: every menu, the 'all menus' rule, page facts and shared templates", () => {
    const s = R.factsText({ connected: true, menus: BEFORE, pages: [{ path: "/services/concierge-medicine/", type: "astra-portfolio", status: "publish", featured_image: { file: "24x7.webp" }, templates: [{ id: 32177, title: "Master Services Breadcrumb" }] }] });
    for (const w of ['MENU "Atlanta Menu"', "Peptide Dosage Calculator", "There are 3 menus", "EVERY menu", "featured image 24x7.webp", '"Master Services Breadcrumb"']) assert.ok(s.includes(w), w);
    assert.strictEqual(R.factsText({ connected: false }), "");
  });
  await t("pathsInRequest: only this site's pages", () => {
    const p = R.pathsInRequest("https://gentlegiantcarellc.gogroth.com", "see https://gentlegiantcarellc.gogroth.com/master-all-services/ and https://other.com/x/ and https://gentlegiantcarellc.gogroth.com/services/concierge-medicine.", []);
    assert.deepStrictEqual(p, ["/master-all-services/", "/services/concierge-medicine/"]);
  });

  // A stand-in for lib/novamira/index.js
  const fake = ({ connected = true, menus = AFTER_PR35, render = null, throws = false } = {}) => ({
    calls: [],
    async get() { return connected ? { status: "connected" } : null; },
    async read(site, ability, params) {
      this.calls.push(ability);
      if (throws) throw new Error("site down");
      if (ability === "g99-read/menus") return { menus };
      if (ability === "g99-read/render-check") return render || { results: params.texts.map((x) => ({ text: x, in_saved_data: true, in_render: true, on_live_page: true, on_live_page_uncached: true })) };
      throw new Error("unexpected " + ability);
    },
    async readMany(site, calls) { return Promise.all(calls.map((c) => this.read(site, c.ability, c.params).then((data) => ({ ok: true, data }), (e) => ({ ok: false, error: e.message })))); },
  });
  const items = () => [{ ...hrt }, { ...peptide }, { kind: "text", literal: "Healthcare without the wait", pages: ["/services/concierge-medicine/"] }, { kind: "section", title: "card order" }];
  await t("verify: decides menus and words, leaves the section to the browser", async () => {
    const its = items();
    const r = await R.verify(fake(), "https://gentlegiantcarellc.gogroth.com", its, { menus: BEFORE });
    assert.strictEqual(r.decided, 3);
    assert.deepStrictEqual(r.rest.map((i) => i.kind), ["section"]);
    assert.strictEqual(its[0].result.status, "not_done");
    assert.strictEqual(its[0].result.how, "wordpress");
    assert.strictEqual(its[1].result.status, "done");
    assert.strictEqual(its[2].result.status, "done");
  });
  await t("verify: a site that is not connected changes nothing", async () => {
    const its = items();
    const r = await R.verify(fake({ connected: false }), "https://x.com", its, { menus: BEFORE });
    assert.strictEqual(r.decided, 0);
    assert.strictEqual(r.rest.length, 4);
    assert.ok(its.every((i) => !i.result));
  });
  await t("verify: no menus from the plan step -> menu items go to the browser", async () => {
    const r = await R.verify(fake(), "https://x.com", items(), { menus: null });
    assert.deepStrictEqual(r.rest.map((i) => i.kind), ["menu", "menu", "section"]);
  });
  await t("verify: a read that fails leaves every item to the browser", async () => {
    const its = items();
    const r = await R.verify(fake({ throws: true }), "https://x.com", its, { menus: BEFORE });
    assert.strictEqual(r.rest.length, 4);
    assert.ok(r.error);
    assert.ok(its.every((i) => !i.result));
  });
  await t("readSite: menus, linked pages and the templates they show", async () => {
    const f = fake();
    f.read = async function (site, ability, params) {
      if (ability === "g99-read/menus") return { menus: BEFORE };
      if (ability === "g99-read/post" && params.path) return { id: 34445, type: "astra-portfolio", status: "publish", featured_image: { file: "24x7.webp" } };
      if (ability === "g99-read/post" && params.id) return { id: params.id, title: "Master Services Breadcrumb" };
      if (ability === "g99-read/elementor-elements") return { templates: [{ element_id: "c1", template_id: 32177 }] };
      throw new Error(ability);
    };
    const wp = await R.readSite(f, "https://gentlegiantcarellc.gogroth.com", { text: "Change https://gentlegiantcarellc.gogroth.com/services/concierge-medicine/ banner" });
    assert.strictEqual(wp.connected, true);
    assert.strictEqual(wp.menus.length, 3);
    assert.strictEqual(wp.pages[0].templates[0].title, "Master Services Breadcrumb");
    assert.deepStrictEqual(await R.readSite(fake({ connected: false }), "https://x.com"), { connected: false });
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
