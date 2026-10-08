// One-shot build (lib/oneshot/run.js): the page list, the prompt and the agent's stamps.
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const ONE = require("./lib/oneshot/run");

let fail = 0;
const t = (n, f) => { try { f(); console.log("  ok  ", n); } catch (e) { fail++; console.log("  FAIL", n, "\n      ", e.message); } };
const services = [{ name: "Awake Liposuction", slug: "awake-liposuction" }, { name: "Carboxytherapy", slug: "carboxytherapy" }];

t("four core pages plus one page per service", () => {
  const p = ONE.pageList(services);
  assert.deepStrictEqual(p.map((x) => x.slug), ["home", "services", "about", "contact", "awake-liposuction", "carboxytherapy"]);
});
t("the prompt has every value filled and lists every page", () => {
  const s = ONE.prompt({ work: "/w", clientUrl: "https://c.example", referenceUrl: "", pages: ONE.pageList(services), node: "/n" });
  assert(!/\{\{[A-Z_]+\}\}/.test(s), "a placeholder was left in the prompt");
  assert(s.includes("`html/carboxytherapy.html`") && s.includes("https://c.example"));
  assert(/same layout/i.test(s), "service pages share one layout");
});
t("stamps are read back from the agent's timings.md", () => {
  const w = fs.mkdtempSync(path.join(os.tmpdir(), "oneshot-"));
  fs.writeFileSync(path.join(w, "timings.md"), "| time (UTC) | step |\n|---|---|\n| 2026-10-07T14:36:22.000Z | read inputs |\n| 2026-10-07T14:39:41.000Z | content |\n");
  assert.deepStrictEqual(ONE.stamps(w).map((s) => s.step), ["read inputs", "content"]);
});

t("parallel writers get a schema with the exact shape of the first service page", () => {
  const s = ONE.schemaOf({ hero: { title: "x" }, faq: [{ q: "a", a: "b" }, { q: "c", a: "d" }] });
  assert.deepStrictEqual(s.required, ["hero", "faq"]);
  assert.strictEqual(s.properties.faq.items.properties.q.type, "string");
  assert.strictEqual(s.properties.faq.minItems, 1);
});
t("the prompt hands the other service pages to the parallel writers", () => {
  const s = ONE.prompt({ work: "/w", clientUrl: "u", pages: ONE.pageList(services), node: "/n", parallel: true });
  assert(/`carboxytherapy`\) are written by parallel writers/.test(s) && /wait-content\.cjs/.test(s));
});

// The parallel writers: wait for the agent's ".final" marker, then write each other service page with
// the agent's own photos offered first.
(async () => {
  const w = fs.mkdtempSync(path.join(os.tmpdir(), "oneshot-w-"));
  const dir = path.join(w, "build", "content");
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(path.join(w, "site"));
  fs.writeFileSync(path.join(w, "site", "home.html"), '<img src="https://c.example/banner-doctor.jpg"><img src="https://c.example/face-category-menu.webp"><img src="https://c.example/room.jpg">');
  fs.writeFileSync(path.join(dir, "home.json"), JSON.stringify({ hero: { img: "https://c.example/chosen-hero.jpg" } }));
  const example = { hero: { title: "Awake Liposuction", img: "https://c.example/lipo.jpg" } };
  fs.writeFileSync(path.join(dir, "awake-liposuction.json"), JSON.stringify(example));
  const asked = [];
  const writing = ONE.writeServiceContent({ work: w, pages: ONE.pageList(services), facts: {},
    callJSON: async (parts, schema) => { asked.push(parts[0].text); return { hero: { title: "Carboxytherapy", img: "https://c.example/room.jpg" } }; } });
  await new Promise((r) => setTimeout(r, 4000));
  t("writers wait for the .final marker before starting", () => assert.strictEqual(asked.length, 0));
  fs.writeFileSync(path.join(dir, "awake-liposuction.final"), "");
  const done = await writing;
  t("each other service page is written once the marker is there", () => {
    assert.deepStrictEqual(done, ["carboxytherapy"]);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, "carboxytherapy.json"), "utf8")).hero.title, "Carboxytherapy");
  });
  t("the agent's own photos come first; banners and menu thumbnails are left out", () => {
    const list = asked[0].split("PHOTOS")[1];
    assert(list.indexOf("chosen-hero.jpg") < list.indexOf("room.jpg"), "agent-chosen photo first");
    assert(!/banner-doctor|category-menu/.test(list), "banner/thumbnail filtered");
  });
  console.log(fail ? `\n${fail} failed` : "\n8 passed, 0 failed");
  process.exit(fail ? 1 : 0);
})();
