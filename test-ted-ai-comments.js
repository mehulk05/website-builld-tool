// Every comment the tool writes goes out as the AI Agent (user, 2026-10-05:
// "Picked up by Growth99 Studio" appeared under a person's name). The plain,
// named endpoint is only the fallback when the AI endpoint refuses.
//
// A fake TED: real credentials and the real TED are never touched — the
// variables are set before server.js reads .env, which never overrides them.
process.env.TED_API_TOKEN = "test-token";
process.env.TED_AI_API_KEY = "test-ai-key";
process.env.TED_BASE = "https://ted.test";
process.env.TED_SUBTASK_POLL_MS = "0";

const assert = require("assert");
const S = require("./server.js");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); pass++; console.log("  ok   " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); }
};

const realFetch = global.fetch;
let calls = [];
let aiRefuses = false;
global.fetch = async (url, opts = {}) => {
  url = String(url);
  if (!url.startsWith("https://ted.test/")) return realFetch(url, opts);
  calls.push({ url, body: opts.body, headers: opts.headers || {} });
  const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
  if (url.endsWith("/comments/ai")) return aiRefuses ? json(401, { error: "unauthenticated" }) : json(200, { author: "AI Agent", status: "ok" });
  if (/\/comments$/.test(url)) return json(200, { id: "1" });
  if (/\/media/.test(url)) return json(200, { ok: true });
  return json(404, {});
};

(async () => {
  console.log("TED comments are posted as the AI Agent");

  await t("a tool comment (e.g. 'Picked up by Growth99 Studio') goes to /comments/ai, not under a person's name", async () => {
    calls = []; aiRefuses = false;
    const ok = await S.tedComment("Picked up by Growth99 Studio - Amani\nStudio job: edit-1", null, 0, "86124");
    assert.strictEqual(ok, true);
    assert.deepStrictEqual(calls.map((c) => c.url), ["https://ted.test/api/tasks/86124/comments/ai"]);
    // TED flags an AI Agent comment itself (aiGenerated); the mark is only for a named one (user, 28 Oct 2026).
    assert.doesNotMatch(JSON.parse(calls[0].body).text, /\[automated: Growth99 Studio\]/, "no automation mark on an AI Agent comment");
  });

  await t("when the AI endpoint refuses, it still posts - as a named comment", async () => {
    calls = []; aiRefuses = true;
    const ok = await S.tedComment("Change undone - Amani", null, 0, "86124");
    assert.strictEqual(ok, true);
    assert.deepStrictEqual(calls.map((c) => c.url.replace("https://ted.test", "")), ["/api/tasks/86124/comments/ai", "/api/tasks/86124/comments"]);
    // Under a person's name TED does not flag it as the AI's, so the mark keeps it from re-triggering a run.
    assert.match(JSON.parse(calls[1].body).text, /\[automated: Growth99 Studio\]/, "the named fallback carries the mark");
  });

  await t("a caller that already tried the AI endpoint does not try it twice", async () => {
    calls = []; aiRefuses = false;
    await S.tedComment("fallback text", null, 0, "86124", { named: true });
    assert.deepStrictEqual(calls.map((c) => c.url.replace("https://ted.test", "")), ["/api/tasks/86124/comments"]);
  });

  await t("a screenshot goes up as task media after the AI comment", async () => {
    calls = []; aiRefuses = false;
    await S.tedComment("outcome", { buf: Buffer.from("x"), contentType: "image/jpeg" }, 0, "86124");
    assert.strictEqual(calls[0].url, "https://ted.test/api/tasks/86124/comments/ai");
    assert.ok(calls.length >= 2 && !calls.some((c) => /\/comments$/.test(c.url)), calls.map((c) => c.url).join(", "));
  });

  global.fetch = realFetch;
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
