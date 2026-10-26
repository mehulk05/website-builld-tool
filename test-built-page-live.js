// node test-built-page-live.js — the live check of an auto-shipped page build, against the real tedtest beta site.
// Run with Node 18+ (global fetch). Needs network.
"use strict";
const assert = require("assert");
const fs = require("fs");

// The functions as they are in server.js (server.js starts the app when required).
const src = fs.readFileSync(__dirname + "/server.js", "latin1");
const pick = (name) => src.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\n}\\r?\\n`))[0];
const { hrefTo, checkBuiltPagesLive, newPagesOf } = new Function(
  `${pick("hrefTo")}\n${pick("newPagesOf")}\n${pick("checkBuiltPagesLive")}\nreturn { hrefTo, checkBuiltPagesLive, newPagesOf };`)();

const build = (slug, title, section = "service") => ({
  liveUrl: "https://tedtest.gogroth.com", payload: { pages: [{ slug, title, section }] }, restyle: { pages: [{ slug, ok: true }] },
});

(async () => {
  assert.ok(hrefTo('<a href="/botox/">', "https://x.com", "botox"), "relative link");
  assert.ok(hrefTo("<a href='https://x.com/botox/'>", "https://x.com", "botox"), "absolute link");
  assert.ok(!hrefTo('<a href="/botox-and-dysport/">', "https://x.com", "botox"), "a longer slug is not the page");
  console.log("hrefTo: 3 passed");

  // The false pass of 2026-10-23: /microneedling/ redirects to an old blog post.
  const micro = await checkBuiltPagesLive(build("microneedling", "Microneedling"), { tries: 1 });
  assert.strictEqual(micro.ok, false, "a redirect is not the page");
  assert.match(micro.detail, /answered 30\d \(a redirect/);
  console.log("microneedling (redirect):", micro.detail);

  const peel = await checkBuiltPagesLive(build("chemical-peels", "Chemical Peels"), { tries: 1 });
  assert.strictEqual(peel.ok, false, "not shipped yet");
  console.log("chemical-peels (not shipped):", peel.detail);

  const real = await checkBuiltPagesLive(build("body-contouring", "Body contouring"), { tries: 1 });
  assert.strictEqual(real.ok, true, "a real page passes: " + real.detail);
  // Only the pages this build made ship: not the ones whose header only gained the menu link.
  const many = { payload: { pages: [{ slug: "laser-genesis", title: "Laser Genesis", section: "service" }] },
    restyle: { pages: [{ slug: "laser-genesis", ok: true }, { slug: "home", ok: true, menu: true }, { slug: "dermaplaning", ok: true }] } };
  assert.deepStrictEqual(newPagesOf(many).map((x) => x.slug), ["laser-genesis"], "one new page, not 20");
  console.log("newPagesOf: ships only laser-genesis");
  console.log("body-contouring (real page):", real.detail);
  console.log("built-page live check: all passed");
})().catch((e) => { console.error("FAIL:", e.message); process.exit(1); });
