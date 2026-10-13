// The Claude usage reading (lib/llm/claude-usage.js): headers in, banner level out. The first fixture is
// the header set Anthropic returned on 2026-10-13 (5-hour window rejected at 121%, weekly 51%, spend cap).
const assert = require("assert");
const { createClaudeUsage, readingOf, levelOf, tokenOf, WARN_AT } = require("./lib/llm/claude-usage");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};
const headers = (o) => (k) => (k in o ? String(o[k]) : null);
const MEASURED = {
  "anthropic-ratelimit-unified-5h-reset": 1791906600, "anthropic-ratelimit-unified-5h-status": "rejected",
  "anthropic-ratelimit-unified-5h-utilization": 1.21, "anthropic-ratelimit-unified-7d-reset": 1792332000,
  "anthropic-ratelimit-unified-7d-status": "allowed", "anthropic-ratelimit-unified-7d-utilization": 0.51,
  "anthropic-ratelimit-unified-overage-disabled-reason": "org_spend_cap_reached", "anthropic-ratelimit-unified-overage-reset": 1793491200,
  "anthropic-ratelimit-unified-overage-status": "rejected", "anthropic-ratelimit-unified-overage-utilization": 1.01,
  "anthropic-ratelimit-unified-representative-claim": "five_hour", "anthropic-ratelimit-unified-reset": 1791906600,
  "anthropic-ratelimit-unified-status": "rejected",
};

(async () => {
  await t("the measured headers: limit, 121% of the 5-hour window, its reset, the weekly window and the spend cap", async () => {
    const r = readingOf(headers(MEASURED), 429);
    assert.strictEqual(r.level, "limit");
    assert.strictEqual(r.fiveHour.utilization, 1.21);
    assert.strictEqual(r.fiveHour.resetAt, new Date(1791906600 * 1000).toISOString());
    assert.strictEqual(r.sevenDay.utilization, 0.51); assert.strictEqual(r.sevenDay.status, "allowed");
    assert.strictEqual(r.overage.reason, "org_spend_cap_reached");
    assert.strictEqual(r.representative, "five_hour");
  });
  await t(`at ${WARN_AT * 100}% of either window it warns; below, ok; Anthropic's own allowed_warning warns too`, async () => {
    const base = { "anthropic-ratelimit-unified-status": "allowed", "anthropic-ratelimit-unified-5h-status": "allowed", "anthropic-ratelimit-unified-7d-status": "allowed" };
    assert.strictEqual(readingOf(headers({ ...base, "anthropic-ratelimit-unified-5h-utilization": 0.84, "anthropic-ratelimit-unified-7d-utilization": 0.3 }), 200).level, "warn");
    assert.strictEqual(readingOf(headers({ ...base, "anthropic-ratelimit-unified-5h-utilization": 0.2, "anthropic-ratelimit-unified-7d-utilization": 0.81 }), 200).level, "warn");
    assert.strictEqual(readingOf(headers({ ...base, "anthropic-ratelimit-unified-5h-utilization": 0.42, "anthropic-ratelimit-unified-7d-utilization": 0.5 }), 200).level, "ok");
    assert.strictEqual(readingOf(headers({ ...base, "anthropic-ratelimit-unified-5h-status": "allowed_warning", "anthropic-ratelimit-unified-5h-utilization": 0.5 }), 200).level, "warn");
  });
  await t("no usage headers is unknown, not ok", async () => {
    assert.strictEqual(readingOf(headers({}), 500).level, "unknown");
    assert.strictEqual(levelOf(null), "unknown");
  });
  await t("the token comes from a whole grant or a bare token", async () => {
    assert.deepStrictEqual(tokenOf(JSON.stringify({ claudeAiOauth: { accessToken: "a1", expiresAt: 5 } })), { token: "a1", expiresAt: 5 });
    assert.deepStrictEqual(tokenOf("sk-ant-oat01-x"), { token: "sk-ant-oat01-x", expiresAt: null });
    assert.deepStrictEqual(tokenOf(""), { token: "", expiresAt: null });
  });
  await t("one tiny call with the stored token, saved; nothing refreshed", async () => {
    const calls = [], saved = [];
    const CU = createClaudeUsage({ loadGrant: async () => "tok-1", save: async (r) => saved.push(r),
      fetch: async (url, init) => { calls.push({ url, init }); return { status: 429, headers: { get: (k) => (k in MEASURED ? String(MEASURED[k]) : null) }, text: async () => "" }; } });
    const r = await CU.check();
    assert.strictEqual(calls.length, 1);
    assert.match(calls[0].url, /\/v1\/messages$/);
    assert.strictEqual(JSON.parse(calls[0].init.body).max_tokens, 1);
    assert.strictEqual(calls[0].init.headers.Authorization, "Bearer tok-1");
    assert.strictEqual(r.level, "limit"); assert.strictEqual(saved.length, 1); assert.strictEqual(CU.last(), r);
  });
  await t("an expired access token is not sent (the next job refreshes it): unknown, with the reason", async () => {
    let called = false;
    const CU = createClaudeUsage({ loadGrant: async () => JSON.stringify({ claudeAiOauth: { accessToken: "old", expiresAt: Date.now() - 1000 } }),
      fetch: async () => { called = true; return {}; } });
    const r = await CU.check();
    assert.strictEqual(called, false); assert.strictEqual(r.level, "unknown"); assert.match(r.error, /expired/);
  });
  await t("Anthropic unreachable: unknown, with the reason", async () => {
    const CU = createClaudeUsage({ loadGrant: async () => "tok", fetch: async () => { throw new Error("ECONNRESET"); } });
    const r = await CU.check();
    assert.strictEqual(r.level, "unknown"); assert.match(r.error, /could not reach Anthropic: ECONNRESET/);
  });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
