// A new page asked for in a TED task (lib/ted/new-page.js): understood, built
// from the site's own sections, checked, reported with its address.
//
// No network, no model: a small GitOps repo in a temp folder, a scripted model.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const U = require("./lib/ted/understand");
const NP = require("./lib/ted/new-page");
const L = require("./gitops-layout");
const GJ = require("./gitops-json");
const R = require("./lib/ted/report");
const GATE = require("./gitops-validate");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

// ---- a tiny site --------------------------------------------------------------
function makeSite() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "g99-np-"));
  const put = (rel, obj) => { const f = path.join(root, "resources", rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(obj, null, 4) + "\n"); };
  const w = (id, widgetType, settings) => ({ id, elType: "widget", widgetType, settings, elements: [] });
  const box = (id, h, txt) => ({ id, elType: "container", settings: { background_color: "#FAF8F5" }, elements: [w(id + "h", "heading", { title: h, title_color: "#2C2C2C", typography_font_family: "EB Garamond" }), w(id + "t", "text-editor", { editor: `<p>${txt}</p>` })] });
  put("site.json", { front_page_git_id: "page-home-1" });
  put("pages/home/resource.json", { git_id: "page-home-1", title: "Home", status: "publish", slug: "home" });
  put("pages/home/elementor.json", { schema_version: 1, elementor_version: "3", document_settings: { hide_title: "yes" }, elements: [
    { id: "aa11aa1", elType: "container", settings: {}, elements: [w("aa11aa2", "heading", { title: "Welcome to Glow Spa", typography_font_family: "EB Garamond" })] },
    { id: "bb22bb1", elType: "container", settings: {}, elements: [box("bb22b1", "Facials", "Deep cleansing."), box("bb22b2", "Peels", "Brighter skin."), box("bb22b3", "Lasers", "Smooth skin."), box("bb22b4", "Botox", "Fewer lines.")] },
    { id: "cc33cc1", elType: "container", settings: {}, elements: [w("cc33cc2", "heading", { title: "Book your visit" }), w("cc33cc3", "button", { text: "Book Now", background_color: "#D0A990" })] },
  ] });
  put("pages/about-us/resource.json", { git_id: "page-about-2", title: "About Us", status: "publish", slug: "about-us" });
  put("pages/about-us/elementor.json", { schema_version: 1, elementor_version: "3", document_settings: { hide_title: "yes", custom_css: ".x{}" }, elements: [
    { id: "dd44dd1", elType: "container", settings: {}, elements: [w("dd44dd2", "heading", { title: "About Glow Spa" }), w("dd44dd3", "text-editor", { editor: "<p>Since 2010.</p>" })] },
  ] });
  put("pages/privacy-policy/resource.json", { git_id: "page-privacy-3", title: "Privacy Policy", status: "publish", slug: "privacy-policy" });
  put("pages/privacy-policy/elementor.json", { schema_version: 1, elements: [] });
  put("templates/default-kit/resource.json", { is_active_kit: true, title: "Default Kit" });
  put("templates/default-kit/elementor.json", { document_settings: { system_colors: [{ _id: "primary", title: "Primary", color: "#2C2C2C" }], system_typography: [{ _id: "primary", title: "Primary", typography_font_family: "EB Garamond" }] } });
  return root;
}
const CONTENT = "Basic - $99/month: one facial a month.\nAdvanced - $179/month: two treatments a month.\nPro - $299/month: unlimited facials, priority booking.";
const item = (extra = {}) => ({ n: 1, kind: "new-page", action: "do", title: "Create Membership Plans page",
  newPage: { title: "Membership Plans", path: "/membership-plans/", content: CONTENT, keyTerms: ["Basic", "Advanced", "Pro"] }, ...extra });

