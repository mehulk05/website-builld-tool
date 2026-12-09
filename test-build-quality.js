// The run report's Build quality section (lib/gitops/buildQuality.js; beta build standard, Phase 5). Twin Cities
// Periodontics, Dec 2026: 33 graphics as html widgets, a page shown twice, and the report said nothing of either.
"use strict";
const assert = require("assert");
const BQ = require("./lib/gitops/buildQuality");
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + (e.stack || e.message).split("\n").slice(0, 3).join("\n       ")); } };
const w = (id, widgetType, settings) => ({ id, elType: "widget", widgetType, settings, elements: [] });
const c = (id, settings, elements) => ({ id, elType: "container", settings, elements });
const linked = { __globals__: { title_color: "globals/colors?id=primary", typography_typography: "globals/typography?id=primary" } };

const files = () => new Map(Object.entries({
  "resources/pages/about-us/elementor.json": JSON.stringify({ elements: [
    c("css", { _title: "Kept sections' CSS" }, [w("h0", "html", { html: "<div hidden data-g99-section-css><style>.a{}</style></div>" })]),
    c("b", { _title: "Page title banner" }, [w("tw", "template", { template_id: "991000" })]),
    c("v", { _title: "Values", padding: { unit: "px", top: "80", right: "0", bottom: "80", left: "0" }, padding_mobile: { top: "40" } }, [
      c("row", { flex_direction: "row", flex_direction_mobile: "column" }, [w("i1", "html", { html: '<svg viewBox="0 0 10 10"><path d="M0 0"/></svg>' }), w("hd", "heading", { title: "Care", ...linked })]),
      w("tx", "text-editor", { editor: "<p>Words</p>", text_color: "#23272B" })]),
    c("k", { _title: "Kept as html (exact copy)" }, [w("kh", "html", { html: '<section data-screen-label="Team"><h2>Our team</h2><p>Dr. A</p></section>' })]),
  ] }),
  "resources/pages/about-us/resource.json": JSON.stringify({ slug: "about-us" }),
  "resources/pages/contact/elementor.json": JSON.stringify({ elements: [
    c("f", { _title: "Schedule", padding: { unit: "px", top: "96", right: "24", bottom: "96", left: "24" } }, [w("fm", "html", { html: '<div class="g99-form-embed"><script src="https://x/form-tracking.js"></script></div>' }), w("fh", "heading", { title: "Book", ...linked })]),
    c("m", { _title: "Map" }, [w("mp", "html", { html: '<iframe src="https://www.google.com/maps/embed?pb=1"></iframe>' })]),
  ] }),
  "resources/pages/contact/resource.json": JSON.stringify({ slug: "contact" }),
  "resources/pages/home/elementor.json": JSON.stringify({ elements: [c("x", {}, [w("whole", "html", { html: "<section><h1>Healthy gums</h1><a class=\"btn\" href=\"#\">Book</a></section>" })])] }),
  "resources/pages/home/resource.json": JSON.stringify({ slug: "home" }),
  "resources/astra-portfolios/gum-disease-treatment/elementor.json": JSON.stringify({ elements: [c("g", { _title: "Intro" }, [w("gh", "heading", { title: "Gum disease", ...linked }), w("tw2", "template", { template_id: "991000" })])] }),
  "resources/astra-portfolios/gum-disease-treatment/resource.json": JSON.stringify({ slug: "gum-disease-treatment", public_url: "{{SITE_URL}}/services/gum-disease-treatment/" }),
  "resources/templates/g99-page-title/elementor.json": JSON.stringify({ elements: [c("t", {}, [w("th", "heading", { header_size: "h1", ...linked })])] }),
  "resources/templates/g99-page-title/resource.json": JSON.stringify({ slug: "g99-page-title", title: "Page title banner", elementor_template_type: "container", wp_post_id: 991000 }),
  "resources/templates/g99-cta-abc/elementor.json": JSON.stringify({ elements: [c("t", {}, [w("ch", "heading", { title: "CTA" })])] }),
  "resources/templates/g99-cta-abc/resource.json": JSON.stringify({ slug: "g99-cta-abc", title: "CTA: For Patients", elementor_template_type: "container", wp_post_id: 991001 }),
  "resources/templates/g99-header/elementor.json": JSON.stringify({ elements: [c("h", {}, [w("nm", "nav-menu", { menu: "9001" })])] }),
  "resources/templates/g99-header/resource.json": JSON.stringify({ slug: "g99-header", title: "Header", elementor_template_type: "header", conditions: ["include/general"] }),
  "resources/templates/default-kit/elementor.json": JSON.stringify({ document_settings: {}, elements: [] }),
  "resources/templates/default-kit/resource.json": JSON.stringify({ slug: "default-kit", elementor_template_type: "kit", is_active_kit: true }),
}));

