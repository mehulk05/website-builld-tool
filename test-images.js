// The ::images view: pictures swapped, reused and published only through
// checked commands, with the support team's media rules. Offline, no codec.
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const GJ = require("./gitops-json");
const IMG = require("./gitops-images");
const GATE = require("./gitops-validate");

let pass = 0, fail = 0;
const queue = [];
function t(name, fn) { queue.push([name, fn]); }

const w = (id, widgetType, settings) => ({ id, elType: "widget", widgetType, settings, elements: [] });
const c = (id, elements, settings = {}) => ({ id, elType: "container", settings, elements });
const img = (ref, file = `${ref}.webp`) => ({ url: `{{SITE_URL}}/wp-content/uploads/2026/07/${file}`, id: `media:${ref}` });
// A 1×1 PNG: a real image file, small enough to publish without re-encoding.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

function site() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "g99-images-"));
  const put = (rel, obj) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), typeof obj === "string" || Buffer.isBuffer(obj) ? obj : JSON.stringify(obj, null, 4)); };
  put("resources/site.json", { blogname: "Beauty Co" });
  for (const r of ["lobby", "model", "hero", "team", "logo-a", "logo-b", "botox-wdm"]) {
    put(`resources/media/${r}.json`, { ref: r, file: `${r}.webp`, alt: "", caption: "" });
    put(`resources/media/${r}.webp`, Buffer.from(`fake-${r}`));
  }
  put("resources/pages/home/elementor.json", { schema_version: 1, elements: [
    c("hero1", [w("h1", "heading", { title: "Welcome" })], { background_background: "classic", background_image: img("hero"), min_height: { size: 500 } }),
    c("aes", [w("i1", "image", { image: img("lobby") }), w("i2", "image", { image: img("model") })]),
    c("team", [w("t1", "image-box", { image: img("team"), title_text: "Brian" })]),
    c("brands", [w("car", "image-carousel", { carousel: [img("logo-a"), img("logo-b")] })]),
  ] });
  put("resources/astra-portfolios/botox-in-west-des-moines-ia/elementor.json", { schema_version: 1, elements: [c("x", [w("b1", "image", { image: img("botox-wdm") })])] });
  put("incoming/headshot.png", PNG);
  return root;
}
const H = "resources/pages/home/elementor.json";
const read = (root, f = H) => JSON.parse(fs.readFileSync(path.join(root, f), "utf8"));
const byId = (els, id) => { for (const e of els) { if (e.id === id) return e; const h = byId(e.elements || [], id); if (h) return h; } };
const run = (root, cmds, sel = "images") => GJ.writeVirtual(root, `${H}::${sel}`, GJ.readVirtual(root, `${H}::${sel}`) + "\n" + cmds + "\n");

t("the view lists every picture: widgets, backgrounds, boxes and slider items", () => {
  const v = GJ.readVirtual(site(), `${H}::images`);
  assert.match(v, /\[hero1\] background of container → hero\.webp \(media:hero\)/);
  assert.match(v, /\[i1\] image → lobby\.webp/);
  assert.match(v, /\[t1\] image-box "Brian" → team\.webp/);
  assert.match(v, /\[car\.2\] image-carousel item 2 → logo-b\.webp/);
  assert.ok(!/new:/.test(v.split("-->")[1]), "no attached photos offered when none were staged");
  assert.deepStrictEqual(IMG.parseCommands(v).cmds, []);
});

t("SWAP two pictures (\"replace the lobby photo with the model on the right\")", () => {
  const root = site();
  run(root, "SWAP i1 i2");
  const j = read(root);
  assert.strictEqual(byId(j.elements, "i1").settings.image.id, "media:model");
  assert.strictEqual(byId(j.elements, "i2").settings.image.id, "media:lobby");
});

t("USE a picture from this page, another page, or the media library — always {url, id}", () => {
  const root = site();
  run(root, "IMAGE i1 USE t1\nIMAGE car.1 USE media:hero");
  let j = read(root);
  assert.deepStrictEqual(byId(j.elements, "i1").settings.image, img("team"));
  assert.deepStrictEqual(byId(j.elements, "car").settings.carousel[0], img("hero"));
  run(root, "IMAGE i2 USE botox-in-west-des-moines-ia:b1", "images@botox-in-west-des-moines-ia");
  j = read(root);
  assert.strictEqual(byId(j.elements, "i2").settings.image.id, "media:botox-wdm");
});

