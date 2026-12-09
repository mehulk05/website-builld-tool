// The Site Kit for designs with no :root palette (lib/gitops/siteStandard.js): a Claude Design export styles every
// element inline and names its colours and fonts in its README; a hand-coded design keeps its :root in a linked
// stylesheet. Twin Cities Periodontics, Dec 2026: the beta kept Elementor's default colours and Roboto.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const SS = require("./lib/gitops/siteStandard");

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); console.log(`  ok   ${name}`); pass++; } catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; } };
const w = (id, widgetType, settings) => ({ id, elType: "widget", widgetType, settings, elements: [] });

const README = `# Aesthetics Montecito — Website Design Package
## Design notes
- Fonts: Noto Serif Display (headings), Jost (body) — Google Fonts
- Colors: #181818 ink, #fdf0f0 blush background, #f3b6b5 pink, #8c754d gold, #ffffff
- Contact page map is a live Google Maps embed.`;

t("README: colours with their names and the heading/body fonts", () => {
  const n = SS.designNotes(README);
  assert.deepStrictEqual(n.colours, [{ hex: "#181818", name: "ink" }, { hex: "#FDF0F0", name: "blush background" }, { hex: "#F3B6B5", name: "pink" }, { hex: "#8C754D", name: "gold" }, { hex: "#FFFFFF", name: "" }]);
  assert.strictEqual(n.headFont, "Noto Serif Display");
  assert.strictEqual(n.bodyFont, "Jost");
});

t("README one folder down is found; a README with no colours or fonts is none", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-"));
  fs.mkdirSync(path.join(dir, "Aesthetics Montecito Website"));
  fs.writeFileSync(path.join(dir, "Aesthetics Montecito Website", "README.md"), README);
  assert.strictEqual(SS.readDesignNotes(dir).headFont, "Noto Serif Display");
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), "notes-"));
  fs.writeFileSync(path.join(bare, "README.md"), "# Site\nServe the folder over HTTP.");
  assert.strictEqual(SS.readDesignNotes(bare), null);
});

t("an inline-styled design: kit colours named from the README, fonts from it, widgets linked", () => {
  const doc = { elements: [{ id: "c", elType: "container", settings: { background_background: "classic", background_color: "#FDF0F0" }, elements: [
    w("h", "heading", { title: "Hi", title_color: "#181818", typography_typography: "custom", typography_font_family: "Noto Serif Display", typography_font_size: { unit: "px", size: 64 } }),
    w("p", "text-editor", { editor: "<p>x</p>", text_color: "#181818", typography_typography: "custom", typography_font_family: "Jost", typography_font_size: { unit: "px", size: 16 } }),
    w("b", "button", { text: "Book", background_color: "#F3B6B5", button_text_color: "#181818" }),
  ] }] };
  const kit = SS.buildKit({ htmls: ["<html><body><div style=\"color:#181818\">x</div></body></html>"], docs: [doc], notes: SS.designNotes(README) });
  const byHex = Object.fromEntries(kit.settings.custom_colors.map((c) => [c.color, c.title]));
  assert.strictEqual(byHex["#FDF0F0"], "Blush Background");
  assert.strictEqual(byHex["#8C754D"], "Gold");
  const fonts = Object.fromEntries(kit.settings.system_typography.map((x) => [x._id, x.typography_font_family]));
  assert.strictEqual(fonts.primary, "Noto Serif Display");
  assert.strictEqual(fonts.text, "Jost");
  SS.linkGlobals(doc, kit);
  const g = (id) => { let s; (function v(e) { if (e.id === id) s = e.settings; (e.elements || []).forEach(v); })({ elements: doc.elements }); return s.__globals__ || {}; };
  assert.ok(/globals\/colors/.test(g("c").background_color), "section background linked");
  assert.ok(/globals\/colors/.test(g("h").title_color) && /globals\/typography/.test(g("h").typography_typography), "heading colour and font linked");
});

t("no README, no CSS fonts: the fonts the pages use most on headings and text", () => {
  const doc = { elements: [w("h1", "heading", { typography_typography: "custom", typography_font_family: "Josefin Sans" }), w("h2", "heading", { typography_typography: "custom", typography_font_family: "Josefin Sans" }),
    w("p1", "text-editor", { typography_typography: "custom", typography_font_family: "Mulish" })] };
  const kit = SS.buildKit({ htmls: ["<body></body>"], docs: [doc] });
  const fonts = Object.fromEntries(kit.settings.system_typography.map((x) => [x._id, x.typography_font_family]));
  assert.strictEqual(fonts.primary, "Josefin Sans");
  assert.strictEqual(fonts.text, "Mulish");
});

t("a linked stylesheet's :root palette and fonts reach the kit (Twin Cities About: colours in assets/about.css)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "css-"));
  fs.mkdirSync(path.join(dir, "assets"));
  fs.writeFileSync(path.join(dir, "assets", "about.css"), ":root{--red:#E8413F;--blue:#5F92BF;--ink:#23272b}body{font-family:'Mulish',sans-serif;color:var(--ink)}h1,h2{font-family:'Josefin Sans',sans-serif}");
  const html = SS.withLinkedCss('<html><head><link rel="stylesheet" href="assets/about.css"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Mulish"></head><body></body></html>', dir);
  const kit = SS.buildKit({ htmls: [html], docs: [] });
  const titles = kit.settings.custom_colors.map((c) => `${c.title} ${c.color}`);
  assert.ok(titles.includes("Red #E8413F") && titles.includes("Blue #5F92BF"), titles.join(", "));
  assert.strictEqual(kit.settings.system_colors.find((c) => c._id === "text").color, "#23272B");
  const fonts = Object.fromEntries(kit.settings.system_typography.map((x) => [x._id, x.typography_font_family]));
  assert.deepStrictEqual([fonts.primary, fonts.text], ["Josefin Sans", "Mulish"]);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
