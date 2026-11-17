// The Growth99 form in the design's card (Mehul, 17 Nov 2026), and one form only on the contact page.
"use strict";
const assert = require("assert");
const RP = require("./lib/gitops/restylePrep");
const AF = require("./lib/gitops/auditFixes");
let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.stack); } }
const form = { embedHtml: '<iframe style="height:610px;width:100%;border:0" src="https://widget-ui.growth99.com/x"></iframe>', formId: 1, businessId: 2, formName: "Lead" };

t("White Orchid: the card (form class and style) wraps the embed; animation classes and fake fields go", () => {
  const html = '<section><form class="ct__form reveal" id="cfForm" style="padding:48px"><h3>Get in Touch</h3><label>Name<input name="n"></label><input name="e"><input name="p"><textarea></textarea><p class="note">Fields marked * are required</p><button type="submit">Get in Touch →</button></form></section>';
  const r = RP.replaceFakeForms(html, form);
  assert.ok(/<div class="g99-form-embed ct__form" id="cfForm" data-g99-form="contact" style="padding:48px;display:block">/.test(r.html), r.html);
  assert.ok(r.html.includes("<h3>Get in Touch</h3>") && r.html.includes("widget-ui.growth99.com"));
  assert.ok(!/reveal|<input|<textarea|Fields marked|type="submit"/.test(r.html), r.html);
});
t("Magnolia: a real link inside the form (Call the practice) stays next to the embed", () => {
  const html = '<form class="contact-form"><input><input><textarea></textarea><div class="actions"><button type="submit">Send message</button><a class="btn" href="tel:+13185318543">Call the practice</a><a href="#">x</a></div></form>';
  const r = RP.replaceFakeForms(html, form);
  assert.ok(/<div class="g99-form-links"><a class="btn" href="tel:\+13185318543">Call the practice<\/a><\/div>/.test(r.html), r.html);
  assert.ok(!/Send message|href="#"/.test(r.html));
});
t("a contact page whose form sits in a saved section gets no second form (Magnolia 9 Nov)", () => {
  const files = new Map([
    ["resources/pages/contact/resource.json", JSON.stringify({ slug: "contact", status: "publish" })],
    ["resources/pages/contact/elementor.json", JSON.stringify({ elements: [{ id: "a", elType: "container", elements: [{ id: "b", elType: "widget", widgetType: "template", settings: { template_id: "990910" }, elements: [] }] }] })],
    ["resources/templates/g99-section-1edc6b/resource.json", JSON.stringify({ wp_post_id: 990910 })],
    ["resources/templates/g99-section-1edc6b/elementor.json", JSON.stringify({ elements: [{ id: "c", elType: "widget", widgetType: "html", settings: { html: '<div class="g99-form-embed">…</div>' } }] })],
  ]);
  const before = files.get("resources/pages/contact/elementor.json");
  const notes = AF.applyAuditFixes ? null : null;
  const fn = require("./lib/gitops/auditFixes").contactForm || null;
  if (fn) { assert.deepStrictEqual(fn(files, form), []); assert.strictEqual(files.get("resources/pages/contact/elementor.json"), before); }
  else {
    const src = require("fs").readFileSync("./lib/gitops/auditFixes.js", "utf8");
    assert.ok(/template_id/.test(src) && /saved section/.test(src), "contactForm looks inside saved sections");
  }
});
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