t("POSITION: a background moves its focus, an <img> gets a crop rule", () => {
  const root = site();
  run(root, "IMAGE hero1 POSITION top\nIMAGE t1 POSITION top center");
  const j = read(root);
  assert.strictEqual(byId(j.elements, "hero1").settings.background_position, "top center");
  assert.match(j.document_settings.custom_css, /\.elementor-element-t1 img\{object-position:top center;\}/);
});

t("REMOVE clears a banner's dynamic binding while keeping its featured image and other pictures", () => {
  const root = site();
  const resource = "resources/pages/home/resource.json";
  fs.writeFileSync(path.join(root, resource), JSON.stringify({ title: "Home", featured_image: "media:hero" }, null, 4));
  const featuredBefore = fs.readFileSync(path.join(root, resource), "utf8");
  const before = read(root);
  before.elements[0].settings.__dynamic__ = { background_image: '[elementor-tag id="x" name="post-featured-image" settings="%7B%7D"]' };
  delete before.elements[0].settings.background_image;
  fs.writeFileSync(path.join(root, H), JSON.stringify(before, null, 4));
  const view = GJ.readVirtual(root, `${H}::images`);
  assert.match(view, /\[hero1\] HERO\/BANNER PHOTO [^\n]*background of container[^\n]*→ \(post featured image\)/);
  run(root, "IMAGE hero1 REMOVE");
  const after = read(root);
  assert.ok(!after.elements[0].settings.__dynamic__);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(root, resource), "utf8")).featured_image, "media:hero");
  assert.strictEqual(fs.readFileSync(path.join(root, resource), "utf8"), featuredBefore);
  assert.strictEqual(byId(after.elements, "i1").settings.image.id, "media:lobby");
  assert.strictEqual(byId(after.elements, "h1").settings.title, "Welcome");
});

t("REMOVE clears an ordinary image control while leaving its element", () => {
  const root = site();
  run(root, "IMAGE i1 REMOVE");
  assert.deepStrictEqual(byId(read(root).elements, "i1").settings.image, { url: "", id: "" });
  assert.strictEqual(byId(read(root).elements, "i2").settings.image.id, "media:model");
});

t("publish an attached photo: two files, named page + site, alt text, and the control points at it", async () => {
  const root = site();
  await IMG.stageIncoming(root, [{ n: 3, path: path.join(root, "incoming/headshot.png"), mime: "image/png", what: "headshot of a man" }], null);
  const v = GJ.readVirtual(root, `${H}::images`);
  assert.match(v, /new:3 — headshot of a man/);
  // The editor's word ("brian-headshot") is not the name: the page and the site are (user, 6 Nov).
  const r = run(root, 'IMAGE t1 USE new:3 AS brian-headshot ALT "Brian, Clinical Director"');
  assert.deepStrictEqual(r.published, ["resources/media/home-beauty-co.png", "resources/media/home-beauty-co.json"]);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(root, "resources/media/home-beauty-co.json"), "utf8")), { ref: "home-beauty-co", file: "home-beauty-co.png", alt: "Brian, Clinical Director", caption: "" });
  assert.deepStrictEqual(byId(read(root).elements, "t1").settings.image, { url: "{{SITE_URL}}/wp-content/uploads/home-beauty-co.png", id: "media:home-beauty-co", alt: "Brian, Clinical Director" });
  // The same photo again under another name is the same picture: the library's
  // one goes on the page, nothing is published twice, and the file is not refused.
  const again = run(root, 'IMAGE i1 USE new:3 AS brian-2 ALT "Brian"');
  assert.deepStrictEqual(again.published, []);
  assert.strictEqual(byId(read(root).elements, "i1").settings.image.id, "media:home-beauty-co");
  assert.strictEqual(byId(read(root).elements, "i1").settings.image.alt, "Brian");
  assert.ok(!fs.readdirSync(path.join(root, "resources/media")).some((f) => /brian-2|home-beauty-co-2/.test(f)), "no second copy");
});
t("a repeated photo does not take the file's other picture changes with it (Longevity Lab, 2026-11-20)", async () => {
  const root = site();
  await IMG.stageIncoming(root, [{ n: 3, path: path.join(root, "incoming/headshot.png"), mime: "image/png" }], null);
  run(root, 'IMAGE t1 USE new:3 AS first-photo ALT "First"');
  // One file: the repeated photo, then an ordinary change after it.
  const r = run(root, 'IMAGE i2 USE new:3 AS second-photo ALT "Second"\nIMAGE i1 REMOVE');
  assert.strictEqual(r.updated, 2);
  assert.strictEqual(byId(read(root).elements, "i2").settings.image.id, "media:home-beauty-co");
  assert.deepStrictEqual(byId(read(root).elements, "i1").settings.image, { url: "", id: "" });
});

