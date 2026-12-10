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
  const unknown = rows.filter((r) => r.state === "unknown");
  assert.strictEqual(unknown.length, 1);
  assert.strictEqual(unknown[0].check, "Plugins and theme");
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

test("form row: received with a date, or waiting on Onboarding; absent when not given", () => {
  const got = R.readinessRows({ target: { ok: true }, form: { received: true, at: "2026-10-14T17:18:24Z" } });
  assert.strictEqual(got[0].check, "Onboarding form");
  assert.match(got[0].status, /Received Oct 14/);
  const not = R.readinessRows({ target: { ok: true }, form: { received: false } });
  assert.strictEqual(not[0].state, "wait");
  assert.ok(!R.readinessRows({ target: { ok: true } }).some((r) => r.check === "Onboarding form"));
});

test("last build row only when the client's latest build failed", () => {
  const failed = R.readinessRows({ target: { ok: true }, lastBuild: { status: "error", at: "2026-10-01T10:00:00Z", what: "The client's website could not be read." } });
  const last = failed[failed.length - 1];
  assert.strictEqual(last.check, "Last build");
  assert.strictEqual(last.state, "bad");
  assert.match(last.status, /Failed Oct 1: The client's website/);
  assert.ok(!R.readinessRows({ target: { ok: true }, lastBuild: { status: "done" } }).some((r) => r.check === "Last build"));
});

test("repo row waits while the form is not in, and blocks once it is", () => {
  const before = R.readinessRows({ target: { ok: false, missing: ["repo"] }, form: { received: false } });
  assert.strictEqual(before.find((r) => r.check === "Repo and beta URL").state, "wait");
  const after = R.readinessRows({ target: { ok: false, missing: ["repo"] }, form: { received: true } });
  assert.strictEqual(after.find((r) => r.check === "Repo and beta URL").state, "bad");
  assert.strictEqual(R.readinessRows({ target: { ok: false, missing: ["repo"] } }).find((r) => r.check === "Repo and beta URL").state, "bad");
});

test("morning digest: stuck clients only, longest first, counted by who, capped", () => {
  const c = (name, days, who, stuck = true) => ({ name, days, stuck, whos: [who],
    longest: { check: "Start beta site creation", status: "Not pressed yet", who } });
  const text = R.chatDigestText({ clients: [c("A", 10, "Onboarding"), c("B", 56, "Onboarding"), c("C", 9, "Dev team"), c("D", 3, "Infra", false)],
    pipelineUrl: "https://tool/pipeline", max: 2 });
  const lines = text.split("\n");
  assert.match(lines[0], /3 stuck/);
  assert.match(lines[0], /Onboarding 2 · Dev team 1/);
  assert.match(lines[1], /\*B\*: Start beta site creation: Not pressed yet, 56 days → Onboarding/);
  assert.ok(!text.includes("*D*"));
  assert.match(text, /and 1 more/);
  assert.match(lines[lines.length - 1], /<https:\/\/tool\/pipeline\|Open the Beta Pipeline>/);
});
