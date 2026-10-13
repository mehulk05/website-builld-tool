// Self-test for the GitOps JSON virtual-file layer.
//   node test-gitops-json.js            — runs against a synthetic fixture
//   node test-gitops-json.js <repoRoot> — also round-trips a real site checkout
//
// Nothing here talks to the network, GitHub or an AI. The point is the one thing
// that must never go wrong: a text view written back into JSON changes exactly
// what the text changed, and nothing else.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const G = require("./gitops-json");

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log("  ok   " + name); }
  else { fail++; console.log("  FAIL " + name + (extra ? " — " + extra : "")); }
}
function eq(name, got, want) { ok(name, got === want, `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
function throws(name, fn) {
  try { fn(); ok(name, false, "did not throw"); }
  catch (e) { ok(name, true); }
}

// ---- fixture ---------------------------------------------------------------
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gj-"));
  const res = path.join(root, "resources");
  const page = path.join(res, "pages", "home");
  fs.mkdirSync(page, { recursive: true });
  fs.writeFileSync(path.join(res, "site.json"), JSON.stringify({
    schema_version: 1, blogname: "Old Name", blogdescription: "Old tagline",
  }, null, 4));
  fs.writeFileSync(path.join(res, "menus.json"), JSON.stringify({
    schema_version: 1,
    menus: [{ slug: "main", items: [{ source_id: 1, title: "Home" }, { source_id: 2, title: "Services" }] }],
  }, null, 4));
  fs.writeFileSync(path.join(page, "resource.json"), JSON.stringify({
    schema_version: 1, git_id: "page-home-13", type: "page", slug: "home", title: "Home", content: "",
  }, null, 4));
  fs.writeFileSync(path.join(page, "seo.json"), JSON.stringify({
    schema_version: 1, provider: "rank_math",
    fields: { rank_math_title: "Old Title", rank_math_description: "Old description." },
  }, null, 4));
  fs.writeFileSync(path.join(page, "elementor.json"), JSON.stringify({
    schema_version: 1, elementor_version: "3",
    document_settings: { custom_css: ".hero{color:red}" },
    elements: [
      { id: "aaa1111", elType: "container", settings: { padding: "20px" }, elements: [
        { id: "bbb2222", elType: "widget", widgetType: "html", settings: { html: "<h1>Old Headline</h1>" }, elements: [] },
      ] },
      { id: "ccc3333", elType: "container", settings: {}, elements: [
        { id: "ddd4444", elType: "widget", widgetType: "heading", settings: { title: "Our Services", align: "center", header_size: "h2" }, elements: [] },
        { id: "eee5555", elType: "widget", widgetType: "icon-list", settings: {
          icon_list: [{ text: "First item", _id: "x1" }, { text: "Second item", _id: "x2" }],
        }, elements: [] },
      ] },
    ],
  }, null, 4));
  return root;
}

const root = fixture();
const DOC = "resources/pages/home/elementor.json" + G.SEP + "doc";
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));

console.log("\ndiscovery");
ok("isGitopsRoot true for a resources tree", G.isGitopsRoot(root));
ok("isGitopsRoot false for anything else", !G.isGitopsRoot(path.join(root, "resources")));

console.log("\nexpandResources");
{
  const { manifest, source } = G.expandResources(root, { prompt: "change the headline" });
  const paths = manifest.map((m) => m.path);
  ok("offers the page doc", paths.includes(DOC));
  ok("offers the page css", paths.includes("resources/pages/home/elementor.json" + G.SEP + "css"));
  ok("offers seo", paths.includes("resources/pages/home/seo.json" + G.SEP + "seo"));
  ok("offers menus", paths.includes("resources/menus.json" + G.SEP + "doc"));
  ok("skips empty values", !paths.includes("resources/pages/home/resource.json" + G.SEP + "content"));
  ok("every offered path is readable", source.every((f) => f.content && f.content.length));
  ok("all paths sit under resources/", paths.every((p) => p.startsWith("resources/")));
}

console.log("\ndoc view");
{
  const view = G.readVirtual(root, DOC);
  eq("one marker per editable string", (view.match(/<!--G99 /g) || []).length, 4);   // html + heading + 2 list rows
  ok("html widget value is present", view.includes("<h1>Old Headline</h1>"));
  ok("heading title is present", view.includes("Our Services"));
  ok("repeater rows are addressed by index", view.includes("icon_list.0.text") && view.includes("icon_list.1.text"));
  ok("layout settings are not exposed", !view.includes("header_size") && !view.includes("padding"));
}

console.log("\nflip-box text");
{
  // TED 87302: the Wellness card is a flip-box, and its visible hover list
  // lives in description_text_b rather than the generic description_text.
  const doc = { elements: [{ id: "wellness", elType: "widget", widgetType: "flip-box", settings: {
    title_text_a: "Wellness", description_text_a: "Personalized care",
    title_text_b: "Wellness", description_text_b: '<div>Vitamin Injections</div>',
  }, elements: [] }] };
  const view = G.renderDoc("home/elementor.json", G.collectDoc(doc));
  ok("flip-box hover wording is editable", view.includes("<!--G99 wellness description_text_b--><div>Vitamin Injections</div><!--/G99 wellness-->"));
  const report = G.applyDoc(doc, view.replace("Vitamin Injections", "Vitamin Therapy"));
  eq("flip-box hover edit changes one field", report.updated, 1);
  eq("flip-box hover text is changed", doc.elements[0].settings.description_text_b, '<div>Vitamin Therapy</div>');
  eq("flip-box front text stays unchanged", doc.elements[0].settings.description_text_a, "Personalized care");
}

console.log("\ndynamic date text");
{
  const doc = readJson("resources/pages/home/elementor.json");
  const tag = '[elementor-tag id="date1" name="current-date-time" settings="' +
    encodeURIComponent(JSON.stringify({ date_format: "custom", custom_format: "Y", before: "@ ", after: ' Beautycoraleigh. <a href="/privacy/">Privacy Policy</a>' })) + '"]';
  doc.elements[1].elements.push({ id: "date000", elType: "widget", widgetType: "heading",
    settings: { title: "", __dynamic__: { title: tag } }, elements: [] });
  const view = G.renderDoc("footer/elementor.json", G.collectDoc(doc));
  ok("dynamic copyright is offered for editing", view.includes(`@ ${new Date().getFullYear()} Beautycoraleigh. <a href="/privacy/">Privacy Policy</a>`));
  const changed = view.replace(`@ ${new Date().getFullYear()} Beautycoraleigh.`, `© ${new Date().getFullYear()} Beautycoraleigh.`);
  const report = G.applyDoc(doc, changed);
  eq("dynamic copyright updates one widget", report.updated, 1);
  const match = doc.elements[1].elements[2].settings.__dynamic__.title.match(/settings="([^"]+)"/);
  const settings = match && JSON.parse(decodeURIComponent(match[1]));
  eq("dynamic date before text changed", settings && settings.before, "© ");
  eq("dynamic date link preserved", settings && settings.after, ' Beautycoraleigh. <a href="/privacy/">Privacy Policy</a>');
  eq("dynamic year format preserved", settings && settings.custom_format, "Y");
  const invalid = G.renderDoc("footer/elementor.json", G.collectDoc(doc)).replace(String(new Date().getFullYear()), "1999");
  eq("changing the dynamic year is refused", G.applyDoc(doc, invalid).updated, 0);
}

console.log("\nwriteback: the ordinary case");
{
  let view = G.readVirtual(root, DOC);
  view = view.replace("<h1>Old Headline</h1>", "<h1>New Headline</h1>");
  const rep = G.writeVirtual(root, DOC, view);
  eq("one value updated", rep.updated, 1);
  eq("nothing added", rep.added, 0);
  eq("no unknown markers", rep.unknown.length, 0);
  const j = readJson("resources/pages/home/elementor.json");
  eq("the html changed", j.elements[0].elements[0].settings.html, "<h1>New Headline</h1>");
  eq("a sibling did not", j.elements[1].elements[0].settings.title, "Our Services");
  eq("layout settings survived", j.elements[0].settings.padding, "20px");
  eq("css survived", j.document_settings.custom_css, ".hero{color:red}");
  eq("schema_version survived", j.schema_version, 1);
}

console.log("\nwriteback: a repeater row");
{
  let view = G.readVirtual(root, DOC);
  view = view.replace("Second item", "Second thing");
  G.writeVirtual(root, DOC, view);
  const j = readJson("resources/pages/home/elementor.json");
  eq("row 1 changed", j.elements[1].elements[1].settings.icon_list[1].text, "Second thing");
  eq("row 0 did not", j.elements[1].elements[0] && j.elements[1].elements[1].settings.icon_list[0].text, "First item");
  eq("the row's own _id survived", j.elements[1].elements[1].settings.icon_list[1]._id, "x2");
}

console.log("\nwriteback: the exporter's \\u escaping is kept");
{
  // edit-1790228189956: one heading changed on btyco, and the PR also rewrote
  // every paragraph holding ® ™ or an emoji, because the exporter writes them
  // as \u escapes and JSON.stringify writes them raw. The same text, but a diff
  // (and a revert) far bigger than the change.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gj-esc-"));
  const pg = path.join(dir, "resources", "pages", "home");
  fs.mkdirSync(pg, { recursive: true });
  const doc = {
    elements: [{ id: "c1", elType: "container", settings: {}, elements: [
      { id: "h1", elType: "widget", widgetType: "heading", settings: { title: "OUR PHILOSOPHY" }, elements: [] },
      { id: "t1", elType: "widget", widgetType: "text-editor", settings: { editor: "<p>Botox® and SkinVive™   so good 💛</p>" }, elements: [] },
    ] }],
  };
  // What PHP's json_encode(JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) writes.
  const php = G.toPhpAscii(JSON.stringify(doc, null, 4));
  ok("fixture really is \\u-escaped", php.includes("Botox\\u00ae") && php.includes("\\ud83d\\udc9b") && !/[^\x00-\x7f]/.test(php));
  fs.writeFileSync(path.join(pg, "elementor.json"), php);
  const rel = "resources/pages/home/elementor.json" + G.SEP + "doc";
  G.writeVirtual(dir, rel, G.readVirtual(dir, rel).replace("OUR PHILOSOPHY", "ABOUT US"));
  const after = fs.readFileSync(path.join(pg, "elementor.json"), "utf8");
  const changed = after.split("\n").filter((l, i) => l !== php.split("\n")[i]);
  eq("only the heading line differs", changed.length, 1);
  ok("and it is the heading", /"title": "ABOUT US"/.test(changed[0] || ""), changed[0]);
  ok("the untouched paragraph kept its escapes", after.includes("Botox\\u00ae and SkinVive\\u2122 \\u00a0 so good \\ud83d\\udc9b"));
  eq("and still means the same text", JSON.parse(after).elements[0].elements[1].settings.editor, doc.elements[0].elements[1].settings.editor);

  // A file that already stores raw characters is left raw — its own convention wins.
  fs.writeFileSync(path.join(pg, "elementor.json"), JSON.stringify(doc, null, 4));
  G.writeVirtual(dir, rel, G.readVirtual(dir, rel).replace("OUR PHILOSOPHY", "ABOUT US"));
  const rawAfter = fs.readFileSync(path.join(pg, "elementor.json"), "utf8");
  ok("a raw-UTF-8 file stays raw", rawAfter.includes("Botox®") && !rawAfter.includes("\\u00ae"));

  // A newly typed ® goes in the way the exporter would write it.
  fs.writeFileSync(path.join(pg, "elementor.json"), php);
  G.writeVirtual(dir, rel, G.readVirtual(dir, rel).replace("OUR PHILOSOPHY", "OUR PHILOSOPHY®"));
  ok("new non-ASCII in an escaped file is escaped too", fs.readFileSync(path.join(pg, "elementor.json"), "utf8").includes('"OUR PHILOSOPHY\\u00ae"'));
}

console.log("\nwriteback: a partial view (model returns only what it changed)");
{
  const before = readJson("resources/pages/home/elementor.json");
  const rep = G.writeVirtual(root, DOC, "<!--G99 ddd4444 title-->Our Treatments<!--/G99 ddd4444-->");
  eq("only that one applied", rep.updated, 1);
  const after = readJson("resources/pages/home/elementor.json");
  eq("the named value changed", after.elements[1].elements[0].settings.title, "Our Treatments");
  eq("everything absent from the view was left alone",
    JSON.stringify(after.elements[0]), JSON.stringify(before.elements[0]));
}

console.log("\nwriteback: adding a section");
{
  const view = G.readVirtual(root, DOC);
  const withNew = view.replace(
    "<!--/G99 bbb2222-->",
    "<!--/G99 bbb2222-->\n\n<!--G99 new html--><section class=\"promo\">Spring offer</section><!--/G99 new-->");
  const rep = G.writeVirtual(root, DOC, withNew);
  eq("one section added", rep.added, 1);
  const j = readJson("resources/pages/home/elementor.json");
  eq("top-level blocks went from 2 to 3", j.elements.length, 3);
  eq("it landed after the block it followed", j.elements[1].elements[0].settings.html, "<section class=\"promo\">Spring offer</section>");
  ok("it is a real container holding an html widget",
    j.elements[1].elType === "container" && j.elements[1].elements[0].widgetType === "html" && !!j.elements[1].elements[0].id);
}

console.log("\nrefusals and guards");
{
  const view = G.readVirtual(root, DOC);
  throws("an unchanged view is refused rather than committed as an empty diff",
    () => G.writeVirtual(root, DOC, view));
  const rep = G.writeVirtual(root, DOC, view.replace("Our Treatments", "Our Care")
    + "\n\n<!--G99 nosuchid title-->invented<!--/G99 nosuchid-->");
  eq("the real edit still applied", rep.updated, 1);
  eq("the invented marker was reported, not written", rep.unknown.length, 1);
  throws("invalid JSON into a real .json file is refused",
    () => G.writeVirtual(root, "resources/site.json", "{ not json"));
  throws("an unknown resource is refused",
    () => G.writeVirtual(root, "resources/pages/home/nope.json" + G.SEP + "doc", "x"));
}

console.log("\nother views");
{
  const cssRel = "resources/pages/home/elementor.json" + G.SEP + "css";
  G.writeVirtual(root, cssRel, ".hero{color:blue}");
  eq("css writes through", readJson("resources/pages/home/elementor.json").document_settings.custom_css, ".hero{color:blue}");
  ok("css write left the elements alone", readJson("resources/pages/home/elementor.json").elements.length === 3);

  const seoRel = "resources/pages/home/seo.json" + G.SEP + "seo";
  let seo = G.readVirtual(root, seoRel);
  seo = seo.replace("Old Title", "New Title");
  G.writeVirtual(root, seoRel, seo);
  const sj = readJson("resources/pages/home/seo.json");
  eq("seo title changed", sj.fields.rank_math_title, "New Title");
  eq("seo description untouched", sj.fields.rank_math_description, "Old description.");
  eq("seo provider untouched", sj.provider, "rank_math");

  const menuRel = "resources/menus.json" + G.SEP + "doc";
  let menu = G.readVirtual(root, menuRel);
  menu = menu.replace(">Services<", ">Treatments<");
  G.writeVirtual(root, menuRel, menu);
  const mj = readJson("resources/menus.json");
  eq("menu label changed", mj.menus[0].items[1].title, "Treatments");
  eq("other label untouched", mj.menus[0].items[0].title, "Home");

  G.writeVirtual(root, "resources/site.json" + G.SEP + "blogname", "New Name");
  const st = readJson("resources/site.json");
  eq("blogname changed", st.blogname, "New Name");
  eq("blogdescription untouched", st.blogdescription, "Old tagline");

  G.writeVirtual(root, "resources/pages/home/resource.json" + G.SEP + "title", "Welcome");
  const rj = readJson("resources/pages/home/resource.json");
  eq("page title changed", rj.title, "Welcome");
  eq("git_id survived", rj.git_id, "page-home-13");
  eq("slug survived", rj.slug, "home");
}

console.log("\nmenu move evidence");
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gj-menu-"));
  fs.mkdirSync(path.join(dir, "resources"));
  fs.writeFileSync(path.join(dir, "resources", "menus.json"), JSON.stringify({ menus: [
    { slug: "other", items: [{ source_id: 1, title: "Home", menu_order: 1 }, { source_id: 2, title: "Contact", menu_order: 2 }] },
    { slug: "main", items: [{ source_id: 3, title: "Treatments", menu_order: 1 }, { source_id: 4, title: "About Us", menu_order: 2 }] },
  ] }));
  const rel = "resources/menus.json" + G.SEP + "doc";
  const lines = G.readVirtual(dir, rel).split("\n");
  const first = lines.findIndex((line) => line.includes("<!--G99 main-3 title-->"));
  const second = lines.findIndex((line) => line.includes("<!--G99 main-4 title-->"));
  [lines[first], lines[second]] = [lines[second], lines[first]];
  const report = G.writeVirtual(dir, rel, lines.join("\n"));
  eq("menu order evidence names only the changed menu", Object.keys(report.menuOrder).join(","), "main");
  eq("changed menu starts with About Us", report.menuOrder.main[0], "About Us");
}

console.log("\nformatting");
{
  const raw = fs.readFileSync(path.join(root, "resources/pages/home/seo.json"), "utf8");
  ok("4-space indented", raw.includes('\n    "provider"'));
  // The fixture was written the way the fleet exporter writes: no trailing
  // newline. A write must keep that, or every edit also touches the last line.
  ok("the file's trailing-newline convention is preserved", raw.endsWith("}") && !raw.endsWith("}\n"));
  {
    fs.mkdirSync(path.join(root, "resources", "nl"), { recursive: true });
    const withNl = path.join(root, "resources", "nl", "site.json");
    fs.writeFileSync(withNl, '{\n    "schema_version": 1,\n    "blogname": "x"\n}\n');
    G.writeVirtual(root, "resources/nl/site.json" + G.SEP + "blogname", "y");
    ok("a file that had a trailing newline keeps it", fs.readFileSync(withNl, "utf8").endsWith("}\n"));
  }
}

// ---- optional: a real checkout ----------------------------------------------
const realRoot = process.argv[2];
if (realRoot && G.isGitopsRoot(realRoot)) {
  console.log("\nreal checkout: " + realRoot);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "gj-real-"));
  fs.cpSync(path.join(realRoot, "resources"), path.join(work, "resources"), { recursive: true });
  const { manifest, source } = G.expandResources(work, { prompt: "" });
  ok("something was found", manifest.length > 0);
  console.log(`       ${manifest.length} view(s), ${source.length} read`);
  let checked = 0, clean = 0;
  for (const f of source) {
    if (!f.rel.endsWith(G.SEP + "doc") || !f.rel.includes("elementor.json")) continue;
    checked++;
    const real = f.rel.split(G.SEP)[0];
    const before = fs.readFileSync(path.join(work, real), "utf8");
    // Re-rendering a view and writing it back unchanged must be refused, which
    // proves the round trip is lossless: every marker came back identical.
    try { G.writeVirtual(work, f.rel, f.content); }
    catch (e) { if (/nothing changed/.test(e.message)) clean++; }
    const after = fs.readFileSync(path.join(work, real), "utf8");
    if (before !== after) { fail++; console.log("  FAIL round trip modified " + real); }
  }
  eq("every real page round-trips losslessly", clean, checked);
  fs.rmSync(work, { recursive: true, force: true });
}

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
