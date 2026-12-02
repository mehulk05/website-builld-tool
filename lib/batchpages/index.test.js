// node lib/batchpages/index.test.js
"use strict";
const assert = require("assert");
const B = require("./index");

const tpl = {
  elements: [{ id: "a1", elType: "container", settings: { background_image: { url: "https://x.test/hero.jpg", id: 7 } }, elements: [
    { id: "a2", elType: "widget", widgetType: "heading", settings: { title: "HydraFacial in Agoura Hills", typography_font_family: "Lora" } },
    { id: "a3", elType: "widget", widgetType: "text-editor", settings: { editor: "<p>HydraFacial cleanses.</p>" } },
    { id: "a4", elType: "widget", widgetType: "button", settings: { text: "Book Now", link: { url: "https://x.test/book" } } },
    { id: "a5", elType: "widget", widgetType: "image", settings: { image: { url: "https://x.test/hydra.jpg", id: 12 }, alt: "Hydra" } },
    { id: "a6", elType: "widget", widgetType: "icon-list", settings: { icon_list: [{ _id: "i1", text: "Cleanse", selected_icon: { value: "fas fa-check" } }, { _id: "i2", text: "Hydrate" }] } },
    { id: "a7", elType: "widget", widgetType: "nested-accordion", settings: { items: [{ _id: "q1", item_title: "Does it hurt?" }] },
      elements: [{ id: "a8", elType: "container", elements: [{ id: "a9", elType: "widget", widgetType: "text-editor", settings: { editor: "<p>No.</p>" } }] }] },
  ] }],
};

// Slots: copy and photos in document order, style left alone.
const { slots, refs } = B.extractSlots(tpl);
assert.deepStrictEqual(Object.keys(slots), ["bg0", "h0", "t0", "b0", "img0", "list0", "faq0", "t1"]);
assert.strictEqual(slots.bg0.url, "https://x.test/hero.jpg");
assert.strictEqual(slots.h0, "HydraFacial in Agoura Hills");
assert.deepStrictEqual(slots.img0, { url: "https://x.test/hydra.jpg", alt: "Hydra" });
assert.deepStrictEqual(slots.faq0, ["Does it hurt?"]);

// Apply: copy written in, layout/style kept, ids renewed, template untouched.
const doc = B.applySlots(tpl, refs, { bg0: { url: "https://x.test/derma-hero.jpg", alt: "" }, h0: "Dermaplaning", t0: "<p>Dermaplaning exfoliates.</p>", b0: "Book Now",
  img0: { url: "https://x.test/derma.jpg", alt: "Dermaplaning" }, list0: ["Exfoliate", "Smooth", "Glow"], faq0: ["Is it safe?"], t1: "<p>Yes.</p>" });
const c = doc.elements[0].elements;
assert.strictEqual(c[0].settings.title, "Dermaplaning");
assert.strictEqual(c[0].settings.typography_font_family, "Lora");
assert.strictEqual(c[3].settings.image.url, "https://x.test/derma.jpg");
assert.strictEqual(c[3].settings.image.id, "", "an old media id would show the template's photo");
assert.strictEqual(c[4].settings.icon_list.length, 3);
assert.strictEqual(c[4].settings.icon_list[2].selected_icon, undefined, "extra items copy the last item's style");
assert.strictEqual(c[4].settings.icon_list[0].selected_icon.value, "fas fa-check");
assert.strictEqual(c[5].settings.items[0].item_title, "Is it safe?");
assert.strictEqual(c[5].elements[0].elements[0].settings.editor, "<p>Yes.</p>");
assert.strictEqual(doc.elements[0].settings.background_image.url, "https://x.test/derma-hero.jpg");
assert.strictEqual(doc.elements[0].settings.background_image.id, "");
assert.strictEqual(c[0].id, "a2", "element ids stay: the page's custom CSS targets them");
assert.strictEqual(tpl.elements[0].elements[0].settings.title, "HydraFacial in Agoura Hills", "template not mutated");
const ids = []; const walk = (els) => (els || []).forEach((e) => { ids.push(e.id); walk(e.elements); }); walk(doc.elements);
assert.strictEqual(new Set(ids).size, ids.length);

