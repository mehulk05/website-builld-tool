// node lib/gitops/servicePortfolio.test.js — permalinks.json keys g99-control accepts (2026-12-07)
"use strict";
const assert = require("assert");
const { moveServicesToPortfolio } = require("./servicePortfolio");

const page = (slug) => new Map([[`resources/pages/${slug}/resource.json`, JSON.stringify({ type: "page", slug })]]);
const perma = (files) => JSON.parse(files.get("resources/permalinks.json")).uris;

// New item: the key is "post:<git_id>" (a bare git_id fails g99-control verification and rolls the deploy back).
{
  const files = page("facials");
  moveServicesToPortfolio(files, ["facials"]);
  const gid = JSON.parse(files.get("resources/astra-portfolios/facials/resource.json")).git_id;
  const uris = perma(files);
  assert.deepStrictEqual(Object.keys(uris), [`post:${gid}`]);
  assert.strictEqual(uris[`post:${gid}`], "services/facials");
  for (const k of Object.keys(uris)) assert.match(k, /^(post|term):/);
}

// A bare key an earlier build wrote is moved to "post:", keeping its URI.
{
  const files = page("nad");
  const gid = "astra-portfolio-nad-g99gen";
  moveServicesToPortfolio(files, ["nad"], { existing: () => ({ git_id: gid }), permalinks: { uris: { [gid]: "services/nad-old" } } });
  assert.deepStrictEqual(perma(files), { [`post:${gid}`]: "services/nad-old" });
}

// An existing "post:" key is kept and nothing is rewritten.
{
  const files = page("botox");
  const gid = "astra-portfolio-botox-g99gen";
  moveServicesToPortfolio(files, ["botox"], { existing: () => ({ git_id: gid }), permalinks: { uris: { [`post:${gid}`]: "services/custom" } } });
  assert.ok(!files.has("resources/permalinks.json"));
}

console.log("servicePortfolio.test.js: all passed");