// A scripted model: banner + the 4-card row from home, one card removed, words written.
function model({ structure, fit, words, html } = {}) {
  const seen = [];
  const call = async (parts) => {
    const p = parts[0].text;
    const view = p.slice(Math.max(0, p.indexOf("<!-- G99")));
    if (/building ONE NEW PAGE/.test(p)) { seen.push("structure"); return structure ? structure(view) : `${view}\nCOPY home:aa11aa1 AT END\nCOPY home:bb22bb1 AT END\nCOPY home:cc33cc1 AT END\n`; }
    if (/Fix the COUNTS/.test(p)) { seen.push("fit"); return fit ? fit(view) : `${view}\nREMOVE ${(view.match(/\[([a-z0-9]+)\] container "Botox"/) || [])[1]} CONTAINING "Botox"\n`; }
    if (/editable text of a NEW page/.test(p)) {
      seen.push("words");
      if (words) return words(view);
      const lines = ["Membership Plans", "Basic", "$99/month: one facial a month.", "Advanced", "$179/month: two treatments a month.", "Pro", "$299/month: unlimited facials, priority booking.", "Join today", "Book Now"];
      let i = 0;
      // An html block keeps its markup (the real prompt: change only its visible words).
      return view.replace(/(<!--G99 ([A-Za-z0-9_-]+) ([A-Za-z0-9_.-]+)-->)([\s\S]*?)(<!--\/G99 \2-->)/g, (m, o, id, key, inner, c) => (key === "html" ? m : o + (lines[i++] || inner) + c));
    }
    if (/Write ONE responsive HTML section/.test(p)) { seen.push("html"); return html !== undefined ? html : '<div class="plans"><h3>Basic - $99/month</h3><h3>Advanced - $179/month</h3><h3>Pro - $299/month</h3></div>'; }
    return "";
  };
  call.seen = seen;
  return call;
}
const pageDoc = (root) => JSON.parse(fs.readFileSync(path.join(root, "resources/pages/membership-plans/elementor.json"), "utf8"));
const words = (root) => GJ.readVirtual(root, "resources/pages/membership-plans/elementor.json::doc").replace(/<!--[\s\S]*?-->/g, " ");

