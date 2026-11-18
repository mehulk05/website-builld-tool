// Coverage scan: when the sitemap gives no posts, the live WordPress posts list fills them in.
// Run: node test-scan-rest-posts.js   (add LIVE=1 to also read one real site's posts list)
const assert = require("assert");
const { listPostLinks } = require("./lib/coverage/rest-posts");
let pass = 0, fail = 0;
const t = async (n, fn) => { try { await fn(); console.log(`  ok   ${n}`); pass++; } catch (e) { console.log(`  FAIL ${n}\n       ${e.message}`); fail++; } };
const page = (n, from = 0) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ link: `https://live.test/2019/01/01/post-${from + i}/` })));
(async () => {
  await t("reads one page of posts", async () => {
    const links = await listPostLinks("https://live.test", async () => page(3));
    assert.strictEqual(links.length, 3);
    assert.strictEqual(links[0], "https://live.test/2019/01/01/post-0/");
  });
  await t("follows full pages, stops on a short one", async () => {
    const calls = [];
    const links = await listPostLinks("https://live.test", async (u) => { calls.push(u); return u.includes("page=1&") ? page(100) : page(7, 100); });
    assert.strictEqual(links.length, 107);
    assert.strictEqual(calls.length, 2);
  });
  await t("refused / not WordPress / HTML gives no posts, no throw", async () => {
    assert.deepStrictEqual(await listPostLinks("https://live.test", async () => ""), []);
    assert.deepStrictEqual(await listPostLinks("https://live.test", async () => "<html>Just a moment...</html>"), []);
    assert.deepStrictEqual(await listPostLinks("https://live.test", async () => '{"code":"rest_no_route"}'), []);
  });
  await t("stops at maxPages", async () => {
    const links = await listPostLinks("https://live.test", async () => page(100), 2);
    assert.strictEqual(links.length, 200);
  });
  if (process.env.LIVE) await t("real site: skinsculpt-aesthetics.com posts list", async () => {
    const get = async (u) => { const r = await fetch(u, { redirect: "follow" }); return r.ok ? r.text() : ""; };
    const links = await listPostLinks("https://www.skinsculpt-aesthetics.com", get);
    console.log("       " + links.join("\n       "));
    assert.ok(links.length >= 1);
  });
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
