// Onboarding QA: which pages each check opens (lib/qa/pages.js) - template
// pages sampled, Forms & Interactive only where there is something to try, the
// rest read as plain HTML for the Growth99 script.
//
// No network: a small GitOps repo is written to a temp folder, fetch is faked.
process.env.TED_API_TOKEN = "";
process.env.TED_SUBTASK_POLL_MS = "0";
delete process.env.QA_TEMPLATE_SAMPLE;
delete process.env.QA_FORMS_ALL_PAGES;

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const Q = require("./lib/qa/pages.js");
const S = require("./server.js");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

// ---- a tiny repo ----------------------------------------------------------------
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "g99-qa-pages-"));
const put = (rel, obj) => { const f = path.join(ROOT, "resources", rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof obj === "string" ? obj : JSON.stringify(obj)); };
const widget = (widgetType, settings = {}) => ({ elType: "widget", widgetType, settings });
const doc = (...widgets) => [{ elType: "container", elements: widgets }];
let gid = 1;
const page = (kind, dir, title, el, content = "") => {
  put(`${kind}/${dir}/resource.json`, { git_id: String(gid++), title, status: "publish", slug: dir, builder: el ? "elementor" : "classic", content });
  if (el) put(`${kind}/${dir}/elementor.json`, el);
};
const template = (id, title, el) => { put(`templates/t${id}/resource.json`, { wp_post_id: id, title }); put(`templates/t${id}/elementor.json`, el); };

template(340, "Logos", doc(widget("image-carousel")));
template(356, "Form CTA", doc(widget("html", { html: "<iframe src=\"https://app.growth99.com/assets/static/form.html?bid=3758&fid=6502\"></iframe>" })));
template(452, "Breadcumb", doc(widget("html", { html: "<div class=\"marquee\"><ul><li>Medical Clinic in Raleigh</li></ul></div>" })));
template(500, "Nested", doc(widget("template", { template_id: "356" })));
put("site.json", { front_page_git_id: "1" });
page("pages", "home", "Home", doc(widget("heading"), widget("template", { template_id: "340" }), widget("template", { template_id: "356" })));
page("pages", "contact-us", "Contact Us", doc(widget("template", { template_id: "356" })));
page("pages", "about", "About Us", doc(widget("template", { template_id: "452" }), widget("template", { template_id: "356" })));
page("pages", "terms", "Terms &amp; Conditions", doc(widget("text-editor", { editor: "<p>The failure of [Business Name] to enforce any right ...</p>" }), widget("button", { __dynamic__: { link: "[elementor-tag id=\"223e7fc\" name=\"internal-url\"]" } })));
page("pages", "faq", "FAQ", doc(widget("nested-accordion")));
page("pages", "offers", "Offers", doc(widget("button", { link: { url: "#elementor-action%3Aaction%3Dpopup%3Aopen%26settings%3DeyJpZCI6IjEyMyJ9" } })));
page("pages", "team", "Team", doc(widget("template", { template_id: "500" })));
page("astra-portfolios", "botox", "Botox", doc(widget("nested-accordion"), widget("template", { template_id: "340" })));
// Ten classic products on one template; one long title, one long text, one with a table.
for (let i = 0; i < 10; i++) page("products", `p${i}`, i === 4 ? "A Very Long Product Name That Wraps On Small Phones SPF 50" : i === 5 ? "Sunforgettable&#174; Balm" : `Product ${i}`, null,
  i === 7 ? "<p>" + "word ".repeat(400) + "</p>" : i === 2 ? "<table><tr><td>Size</td></tr></table>" : "<p>Short.</p>");
// Classic blog posts (2: fewer than the sample) and one built in Elementor.
page("posts", "b1", "Post one", null, "<p>Hi</p>");
page("posts", "b2", "Post two", null, "<p>Hi</p>");
page("posts", "e1", "Elementor post", doc(widget("heading")));

const GP = require("./gitops-prerelease");
const DOCS = GP.publishedDocs(ROOT);
const byPath = (p) => DOCS.find((d) => d.path === p);

// ---- 1. sampling ----------------------------------------------------------------
t("every page records its folder, so its own content can be read", async () => {
  assert.strictEqual(byPath("/contact-us/").src, "pages/contact-us");
  assert.strictEqual(byPath("/p3/").src, "products/p3");
});
t("10 products on the theme's template -> 4 opened: longest word, longest title, longest text, a table", async () => {
  const s = Q.sampleTemplatePages(ROOT, DOCS);
  const prod = s.sampled.find((g) => g.kind === "product");
  assert.strictEqual(prod.total, 10);
  assert.deepStrictEqual(prod.picked.map((p) => p.path), ["/p5/", "/p4/", "/p7/", "/p2/"]);
  assert.deepStrictEqual(prod.picked.map((p) => p.why), ["longest word in its title", "longest title", "longest text", "a table, video, embed or form in its text"]);
  assert.strictEqual(prod.skipped.length, 6);
  assert.strictEqual(s.docs.filter((d) => d.kind === "product").length, 4);
});
t("pages, services, Elementor-built posts and small groups are all opened", async () => {
  const s = Q.sampleTemplatePages(ROOT, DOCS);
  for (const p of ["/", "/contact-us/", "/botox/", "/e1/", "/b1/", "/b2/"]) assert.ok(s.docs.includes(byPath(p)), p);
  assert.ok(!s.sampled.some((g) => g.kind === "blog"), "2 classic posts are not sampled");
  // Original order kept.
  const idx = s.docs.map((d) => DOCS.indexOf(d));
  assert.deepStrictEqual(idx, [...idx].sort((a, b) => a - b));
});
t("QA_TEMPLATE_SAMPLE=0 opens every page", async () => {
  process.env.QA_TEMPLATE_SAMPLE = "0";
  try { assert.strictEqual(Q.sampleTemplatePages(ROOT, DOCS).docs.length, DOCS.length); } finally { delete process.env.QA_TEMPLATE_SAMPLE; }
});

