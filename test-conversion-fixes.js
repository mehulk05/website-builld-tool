// Phase 3 mechanical fixes, from Yashwant's audit (Magnolia, 9 Nov 2026) and Contour's images (13 Nov 2026).
"use strict";
const assert = require("assert");
const { autofixDoc } = require("./lib/gitops/elementor-agent/autofix");
const SS = require("./lib/gitops/siteStandard");
let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.stack); } }
const w = (id, widgetType, settings) => ({ id, elType: "widget", widgetType, settings, elements: [] });
const doc = (...els) => ({ elements: [{ id: "c1", elType: "container", settings: { background_overlay_background: "gradient", background_overlay_color: "rgba(18,31,37,.62)" }, elements: els }] });

t("an overlay without opacity gets 1 (the colour carries its strength); one with opacity is left alone", () => {
  const d = doc(); autofixDoc(d);
  assert.deepStrictEqual(d.elements[0].settings.background_overlay_opacity, { unit: "px", size: 1, sizes: [] });
  const e = doc(); e.elements[0].settings.background_overlay_opacity = { unit: "px", size: 0.4 }; autofixDoc(e);
  assert.strictEqual(e.elements[0].settings.background_overlay_opacity.size, 0.4);
});
t("a testimonial without a job title gets an empty one (no \"Designer\")", () => {
  const d = doc(w("t1", "testimonial", { testimonial_content: "Great", testimonial_name: "Jane" })); autofixDoc(d);
  assert.strictEqual(d.elements[0].elements[0].settings.testimonial_job, "");
  const k = doc(w("t2", "testimonial", { testimonial_job: "Patient" })); autofixDoc(k);
  assert.strictEqual(k.elements[0].elements[0].settings.testimonial_job, "Patient");
});
t("the star-rating widget becomes text stars in its colour", () => {
  const d = doc(w("s1", "star-rating", { rating: { size: 4 }, rating_scale: { size: 5 }, stars_color: "#B8945A" })); autofixDoc(d);
  const x = d.elements[0].elements[0];
  assert.strictEqual(x.widgetType, "text-editor");
  assert.ok(/★★★★☆/.test(x.settings.editor) && /#B8945A/.test(x.settings.editor) && /4 out of 5 stars/.test(x.settings.editor), x.settings.editor);
});
t("the Nav Menu's typography_* keys become menu_typography_* (capitals and font apply)", () => {
  const d = doc(w("n1", "nav-menu", { menu: "9001", typography_typography: "custom", typography_text_transform: "uppercase", typography_font_size: { unit: "px", size: 14 } })); autofixDoc(d);
  const s = d.elements[0].elements[0].settings;
  assert.strictEqual(s.menu_typography_text_transform, "uppercase");
  assert.ok(!("typography_text_transform" in s) && s.menu_typography_font_size.size === 14);
});
t("an image from an earlier push gets its media id (Contour's wordmark had id \"\")", () => {
  const d = doc(w("i1", "image", { image: { url: "{{SITE_URL}}/wp-content/uploads/2026/11/contour-contour-medical-aesthetics.webp", id: "" } }),
                w("i2", "image", { image: { url: "{{SITE_URL}}/wp-content/uploads/2026/11/not-in-repo.webp", id: "" } }));
  const n = SS.attachMediaIds(d, { media: [] }, new Set(["contour-contour-medical-aesthetics"]));
  assert.strictEqual(n, 1);
  assert.strictEqual(d.elements[0].elements[0].settings.image.id, "media:contour-contour-medical-aesthetics");
  assert.strictEqual(d.elements[0].elements[1].settings.image.id, "", "an unknown file is not given a made-up id");
});
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
