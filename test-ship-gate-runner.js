// lib/qa/ship-gate-runner.js: status changes and the repair loop, with a fake gate (no browser).
"use strict";
const assert = require("assert");
const { createGateRunner } = require("./lib/qa/ship-gate-runner");

const PASS = { verdict: "pass", blockers: [], warnings: [], checks: [{ id: "fits", name: "Fits", result: "pass", mode: "block", detail: "ok" }], at: "t", ms: 1 };
const WARN = { verdict: "pass", blockers: [], warnings: [{ id: "fits", name: "Fits", result: "fail", mode: "warn", detail: "375: 53 px too wide" }], checks: [{ id: "fits", name: "Fits", result: "fail", mode: "warn", detail: "375: 53 px too wide" }], at: "t", ms: 1 };
const BLOCK = { verdict: "blocked", blockers: [{ id: "fits", name: "Fits the screen", result: "fail", mode: "block", detail: "home @375: page 53 px too wide (header \"BOOK\" a ends at 428 px)" }], warnings: [], checks: [{ id: "fits", name: "Fits the screen", result: "fail", mode: "block", detail: "home @375: page 53 px too wide" }], at: "t", ms: 1 };

function rig(sequence, env = {}) {
  const jobs = new Map(), edits = [], rows = [], repaired = [], gaveUp = [];
  let i = 0;
  const runner = createGateRunner({
    env, jobs, saveJobs() {}, jobStep() {}, log() {},
    runShipGate: async () => sequence[Math.min(i++, sequence.length - 1)],
    liveHeaderLinks: async () => [{ label: "About", href: "/about/" }],
    resolveEditTarget: async () => ({ kind: "gitops", themeSlug: "aivi", themePath: "resources", muPath: "" }),
    enqueueEdit: (p) => { const e = { draftId: p.jobId, payload: p, status: "queued" }; edits.push(e); return e; },
    saveRows: async (r) => { rows.push(r); },
    onRepaired: (job, g, round) => { repaired.push([job.draftId, round]); },
    onGaveUp: (job, g, round) => { gaveUp.push([job.draftId, round]); },
  });
  const job = { draftId: "ship-1", type: "restyle-ship", status: "running", businessName: "AIVI", repo: "G99agency/aiviaesthetics.com", liveUrl: "https://aivi.example" };
  jobs.set(job.draftId, job);
  return { runner, job, edits, rows, repaired, gaveUp };
}
const flush = () => new Promise((r) => setTimeout(r, 10));
const ship = (r) => r.runner.afterShip(r.job, { step: 1, liveUrl: r.job.liveUrl, repo: r.job.repo, pages: [{ slug: "home" }, { slug: "rejuran", isNew: true }] });

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log("ok   " + name); };
(async () => {
  await t("pass: status untouched, rows stored, no repair", async () => {
    const r = rig([PASS]); await ship(r);
    assert.strictEqual(r.job.status, "running"); assert.strictEqual(r.job.gate.verdict, "pass");
    assert.strictEqual(r.rows.length, 1); assert.strictEqual(r.edits.length, 0);
    assert.deepStrictEqual(r.job.gate.input.pages.map((p) => p.url), ["https://aivi.example/", "https://aivi.example/rejuran/"]);
  });
  await t("warn-mode failure: warning on the job, status untouched", async () => {
    const r = rig([WARN]); await ship(r);
    assert.strictEqual(r.job.status, "running"); assert.ok(r.job.agentWarnings.some((w) => /53 px/.test(w)));
  });
  await t("blocked → error + repair edit with a scoped brief; repair ships and passes → done + onRepaired", async () => {
    const r = rig([BLOCK, PASS]); await ship(r); await flush();
    assert.strictEqual(r.job.status, "error"); assert.ok(/Ship gate: needs attention/.test(r.job.error));
    assert.strictEqual(r.edits.length, 1);
    const p = r.edits[0].payload;
    assert.strictEqual(p.gateOf, "ship-1"); assert.strictEqual(p.gateRound, 1); assert.ok(/BOOK/.test(p.prompt) && /Fix only these/.test(p.prompt));
    r.edits[0].status = "done"; await r.runner.onEditDone(r.edits[0]);
    assert.strictEqual(r.job.status, "done"); assert.strictEqual(r.job.error, null); assert.strictEqual(r.job.gateRepaired, 1);
    assert.deepStrictEqual(r.repaired, [["ship-1", 1]]); assert.strictEqual(r.rows.length, 2); assert.strictEqual(r.rows[1].round, 1);
  });
  await t("still blocked after 3 rounds → stays error, gave up, no 4th repair", async () => {
    const r = rig([BLOCK, BLOCK, BLOCK, BLOCK]); await ship(r); await flush();
    for (let k = 0; k < 3; k++) { const e = r.edits[k]; e.status = "done"; await r.runner.onEditDone(e); await flush(); }
    assert.strictEqual(r.edits.length, 3); assert.strictEqual(r.job.status, "error"); assert.deepStrictEqual(r.gaveUp, [["ship-1", 3]]);
    assert.strictEqual(r.job.gate.rounds.length, 3);
  });
  await t("a repair edit that failed counts as a failed deploy round", async () => {
    const r = rig([BLOCK, BLOCK]); await ship(r); await flush();
    r.edits[0].status = "error"; r.edits[0].error = "push failed"; await r.runner.onEditDone(r.edits[0]); await flush();
    assert.strictEqual(r.job.status, "error"); assert.strictEqual(r.edits.length, 2);
  });
  await t("GATE_REPAIR=off: blocked → error, no edit, gave up at round 0", async () => {
    const r = rig([BLOCK], { GATE_REPAIR: "off" }); await ship(r); await flush();
    assert.strictEqual(r.edits.length, 0); assert.deepStrictEqual(r.gaveUp, [["ship-1", 0]]);
  });
  await t("the gate crashing never fails the ship: warning only", async () => {
    const r = rig([PASS]); r.runner = createGateRunner({ jobs: r.runner && new Map(), log() {}, runShipGate: async () => { throw new Error("boom"); }, liveHeaderLinks: async () => [] });
    const g = await r.runner.afterShip(r.job, { liveUrl: "https://x", pages: [{ slug: "home" }] });
    assert.strictEqual(g, null); assert.strictEqual(r.job.status, "running"); assert.ok(r.job.agentWarnings.some((w) => /did not run/.test(w)));
  });
  await t("onEditDone ignores ordinary edit jobs", async () => {
    const r = rig([PASS]); assert.strictEqual(await r.runner.onEditDone({ draftId: "e", payload: {} }), null);
  });
  console.log(`${n} passed`);
})().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