// ---- understanding ----------------------------------------------------------------
const PAGES = [{ path: "/", slug: "home", title: "Home" }, { path: "/membership/", slug: "membership", title: "Membership" }];
const understood = (np, extra = {}) => U.normalize({ items: [{ quote: "q", title: "Create a page", kind: "new-page", action: "do", pages: [], newPage: np, ...extra }] }, PAGES).items[0];
t("understanding: a new page with its content is for the tool, at its own address", async () => {
  const it = understood({ title: "Membership Plans", path: "", content: CONTENT, keyTerms: ["Basic", "Advanced", "Pro"] });
  assert.strictEqual(it.action, "do");
  assert.deepStrictEqual(it.newPage.path, "/membership-plans/");
  assert.deepStrictEqual(it.newPage.keyTerms, ["Basic", "Advanced", "Pro"]);
  assert.deepStrictEqual(it.pages, []);
});
t("understanding: an address the site already has is a question, not a new page", async () => {
  const it = understood({ title: "Membership", path: "/membership/", content: CONTENT });
  assert.strictEqual(it.action, "question");
  assert.ok(/already exists at \/membership\//.test(it.question), it.question);
});
t("understanding: a new page without its words is for the content team", async () => {
  const it = understood({ title: "Lasers", path: "/lasers/", content: "about lasers" });
  assert.strictEqual(it.action, "person");
  assert.strictEqual(it.owner, "content");
});
t("understanding: the prompt offers new pages and keeps 'no words given' for a person", async () => {
  const p = U.buildPrompt({ title: "", text: "x", imageCount: 0, inventory: "/", businessName: "B", liveUrl: "u" });
  assert.ok(/It CAN create NEW PAGES on this site \(up to 4 per request\)/.test(p) && /EXPLICITLY asks/.test(p) && /ONLY when the sender says so for THAT page/.test(p) && /a new page whose words were not given/.test(p) && /"newPage":null/.test(p));
  assert.ok(U.KINDS.includes("new-page"));
});

// ---- layout: AT END ------------------------------------------------------------------
t("layout: COPY <page>:<id> AT END places a section on an empty page", async () => {
  const root = makeSite();
  const doc = { elements: [] };
  L.applyLayout(doc, "COPY home:aa11aa1 AT END\nCOPY about-us:dd44dd1 AT END", root, "resources/pages/x/elementor.json");
  assert.strictEqual(doc.elements.length, 2);
  assert.notStrictEqual(doc.elements[0].id, "aa11aa1", "a copy gets fresh ids");
  assert.strictEqual(doc.elements[1].elements[0].settings.title, "About Glow Spa");
});

// ---- building ------------------------------------------------------------------------
t("build: references are the front page and useful pages - never legal pages, never itself", async () => {
  const root = makeSite();
  assert.deepStrictEqual(NP.referencePages(root, "Membership Plans"), ["home", "about-us"]);
});
t("build: the page is made of the site's sections, one card removed, the sender's words in it", async () => {
  const root = makeSite();
  const call = model();
  const it = item();
  const r = await NP.applyTedItems(root, [it], call, { liveUrl: "https://glow.gogroth.com/" });
  assert.strictEqual(it.result, undefined, JSON.stringify(it.result));
  // The plans are named, so the card count is fixed in code - no model call for it.
  assert.deepStrictEqual(call.seen, ["structure", "words"]);
  assert.strictEqual(it.newPageUrl, "https://glow.gogroth.com/membership-plans/");
  assert.deepStrictEqual([...r.handled], [1]);
  assert.deepStrictEqual(r.swaps[0].files.map((f) => f.rel), ["resources/pages/membership-plans/resource.json", "resources/pages/membership-plans/elementor.json"]);
  const doc = pageDoc(root);
  assert.strictEqual(doc.elements.length, 3, "banner, cards, call to action");
  assert.strictEqual(doc.elements[1].elements.length, 3, "four cards cut to three plans");
  assert.strictEqual(doc.elements[1].elements[0].settings.background_color, "#FAF8F5", "copied cards keep their style");
  assert.strictEqual(doc.document_settings.hide_title, "yes");
  const text = words(root);
  for (const w of ["Membership Plans", "Basic", "Advanced", "Pro", "$179/month"]) assert.ok(text.includes(w), w);
  const res = JSON.parse(fs.readFileSync(path.join(root, "resources/pages/membership-plans/resource.json"), "utf8"));
  assert.deepStrictEqual([res.git_id, res.slug, res.status, res.publication_approved, res.public_url], ["page-membership-plans-g99new", "membership-plans", "publish", true, "{{SITE_URL}}/membership-plans/"]);
});
t("build: fewer cards than plans -> the last card is duplicated, with fresh ids", async () => {
  const doc = { elements: [{ id: "r1", elType: "container", elements: [
    { id: "c1", elType: "container", elements: [{ id: "w1", elType: "widget", widgetType: "flip-box", elements: [] }] },
    { id: "c2", elType: "container", elements: [{ id: "w2", elType: "widget", widgetType: "flip-box", elements: [] }] },
    { id: "h1", elType: "widget", widgetType: "heading", elements: [] }] }] };
  assert.deepStrictEqual(NP.fitCards(doc, 3), { row: "r1", from: 2, to: 3 });
  const kids = doc.elements[0].elements;
  assert.deepStrictEqual(kids.map((k) => k.elType + (k.widgetType || "")), ["container", "container", "container", "widgetheading"], "the copy sits after the last card");
  const ids = JSON.stringify(doc).match(/"id":"[^"]+"/g);
  assert.strictEqual(new Set(ids).size, ids.length, "no id used twice");
});
t("build: six flip boxes for three plans -> the last three go (the trial's case)", async () => {
  const card = (i) => ({ id: `c${i}`, elType: "container", elements: [{ id: `w${i}`, elType: "widget", widgetType: "flip-box", elements: [] }] });
  const doc = { elements: [{ id: "s0", elType: "container", elements: [{ id: "h", elType: "widget", widgetType: "heading", elements: [] }] },
    { id: "r1", elType: "container", elements: [1, 2, 3, 4, 5, 6].map(card) }] };
  NP.fitCards(doc, 3);
  assert.deepStrictEqual(doc.elements[1].elements.map((c) => c.id), ["c1", "c2", "c3"]);
});
t("build: list rows left with no words go (Basic's 2 features in a 5-row list); accordions are never touched", async () => {
  const doc = { elements: [
    { id: "a", elType: "widget", widgetType: "icon-list", settings: { icon_list: [{ text: "One facial", _id: "1" }, { text: "10% off", _id: "2" }, { text: "", _id: "3" }, { text: " <br> ", _id: "4" }, { text: "", _id: "5" }] } },
    { id: "b", elType: "widget", widgetType: "nested-accordion", settings: { items: [{ item_title: "" }, { item_title: "Q" }] } },
    { id: "c", elType: "widget", widgetType: "icon-list", settings: { icon_list: [{ text: "" }, { text: "" }] } }] };
  assert.strictEqual(NP.pruneEmptyRows(doc), 3);
  assert.deepStrictEqual(doc.elements[0].settings.icon_list.map((r) => r._id), ["1", "2"]);
  assert.strictEqual(doc.elements[1].settings.items.length, 2, "an accordion row is paired with its content");
  assert.strictEqual(doc.elements[2].settings.icon_list.length, 2, "an all-empty list is left for the check to catch");
});
// ---- rules kept in code (first prodteam run, 2026-10-12) ---------------------------
const PRODTEAM_CONTENT = "Membership Plans - choose the plan that fits your skin goals.\nBasic - $99 per month: one signature facial each month, 10% off all skincare products.\nAdvanced - $179 per month: two treatments each month (facial or chemical peel), 15% off skincare products, free birthday facial.\nPro - $299 per month: unlimited signature facials, 20% off skincare products and injectables, priority booking.\nAll plans: 12-month commitment. Cancel anytime after 12 months.";
t("rules: the page's own name is not a plan; prices and percentages are what must show", async () => {
  assert.deepStrictEqual(NP.planNames({ title: "Membership Plans", keyTerms: ["Membership Plans", "Basic", "Advanced", "Pro", "Basic"] }), ["Basic", "Advanced", "Pro"]);
  assert.deepStrictEqual(NP.figuresOf(PRODTEAM_CONTENT), ["$99", "10%", "$179", "15%", "$299", "20%"]);
});
const prodteamCards = () => {
  const w = (widgetType, settings) => ({ id: Math.random().toString(16).slice(2, 9), elType: "widget", widgetType, settings, elements: [] });
  const card = (name, price, rows) => ({ id: "c" + name, elType: "container", settings: {}, elements: [w("heading", { title: name }), w("divider", { text: price }), w("icon-list", { icon_list: rows.map((text) => ({ text })) })] });
  return { elements: [{ id: "row", elType: "container", settings: {}, elements: [w("heading", { title: "Membership Plans" }),
    card("Basic", "$99 per month", ["One signature facial each month", "10% off all skincare products", "12-month commitment", "Cancel anytime after 12 months", "Book Now"]),
    card("Advanced", "$179 per month", ["Two treatments each month (facial or chemical peel)", "15% off skincare products", "Free birthday facial"]),
    card("Pro", "$299 per month", ["Unlimited signature facials", "20% off skincare products and injectables", "Priority booking"])] }] };
};
t("rules: a price written into a plain divider goes into the card's heading", async () => {
  const doc = prodteamCards();
  assert.strictEqual(NP.dividerTextToHeading(doc), 3);
  const basic = doc.elements[0].elements[1].elements;
  assert.strictEqual(basic[0].settings.title, "Basic - $99 per month");
  assert.strictEqual(basic[1].settings.text, undefined);
  const shown = { elements: [{ id: "x", elType: "container", elements: [{ elType: "widget", widgetType: "heading", settings: { title: "Pro" } }, { elType: "widget", widgetType: "divider", settings: { text: "$299", look: "line_text" } }] }] };
  assert.strictEqual(NP.dividerTextToHeading(shown), 0, "a divider that shows its text keeps it");
});
t("rules: a card lists only its own plan's items - not the all-plans note, not a button label", async () => {
  const doc = prodteamCards();
  assert.strictEqual(NP.groundCardRows(doc, { title: "Membership Plans", content: PRODTEAM_CONTENT, keyTerms: ["Basic", "Advanced", "Pro"] }), 3);
  assert.deepStrictEqual(doc.elements[0].elements[1].elements[2].settings.icon_list.map((r) => r.text), ["One signature facial each month", "10% off all skincare products"]);
  assert.strictEqual(doc.elements[0].elements[2].elements[2].settings.icon_list.length, 3, "Advanced's own three stay");
});
t("rules: a page missing a price is kept and flagged (built), and not called done (live)", async () => {
  const root = makeSite();
  const call = model({ words: (v) => { const lines = ["Membership Plans", "Basic", "one facial a month.", "Advanced", "two treatments a month.", "Pro", "unlimited facials, priority booking."]; let i = 0;
    return v.replace(/(<!--G99 ([A-Za-z0-9_-]+) ([A-Za-z0-9_.-]+)-->)([\s\S]*?)(<!--\/G99 \2-->)/g, (m, o, id, key, inner, c) => (key === "html" ? m : o + (lines[i++] || "Book Now") + c)); } });
  const it = item();
  const r = await NP.applyTedItems(root, [it], call, {});
  assert.strictEqual(it.result, undefined, JSON.stringify(it.result));
  assert.strictEqual(r.swaps.length, 1);
  assert.deepStrictEqual(it.newPageBuilt.missing, ["$99", "$179", "$299"]);
  const live = await NP.verifyLivePage("https://g/m/", item(), fakeFetch(200, "<h1>Membership Plans</h1><h3>Basic</h3><h3>Advanced</h3><h3>Pro</h3><p>$ 99</p>"));
  assert.strictEqual(live.status, "unsure");
  assert.ok(/"\$179", "\$299"/.test(live.note) && !/"\$99"/.test(live.note), live.note);
});
t("build: no plan names -> the model fits the counts instead", async () => {
  const root = makeSite();
  const call = model();
  const it = item();
  it.newPage.keyTerms = [];
  await NP.applyTedItems(root, [it], call, {});
  assert.deepStrictEqual(call.seen, ["structure", "fit", "words"]);
});
t("build: both new files pass the commit safety gate", async () => {
  const root = makeSite();
  await NP.applyTedItems(root, [item()], model(), { liveUrl: "https://glow.gogroth.com" });
  for (const f of ["resources/pages/membership-plans/resource.json", "resources/pages/membership-plans/elementor.json"]) {
    const problems = GATE.validateFile(f, null, fs.readFileSync(path.join(root, f), "utf8"), { exists: (rel) => fs.existsSync(path.join(root, rel)) });
    assert.deepStrictEqual(problems, [], f);
  }
});
t("build: nothing on the site fits the plans -> one new section in the site's fonts and colours", async () => {
  const root = makeSite();
  const call = model({ structure: (v) => `${v}\nCOPY home:aa11aa1 AT END\nNONE: a row of cards for the three plans\n`, fit: (v) => `${v}\nNO CHANGES\n` });
  const it = item();
  await NP.applyTedItems(root, [it], call, { liveUrl: "https://glow.gogroth.com" });
  assert.strictEqual(it.result, undefined, JSON.stringify(it.result));
  assert.ok(call.seen.includes("html"));
  const doc = pageDoc(root);
  assert.strictEqual(doc.elements.length, 2);
  assert.strictEqual(doc.elements[1].elements[0].widgetType, "html", "the new section sits after the banner");
  assert.strictEqual(it.newPageBuilt.fallback, true);
});
t("build: a page that does not show its plans is kept, not deleted - the miss is flagged", async () => {
  const root = makeSite();
  const call = model({ words: (v) => v.replace(/(<!--G99 ([A-Za-z0-9_-]+) ([A-Za-z0-9_.-]+)-->)([\s\S]*?)(<!--\/G99 \2-->)/g, (m, o, id, k, inner, c) => o + "Membership Plans" + c) });
  const it = item();
  const r = await NP.applyTedItems(root, [it], call, {});
  assert.strictEqual(it.result, undefined, JSON.stringify(it.result));
  assert.strictEqual(r.swaps.length, 1);
  assert.ok(["Basic", "Advanced", "Pro"].every((t) => it.newPageBuilt.missing.includes(t)), JSON.stringify(it.newPageBuilt.missing));
  assert.ok(fs.existsSync(path.join(root, "resources/pages/membership-plans/elementor.json")), "page kept");
  const live = await NP.verifyLivePage("https://g/m/", it, fakeFetch(200, "<h1>Membership Plans</h1>"));
  assert.strictEqual(live.status, "unsure");
  assert.ok(/does not show "Basic", "Advanced", "Pro"/.test(live.note), live.note);
});
t("check: a package name split across a heading and a line still counts (Dexter, 2026-11-20)", async () => {
  const np = { title: "Packages", keyTerms: ["Microneedling face 3 treatments", "Microneedling face 4 treatments", "PRF/PRP Undereye Rejuvenation 3 treatments"],
    content: "Microneedling face 3 treatments - $999\nMicroneedling face 4 treatments - $1250\nPRF/PRP Undereye Rejuvenation 3 treatments - $1650" };
  const page = "<h1>Packages</h1><h3>Microneedling Face</h3><p>3 Treatments</p><p>$999</p><h3>Microneedling Face</h3><p>4 Treatments</p><p>$1,250</p>"
    + "<h3>PRF / PRP Under-eye Rejuvenation</h3><p>3 Treatments</p><p>$ 1,650.00</p>";
  assert.deepStrictEqual(NP.missingOnPage(page, np), []);
  assert.strictEqual((await NP.verifyLivePage("https://g/packages/", { newPage: np }, fakeFetch(200, page))).status, "done");
  // Still a miss when a package or its price is not on the page.
  const short = "<h1>Packages</h1><h3>Microneedling Face</h3><p>3 Treatments</p><p>$999</p>";
  assert.deepStrictEqual(NP.missingOnPage(short, np), ["Microneedling face 4 treatments", "PRF/PRP Undereye Rejuvenation 3 treatments", "$1250", "$1650"]);
});
t("build: a page folder that already exists is never overwritten", async () => {
  const root = makeSite();
  const it = item({ newPage: { title: "About Us", path: "/about-us/", content: CONTENT, keyTerms: [] } });
  await NP.applyTedItems(root, [it], model(), {});
  assert.strictEqual(it.result.status, "not_done");
  assert.ok(/already exists/.test(it.result.note));
  assert.ok(fs.existsSync(path.join(root, "resources/pages/about-us/elementor.json")));
});
t("build: an item that is not a new page is left alone", async () => {
  const root = makeSite();
  const other = { n: 1, kind: "text", action: "do", title: "x" };
  const r = await NP.applyTedItems(root, [other], model(), {});
  assert.strictEqual(r.swaps.length + r.handled.size, 0);
});

// ---- v3: order, widths, notes, buttons, several pages (prodteam run 2, 2026-10-12) ----
t("v3: the plans come right after the banner - the intro section moves below them", async () => {
  const card = (i) => ({ id: `c${i}`, elType: "container", settings: {}, elements: [{ id: `h${i}`, elType: "widget", widgetType: "heading", settings: {}, elements: [] }] });
  const doc = { elements: [{ id: "banner", elType: "container", elements: [] }, { id: "intro", elType: "container", elements: [{ id: "img", elType: "widget", widgetType: "image", elements: [] }] },
    { id: "plans", elType: "container", elements: [{ id: "inner", elType: "container", elements: [1, 2, 3].map(card) }] }, { id: "cta", elType: "container", elements: [] }] };
  assert.strictEqual(NP.orderPlansFirst(doc, 3), true);
  assert.deepStrictEqual(doc.elements.map((e) => e.id), ["banner", "plans", "intro", "cta"]);
  assert.strictEqual(NP.orderPlansFirst(doc, 3), false, "already in place");
});
t("v3: every plan in one row on computers - three 40% boxes (prodteam run 3) become 30.99%; tablet and phone untouched", async () => {
  const card = (i) => ({ id: `c${i}`, elType: "container", settings: { width: { unit: "%", size: 40 }, width_tablet: { unit: "%", size: 45 }, width_mobile: "" },
    elements: [{ id: `w${i}`, elType: "widget", widgetType: "flip-box", elements: [] }] });
  // The count did not change: the site's own row already had three cards, built to wrap.
  const doc = { elements: [{ id: "r", elType: "container", settings: { flex_wrap: "wrap", flex_gap: { unit: "px", size: 40, column: "40", row: "40" } }, elements: [card(1), card(2), card(3)] }] };
  assert.strictEqual(NP.fitCards(doc, 3).from, 3);
  assert.deepStrictEqual(NP.fitDesktopRow(doc, 3), { row: "r", size: 30.99 });
  for (const c of doc.elements[0].elements) {
    assert.deepStrictEqual(c.settings.width, { unit: "%", size: 30.99 });
    assert.deepStrictEqual(c.settings.width_tablet, { unit: "%", size: 45 });
    assert.strictEqual(c.settings.width_mobile, "");
  }
  assert.strictEqual(NP.fitDesktopRow(doc, 3), null, "already one row -> left alone");
  // Two cards made three in code, default 20 px gap.
  const two = { elements: [{ id: "r", elType: "container", settings: { flex_wrap: "wrap" }, elements: [card(1), card(2)] }] };
  NP.fitCards(two, 3);
  assert.deepStrictEqual(NP.fitDesktopRow(two, 3), { row: "r", size: 32.16 });
  // Cards with no % width (px, or none) are the site's design: left alone.
  const px = { elements: [{ id: "r", elType: "container", settings: {}, elements: [1, 2, 3].map((i) => ({ ...card(i), settings: { width: { unit: "px", size: 500 } } })) }] };
  assert.strictEqual(NP.fitDesktopRow(px, 3), null);
});
t("v3: a page that starts with a picture-and-words section gets the plans above it (prodteam run 3)", async () => {
  const card = (i) => ({ id: `c${i}`, elType: "container", settings: {}, elements: [{ id: `h${i}`, elType: "widget", widgetType: "heading", settings: {}, elements: [] }] });
  const doc = { elements: [{ id: "intro", elType: "container", elements: [{ id: "col", elType: "container", elements: [{ id: "img", elType: "widget", widgetType: "image", elements: [] }] }, { id: "btn", elType: "widget", widgetType: "button", elements: [] }] },
    { id: "plans", elType: "container", elements: [1, 2, 3].map(card) }, { id: "cta", elType: "container", elements: [] }] };
  assert.strictEqual(NP.orderPlansFirst(doc, 3), true);
  assert.deepStrictEqual(doc.elements.map((e) => e.id), ["plans", "intro", "cta"]);
  assert.strictEqual(NP.orderPlansFirst(doc, 3), false, "already first");
});
t("v3: the TED reply shows the new page's screen check, also when it is done", async () => {
  const html = R.outcomeComment({ items: [{ n: 1, action: "do", title: "Create Membership Plans page", pages: [], newPageUrl: "https://g/m/",
    result: { status: "done", how: "page source + screen check", note: "New page published: https://g/m/ Screen check: no problems on phones, tablets or computers." } }] }, { businessName: "Glow", jobId: "edit-1" });
  assert.ok(/new page: <a href="https:\/\/g\/m\/">https:\/\/g\/m\/<\/a> - Screen check: no problems on phones, tablets or computers\./.test(html), html);
});
t("v3: the all-plans note is a line of its own; plan lines and instructions are not", async () => {
  const np = { title: "Membership Plans", content: PRODTEAM_CONTENT + "\nPlease do not add it to the menu.", keyTerms: ["Basic", "Advanced", "Pro"] };
  assert.deepStrictEqual(NP.noteLines(np), ["Membership Plans - choose the plan that fits your skin goals.", "All plans: 12-month commitment. Cancel anytime after 12 months."]);
});
t("v3: a missing all-plans note is added in a text block right under the plans", async () => {
  const doc = prodteamCards();
  doc.elements.unshift({ id: "banner", elType: "container", settings: {}, elements: [{ id: "bt", elType: "widget", widgetType: "text-editor", settings: { editor: "<p>x</p>", text_color: "#2C2C2C" }, elements: [] }] });
  doc.elements.push({ id: "cta", elType: "container", settings: {}, elements: [] });
  const np = { title: "Membership Plans", content: PRODTEAM_CONTENT, keyTerms: ["Basic", "Advanced", "Pro"] };
  const shown = "Membership Plans choose the plan that fits your skin goals Basic Advanced Pro";
  assert.strictEqual(NP.addMissingNotes(doc, np, shown), 1);
  assert.deepStrictEqual(doc.elements.map((e) => e.id).filter((x) => ["banner", "row", "cta"].includes(x)), ["banner", "row", "cta"]);
  const note = doc.elements[2].elements[0];
  assert.strictEqual(note.widgetType, "text-editor");
  assert.strictEqual(note.settings.editor, "<p>All plans: 12-month commitment. Cancel anytime after 12 months.</p>");
  assert.strictEqual(note.settings.text_color, "#2C2C2C", "styled like the other text on the page");
  assert.strictEqual(NP.addMissingNotes(doc, np, shown + " All plans 12-month commitment Cancel anytime after 12 months"), 0, "shown -> nothing added");
});
t("v3: a made-up button label goes back; general labels and the sender's words stay", async () => {
  const b = (id, text) => ({ id, elType: "widget", widgetType: "button", settings: { text }, elements: [] });
  const doc = { elements: [{ id: "s", elType: "container", elements: [b("b1", "Unlock Your Glow"), b("b2", "Join Now"), b("b3", "Priority booking"), b("b4", "Learn More")] }] };
  const before = new Map([["b1", "Book Now"], ["b2", "Book Now"], ["b3", "Book Now"], ["b4", "Learn More"]]);
  assert.strictEqual(NP.guardButtons(doc, before, PRODTEAM_CONTENT), 1);
  assert.deepStrictEqual(doc.elements[0].elements.map((e) => e.settings.text), ["Book Now", "Join Now", "Priority booking", "Learn More"]);
});
t("v3: the whole build puts the plans first and adds the missing note", async () => {
  const root = makeSite();
  // Banner, then the call to action, then the cards: the model's order.
  const call = model({ structure: (v) => `${v}\nCOPY home:aa11aa1 AT END\nCOPY home:cc33cc1 AT END\nCOPY home:bb22bb1 AT END\n` });
  const it = item({ newPage: { title: "Membership Plans", path: "/membership-plans/", content: CONTENT + "\nAll plans: 12-month commitment.", keyTerms: ["Basic", "Advanced", "Pro"] } });
  await NP.applyTedItems(root, [it], call, {});
  assert.strictEqual(it.result, undefined, JSON.stringify(it.result));
  const doc = pageDoc(root);
  assert.strictEqual(doc.elements[1].elements.length, 3, "the cards are second");
  assert.ok(JSON.stringify(doc.elements[2]).includes("All plans: 12-month commitment."), "the note sits right under them");
});
t("v3: two new pages in one request - both built, neither copies from the other", async () => {
  const root = makeSite();
  const seenViews = [];
  const base = model();
  const call = async (parts, o) => {
    if (/building ONE NEW PAGE/.test(parts[0].text)) seenViews.push(parts[0].text);
    const out = await base(parts, o);
    // The scripted words are the membership page's: the second page gets its own title.
    return /editable text of a NEW page/.test(parts[0].text) && /Facial Plans/.test(parts[0].text) ? out.replace(/>Membership Plans</g, ">Facial Plans<") : out;
  };
  const a = item({ n: 1 }), b = item({ n: 2, newPage: { title: "Facial Plans", path: "/facial-plans/", content: CONTENT, keyTerms: ["Basic", "Advanced", "Pro"] } });
  const r = await NP.applyTedItems(root, [a, b], call, { liveUrl: "https://glow.gogroth.com" });
  assert.deepStrictEqual([a.result, b.result], [undefined, undefined]);
  assert.deepStrictEqual([a.newPageUrl, b.newPageUrl], ["https://glow.gogroth.com/membership-plans/", "https://glow.gogroth.com/facial-plans/"]);
  assert.strictEqual(r.swaps.length, 2);
  assert.ok(!/membership-plans/.test(seenViews[1]), "the first new page is not a reference for the second");
});
t("v3: five new pages -> none is built; the sender is asked which four first", async () => {
  const root = makeSite();
  const call = model();
  const many = [1, 2, 3, 4, 5].map((n) => item({ n, newPage: { title: `Page ${n}`, path: `/page-${n}/`, content: CONTENT, keyTerms: [] } }));
  const r = await NP.applyTedItems(root, many, call, {});
  assert.strictEqual(r.swaps.length, 0);
  assert.strictEqual(call.seen.length, 0);
  assert.ok(many.every((i) => i.action === "question" && /Which 4 should be created first/.test(i.question)));
  const u = U.normalize({ items: [...[1, 2, 3, 4, 5].map((n) => ({ quote: "q", title: `p${n}`, kind: "new-page", action: "do", pages: [], newPage: { title: `Page ${n}`, path: `/page-${n}/`, content: CONTENT } })),
    { quote: "add Page 1 to the menu at /page-1/", title: "menu", kind: "menu", action: "do", pages: ["header"], instruction: "link to /page-1/" }] }, [...PAGES, { path: "/header/", slug: "header", title: "Header" }]);
  assert.ok(u.items.slice(0, 5).every((i) => i.action === "question" && /up to 4/.test(i.question)));
  assert.strictEqual(u.items[5].action, "question", "no menu link to a page that is not being built");
});
t("v3: four new pages are fine; two at one address are asked about", async () => {
  const four = U.normalize({ items: [1, 2, 3, 4].map((n) => ({ quote: "q", title: `p${n}`, kind: "new-page", action: "do", pages: [], newPage: { title: `Page ${n}`, path: `/page-${n}/`, content: CONTENT } })) }, PAGES);
  assert.ok(four.items.every((i) => i.action === "do"));
  const dup = U.normalize({ items: [1, 2].map((n) => ({ quote: "q", title: `p${n}`, kind: "new-page", action: "do", pages: [], newPage: { title: `Plans ${n}`, path: "/plans/", content: CONTENT } })) }, PAGES);
  assert.ok(dup.items.every((i) => i.action === "question" && /would both be at \/plans\//.test(i.question)));
});

// ---- after deploy, and the TED reply --------------------------------------------------
const fakeFetch = (status, body) => async () => ({ status, ok: status < 400, text: async () => body });
t("live check: the page answers and shows its plans -> done, with its address", async () => {
  const it = item();
  const v = await NP.verifyLivePage("https://glow.gogroth.com/membership-plans/", it, fakeFetch(200, "<h1>Membership Plans</h1><h3>Basic $99/month</h3><h3>Advanced $179/month</h3><h3>Pro $299/month</h3>"));
  assert.deepStrictEqual(v, { status: "done", note: "New page published: https://glow.gogroth.com/membership-plans/" });
  assert.strictEqual((await NP.verifyLivePage("https://g/x/", it, fakeFetch(404, ""))).status, "not_done");
  assert.strictEqual((await NP.verifyLivePage("https://g/x/", it, fakeFetch(200, "<h1>Membership Plans</h1>"))).status, "unsure");
});
t("TED reply: the done item links the new page", async () => {
  const html = R.outcomeComment({ items: [{ n: 1, action: "do", title: "Create Membership Plans page", pages: [], newPageUrl: "https://glow.gogroth.com/membership-plans/", result: { status: "done", note: "" } }] }, { businessName: "Glow", jobId: "edit-1" });
  assert.ok(/new page: <a href="https:\/\/glow.gogroth.com\/membership-plans\/">/.test(html), html);
});

// TED 92869 (Beauty Co, 28 Oct): three packages, four cards, the fourth the
// third again - "Bridal Party Package - $1,200" twice on /bridal-packages/.
t("a card repeating an earlier card of its row word for word is removed", () => {
  const card = (id, name, price) => ({ id, elType: "container", settings: {}, elements: [
    { id: id + "h", elType: "widget", widgetType: "heading", settings: { title: `${name} - ${price}` }, elements: [] },
    { id: id + "t", elType: "widget", widgetType: "text-editor", settings: { editor: `<p>${name} includes HydraFacial®.</p>` }, elements: [] }] });
  const doc = { elements: [{ id: "row", elType: "container", settings: {}, elements: [
    card("c1", "Glow Package", "$350"), card("c2", "Radiance Package", "$650"), card("c3", "Bridal Party Package", "$1,200"), card("c4", "Bridal Party Package", "$1,200")] }] };
  assert.strictEqual(NP.dropDuplicateCards(doc), 1);
  assert.deepStrictEqual(doc.elements[0].elements.map((c) => c.id), ["c1", "c2", "c3"]);
});
t("cards that only share a layout, or are empty, stay", () => {
  const empty = (id) => ({ id, elType: "container", settings: {}, elements: [{ id: id + "s", elType: "widget", widgetType: "spacer", settings: {}, elements: [] }] });
  const doc = { elements: [{ id: "row", elType: "container", settings: {}, elements: [empty("e1"), empty("e2")] }] };
  assert.strictEqual(NP.dropDuplicateCards(doc), 0);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${String(e.message).slice(0, 600)}`); fail++; }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
