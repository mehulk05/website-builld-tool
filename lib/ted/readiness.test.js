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
