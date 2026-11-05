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

const lines = [];
const stop = M.watch((l) => lines.push(l), 60000, { read, procDir: proc });
stop();
ok("watch logs at start and at stop", lines.length === 2);

fs.rmSync(proc, { recursive: true, force: true });
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