// Photos: the site's own, without logos or icons.
assert.deepStrictEqual(B.sitePhotos([{ a: "https:\\/\\/x.test\\/logo.png https://x.test/face.webp https://x.test/face.webp https://x.test/icon-1.png" }]), ["https://x.test/face.webp"]);

// Batch: parallel, per-page files, a failing page reported (after one retry) without stopping the rest.
(async () => {
  let live = 0, peak = 0, calls = 0;
  const r = await B.buildBatch({
    template: { slug: "hydrafacial", title: "HydraFacial", doc: tpl, resource: { slug: "hydrafacial", title: "HydraFacial", wp_post_id: 55, page_template: "default" },
      seo: { schema_version: 1, provider: "rank_math", fields: { rank_math_title: "HydraFacial | aivi.test", rank_math_description: "x" } } },
    targets: [{ slug: "a", title: "A" }, { slug: "b", title: "B" }, { slug: "bad", title: "Bad" }, { slug: "c", title: "C" }],
    concurrency: 2,
    callJSON: async (parts) => {
      calls++; live++; peak = Math.max(peak, live);
      await new Promise((r) => setTimeout(r, 20)); live--;
      if (/"Bad"/.test(parts[0].text)) throw new Error("schema");
      // a writer that rewrote every spot (the design page's own treatment no longer named)
      return JSON.parse(JSON.stringify({ ...slots, h0: "New" }).replace(/HydraFacial|Hydrate|Hydra/g, "New"));
    },
  });
  assert.strictEqual(peak, 2, "respects the concurrency limit");
  assert.deepStrictEqual(r.pages.map((p) => [p.slug, p.ok]), [["a", true], ["b", true], ["bad", false], ["c", true]]);
  assert.strictEqual(calls, 5, "one retry for the failing page");
  const res = JSON.parse(r.pages[0].files["resources/pages/a/resource.json"]);
  assert.strictEqual(res.slug, "a"); assert.strictEqual(res.wp_post_id, undefined); assert.strictEqual(res.page_template, "default");
  assert.strictEqual(JSON.parse(r.pages[0].files["resources/pages/a/seo.json"]).fields.rank_math_title, "A | aivi.test");

  // HTML blocks that are copy (table / list / FAQ) are spots; code blocks are not (tedtest hydrafacial, 2026-12-01).
  const htmlDoc = { elements: [{ id: "c", elType: "container", elements: [
    { id: "h", elType: "widget", widgetType: "heading", settings: { title: "Botox in Hilltop Plaza" } },
    { id: "x", elType: "widget", widgetType: "html", settings: { html: "<table class=\"cmp\"><tr><td>Botox</td><td>3 to 5 days</td></tr></table>" } },
    { id: "y", elType: "widget", widgetType: "html", settings: { html: "<script type=\"application/ld+json\">{}</script>" } },
  ] }] };
  const hx = B.extractSlots(htmlDoc);
  assert.deepStrictEqual(Object.keys(hx.slots), ["h0", "x0"]);
  const outDoc = B.applySlots(htmlDoc, hx.refs, { h0: "HydraFacial in Agoura Hills", x0: "<table class=\"cmp\"><tr><td>HydraFacial</td><td>Same day</td></tr></table>" });
  assert.ok(outDoc.elements[0].elements[1].settings.html.includes("HydraFacial"));
  assert.strictEqual(outDoc.elements[0].elements[2].settings.html, "<script type=\"application/ld+json\">{}</script>");
  // the design page's treatment is the leftover to look for; the new page's own words and its doc's words are not
  assert.deepStrictEqual(B.leftoverWords(hx.slots, { title: "Design agent test" }, { title: "HydraFacial MD in Agoura Hills, CA" }), ["botox"]);
  assert.deepStrictEqual(B.leftoverWords(hx.slots, { title: "Design agent test" }, { title: "HydraFacial", doc: "Pairs well with Botox." }), []);

  // A page that still names the design page's treatment is written again; if it still does, it is refused (not shipped).
  let leakCalls = 0;
  const leaky = await B.buildBatch({ template: { slug: "botox", title: "Botox", doc: htmlDoc, resource: { slug: "botox" } }, targets: [{ slug: "hydra", title: "HydraFacial" }],
    callJSON: async () => { leakCalls++; return { h0: "HydraFacial", x0: "<table><tr><td>Botox</td></tr></table>" }; } });
  assert.strictEqual(leakCalls, 2); assert.strictEqual(leaky.pages[0].ok, false); assert.match(leaky.pages[0].error, /botox/);
  let n2 = 0;
  const fixed = await B.buildBatch({ template: { slug: "botox", title: "Botox", doc: htmlDoc, resource: { slug: "botox" } }, targets: [{ slug: "hydra", title: "HydraFacial" }],
    callJSON: async (parts) => { n2++; return n2 === 1 ? { h0: "HydraFacial", x0: "<table><tr><td>Botox</td></tr></table>" }
      : (assert.match(parts[0].text, /STILL NAMED botox/), { h0: "HydraFacial", x0: "<table><tr><td>HydraFacial</td></tr></table>" }); } });
  assert.strictEqual(fixed.pages[0].ok, true);

  console.log("batchpages: all tests pass");
})().catch((e) => { console.error(e); process.exit(1); });

