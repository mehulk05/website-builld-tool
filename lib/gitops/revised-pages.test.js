"use strict";
// node --test lib/gitops/revised-pages.test.js
const test = require("node:test");
const assert = require("node:assert");
const { isGeneratedPush, findRevisedPages } = require("./revised-pages");

test("our generated-pages pushes are recognised", () => {
  assert.ok(isGeneratedPush("GitOps: NUVO Aesthetics Clinic generated pages (home, services) (#91)"));
  assert.ok(isGeneratedPush("GitOps: Bot Aesthetics generated pages (home) + site archive"));
  assert.ok(!isGeneratedPush("Edit NUVO Aesthetics Clinic v2 (clone): Rewrite the first three FAQ questions (#84)"));
  assert.ok(!isGeneratedPush("Fix typo on home page"));
  assert.ok(!isGeneratedPush(""));
});

test("pages revised after the last push are protected; untouched and new pages are not", async () => {
  // The NUVO history: the laser page's last commit is the Content Agent edit.
  const history = {
    "resources/pages/laser-hair-removal/elementor.json": "Edit NUVO Aesthetics Clinic v2 (clone): Rewrite the first three FAQ questions and answers (#84)",
    "resources/pages/home/elementor.json": "GitOps: NUVO Aesthetics Clinic generated pages (home, services) (#73)",
    "resources/pages/new-page/elementor.json": null,
  };
  const { revised, unknown } = await findRevisedPages({
    slugs: ["laser-hair-removal", "home", "new-page"],
    lastSubject: async (rel) => history[rel],
  });
  assert.deepStrictEqual(revised.map((r) => r.slug), ["laser-hair-removal"]);
  assert.match(revised[0].lastCommit, /^Edit NUVO/);
  assert.deepStrictEqual(unknown, []);
});

test("a page whose history cannot be read is protected, not guessed", async () => {
  const { revised, unknown } = await findRevisedPages({
    slugs: ["about"],
    lastSubject: async () => { throw new Error("GitHub 502"); },
  });
  assert.deepStrictEqual(unknown, ["about"]);
  assert.deepStrictEqual(revised.map((r) => r.slug), ["about"]);
});
