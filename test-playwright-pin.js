// The Playwright npm package and the Docker base image must be the same
// version: the image carries only its own browser build, so a newer package
// cannot find a browser ("Executable doesn't exist") and every browser check
// on live fails. Run: node test-playwright-pin.js
const fs = require("fs");
const assert = require("assert");

const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
const docker = fs.readFileSync("Dockerfile", "utf8");

const want = pkg.dependencies.playwright;
let pass = 0;
const t = (name, fn) => { fn(); pass++; console.log("ok -", name); };

t("package.json pins playwright exactly (no ^ or ~)", () =>
  assert.match(want, /^\d+\.\d+\.\d+$/, `playwright is "${want}"`));
t("package-lock root matches package.json", () =>
  assert.strictEqual(lock.packages[""].dependencies.playwright, want));
t("package-lock installs that version", () => {
  assert.strictEqual(lock.packages["node_modules/playwright"].version, want);
  assert.strictEqual(lock.packages["node_modules/playwright-core"].version, want);
});
t("Dockerfile base image is the same version", () => {
  const m = docker.match(/^FROM mcr\.microsoft\.com\/playwright:v(\d+\.\d+\.\d+)/m);
  assert.ok(m, "no playwright FROM line");
  assert.strictEqual(m[1], want);
});
t("Dockerfile installs with npm ci only (no npm install fallback)", () =>
  assert.ok(!/^RUN[^\n]*npm ci[^\n]*\|\|\s*npm install/m.test(docker)));

console.log(`\n${pass} passed`);
