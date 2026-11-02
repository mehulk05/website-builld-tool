// Job page times: latest activity first, named time zone, working time split from waiting.
// Run: node test-job-times.js
"use strict";
const assert = require("assert");
const JT = require("./public/job-times");

let failed = 0;
const test = (name, fn) => { try { fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); } };

// Shaped like restyle-1793195486625 (Elevate): built the evening of Oct 28, ship retried the next morning.
const started = "2026-10-28T13:51:00Z";
const elevate = {
  status: "error", startedAt: started,
  steps: [
    { startedAt: "2026-10-28T13:51:00Z", doneAt: "2026-10-28T14:20:00Z" },  // 29 min build
    { startedAt: "2026-10-29T08:11:00Z", doneAt: "2026-10-29T08:12:40Z" },  // ~2 min ship attempt
  ],
  log: [{ t: Date.parse("2026-10-28T14:20:00Z") }, { t: Date.parse("2026-10-29T08:12:40Z") }],
};
const now = Date.parse("2026-10-29T10:15:00Z");

test("header leads with the latest activity, then when it started, both with a named zone", () => {
  const h = JT.headerTime(elevate, () => "2h ago", now);
  assert.ok(h.startsWith(`last activity ${JT.absTime(Date.parse("2026-10-29T08:12:40Z"))} (2h ago) · started `), h);
  assert.ok(h.endsWith(JT.absTime(Date.parse(started))), h);
  assert.match(JT.absTime(Date.parse(started)), /(GMT|UTC|[A-Z]{2,5})/);
});

test("Time taken is the working time; the overnight wait is named, not counted as work", () => {
  const t = JT.takenTile(elevate, now);
  assert.strictEqual(t.value, "31 min");
  assert.strictEqual(t.sub, "working · 18 h 22 min since it started");
});

test("a job that ran straight through keeps the plain 'started' and no wait note", () => {
  const quick = { status: "done", startedAt: started, finishedAt: "2026-10-28T13:58:00Z",
    steps: [{ startedAt: started, doneAt: "2026-10-28T13:58:00Z" }], log: [{ t: Date.parse("2026-10-28T13:58:00Z") }] };
  assert.ok(JT.headerTime(quick, null, now).startsWith("started "));
  assert.deepStrictEqual(JT.takenTile(quick, now), { value: "7 min", sub: "working" });
});

test("steps without times fall back to start-to-end, as before", () => {
  const t = JT.takenTile({ status: "done", startedAt: started, finishedAt: "2026-10-28T15:01:00Z", steps: [{}] }, now);
  assert.deepStrictEqual(t, { value: "1 h 10 min", sub: "" });
});

console.log(`${4 - failed}/4 passed`);
process.exit(failed ? 1 : 0);
