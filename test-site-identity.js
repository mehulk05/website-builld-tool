// The site's title follows WordPress before a push: a deploy that would rename
// the site is refused whole ("Access denied."). The Derm Institute's title was
// set in WP admin while the repo still said its host name, and edit
// edit-1796107962126 merged but never deployed (1 Dec 2026). Offline.
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const SI = require("./lib/gitops/site-identity");

let pass = 0, fail = 0;
const queue = [];
const t = (name, fn) => queue.push([name, fn]);

const SITE = (blogname, extra = "") => `{\n    "schema_version": 1,\n    "blogname": ${JSON.stringify(blogname)},\n    "blogdescription": "",\n    "timezone_string": "America/Detroit"${extra}\n}\n`;
function repo(text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "g99-siteid-"));
  fs.mkdirSync(path.join(dir, "resources"));
  fs.writeFileSync(path.join(dir, "resources", "site.json"), text);
  return dir;
}
const read = (dir) => fs.readFileSync(path.join(dir, "resources", "site.json"), "utf8");
const fakeFetch = (body, ok = true) => async (url) => ({ ok, url, json: async () => body });

t("the Derm case: the repo takes WordPress's title, nothing else in the file changes", async () => {
  const dir = repo(SITE("derminstituteofwmi.gogroth.com"));
  const r = await SI.followLive(dir, "https://derminstituteofwmi.gogroth.com/", { fetchImpl: fakeFetch({ name: "The Derm Institute of West Michigan", description: "" }) });
  assert.strictEqual(r.file, "resources/site.json");
  assert.deepStrictEqual(r.changed, [{ field: "blogname", from: "derminstituteofwmi.gogroth.com", to: "The Derm Institute of West Michigan" }]);
  assert.strictEqual(read(dir), SITE("The Derm Institute of West Michigan"));
});
t("already the same: nothing written", async () => {
  const dir = repo(SITE("Solara Aevum"));
  const r = await SI.followLive(dir, "https://x.gogroth.com", { fetchImpl: fakeFetch({ name: "Solara Aevum", description: "" }) });
  assert.strictEqual(r.file, null);
  assert.deepStrictEqual(r.changed, []);
});
t("the tagline follows too", async () => {
  const dir = repo(SITE("A"));
  const r = await SI.followLive(dir, "https://x.gogroth.com", { fetchImpl: fakeFetch({ name: "A", description: "Skin care, done well" }) });
  assert.deepStrictEqual(r.changed.map((c) => c.field), ["blogdescription"]);
  assert.strictEqual(JSON.parse(read(dir)).blogdescription, "Skin care, done well");
});
t("an unreadable site changes nothing", async () => {
  const dir = repo(SITE("old"));
  for (const f of [fakeFetch({}, false), fakeFetch("<html>"), async () => { throw new Error("ECONNRESET"); }]) {
    const r = await SI.followLive(dir, "https://x.gogroth.com", { fetchImpl: f });
    assert.strictEqual(r.file, null);
  }
  assert.strictEqual((await SI.followLive(dir, "", { fetchImpl: fakeFetch({ name: "New" }) })).file, null, "no address, no change");
  assert.strictEqual(read(dir), SITE("old"));
});
t("a blank live title is never copied", async () => {
  const dir = repo(SITE("Real Name"));
  const r = await SI.followLive(dir, "https://x.gogroth.com", { fetchImpl: fakeFetch({ name: "  ", description: "" }) });
  assert.strictEqual(r.file, null);
});
t("stored entities and accents are written as the exporter writes them", async () => {
  const dir = repo(SITE("x"));
  await SI.followLive(dir, "https://x.gogroth.com", { fetchImpl: fakeFetch({ name: "Café &amp; Spa \"One\"", description: "" }) });
  assert.ok(read(dir).includes('"blogname": "Caf\\u00e9 &amp; Spa \\"One\\""'), read(dir));
  assert.strictEqual(JSON.parse(read(dir)).blogname, "Café &amp; Spa \"One\"");
});
t("reads the REST index of the site it is given", async () => {
  let asked = "";
  await SI.readLive("https://derminstituteofwmi.gogroth.com/", { fetchImpl: async (u) => { asked = u; return { ok: true, json: async () => ({ name: "N" }) }; } });
  assert.strictEqual(asked, "https://derminstituteofwmi.gogroth.com/wp-json/");
});
t("a repo without site.json is left alone", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "g99-siteid-"));
  const r = await SI.followLive(dir, "https://x.gogroth.com", { fetchImpl: fakeFetch({ name: "N" }) });
  assert.strictEqual(r.file, null);
});

(async () => {
  for (const [name, fn] of queue) {
    try { await fn(); pass++; console.log("  ok  " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
