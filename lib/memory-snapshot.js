// What is using the container's memory, as one log line. Added after ECS killed the
// tool twice on 2026-11-05 (exit 137, OutOfMemoryError, 3 GB) during a Drip Docx
// restyle ship's Elementor conversion: one agent measured ~0.56 GB locally, two plus
// the idle server should be ~1.6 GB, so something else took 1 GB+. The kill leaves
// no per-process record, so this logs one while the conversion runs.
const fs = require("fs");
const path = require("path");

const MB = (bytes) => Math.round(bytes / 1048576);

/** The cgroup's total and its anon / file / shmem split (v2, else v1), in MB; null off Linux. */
function cgroupMemory(read = (f) => fs.readFileSync(f, "utf8")) {
  const tryRead = (f) => { try { return read(f); } catch (_) { return null; } };
  const stat = (txt, key) => { const m = new RegExp("^" + key + " (\\d+)$", "m").exec(txt || ""); return m ? Number(m[1]) : 0; };
  const v2 = tryRead("/sys/fs/cgroup/memory.current");
  if (v2 && /^\d+/.test(v2)) {
    const s = tryRead("/sys/fs/cgroup/memory.stat");
    return { totalMb: MB(Number(v2)), anonMb: MB(stat(s, "anon")), fileMb: MB(stat(s, "file")), shmemMb: MB(stat(s, "shmem")) };
  }
  const v1 = tryRead("/sys/fs/cgroup/memory/memory.usage_in_bytes");
  if (v1 && /^\d+/.test(v1)) {
    const s = tryRead("/sys/fs/cgroup/memory/memory.stat");
    return { totalMb: MB(Number(v1)), anonMb: MB(stat(s, "total_rss")), fileMb: MB(stat(s, "total_cache")), shmemMb: MB(stat(s, "total_shmem")) };
  }
  return null;
}

/** Every process's resident memory from /proc, largest first: [{pid, rssMb, cmd}]. */
function processes(procDir = "/proc") {
  let pids;
  try { pids = fs.readdirSync(procDir).filter((d) => /^\d+$/.test(d)); } catch (_) { return []; }
  const out = [];
  for (const pid of pids) {
    try {
      const status = fs.readFileSync(path.join(procDir, pid, "status"), "utf8");
      const m = /^VmRSS:\s+(\d+) kB$/m.exec(status);
      if (!m) continue;   // kernel threads have no VmRSS
      const cmd = fs.readFileSync(path.join(procDir, pid, "cmdline"), "utf8").replace(/\0+/g, " ").trim();
      out.push({ pid: Number(pid), rssMb: Math.round(Number(m[1]) / 1024), cmd: cmd.slice(0, 80) });
    } catch (_) { /* the process ended between readdir and read */ }
  }
  return out.sort((a, b) => b.rssMb - a.rssMb);
}

/** One line: the cgroup split, then the top processes by RSS. */
function snapshotLine(o = {}) {
  const cg = cgroupMemory(o.read);
  const procs = processes(o.procDir).slice(0, o.top || 8);
  const head = cg ? `cgroup ${cg.totalMb}MB (anon ${cg.anonMb}, file ${cg.fileMb}, shmem ${cg.shmemMb})` : "cgroup n/a";
  const sum = procs.reduce((t, p) => t + p.rssMb, 0);
  return `${head} · top ${procs.length} rss ${sum}MB: ` + procs.map((p) => `${p.pid} ${p.rssMb}MB ${p.cmd}`).join(" | ");
}

/** Logs snapshotLine every everyMs until the returned stop() is called. */
function watch(log, everyMs = 30000, o = {}) {
  const tick = () => { try { log(snapshotLine(o)); } catch (e) { log(`memory snapshot failed: ${e.message}`); } };
  tick();
  const t = setInterval(tick, everyMs);
  if (t.unref) t.unref();
  return () => { clearInterval(t); tick(); };
}

module.exports = { cgroupMemory, processes, snapshotLine, watch };