// keepPhotos: the template's own photos stay exactly; the writer never sees photo spots (2026-12-02).
(async () => {
  let asked = null;
  const r = await B.buildBatch({ template: { slug: "hydrafacial", title: "HydraFacial", doc: tpl, resource: {}, seo: null },
    targets: [{ slug: "lip-filler", title: "Lip Filler" }], photos: ["https://x.test/other.jpg"], keepPhotos: true,
    callJSON: async (parts, schema) => { asked = { text: parts[0].text, keys: Object.keys(schema.properties || schema) };
      return { h0: "Lip Filler", t0: "<p>Lip filler adds volume.</p>", b0: "Book Now", list0: ["Volume", "Shape"], faq0: ["Is it safe?"], t1: "<p>Yes.</p>" }; } });
  assert.ok(r.pages[0].ok, r.pages[0].error);
  assert.ok(!asked.keys.some((k) => /^(img|bg)\d/.test(k)), "photo spots are not sent to the writer: " + asked.keys);
  assert.ok(!/PHOTOS:/.test(asked.text), "no photo list in the prompt");
  const out = JSON.parse(r.pages[0].files["resources/pages/lip-filler/elementor.json"]);
  assert.strictEqual(out.elements[0].settings.background_image.url, "https://x.test/hero.jpg", "hero photo kept");
  assert.strictEqual(out.elements[0].settings.background_image.id, 7, "hero media id kept");
  assert.deepStrictEqual(out.elements[0].elements[3].settings.image, { url: "https://x.test/hydra.jpg", id: 12 }, "image kept exactly");
  assert.strictEqual(out.elements[0].elements[0].settings.title, "Lip Filler", "words written");
  // Without keepPhotos the writer still gets the photo spots (unchanged behaviour).
  await B.buildBatch({ template: { slug: "hydrafacial", title: "HydraFacial", doc: tpl, resource: {}, seo: null },
    targets: [{ slug: "lip-filler", title: "Lip Filler" }], photos: ["https://x.test/other.jpg"],
    callJSON: async (parts, schema) => { asked = { text: parts[0].text, keys: Object.keys(schema.properties || schema) }; return {}; } });
  assert.ok(asked.keys.includes("img0") && /PHOTOS:/.test(asked.text), "default still picks photos");
  console.log("keepPhotos ok");
})().catch((e) => { console.error(e); process.exit(1); });
