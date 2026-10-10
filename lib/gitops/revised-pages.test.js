"use strict";
// node --test lib/gitops/revised-pages.test.js
const test = require("node:test");
const assert = require("node:assert");
const { isGeneratedPush, findRevisedPages, approvedToKeep, pageKey } = require("./revised-pages");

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

test("wholly approved pages are kept; partly approved and unlisted pages are pushed", () => {
  // NUVO, Oct 9 2026: the four core pages approved in TED, then a rebuild pushed over them.
  const locked = [{ slug: "home", whole: true }, { slug: "about", whole: true }, { slug: "contact", whole: false }];
  const kept = approvedToKeep({ slugs: ["home", "services", "about", "contact", "botox"], locked });
  assert.deepStrictEqual(kept.map((k) => k.slug), ["home", "about"]);
  assert.strictEqual(kept[0].lastCommit, "approved in TED");
});

test("overwriteApproved pushes approved pages too; no registry rows keeps nothing", () => {
  const locked = [{ slug: "about", whole: true }];
  assert.deepStrictEqual(approvedToKeep({ slugs: ["about"], locked, overwrite: true }), []);
  assert.deepStrictEqual(approvedToKeep({ slugs: ["about"], locked: [] }), []);
  assert.deepStrictEqual(approvedToKeep({ slugs: ["about"], locked: null }), []);
});

test("home, index, / and full URLs name the same page", () => {
  assert.strictEqual(pageKey("index"), "home");
  assert.strictEqual(pageKey("/"), "home");
  assert.strictEqual(pageKey("https://tedtest.gogroth.com/about/"), "about");
  assert.deepStrictEqual(approvedToKeep({ slugs: ["index"], locked: [{ slug: "home", whole: true }] }).map((k) => k.slug), ["index"]);
});
