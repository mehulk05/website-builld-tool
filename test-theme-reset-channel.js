// Hello's reset.css off on mockup pages (lib/gitops/themeResetChannel.js): the target repo's g99-control gets
// the hook once, version-bumped, and a second push changes nothing (Embodied pink menu buttons, 2026-10-19).
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { ensureMockupThemeReset, MARKER } = require("./lib/gitops/themeResetChannel");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};
const repo = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "g99-reset-"));
  const p = path.join(dir, "web/app/mu-plugins/g99-control");
  fs.mkdirSync(p, { recursive: true });
  fs.writeFileSync(path.join(p, "g99-control.php"), `<?php\n/**\n * Version: 1.10.2\n */\ndefine('G99_CONTROL_VERSION', '1.10.2');\ndefine('G99_GITOPS_VERSION', '1.8.3');\nBootstrap::init();\n`);
  return { dir, file: path.join(p, "g99-control.php") };
};

t("adds the hook before Bootstrap::init and bumps only the plugin version", () => {
  const r = repo();
  const out = ensureMockupThemeReset(r.dir);
  assert.strictEqual(out.patched, true);
  const php = fs.readFileSync(r.file, "utf8");
  assert.ok(php.includes(MARKER));
  assert.ok(php.indexOf("wp_dequeue_style('hello-elementor')") < php.indexOf("Bootstrap::init();"));
  assert.match(php, /Version: 1\.10\.3/);
  assert.match(php, /G99_CONTROL_VERSION', '1\.10\.3'/);
  assert.match(php, /G99_GITOPS_VERSION', '1\.8\.3'/, "the gitops module keeps its own version");
  assert.match(php, /'data-g99-css'/, "only pages built from a mockup");
});

t("a second push is a no-op; a repo without the plugin is left alone", () => {
  const r = repo();
  ensureMockupThemeReset(r.dir);
  const once = fs.readFileSync(r.file, "utf8");
  assert.strictEqual(ensureMockupThemeReset(r.dir).patched, false);
  assert.strictEqual(fs.readFileSync(r.file, "utf8"), once);
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "g99-noplugin-"));
  assert.strictEqual(ensureMockupThemeReset(empty).patched, false);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
