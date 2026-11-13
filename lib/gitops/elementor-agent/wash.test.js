// node lib/gitops/elementor-agent/wash.test.js
"use strict";
const assert = require("assert");
const W = require("./wash");
const src = `<style>.s1{background-image:url("https://x/up/tree.webp");--overlay-opacity:0.935}.s1::before{background-color:#FFFFFF}
.s2{background-image:url(https://x/up/plain.webp)}</style>`;
const w = W.washesIn(src);
assert.deepStrictEqual(w, { "tree.webp": { color: "#FFFFFF", opacity: 0.935 } }, "only the washed photo, with its strength");
const doc = (s) => ({ elements: [{ id: "c1", elType: "container", settings: { background_image: { url: "https://x/up/tree.webp" }, ...s }, elements: [] }] });
assert.strictEqual(W.lostWashes(doc({}), w).length, 1, "wash dropped");
assert.strictEqual(W.lostWashes(doc({ background_overlay_background: "classic", background_overlay_color: "rgba(255,255,255,0.935)" }), w).length, 1, "no opacity = Elementor's 0.5");
assert.strictEqual(W.lostWashes(doc({ background_overlay_background: "classic", background_overlay_color: "#FFFFFF", background_overlay_opacity: { unit: "px", size: 0.935 } }), w).length, 0, "kept");
console.log("wash: 4 passed");
