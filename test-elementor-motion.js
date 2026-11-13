// Motion survives the Elementor conversion: the source's animated elements are measured, the document's native
// entrance animations counted, and a big gap named for the agent's repair turn (RULES.md "Motion").
// Magnolia, 12 Nov 2026: /services/ animated 35 elements; the shipped Integrative Medicine page had 0.

const assert = require("assert");
const M = require("./lib/gitops/elementor-agent/motion");

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); console.log(`  ok   ${name}`); pass++; } catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; } };

const SRC = `<html><head><style>@keyframes mfm-settle{from{transform:scale(1.07)}to{transform:scale(1)}}</style></head><body>
  <header><nav class="mfm-reveal">menu</nav></header>
  <section class="mfm-banner"><h1 class="mfm-banner-title mfm-reveal">Title</h1></section>
  <section><div class="mfm-card mfm-reveal">A</div><div class="mfm-card mfm-reveal">B</div><div data-aos="fade-up">C</div></section>
  <footer class="reveal">f</footer>
  <script>new IntersectionObserver((es)=>es.forEach(e=>e.isIntersecting&&e.target.classList.add('is-visible')))</script></body></html>`;

t("the source's animated elements are counted (header and footer left out), with keyframes and the reveal script", () => {
  assert.deepStrictEqual(M.motionInSource(SRC), { elements: 4, keyframes: 1, revealScript: true });
});
t("elements a reveal script marks at runtime from its selector list are counted (once each)", () => {
  const page = `<body><section><h1 class="mfm-banner-title">T</h1><div class="mfm-card">A</div><div class="mfm-card mfm-reveal">B</div><p class="other">x</p></section>
    <script>(function(){var sel=[".mfm-banner-title",".mfm-card",".does-not-exist"];var io=new IntersectionObserver(function(es){es.forEach(function(e){e.target.classList.add("is-visible")})});})();</script></body>`;
  assert.strictEqual(M.motionInSource(page).elements, 3);
});
t("a page without motion counts nothing", () => {
  assert.deepStrictEqual(M.motionInSource("<html><body><section><h1 class='title'>x</h1></section></body></html>"), { elements: 0, keyframes: 0, revealScript: false });
});
t("class names that only contain the letters are not reveal classes (preview, revealed-price stay out)", () => {
  assert.strictEqual(M.motionInSource("<body><div class='preview'>x</div><div class='unrevealing'>y</div></body>").elements, 0);
});
const doc = (els, css = "") => ({ document_settings: { custom_css: css }, elements: els });
t("native entrance animations are counted on widgets and containers, with the banner settle", () => {
  const d = doc([{ elType: "container", settings: { animation: "fadeInUp" }, elements: [
    { elType: "widget", widgetType: "heading", settings: { _animation: "fadeInUp", _animation_delay: 100 }, elements: [] },
    { elType: "widget", widgetType: "text-editor", settings: { _animation: "none" }, elements: [] }] }], "@keyframes g99-settle{from{transform:scale(1.07)}}");
  assert.deepStrictEqual(M.motionInDoc(d), { animations: 2, settle: true });
});
t("a big gap is named for the repair turn; half or more is fine; no motion in the source is never a gap", () => {
  const src = { elements: 37, keyframes: 1, revealScript: true };
  assert.match(M.motionGap(src, { animations: 0 }), /animates 37 element\(s\).*only 0 entrance/);
  assert.strictEqual(M.motionGap(src, { animations: 19 }), "");
  assert.strictEqual(M.motionGap({ elements: 0, keyframes: 0, revealScript: false }, { animations: 0 }), "");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
