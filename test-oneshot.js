// One-shot build (lib/oneshot/run.js): the page list, the prompt and the agent's stamps.
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const ONE = require("./lib/oneshot/run");

let fail = 0, pass = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok  ", n); } catch (e) { fail++; console.log("  FAIL", n, "\n      ", e.message); } };
const services = [{ name: "Awake Liposuction", slug: "awake-liposuction" }, { name: "Carboxytherapy", slug: "carboxytherapy" }];

t("menu labels: all-caps ones become Title Case only when the menu mixes them with normal case", () => {
  const CH = require("./lib/oneshot/chrome");
  // NUVO's live menu (tedtest, 12 Oct 2026): "HOME" and "SHOP" next to "Conditions" and "About Us".
  const mixed = CH.menusDoc([{ label: "HOME", href: "/" }, { label: "Conditions", href: "/conditions/" },
    { label: "SHOP", href: "#", children: [{ label: "IV THERAPY", href: "/iv/" }, { label: "Gift Cards", href: "https://x.example/gc" }] },
    { label: "About Us", href: "/about/" }]);
  assert.deepStrictEqual(mixed.menus[0].items.map((i) => i.title), ["Home", "Conditions", "Shop", "IV Therapy", "Gift Cards", "About Us"]);
  assert.deepStrictEqual(mixed.menus[0].items.map((i) => i.menu_order), [1, 2, 3, 4, 5, 6], "order unchanged");
  const allCaps = CH.menusDoc([{ label: "HOME", href: "/" }, { label: "ABOUT US", href: "/about/" }]);
  assert.deepStrictEqual(allCaps.menus[0].items.map((i) => i.title), ["HOME", "ABOUT US"], "an all-caps menu is the client's style");
  const normal = CH.menusDoc([{ label: "Home", href: "/" }, { label: "FAQs and more", href: "/faq/" }]);
  assert.deepStrictEqual(normal.menus[0].items.map((i) => i.title), ["Home", "FAQs and more"]);
  assert.strictEqual(CH.titleCase("BOOK AN APPOINTMENT"), "Book an Appointment");
});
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
  // Guidelines and approved pages (NUVO, 2026-10-09: the one-shot build was given neither).
  const g = fs.mkdtempSync(path.join(os.tmpdir(), "oneshot-g-"));
  const sha = require("crypto").createHash("sha256").update("voice").digest("hex");
  const given = await ONE.writeContentInputs({ work: g,
    guidelines: [{ id: "compliance", title: "Compliance rules", source: "content-compliance-standards.md", text: "No guarantees." }],
    tedGuidelines: { list: [{ id: 7, name: "Brand Voice", sha256: sha, fileType: "docx" }], error: null },
    fetchRaw: async (p) => ({ status: /\/7\/text$/.test(p) ? 200 : 404, body: Buffer.from("Write warmly.") }),
    cacheDir: path.join(g, "_cache"),
    approvedPages: [{ slug: "about", title: "About", whole: true, sections: [{ kind: "h1", text: "Meet NUVO" }, { kind: "p", text: "Founded in Lehi." }] }] });
  t("guidelines (built-in + TED) and approved pages are written as files", () => {
    assert.deepStrictEqual(given.guidelines.map((x) => x.from), ["Growth99", "TED"]);
    assert(fs.readFileSync(path.join(g, "guidelines", given.guidelines[0].file), "utf8").includes("No guarantees."));
    assert(fs.readFileSync(path.join(g, "guidelines", given.guidelines[1].file), "utf8").includes("Write warmly."));
    assert(/Brand Voice/.test(fs.readFileSync(path.join(g, "guidelines", "INDEX.md"), "utf8")));
    assert.deepStrictEqual(given.approved, [{ file: "about.md", slug: "about", whole: true, sections: 2 }]);
    assert(fs.readFileSync(path.join(g, "approved", "about.md"), "utf8").includes("Founded in Lehi."));
  });
  t("the prompt names every guideline file and approved page, and says compliance is a hard gate", () => {
    const s = ONE.prompt({ work: "/w", clientUrl: "u", pages: ONE.pageList(services), node: "/n", given });
    for (const x of given.guidelines) assert(s.includes("/w/guidelines/" + x.file), x.file + " not named");
    assert(s.includes("/w/approved/about.md") && /EXACTLY as written/.test(s) && /hard gate/i.test(s));
    assert(!/\{\{[A-Z_]+\}\}/.test(s));
  });
  const w0 = fs.mkdtempSync(path.join(os.tmpdir(), "oneshot-n-"));
  const none = await ONE.writeContentInputs({ work: w0 });
  t("without guidelines or approved pages the prompt says so and nothing is written", () => {
    assert.deepStrictEqual(none, { guidelines: [], tedNote: null, approved: [] });
    assert(!fs.existsSync(path.join(w0, "guidelines")) && !fs.existsSync(path.join(w0, "approved")));
    const s = ONE.prompt({ work: "/w", clientUrl: "u", pages: ONE.pageList(services), node: "/n" });
    assert(/Content guidelines: none/.test(s) && /Approved pages: none/.test(s) && !/\{\{[A-Z_]+\}\}/.test(s));
  });
  t("a later services run reads back what the build left in the folder", () => {
    const back = ONE.givenOnDisk(g);
    assert.deepStrictEqual(back.approved, given.approved);
    assert.deepStrictEqual(back.guidelines.map((x) => x.file), given.guidelines.map((x) => x.file).sort());
    const add = fs.readFileSync(path.join(__dirname, "lib/oneshot/ADD-PAGES.md"), "utf8");
    assert(add.includes("{{CONTENT_RULES}}"), "ADD-PAGES.md carries the content rules");
  });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