t("refused: unknown picture, missing media, an attachment not offered, no alt", async () => {
  const root = site();
  await IMG.stageIncoming(root, [{ n: 3, path: path.join(root, "incoming/headshot.png"), mime: "image/png" }], null);
  const before = fs.readFileSync(path.join(root, H), "utf8");
  for (const bad of ["IMAGE zz9 USE i1", "IMAGE i1 USE media:nope", 'IMAGE i1 USE new:5 AS x-photo ALT "x"',
    "IMAGE i1 USE new:3 AS brian-headshot", 'IMAGE i1 USE new:3 AS Brian_Photo ALT "x"', "IMAGE i1 USE https://drive.google.com/x", "SWAP i1 nope"]) {
    assert.throws(() => run(root, bad), /picture|command|media/, bad);
    assert.strictEqual(fs.readFileSync(path.join(root, H), "utf8"), before, bad);
  }
  assert.ok(!fs.existsSync(path.join(root, "resources/media/x-photo.png")));
});

t("the name: page + site, a service page without its city, -2 when taken", async () => {
  const root = site();
  assert.strictEqual(IMG.photoBaseName(root, "resources/pages/home/elementor.json"), "home-beauty-co");
  assert.strictEqual(IMG.photoBaseName(root, "resources/astra-portfolios/botox-in-west-des-moines-ia/elementor.json"), "botox-beauty-co");
  fs.writeFileSync(path.join(root, "resources/site.json"), JSON.stringify({ blogname: "Gig Harbor Aesthetics" }));
  assert.strictEqual(IMG.photoBaseName(root, "resources/astra-portfolios/botox-and-dysport-in-gig-harbor-wa/elementor.json"), "botox-and-dysport-gig-harbor-aesthetics");
  assert.strictEqual(IMG.photoBaseName(root, "resources/pages/about-us/elementor.json"), "about-us-gig-harbor-aesthetics");
  // Two new photos on one page, and the first name already in the library.
  fs.writeFileSync(path.join(root, "resources/site.json"), JSON.stringify({ blogname: "Beauty Co" }));
  fs.writeFileSync(path.join(root, "resources/media/home-beauty-co.json"), JSON.stringify({ ref: "home-beauty-co", file: "home-beauty-co.webp" }));
  fs.writeFileSync(path.join(root, "incoming/second.png"), Buffer.concat([PNG, Buffer.from([0])]));
  await IMG.stageIncoming(root, [{ n: 1, path: path.join(root, "incoming/headshot.png"), mime: "image/png" }, { n: 2, path: path.join(root, "incoming/second.png"), mime: "image/png" }], null);
  const r = run(root, 'IMAGE i1 USE new:1 AS one ALT "One"\nIMAGE i2 USE new:2 AS two ALT "Two"');
  assert.deepStrictEqual(r.published.filter((p) => p.endsWith(".json")), ["resources/media/home-beauty-co-2.json", "resources/media/home-beauty-co-3.json"]);
});

t("a background gets its on-switch, and every result passes the commit gate", async () => {
  const root = site();
  // A background image whose on-switch is missing: setting it turns the switch on.
  const j = read(root); j.elements.push(c("plain", [w("p1", "heading", { title: "Plain" })], { background_image: img("team") }));
  fs.writeFileSync(path.join(root, H), JSON.stringify(j, null, 4));
  run(root, "IMAGE plain USE media:hero");
  assert.strictEqual(byId(read(root).elements, "plain").settings.background_background, "classic");
  await IMG.stageIncoming(root, [{ n: 1, path: path.join(root, "incoming/headshot.png"), mime: "image/png" }], null);
  const before = fs.readFileSync(path.join(root, H), "utf8");
  run(root, 'SWAP i1 i2\nIMAGE car.2 USE media:lobby\nIMAGE t1 USE new:1 AS team-photo ALT "The team"');
  const after = fs.readFileSync(path.join(root, H), "utf8");
  assert.deepStrictEqual(GATE.validateFile(H, before, after, { exists: (rel) => fs.existsSync(path.join(root, rel)) }), []);
});