// ---- 2. Forms & Interactive: which pages need the browser -------------------------
t("browser: home, contact, own form/accordion/pop-up link, first page of each shared template; plain: the rest", async () => {
  const sp = Q.splitForForms(ROOT, DOCS.filter((d) => d.kind !== "product"));
  const b = sp.browser.map((d) => d.path), p = sp.plain.map((d) => d.path);
  for (const x of ["/", "/contact-us/", "/faq/", "/offers/", "/botox/"]) assert.ok(b.includes(x), "browser: " + x);
  // About only embeds the form (tried on Home) and a breadcrumb marquee (nothing to try).
  // Terms: "[Business Name]" and an [elementor-tag] link are not shortcodes. Team: a
  // template inside a template, already tried. Classic posts: nothing.
  for (const x of ["/about/", "/terms/", "/team/", "/b1/", "/e1/"]) assert.ok(p.includes(x), "plain: " + x);
  assert.deepStrictEqual(sp.templates.sort(), ["Form CTA", "Logos"]);
});
t("a template's form is found inside a template inside a template", async () => {
  const i = Q.interactiveOf(ROOT, byPath("/team/"));
  assert.deepStrictEqual(i, { own: false, templates: ["356"] });
});
t("a page whose folder is unknown is opened, never skipped unread", async () => {
  const sp = Q.splitForForms(ROOT, [{ kind: "page", name: "X", path: "/x/" }]);
  assert.strictEqual(sp.browser.length, 1);
});
t("QA_FORMS_ALL_PAGES=on opens every page", async () => {
  process.env.QA_FORMS_ALL_PAGES = "on";
  try { assert.strictEqual(Q.splitForForms(ROOT, DOCS).plain.length, 0); } finally { delete process.env.QA_FORMS_ALL_PAGES; }
});

// ---- 3. the plain read ----------------------------------------------------------
const fakeFetch = (html, status = 200) => async () => ({ status, text: async () => html });
t("plain HTML: the Growth99 script and the business ID, either attribute order", async () => {
  const a = await Q.htmlFacts("https://b.test/x/", { fetchImpl: fakeFetch(`<div id="buisness-id" data-id="3758"></div><script src="https://chatbot.growth99.com/assets/js/integration.js"></script>`) });
  assert.deepStrictEqual(a, { status: 200, integration: true, business: "3758" });
  const b = await Q.htmlFacts("https://b.test/x/", { fetchImpl: fakeFetch(`<div data-id='12' class="x" id='business-id'></div>`) });
  assert.deepStrictEqual(b, { status: 200, integration: false, business: "12" });
  const c = await Q.htmlFacts("https://b.test/x/", { fetchImpl: fakeFetch("<p>nothing</p>") });
  assert.strictEqual(c.business, null);
  const d = await Q.htmlFacts("https://b.test/x/", { fetchImpl: async () => { throw new Error("ECONNRESET"); } });
  assert.ok(/ECONNRESET/.test(d.error));
});
t("a page read as plain HTML counts for the script and ID, never as 'buttons do not show'", async () => {
  const dev = (o) => ({ business: "3758", integration: true, g99Forms: [], otherForms: [], buttons: [{ text: "Book", shown: true }], autoPopups: [], ...o });
  const opened = { url: "https://b.test/", label: "Home", devices: { desktop: dev(), phone: dev() } };
  const plain = { url: "https://b.test/terms/", label: "Terms", light: true, devices: { desktop: { business: "999", integration: true, g99Forms: [], otherForms: [], buttons: null, autoPopups: [] } } };
  const r = { perPage: [opened, plain], devices: [{ name: "desktop" }, { name: "phone" }], formTests: [], interactive: [], attempted: [],
    features: { allowedDomains: ["b.test"], map: { features: [{ appointment: { displayName: "Book" } }] } } };
  const items = S.formsItems(r, { betaUrl: "https://b.test", businessId: "3758" });
  assert.ok(items.some((i) => /Business ID 999 on 1 page/.test(i.name) && i.at[0].label === "Terms"), JSON.stringify(items.map((i) => i.name)));
  assert.ok(!items.some((i) => /Floating buttons do not show/.test(i.name)), JSON.stringify(items.map((i) => i.name)));
});

// ---- 4. what the reports say ------------------------------------------------------
t("the reports say what was sampled and what was read as plain HTML, titles decoded", async () => {
  const s = Q.sampleTemplatePages(ROOT, DOCS);
  const lines = Q.coverageLines({ sampled: s.sampled, plain: 12, templates: ["Form CTA"] });
  assert.ok(/^10 products use the same product template, so 4 were checked and the other 6 were not opened: Sunforgettable® Balm \(longest word in its title\); A Very Long Product Name That Wraps On Small Phones SPF 50 \(longest title\)/.test(lines[0]), lines[0]);
  assert.ok(/12 pages have no form.*read only for the Growth99 script and business ID\. Shared sections \(Form CTA\) were tried once/.test(lines[1]), lines[1]);
  assert.ok(/could not be checked for it/.test(Q.coverageLines({ plain: 3, plainUntrusted: true })[0]));
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${String(e.message).slice(0, 700)}`); fail++; }
  }
  fs.rmSync(ROOT, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
