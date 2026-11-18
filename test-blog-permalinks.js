// Migrated posts keep the live site's address folder (/blog/<slug>/). Run: node test-blog-permalinks.js
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { matchLivePermalinks } = require("./lib/blog/migrate");
let pass = 0, fail = 0;
const t = (n, fn) => { try { fn(); console.log(`  ok   ${n}`); pass++; } catch (e) { console.log(`  FAIL ${n}\n       ${e.message}`); fail++; } };
const repo = (slugs) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "perma-"));
  fs.mkdirSync(path.join(d, "resources"), { recursive: true });
  fs.writeFileSync(path.join(d, "resources", "site.json"), JSON.stringify({ schema_version: 1, permalink_structure: "/%postname%/" }, null, 4) + "\n");
  for (const s of slugs) {
    fs.mkdirSync(path.join(d, "resources", "posts", s), { recursive: true });
    fs.writeFileSync(path.join(d, "resources", "posts", s, "resource.json"), JSON.stringify({ slug: s, public_url: `{{SITE_URL}}/${s}/` }, null, 4) + "\n");
  }
  return d;
};
const read = (d, rel) => JSON.parse(fs.readFileSync(path.join(d, rel), "utf8"));
t("all posts under /blog/ -> /blog/%postname%/ and each public_url (White Orchid)", () => {
  const d = repo(["your-pre-wedding-beauty-regimen", "injections-101"]);
  const r = matchLivePermalinks({ repoDir: d, posts: [
    { url: "https://www.whiteorchidspa.info/blog/your-pre-wedding-beauty-regimen/", slug: "your-pre-wedding-beauty-regimen" },
    { url: "https://www.whiteorchidspa.info/blog/injections-101/", slug: "injections-101" }] });
  assert.strictEqual(r.prefix, "blog");
  assert.strictEqual(read(d, "resources/site.json").permalink_structure, "/blog/%postname%/");
  assert.strictEqual(read(d, "resources/posts/injections-101/resource.json").public_url, "{{SITE_URL}}/blog/injections-101/");
  assert.strictEqual(r.changed.length, 3);
});
t("posts at the root leave the site alone", () => {
  const d = repo(["a"]);
  const r = matchLivePermalinks({ repoDir: d, posts: [{ url: "https://x.test/a/", slug: "a" }] });
  assert.strictEqual(r.prefix, ""); assert.strictEqual(read(d, "resources/site.json").permalink_structure, "/%postname%/");
});
t("dated paths and mixed folders leave the site alone", () => {
  const d = repo(["a", "b"]);
  assert.strictEqual(matchLivePermalinks({ repoDir: d, posts: [{ url: "https://x.test/2018/08/06/a/", slug: "a" }] }).prefix, "");
  assert.strictEqual(matchLivePermalinks({ repoDir: d, posts: [{ url: "https://x.test/blog/a/", slug: "a" }, { url: "https://x.test/news/b/", slug: "b" }] }).prefix, "");
  assert.strictEqual(read(d, "resources/site.json").permalink_structure, "/%postname%/");
});
t("a slug that is not the last path part leaves the site alone", () => {
  const d = repo(["a"]);
  assert.strictEqual(matchLivePermalinks({ repoDir: d, posts: [{ url: "https://x.test/blog/?p=12", slug: "a" }] }).prefix, "");
});
t("running twice changes nothing the second time", () => {
  const d = repo(["a"]); const posts = [{ url: "https://x.test/blog/a/", slug: "a" }];
  matchLivePermalinks({ repoDir: d, posts });
  assert.deepStrictEqual(matchLivePermalinks({ repoDir: d, posts }).changed, []);
});
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
