// Built pages may only use absolute photo addresses (lib/design-agent relativeImages), and an image widget with
// no source is dropped before the Elementor gate (lib/gitops/elementor-agent/autofix.js). node test-build-photos.js
const assert = require("assert");
const { relativeImages } = require("./lib/design-agent");
const { autofixDoc } = require("./lib/gitops/elementor-agent/autofix");
const { lintDoc } = require("./lib/gitops/elementor-agent/lint");
let pass = 0;
const t = (name, fn) => { fn(); pass++; console.log("ok  " + name); };

t("made-up relative photo in src and srcset is flagged", () => {
  const h = `<img decoding="async" width="1536" src="assets/img/supplement-wall-1536.webp" srcset="assets/img/supplement-wall-800.webp 800w, assets/img/supplement-wall-1536.webp 1536w">`;
  assert.deepStrictEqual([...new Set(relativeImages(h))], ["assets/img/supplement-wall-1536.webp", "assets/img/supplement-wall-800.webp"]);
});
t("absolute, data and protocol-relative photos pass", () => {
  const h = `<img src="https://x.com/a.webp" srcset="https://x.com/a.webp 1x, //cdn.x.com/b.webp 2x"><img src="data:image/png;base64,AA"><div style="background:url('https://x.com/c.jpg')"></div>`;
  assert.deepStrictEqual(relativeImages(h), []);
});
t("relative CSS background and <source> are flagged", () => {
  assert.deepStrictEqual(relativeImages(`<picture><source srcset="img/a.avif"></picture><style>.b{background:url(img/b.jpg)}</style>`), ["img/a.avif", "img/b.jpg"]);
});
t("script url( calls are not photos", () => {
  assert.deepStrictEqual(relativeImages(`<script>const u = new URL(l.href); fetch(url(r));</script>`), []);
});
t("image widget with no source is dropped and the page passes the gate", () => {
  const doc = { elements: [{ id: "c1", elType: "container", settings: {}, elements: [
    { id: "w1", elType: "widget", widgetType: "heading", settings: { title: "Hi" }, elements: [] },
    { id: "w2", elType: "widget", widgetType: "image", settings: { image: { url: "", id: "" } }, elements: [] },
  ] }] };
  const fixed = autofixDoc(doc);
  assert.ok(fixed.some((f) => /image w2: no source, dropped/.test(f)));
  assert.strictEqual(doc.elements[0].elements.length, 1);
  assert.ok(!lintDoc(doc).problems.some((p) => /image/.test(p)), lintDoc(doc).problems.join("; "));
});
t("image widget with a real source is kept", () => {
  const doc = { elements: [{ id: "c1", elType: "container", settings: {}, elements: [
    { id: "w2", elType: "widget", widgetType: "image", settings: { image: { url: "https://x.com/a.webp", id: "" } }, elements: [] }] }] };
  autofixDoc(doc);
  assert.strictEqual(doc.elements[0].elements.length, 1);
});


// Template mode: photos come from the template only.
const { templatePhotos } = require("./lib/theme-migration/templateCheck");
const BASE = `<main><section class="hero" style="background:url('https://x.com/up/banner.webp')"><h1>Services</h1></section>
<section class="split"><img src="https://x.com/up/provider.webp"><p>a</p></section><section class="cta"><p>c</p></section></main>`;
t("template mode: a made-up photo takes the template's photo of the same section", () => {
  const r = templatePhotos(`<main><section class="hero"><h1>N</h1></section><section class="split"><img src="assets/img/supplement-wall-1536.webp" srcset="assets/img/a.webp 800w"><p>x</p></section></main>`, BASE);
  assert.ok(/src="https:\/\/x\.com\/up\/provider\.webp"/.test(r.html) && !/srcset/.test(r.html), r.html);
});
t("template mode: an extra photo in the banner is removed", () => {
  const r = templatePhotos(`<main><section class="hero"><h1>N</h1><img src="assets/img/x.webp"></section></main>`, BASE);
  assert.ok(!/<img/.test(r.html) && /<h1>N<\/h1>/.test(r.html));
});
t("template mode: the template's own photos are kept", () => {
  const o = `<main><section class="hero"><h1>N</h1></section><section class="split"><img src="https://x.com/up/provider.webp"></section></main>`;
  assert.deepStrictEqual(templatePhotos(o, BASE).changes, []);
});
console.log(`${pass} pass`);
