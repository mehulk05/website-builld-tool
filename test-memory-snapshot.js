// node test-memory-snapshot.js — lib/memory-snapshot.js against a fake /proc and cgroup.
const fs = require("fs");
const os = require("os");
const path = require("path");
const M = require("./lib/memory-snapshot");

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log("FAIL", name); } };

const proc = fs.mkdtempSync(path.join(os.tmpdir(), "fakeproc-"));
const add = (pid, kb, cmd) => {
  fs.mkdirSync(path.join(proc, String(pid)));
  fs.writeFileSync(path.join(proc, String(pid), "status"), kb == null ? "Name:\tkthreadd\n" : `Name:\tx\nVmRSS:\t   ${kb} kB\n`);
  fs.writeFileSync(path.join(proc, String(pid), "cmdline"), cmd.split(" ").join("\0") + "\0");
};
add(1, 409600, "node server.js");
add(42, 1048576, "claude -p --model opus");
add(7, null, "");
fs.mkdirSync(path.join(proc, "self"));

const ps = M.processes(proc);
ok("kernel threads and non-pid entries skipped", ps.length === 2);
ok("largest first", ps[0].pid === 42 && ps[0].rssMb === 1024);
ok("cmdline nulls become spaces", ps[1].cmd === "node server.js");

const files = {
  "/sys/fs/cgroup/memory.current": String(3 * 1024 * 1048576),
  "/sys/fs/cgroup/memory.stat": "anon 2147483648\nfile 1073741824\nshmem 104857600\n",
};
const read = (f) => { if (f in files) return files[f]; throw new Error("ENOENT"); };
const cg = M.cgroupMemory(read);
ok("cgroup v2 split", cg.totalMb === 3072 && cg.anonMb === 2048 && cg.fileMb === 1024 && cg.shmemMb === 100);

const v1 = { "/sys/fs/cgroup/memory/memory.usage_in_bytes": String(1048576 * 500), "/sys/fs/cgroup/memory/memory.stat": "total_rss 314572800\ntotal_cache 104857600\ntotal_shmem 0\n" };
const cg1 = M.cgroupMemory((f) => { if (f in v1) return v1[f]; throw new Error("ENOENT"); });
ok("cgroup v1 split", cg1.totalMb === 500 && cg1.anonMb === 300 && cg1.fileMb === 100);
ok("no cgroup → null", M.cgroupMemory(() => { throw new Error("x"); }) === null);

const line = M.snapshotLine({ read, procDir: proc });
ok("line has cgroup and top process", /cgroup 3072MB \(anon 2048, file 1024, shmem 100\)/.test(line) && /42 1024MB claude -p/.test(line));

ok("extra is appended", / · heap 12MB$/.test(M.snapshotLine({ read, procDir: proc, extra: () => "heap 12MB" })));
ok("a failing extra does not break the line", / · extra failed: boom$/.test(M.snapshotLine({ read, procDir: proc, extra: () => { throw new Error("boom"); } })));

const lines = [];
const stop = M.watch((l) => lines.push(l), 60000, { read, procDir: proc });
stop();
ok("watch logs at start and at stop", lines.length === 2);

ok("limit from memory.max", M.cgroupLimitMb((f) => { if (f === "/sys/fs/cgroup/memory.max") return String(3072 * 1048576) + "\n"; throw new Error("x"); }) === 3072);
ok("memory.max 'max' → no limit", M.cgroupLimitMb((f) => { if (f === "/sys/fs/cgroup/memory.max") return "max\n"; throw new Error("x"); }) === null);
ok("v1 unlimited → null", M.cgroupLimitMb((f) => { if (f.endsWith("limit_in_bytes")) return "9223372036854771712"; throw new Error("x"); }) === null);

(async () => {
  const withLimit = (f) => (f === "/sys/fs/cgroup/memory.max" ? String(4096 * 1048576) : read(f));
  const high = [];
  const stopHigh = M.watchHigh((l) => high.push(l), { everyMs: 20, thresholdPct: 40, read: withLimit, procDir: proc });
  await new Promise((r) => setTimeout(r, 70));
  stopHigh();
  ok("watchHigh logs above the threshold (3072 of 4096 = 75%)", high.length >= 2 && /^75% of 4096MB · cgroup 3072MB/.test(high[0]));
  const quiet = [];
  const stopQuiet = M.watchHigh((l) => quiet.push(l), { everyMs: 20, thresholdPct: 80, read: withLimit, procDir: proc });
  await new Promise((r) => setTimeout(r, 70));
  stopQuiet();
  ok("watchHigh stays quiet below the threshold", quiet.length === 0);
  ok("watchHigh is a no-op without a limit", typeof M.watchHigh(() => {}, { read: () => { throw new Error("x"); } }) === "function");
  // Fargate: memory.max is "max"; the task limit comes from o.limitMb.
  const fargate = (f) => (f === "/sys/fs/cgroup/memory.max" ? "max\n" : read(f));
  const fl = [];
  const stopF = M.watchHigh((l) => fl.push(l), { everyMs: 20, thresholdPct: 40, read: fargate, procDir: proc, limitMb: 4096 });
  await new Promise((r) => setTimeout(r, 70));
  stopF();
  ok("watchHigh uses limitMb when memory.max is 'max'", fl.length >= 2 && /^75% of 4096MB/.test(fl[0]));
  done();
})();

function done() {
fs.rmSync(proc, { recursive: true, force: true });
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
}