t("every HTML widget is listed with where it is, what it is, why it is html and how to rebuild it", () => {
  const q = BQ.measure(files());
  const by = (what) => q.html.find((x) => x.what === what);
  assert.ok(by("graphic") && by("graphic").page === "about-us" && by("graphic").section === "Values" && /Image widget/.test(by("graphic").fix));
  assert.ok(by("section kept as html") && by("section kept as html").section === "Team", JSON.stringify(q.html.map((x) => x.section)));
  assert.ok(by("map") && /Google Maps/.test(by("map").fix));
  assert.ok(by("whole page") && by("whole page").page === "home");
  assert.ok(by("Growth99 form").ok, "the form is html by the standard, not a fault");
  assert.ok(!q.html.some((x) => /data-g99/.test(x.text) || x.section === "Kept sections' CSS"), "the CSS holder is not a widget");
  assert.strictEqual(q.toFix, 4);
});

t("per page: native share, kind and address; services are WP Portfolio items at /services/", () => {
  const q = BQ.measure(files());
  const p = (s) => q.pages.find((x) => x.slug === s);
  assert.strictEqual(p("home").native, 0);
  assert.strictEqual(p("contact").native, 50, "the Growth99 form is html by the standard: it does not count against the page");
  assert.ok(p("home").wholePage && !p("about-us").wholePage);
  assert.strictEqual(p("gum-disease-treatment").kind, "service (WP Portfolio)");
  assert.strictEqual(p("gum-disease-treatment").url, "/services/gum-disease-treatment/");
  assert.deepStrictEqual(q.portfolio, ["gum-disease-treatment"]);
  assert.ok(!q.pages.some((x) => x.slug === "g99-header" || x.slug === "default-kit"));
});

t("templates: Theme Builder by condition, saved templates by the pages that use them, unused ones flagged", () => {
  const q = BQ.measure(files());
  const tp = (title) => q.templates.find((x) => x.title === title);
  assert.strictEqual(tp("Header").where, "Theme Builder");
  assert.strictEqual(tp("Header").usedOn, "include/general");
  assert.strictEqual(tp("Page title banner").usedOn, "about-us, gum-disease-treatment");
  assert.strictEqual(tp("CTA: For Patients").usedOn, "not used");
  assert.ok(!q.templates.some((x) => x.type === "kit"));
});

t("kit and responsive coverage", () => {
  const q = BQ.measure(files());
  assert.ok(q.kit.coloursLinked >= 4 && q.kit.colours === q.kit.coloursLinked + 1, JSON.stringify(q.kit));
  assert.ok(q.kit.colourPct < 100 && q.kit.fontPct === 100);
  assert.strictEqual(q.responsive.rows, 1); assert.strictEqual(q.responsive.rowsMobile, 1);
  assert.strictEqual(q.responsive.sections, 2, "a Template widget's zero-padding wrapper is not a section to check");
  assert.strictEqual(q.responsive.sectionsMobile, 1);
});

t("the report section names the faults and the duplicates", () => {
  const q = BQ.measure(files());
  const h = BQ.html(q, { duplicates: [{ slug: "about-us", sections: ["Testimonials"] }] });
  for (const s of ["Build quality", "HTML widgets to rebuild", "Sections shown twice", "Testimonials", "Templates", "Site Kit and responsive", "/services/gum-disease-treatment/", "whole page as html: home"]) assert.ok(h.includes(s), s);
  assert.ok(!/<script/.test(h), "widget code is never put in the report as html");
  assert.strictEqual(BQ.html(null), "");
});

t("each HTML widget says when and why it happened, from what the run recorded", () => {
  const q = BQ.measure(files());
  const refused = q.html.filter((x) => !x.ok).map((x) => x.page)[0];
  const job = { elementorAgent: { [refused]: { fallback: "3 rule violation(s): image w2: image url not absolute" } },
    readability: { reshipped: ["contact-us"] } };
  BQ.explain(q, job);
  for (const x of q.html) assert.ok(x.when, `${x.page} › ${x.section} has no cause`);
  assert.ok(q.html.filter((x) => x.page === refused && !x.ok).every((x) => /refused/.test(x.when) && /image url/.test(x.why)));
  const re = q.html.find((x) => x.page === "contact-us" && /After deploy/.test(x.when));
  assert.ok(re && re.what === "whole page");
  BQ.explain(q, job);
  assert.strictEqual(q.html.filter((x) => x.page === "contact-us" && /After deploy/.test(x.when)).length, 1, "calling it again adds nothing");
  assert.ok(BQ.html(q).includes("When it happened"));
});

t("a draft page (the media holder, a service's retired Page) is not in the report", () => {
  const f = files();
  f.set("resources/pages/g99-media/elementor.json", JSON.stringify({ elements: [] }));
  f.set("resources/pages/g99-media/resource.json", JSON.stringify({ slug: "g99-media", status: "draft" }));
  assert.ok(!BQ.measure(f).pages.some((p) => p.slug === "g99-media"));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
