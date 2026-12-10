"use strict";
const test = require("node:test");
const assert = require("node:assert");
const R = require("./readiness");

const MARK = "[automated: Growth99 Studio]";

test("all ready: every row green, summary says ready", () => {
  const rows = R.readinessRows({ target: { ok: true }, liveSite: null, koc: { kocDone: true, done: true, startedBy: "TED" },
    prereqs: { elementor: "active", elementorPro: "active", portfolio: "active", hello: "active" } });
  assert.ok(rows.every((r) => r.state === "ok"));
  assert.match(R.summary(rows), /Ready to build/);
});

test("KOC done but Start not pressed: Start row waits on Onboarding", () => {
  const rows = R.readinessRows({ target: { ok: true }, koc: { kocDone: true, done: false }, prereqs: null });
  const start = rows.find((r) => r.check === "Start beta site creation");
  assert.strictEqual(start.state, "wait");
  assert.strictEqual(start.who, "Onboarding");
});

test("plugins: missing or off blocks (Infra); Hello off does not, the build switches it on", () => {
  const rows = R.readinessRows({ target: { ok: true }, prereqs: { elementor: "inactive", elementorPro: "missing", portfolio: "active", hello: "inactive" } });
  const by = Object.fromEntries(rows.map((r) => [r.check, r]));
  assert.strictEqual(by.Elementor.state, "bad");
  assert.strictEqual(by["Elementor Pro"].state, "bad");
  assert.strictEqual(by["Elementor Pro"].who, "Infra");
  assert.strictEqual(by["Hello Elementor theme"].state, "ok");
  assert.match(R.summary(rows), /Blocked by 2 items/);
});

test("no TED KOC step: no KOC or Start rows; unreadable plugin list is unknown, not blocking", () => {
  const rows = R.readinessRows({ target: { ok: true }, koc: null, prereqs: null });
  assert.ok(!rows.some((r) => r.check === "KOC call"));
  assert.ok(rows.filter((r) => r.state === "unknown").length === 4);
  assert.match(R.summary(rows), /Ready to build/);
});

test("missing repo and unreadable site are named", () => {
  const rows = R.readinessRows({ target: { ok: false, missing: ["repo", "betaUrl"] },
    liveSite: { ok: false, reason: "existing_site_unreadable", siteTried: "https://x.ca/" } });
  assert.match(rows[0].status, /GitHub repo and beta URL/);
  assert.match(rows[1].status, /x\.ca/);
});

test("HTML escapes names and is recognised as our table only with the mark", () => {
  const html = R.readinessHtml({ businessName: "A & <B>", rows: R.readinessRows({ target: { ok: true } }), mark: MARK });
  assert.ok(html.includes("A &amp; &lt;B&gt;"));
  assert.ok(html.includes("<table"));
  assert.ok(R.isReadinessComment(html, MARK));
  assert.ok(!R.isReadinessComment(html.replace(MARK, ""), MARK));
});

test("Chat: only rows that just turned bad are new; a bad row that stays is not repeated", () => {
  const before = R.readinessRows({ target: { ok: true }, prereqs: { elementor: "active", elementorPro: "missing", portfolio: "active", hello: "active" } });
  const after = R.readinessRows({ target: { ok: true }, prereqs: { elementor: "missing", elementorPro: "missing", portfolio: "active", hello: "active" } });
  assert.deepStrictEqual(R.newProblems(before, after).map((r) => r.check), ["Elementor"]);
  assert.deepStrictEqual(R.newProblems(null, after).map((r) => r.check), ["Elementor", "Elementor Pro"]);
  assert.strictEqual(R.newProblems(after, after).length, 0);
  const waiting = R.readinessRows({ target: { ok: true }, koc: { kocDone: false, done: false }, prereqs: null });
  assert.strictEqual(R.newProblems(null, waiting).length, 0, "waiting rows are never sent");
});

test("Chat text names the client, each problem, who fixes it, and links the task", () => {
  const rows = R.readinessRows({ target: { ok: true }, prereqs: { elementor: "active", elementorPro: "missing", portfolio: "active", hello: "active" } });
  const t = R.chatBlockedText({ businessName: "Studio 17", problems: R.newProblems(null, rows), taskUrl: "https://ted/t/1" });
  assert.match(t, /Beta site blocked: Studio 17/);
  assert.match(t, /Elementor Pro:\* Not installed → \*Infra:\* Install and switch it on/);
  assert.match(t, /<https:\/\/ted\/t\/1\|Open the Beta Site Development task>/);
  assert.match(R.chatStartedText({ businessName: "Studio 17", jobUrl: "https://bt/job?id=1" }), /Ready, build started: Studio 17[\s\S]*Open the build job/);
});

test("chatSend posts the text, and is off when the address is switched off", async () => {
  const BF = require("../build-failure");
  let sent = null;
  const ok = await BF.chatSend("hi", { BUILD_FAILURE_CHAT_URL: "https://chat.example/x" }, async (url, init) => { sent = { url, body: JSON.parse(init.body) }; return { ok: true }; });
  assert.strictEqual(ok.sent, true);
  assert.deepStrictEqual(sent, { url: "https://chat.example/x", body: { text: "hi" } });
  const off = await BF.chatSend("hi", { BUILD_FAILURE_CHAT_URL: "off" }, async () => { throw new Error("must not send"); });
  assert.strictEqual(off.sent, false);
});
