// lib/cache-buster.js and its use in server.js fetchLiveHtml. PR #336 review (Dec 2026): a regex written into server.js
// read "=d+" for "=\d+", so the cache-buster was never stripped from the address a sync reads.
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { withCacheBuster, withoutCacheBuster } = require("./lib/cache-buster");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack}`); fail++; }
};

console.log("cache buster");

t("added to a plain address, and to one that already has a query", () => {
  assert.strictEqual(withCacheBuster("https://beta.example/about/", 1796066104983), "https://beta.example/about/?g99nocache=1796066104983");
  assert.strictEqual(withCacheBuster("https://beta.example/about/?a=1", 7), "https://beta.example/about/?a=1&g99nocache=7");
  assert.strictEqual(withCacheBuster("https://beta.example/about/?g99nocache=1", 2), "https://beta.example/about/?g99nocache=2", "replaced, not doubled");
});

t("taken off again, other parameters and the path kept", () => {
  assert.strictEqual(withoutCacheBuster("https://beta.example/about/?g99nocache=1796066104983"), "https://beta.example/about/");
  assert.strictEqual(withoutCacheBuster("https://beta.example/portfolio/dermal-fillers/?a=1&g99nocache=7"), "https://beta.example/portfolio/dermal-fillers/?a=1");
  assert.strictEqual(withoutCacheBuster("https://beta.example/about/"), "https://beta.example/about/");
  assert.strictEqual(withoutCacheBuster(""), "", "not a URL: returned as is");
});

t("server.js fetchLiveHtml adds and strips it with the helper, no hand-written regex", () => {
  const src = fs.readFileSync(path.join(__dirname, "server.js"), "latin1");
  const fn = src.slice(src.indexOf("async function fetchLiveHtml(url) {"), src.indexOf("async function sendContentEvent("));
  assert.ok(fn.length > 0, "fetchLiveHtml found");
  assert.match(fn, /fetch\(CB\.withCacheBuster\(url\),/);
  assert.match(fn, /url: CB\.withoutCacheBuster\(r\.url \|\| url\)/);
  assert.doesNotMatch(fn, /g99nocache=/, "no string-built cache-buster left");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