t("stageIncoming refuses what it cannot prepare, and leaves nothing to commit", async () => {
  const root = site();
  fs.writeFileSync(path.join(root, "incoming/huge.jpg"), Buffer.alloc(3.5e6));
  const m = await IMG.stageIncoming(root, [{ n: 2, path: path.join(root, "incoming/huge.jpg"), mime: "image/jpeg" }], null);
  assert.match(m[0].what, /too large/);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(root, IMG.INCOMING, "manifest.json"), "utf8")), []);
  assert.ok(!IMG.INCOMING.startsWith("resources"));
});

// The image SOP as server.js holds it (server.js starts the app when required).
function sopEncoder(sharp) {
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  const pick = (re) => (src.match(re) || [])[0];
  const code = [pick(/const IMG_LIMIT_KB = [^\n]*/), pick(/const IMG_FIX_MAX_PX = [^\n]*/), pick(/const IMG_FIX_SIDES = [^\n]*/), pick(/const IMG_FIX_QUALITY = [^\n]*/),
    pick(/async function encodeImageForSop\([\s\S]*?\n}\r?\n/), pick(/const INCOMING_MAX_PX = [^\n]*/), pick(/async function encodeIncomingPhoto\([\s\S]*?\n}\r?\n/)].join("\n");
  return new Function("imageCodec", `${code}\nreturn encodeIncomingPhoto;`)(() => sharp);
}
t("an attached photo goes up .webp, under 1 MB (aiming at 150 KB), 2000 px at most", async () => {
  let sharp;
  try { sharp = require("sharp"); } catch (e) { return; }   // no encoder on this checkout
  const root = site();
  // A noisy 3600 x 2400 photo: several MB as a JPEG, far over the SOP.
  const w = 3600, h = 2400, px = Buffer.alloc(w * h * 3);
  for (let i = 0; i < px.length; i++) px[i] = (i * 2654435761) >>> 24;
  await sharp(px, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 95 }).toFile(path.join(root, "incoming/big.jpg"));
  const fromKb = Math.round(fs.statSync(path.join(root, "incoming/big.jpg")).size / 1024);
  const m = await IMG.stageIncoming(root, [{ n: 1, path: path.join(root, "incoming/big.jpg"), mime: "image/jpeg", what: "clinic lobby" }], sharp, sopEncoder(sharp));
  assert.strictEqual(m[0].file, "new-1.webp");
  assert.strictEqual(m[0].optimised, true);
  assert.strictEqual(m[0].fromKb, fromKb);
  assert.ok(m[0].kb <= 150 || m[0].over, JSON.stringify(m[0]));
  assert.ok(Math.max(m[0].width, m[0].height) <= 2000, JSON.stringify(m[0]));
  assert.ok(m[0].kb < 1024, JSON.stringify(m[0]));
  // And the TED reply says so on the item that used it.
  const R = require("./lib/ted/report");
  const html = R.outcomeComment({ items: [{ n: 1, action: "do", title: "Use the attached photo", pages: ["/about/"], imaged: [{ to: "lobby.webp" }], photosPrepared: m, result: { status: "done" } }] }, { jobId: "edit-1", businessName: "Glow" });
  assert.match(html, new RegExp(`attached photo 1 optimised: ${fromKb} KB to ${m[0].kb} KB \\.webp`));
});
t("an SVG, or no SOP encoder, keeps the plain web-ready path", async () => {
  const root = site();
  const m = await IMG.stageIncoming(root, [{ n: 3, path: path.join(root, "incoming/headshot.png"), mime: "image/png" }], null, async () => { throw new Error("encoder down"); });
  assert.strictEqual(m[0].file, "new-3.png");
  assert.strictEqual(m[0].optimised, undefined);
});

t("understanding: only attached images an item publishes, within what was attached, are photos", () => {
  const U = require("./lib/ted/understand");
  const c = U.normalize({
    items: [{ quote: "update the headshot with this", kind: "image-swap", action: "do", pages: ["/about/"], publish: [2, 9, "x"] },
      { quote: "fix this heading", kind: "text", action: "do", pages: ["/about/"] }],
    photos: [{ n: 2, what: "headshot of a woman" }, { n: 1, what: "a screenshot the model mislabelled" }],
  }, [{ path: "/about/", slug: "about" }], 3);
  assert.deepStrictEqual(c.items[0].publish, [2]);
  assert.deepStrictEqual(c.items[1].publish, []);
  assert.deepStrictEqual(c.photos, [{ n: 2, what: "headshot of a woman" }]);
  assert.match(U.buildPrompt({ imageCount: 2, inventory: "", text: "" }), /PHOTO TO PUBLISH only when BOTH hold/);
});

(async () => {
  for (const [name, fn] of queue) {
    try { await fn(); pass++; console.log("  ok  " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
