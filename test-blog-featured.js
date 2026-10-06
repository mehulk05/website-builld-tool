// lib/blog/migrate.js localiseFeaturedImages(): a post's featured image goes into resources/media
// as "media:<ref>", the only shape g99-control accepts. Stubbed fetch — no network.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { localiseFeaturedImages } = require("./lib/blog/migrate");

const repo = fs.mkdtempSync(path.join(os.tmpdir(), "blog-img-"));
const post = (slug, featured) => {
  const dir = path.join(repo, "resources", "posts", slug);
  fs.mkdirSync(dir, { recursive: true });
  const r = { schema_version: 1, type: "post", slug, title: slug, content: "<p>x</p>" };
  if (featured !== undefined) r.featured_image = featured;
  fs.writeFileSync(path.join(dir, "resource.json"), JSON.stringify(r));
};
const read = (slug) => JSON.parse(fs.readFileSync(path.join(repo, "resources", "posts", slug, "resource.json"), "utf8"));
const okFetch = async (url) => (/missing/.test(url)
  ? { ok: false, status: 404, body: { cancel: async () => {} } }
  : { ok: true, arrayBuffer: async () => Buffer.from("JPEGBYTES") });

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};

(async () => {
  post("peel", { url: "https://nuvo.example/wp-content/uploads/2024/08/peel-scaled.jpg", alt: "Chemical peel" });
  post("gone", { url: "https://nuvo.example/missing.jpg", alt: "x" });
  post("already", "media:already-featured");
  post("none");
  const res = await localiseFeaturedImages({ repoDir: repo, slugs: ["peel", "gone", "already", "none"],
    encode: async () => ({ buf: Buffer.from("WEBPBYTES") }), fetchImpl: okFetch });

  await t("an {url, alt} image becomes media:<ref> with the file and its meta in resources/media", async () => {
    assert.strictEqual(read("peel").featured_image, "media:peel-featured");
    const meta = JSON.parse(fs.readFileSync(path.join(repo, "resources", "media", "peel-featured.json"), "utf8"));
    assert.deepStrictEqual(meta, { ref: "peel-featured", file: "peel-featured.webp", alt: "Chemical peel", caption: "" });
    assert.strictEqual(fs.readFileSync(path.join(repo, "resources", "media", "peel-featured.webp"), "utf8"), "WEBPBYTES");
  });
  await t("featured_image is a string for every post, so the plugin's str_starts_with() never sees an array", async () => {
    for (const s of ["peel", "gone", "already", "none"]) {
      const v = read(s).featured_image;
      assert.ok(v === undefined || typeof v === "string", `${s}: ${JSON.stringify(v)}`);
    }
  });
  await t("an image that cannot be fetched is dropped and reported, the post still goes", async () => {
    assert.ok(!("featured_image" in read("gone")));
    assert.deepStrictEqual(res.dropped, ["gone"]);
  });
  await t("a media: ref already in place and a post without an image are left alone", async () => {
    assert.strictEqual(read("already").featured_image, "media:already-featured");
    assert.ok(!res.changed.some((c) => /already|none/.test(c)));
  });
  await t("no WebP encoder: the original bytes are kept under their own extension", async () => {
    post("plain", { url: "https://nuvo.example/a/b/photo.PNG?ver=2", alt: "" });
    await localiseFeaturedImages({ repoDir: repo, slugs: ["plain"], fetchImpl: okFetch });
    assert.strictEqual(read("plain").featured_image, "media:plain-featured");
    assert.ok(fs.existsSync(path.join(repo, "resources", "media", "plain-featured.png")));
  });

  fs.rmSync(repo, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
