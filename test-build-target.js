// Where a beta-site build goes (lib/build-target.js): never the prod team repo by default.
const assert = require("assert");
const { decideBuildTarget, missingText } = require("./lib/build-target");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};

t("nothing from the request and nothing in TED: both missing, no repo invented", () => {
  const d = decideBuildTarget({ given: {}, ted: null });
  assert.deepStrictEqual(d, { repo: "", betaUrl: "", missing: ["repo", "betaUrl"] });
});
t("TED knows the client but has neither value yet: still both missing", () => {
  assert.deepStrictEqual(decideBuildTarget({ ted: { githubRepo: "", betaSiteUrl: "" } }).missing, ["repo", "betaUrl"]);
});
t("only the beta URL is set: the repo is what is missing", () => {
  assert.deepStrictEqual(decideBuildTarget({ ted: { betaSiteUrl: "https://acme.gogroth.com/" } }).missing, ["repo"]);
});
t("only the repo is set: the beta URL is what is missing", () => {
  assert.deepStrictEqual(decideBuildTarget({ given: { repo: "G99agency/acme" } }).missing, ["betaUrl"]);
});
t("both from the request: builds there", () => {
  const d = decideBuildTarget({ given: { repo: "G99agency/acme", betaUrl: "https://acme.gogroth.com/" } });
  assert.deepStrictEqual(d, { repo: "G99agency/acme", betaUrl: "https://acme.gogroth.com/", missing: [] });
});
t("both from TED when the request had none (added after the form was sent)", () => {
  const d = decideBuildTarget({ ted: { githubRepo: "G99agency/acme", betaSiteUrl: "https://acme.gogroth.com/" }, tedRepoUsable: true });
  assert.deepStrictEqual(d.missing, []);
  assert.strictEqual(d.repo, "G99agency/acme");
});
t("TED's repo wins over the request's when it resolves", () => {
  const d = decideBuildTarget({ given: { repo: "G99agency/old", betaUrl: "https://a.gogroth.com/" }, ted: { githubRepo: "G99agency/new" }, tedRepoUsable: true });
  assert.strictEqual(d.repo, "G99agency/new");
});
t("a new, empty TED repo (does not resolve yet) is used rather than nothing", () => {
  const d = decideBuildTarget({ ted: { githubRepo: "G99agency/brand-new", betaSiteUrl: "https://new.gogroth.com/" }, tedRepoUsable: false });
  assert.deepStrictEqual(d, { repo: "G99agency/brand-new", betaUrl: "https://new.gogroth.com/", missing: [] });
});
t("an unresolvable TED repo does not beat the request's own repo", () => {
  const d = decideBuildTarget({ given: { repo: "G99agency/given" }, ted: { githubRepo: "G99agency/empty", betaSiteUrl: "https://x.gogroth.com/" }, tedRepoUsable: false });
  assert.strictEqual(d.repo, "G99agency/given");
});
t("the prod team repo is used when the request names it (explicit), never otherwise", () => {
  const d = decideBuildTarget({ given: { repo: "G99agency/prodteam.gogroth.com", betaUrl: "https://prodteam.gogroth.com/" } });
  assert.deepStrictEqual(d.missing, []);
  assert.strictEqual(d.repo, "G99agency/prodteam.gogroth.com");
  assert.notStrictEqual(decideBuildTarget({}).repo, "G99agency/prodteam.gogroth.com");
});
t("blank strings count as missing", () => {
  assert.deepStrictEqual(decideBuildTarget({ given: { repo: "  ", betaUrl: " " }, ted: { githubRepo: " ", betaSiteUrl: "" } }).missing, ["repo", "betaUrl"]);
});
t("missing words read naturally", () => {
  assert.strictEqual(missingText(["repo", "betaUrl"]), "GitHub repo and beta site URL");
  assert.strictEqual(missingText(["betaUrl"]), "beta site URL");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
