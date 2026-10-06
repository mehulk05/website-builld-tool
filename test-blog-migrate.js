// Blog migration (lib/blog/migrate.js): the reader's quirks and the check that guards the push.
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const B = require("./lib/blog/migrate");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

t("a REST answer with markup printed before the JSON is still read (Elementor's <style>)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blog-"));
  const rec = [{ date: "2024-05-24T04:38:32", title: { rendered: "Fillers" }, excerpt: { rendered: "<p>Ex</p>" },
    content: { rendered: "<p>" + "word ".repeat(120) + "</p>" }, _embedded: { "wp:term": [[{ taxonomy: "category", slug: "fillers", name: "Fillers" }]] } }];
  const fetchText = async (u) => u.includes("/wp-json/") ? '<style id="elementor-post-2605">.x{}</style>' + JSON.stringify(rec)
    : '<html><head><title>Fillers | Clinic</title><meta name="description" content="About fillers"></head></html>';
  const [r] = await B.readPosts([{ url: "https://a.com/fillers/" }], { srcDir: dir, fetchText });
  assert.deepStrictEqual([r.from, r.slug, r.words], ["rest", "fillers", 120]);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "fillers.json"), "utf8"));
  assert.strictEqual(saved.seo.title, "Fillers | Clinic");
  assert.deepStrictEqual(saved.categories, [{ slug: "fillers", name: "Fillers" }]);
});
t("no REST: the page itself is kept for the agent", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blog-"));
  const [r] = await B.readPosts([{ url: "https://b.com/blog/hello/" }], { srcDir: dir, fetchText: async (u) => (u.includes("wp-json") ? "" : "<html>post</html>") });
  assert.strictEqual(r.from, "html");
  assert.ok(fs.existsSync(path.join(dir, "hello.html")));
});
t("the check passes a faithful post and holds back a shortened one", async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "repo-"));
  const write = (slug, words) => {
    const d = path.join(repo, "resources", "posts", slug); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "resource.json"), JSON.stringify({ type: "post", slug, title: slug, content: "<p>" + "w ".repeat(words) + "</p>" }));
    fs.writeFileSync(path.join(d, "seo.json"), "{}");
  };
  write("kept", 100); write("cut", 60); write("trimmed", 97);
  const rows = B.check({ repoDir: repo, posts: [{ slug: "kept", words: 101 }, { slug: "cut", words: 100 }, { slug: "missing", words: 50 }, { slug: "trimmed", words: 100 }] });
  assert.deepStrictEqual(rows.map((r) => r.ok), [true, false, false, false]);   // trimmed: 3 words of 100 lost is past the 2% allowed
  assert.match(rows[1].problems[0], /60 words, the source has 100/);
  assert.deepStrictEqual(rows[2].problems, ["not written"]);
});
t("the brief forbids rewriting and names every source file", async () => {
  const b = B.brief({ posts: [{ slug: "a", from: "rest", url: "https://x.com/a/" }, { slug: "b", from: "html", url: "https://x.com/b/" }],
    srcDir: "C:/w/source", repoDir: "C:/w/repo", liveOrigin: "https://x.com", betaOrigin: "https://x.gogroth.com", example: "" });
  assert.ok(b.includes("a.json") && b.includes("b.html") && /word for word/.test(b) && /Do not summarise/.test(b));
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
