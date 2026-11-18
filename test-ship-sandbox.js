// A ship to a sandbox site (lib/gitops/sandbox.js): the client's design and facts, pushed to a site that is free to
// overwrite, so a fix is proven before a client beta sees it (Magnolia About, 17 Nov 2026). It must never reach
// another site by request, and must never tell TED or the client's records that the client was shipped.
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const SB = require("./lib/gitops/sandbox");

let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; console.log("  ok   " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.stack.split("\n").slice(0, 3).join("\n       ")); } }

console.log("A. which targets are allowed");
t("no target: a normal ship", () => {
  assert.strictEqual(SB.resolveTarget(undefined), null);
  assert.strictEqual(SB.resolveTarget(""), null);
});
t("the default sandbox is tedtest", () => {
  assert.deepStrictEqual(SB.resolveTarget("sandbox", {}), { name: "sandbox", repo: "G99agency/tedtest.gogroth.com", liveUrl: "https://tedtest.gogroth.com" });
});
t("any other name is refused, a client's repo included", () => {
  assert.throws(() => SB.resolveTarget("G99agency/magnoliafammed.com", {}), /unknown ship target/);
  assert.throws(() => SB.resolveTarget("prod", {}), /only these sandboxes are allowed: sandbox/);
});
t("SANDBOX_TARGETS adds sandboxes; a malformed entry is ignored, malformed JSON falls back to the default", () => {
  const env = { SANDBOX_TARGETS: JSON.stringify({ two: { repo: "G99agency/sandbox2", liveUrl: "https://sandbox2.gogroth.com/" }, bad: { repo: "x", liveUrl: "http://a" } }) };
  assert.deepStrictEqual(SB.resolveTarget("two", env), { name: "two", repo: "G99agency/sandbox2", liveUrl: "https://sandbox2.gogroth.com" });
  assert.throws(() => SB.resolveTarget("bad", env));
  assert.throws(() => SB.resolveTarget("sandbox", env), "the list replaces the default");
  assert.ok(SB.resolveTarget("sandbox", { SANDBOX_TARGETS: "{not json" }));
});

console.log("B. the job seen by the ship");
t("asTarget swaps the repo and the site only, and leaves the source job as it is", () => {
  const src = { draftId: "restyle-1", repo: "G99agency/magnoliafammed.com", liveUrl: "https://magnoliafammed.gogroth.com", payload: { clientKey: "magnolia", tedClientId: 7, ted: { requestId: 3 } } };
  const copy = JSON.parse(JSON.stringify(src));
  const out = SB.asTarget(src, SB.resolveTarget("sandbox", {}));
  assert.strictEqual(out.repo, "G99agency/tedtest.gogroth.com");
  assert.strictEqual(out.liveUrl, "https://tedtest.gogroth.com");
  assert.strictEqual(out.payload, src.payload, "client facts (TED client, form, design) unchanged");
  assert.deepStrictEqual(src, copy, "source job not mutated");
  assert.strictEqual(SB.asTarget(src, null), src);
});

console.log("C. the ship (server.js)");
const S = fs.readFileSync(path.join(__dirname, "server.js"), "latin1");
t("the endpoint refuses an unknown target with 400 before queueing anything", () => {
  assert.ok(/try \{ target = require\("\.\/lib\/gitops\/sandbox"\)\.resolveTarget\(body\.target\); \}\s*catch \(e\) \{ return json\(res, 400, \{ error: e\.message \}\); \}/.test(S));
});
t("a sandbox ship has no TED callback, does not mark the source job, and pushes to the sandbox", () => {
  assert.ok(/const ted = target \? undefined : \(src\.payload && src\.payload\.ted\) \|\| undefined;/.test(S));
  assert.ok(/if \(!target\) src\.shipJobId = job\.draftId;/.test(S));
  assert.ok(/repo: target \? target\.repo : src\.repo, liveUrl: target \? target\.liveUrl : src\.liveUrl/.test(S));
  assert.ok(/if \(src\.type === "build-pages" && !target\) \{\s*for \(const label of/.test(S), "a page build's steps are not touched");
});
t("the run uses the sandbox for everything after loading the job", () => {
  assert.ok(/const src = P\.target && src0 \? require\("\.\/lib\/gitops\/sandbox"\)\.asTarget\(src0, P\.target\) : src0;/.test(S));
});
t("after the run: no reminder cleared, no history saved, nothing recorded, no header job, no page-build update", () => {
  assert.ok(/if \(P\.restyleJobId && !P\.target\) unremind\(/.test(S));
  assert.ok(/if \(picked\.length && !P\.target\) \{/.test(S));
  const i = S.indexOf("if (P.target) return;"), j = S.indexOf("await themeMigration().recordShipped("), k = S.indexOf("await finishPageShip(job)");
  assert.ok(i > 0 && i < j && i < k, "the sandbox return comes before the records, the TED callback, the header job and finishPageShip");
});
t("a sandbox ship and a client ship of the same design do not merge into one job", () => {
  assert.ok(/\(\(j\.payload\.target \|\| \{\}\)\.name \|\| null\) === \(target \? target\.name : null\)/.test(S));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
