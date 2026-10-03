// B5 (2026-10-02): the render flagged five ruma.com photos as "fail to load" on every page of the
// 1534 build; all five load in a browser and from the build tool (image-audit on prod measured
// them). reallyBroken() decides by fetching the URL itself. No network here: fetch is stubbed.
const assert = require("assert");
const { reallyBroken } = require("./lib/sitegen/agent.js");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};
const reply = (status, type) => async () => ({ ok: status >= 200 && status < 300, status, headers: { get: () => type }, body: { cancel: async () => {} } });

(async () => {
  await t("a photo that answers with an image is not broken (render just looked too early)", async () =>
    assert.strictEqual(await reallyBroken("https://ruma.com/a.webp", reply(200, "image/webp")), false));
  await t("a partial-content answer counts as an image", async () =>
    assert.strictEqual(await reallyBroken("https://ruma.com/a.jpg", reply(206, "image/jpeg")), false));
  await t("a dead photo that redirects to the site's 404 page (200, HTML) is broken", async () =>
    assert.strictEqual(await reallyBroken("https://ruma.com/a.jpg", reply(200, "text/html; charset=UTF-8")), true));
  await t("a 404 is broken", async () =>
    assert.strictEqual(await reallyBroken("https://ruma.com/gone.webp", reply(404, "text/html")), true));
  await t("unreachable is broken", async () =>
    assert.strictEqual(await reallyBroken("https://ruma.com/a.webp", async () => { throw new Error("ECONNRESET"); }), true));
  await t("a non-http src (data:, empty) is broken", async () =>
    assert.strictEqual(await reallyBroken("(no src)", reply(200, "image/png")), true));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
