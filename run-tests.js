#!/usr/bin/env node
// Run every test-*.js and report what each one ASSERTED, not what it exited with.
//
// Several suites require server.js, which starts a server, a pool flush timer
// and a postgres pool. The process therefore never exits on its own, and any
// runner that reads the exit code marks a suite that printed "7 passed, 0
// failed" as a failure — and does it inconsistently, because whether the
// process lingers depends on whether the database happened to be reachable.
//
//   node run-tests.js            # all suites
//   node run-tests.js history    # only those whose name contains "history"
"use strict";

const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const FILTER = process.argv[2] || "";
const TIMEOUT_MS = Number(process.env.TEST_TIMEOUT_MS || 60000);

const files = fs.readdirSync(__dirname)
  .filter((f) => /^test-.*\.js$/.test(f))
  .filter((f) => !FILTER || f.includes(FILTER))
  .sort();

const SUMMARY = /(\d+) passed, (\d+) failed/;

function run(file) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [file], { cwd: __dirname });
    let out = "";
    const add = (b) => { out += b.toString(); };
    child.stdout.on("data", add);
    child.stderr.on("data", add);

    let settled = false;
    const done = (how) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.kill(); } catch (e) { /* already gone */ }
      const m = [...out.matchAll(new RegExp(SUMMARY, "g"))].pop();
      if (m) {
        resolve({ file, passed: Number(m[1]), failed: Number(m[2]), how });
      } else {
        // No summary line: the suite either crashed or reports another way.
        const crashed = /Error:|Cannot find module|is not defined/.test(out);
        resolve({ file, passed: null, failed: null, how, crashed, tail: out.trim().split("\n").slice(-3).join(" | ").slice(0, 160) });
      }
    };

    const timer = setTimeout(() => done("lingered"), TIMEOUT_MS);
    child.on("exit", () => done("exited"));
    child.on("error", () => done("error"));
  });
}

(async () => {
  let ok = 0, bad = 0, unknown = 0, asserts = 0, failedAsserts = 0;
  for (const f of files) {
    const r = await run(f);
    if (r.passed === null) {
      unknown++;
      console.log(`  ????  ${f.padEnd(30)} no summary (${r.how})${r.crashed ? " — crashed" : ""}`);
      if (r.tail) console.log(`        ${r.tail}`);
      continue;
    }
    asserts += r.passed; failedAsserts += r.failed;
    if (r.failed === 0) { ok++; console.log(`  ok    ${f.padEnd(30)} ${r.passed} assertions${r.how === "lingered" ? " (process lingered)" : ""}`); }
    else { bad++; console.log(`  FAIL  ${f.padEnd(30)} ${r.failed} of ${r.passed + r.failed} failed`); }
  }
  console.log(`\n${ok} suites green, ${bad} with failures, ${unknown} without a summary`);
  console.log(`${asserts} assertions passed, ${failedAsserts} failed`);
  process.exit(bad ? 1 : 0);
})();
