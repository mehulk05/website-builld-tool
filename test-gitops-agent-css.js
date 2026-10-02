// Agent-converted pages must carry their CSS where a site WITHOUT Elementor Pro prints it.
// tedtest.gogroth.com (pro=false) shipped every native-widget page with its whole stylesheet only
// in document_settings.custom_css, so the header and menu rendered as a bullet list.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { compileGitops, withInlineCss } = require("./lib/gitops/compile");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const CSS = ".elementor-element-w000003 .nn-nav{display:flex;justify-content:flex-end}";
const agentDoc = () => ({ schema_version: 1, elementor_version: "3", document_settings: { custom_css: CSS },
  elements: [{ id: "c000001", elType: "container", settings: {}, elements: [], isInner: false }] });

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentcss-"));
fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html><html><head><title>Home</title><style>body{color:#111}</style></head><body><main><h1>Home</h1></main></body></html>");
const docOf = (files) => JSON.parse(files.get("resources/pages/home/elementor.json"));

t("inline mode puts the agent's CSS in a hidden wrapper ahead of the page", () => {
  const { files } = compileGitops(dir, {}, () => null, { cssInline: true, agentDocs: { home: agentDoc() }, pages: [{ file: "index.html", slug: "home", title: "Home" }] });
  const doc = docOf(files);
  const html = doc.elements[0].elements[0].settings.html;
  assert.ok(html.includes("data-g99-css") && html.includes(".nn-nav{display:flex"), html.slice(0, 120));
  assert.strictEqual(doc.elements[1].id, "c000001", "the agent's own elements follow, unchanged");
  assert.strictEqual(doc.document_settings.custom_css, CSS, "Pro still gets its page CSS");
});

t("managed-CSS mode leaves the agent's document alone", () => {
  const { files } = compileGitops(dir, {}, () => null, { cssInline: false, agentDocs: { home: agentDoc() }, pages: [{ file: "index.html", slug: "home", title: "Home" }] });
  assert.strictEqual(docOf(files).elements.length, 1);
});

t("a document that already carries the wrapper is not given a second one", () => {
  const once = withInlineCss(agentDoc(), "home");
  assert.strictEqual(withInlineCss(once, "home").elements.length, once.elements.length);
});

t("a document with no CSS is left as it is", () => {
  const d = agentDoc(); d.document_settings.custom_css = "";
  assert.strictEqual(withInlineCss(d, "home"), d);
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
