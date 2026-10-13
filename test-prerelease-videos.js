// Pre-release phone videos: which TED events start a recording, once per move to
// Completed, and the recorder's own pieces. A fake TED - real credentials and the
// real TED are never touched (set before server.js reads .env).
// Run: node test-prerelease-videos.js
process.env.TED_API_TOKEN = "test-token";
process.env.TED_AI_API_KEY = "test-ai-key";
process.env.TED_SUBTASK_POLL_MS = "0";
process.env.TED_SUBTASK_WEBHOOK_SECRET = "test-secret";
process.env.JOBS_FILE = require("path").join(require("os").tmpdir(), "g99-test-jobs-videos-" + process.pid + ".json");

const assert = require("assert");
const http = require("http");

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

const RESP = "Pre-Release: Responsive - Phone, Tablet & Desktop Layout Check";
const TASKS = {
  "800": { id: "800", title: RESP, status: "Completed", clientId: "2264", clientName: "Beauty Co", parentId: "62716" },
  "801": { id: "801", title: RESP, status: "In Progress", clientId: "2264", parentId: "62716" },
  "802": { id: "802", title: "Pre-Release: Favicon - Site Icon & Search Results Check", status: "Completed", clientId: "2264", parentId: "62716" },
  "803": { id: "803", title: RESP, status: "Completed", clientId: "2264", parentId: "62716" },
  "62716": { id: "62716", title: "Complete website pre-release development", clientId: "2264", clientName: "Beauty Co", parentId: null },
};
const HISTORY = {
  "800": [{ id: "h-old", fieldName: "status", newValue: "Completed", timestamp: "2026-10-13T07:00:00Z" },
    { id: "h-new", fieldName: "status", newValue: "Completed", timestamp: "2026-10-13T08:00:00Z" },
    { id: "h-desc", fieldName: "description", newValue: "x", timestamp: "2026-10-13T09:00:00Z" }],
  "803": [{ id: "h-803", fieldName: "status", newValue: "Completed", timestamp: "2026-10-13T08:00:00Z" }],
};
const COMMENTS = {
  // 803 already has this move's recording.
  "803": [{ id: "c1", aiGenerated: true, text: "<p>Recording phone-view videos ...</p><p>[videos for status change h-803] [automated: Growth99 Studio]</p>", createdAt: "2026-10-13T08:01:00Z" }],
};
const calls = [];
const ted = http.createServer(async (req, res) => {
  let body = ""; for await (const c of req) body += c;
  calls.push({ method: req.method, url: req.url, body });
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  let m;
  if (req.method === "GET" && (m = req.url.match(/^\/api\/tasks\/(\d+)$/))) return TASKS[m[1]] ? send(200, TASKS[m[1]]) : send(404, { error: "no" });
  if (req.method === "GET" && (m = req.url.match(/^\/api\/tasks\/(\d+)\/history/))) return send(200, { items: HISTORY[m[1]] || [], page: 1, hasNext: false });
  if (req.method === "GET" && (m = req.url.match(/^\/api\/tasks\/(\d+)\/comments/))) return send(200, { items: COMMENTS[m[1]] || [], hasMore: false });
  return send(200, { ok: true });
});

let S;
t("the trigger is the Responsive pre-release sub-task, by title", () => {
  for (const s of [RESP, "Pre-Release: Responsive", "pre-release:  responsive - x"]) assert.ok(S.PRE_RELEASE_VIDEO_TITLE.test(s), s);
  for (const s of ["QA: Responsive - Phone, Tablet & Computer Layout Check", "Pre-Release: Favicon - Site Icon", "Responsive"]) assert.ok(!S.PRE_RELEASE_VIDEO_TITLE.test(s), s);
});
t("the last move to Completed is read from TED's history (not a later edit)", async () => {
  assert.strictEqual((await S.tedLastCompleted("800")).id, "h-new");
});
t("refused, without a run: another sub-task, a sub-task not Completed, a move already recorded", async () => {
  for (const [id, re] of [["802", /not the pre-release Responsive sub-task/], ["801", /is In Progress - videos are made when it is marked Completed/],
    ["803", /already made for this move to Completed/], ["62716", /not a sub-task/]]) {
    await assert.rejects(S.startPreReleaseVideosFromTed(id, { dryRun: true }), (e) => e.ignore && re.test(e.message), id);
  }
});
t("the Responsive sub-task moved to Completed starts one run; a second event while it runs is the same run", async () => {
  const a = await S.startPreReleaseVideosFromTed("800", { dryRun: true });
  assert.ok(/^pre-release-videos-dry-/.test(a.jobId), JSON.stringify(a));
  const b = await S.startPreReleaseVideosFromTed("800", { dryRun: true });
  assert.ok(b.dedupe && b.jobId === a.jobId, JSON.stringify(b));
});
t("recorder: file names from the page address; iPhone 17 Pro size; the video is the screen's own size", () => {
  const V = require("./lib/qa/phone-video");
  assert.strictEqual(V.fileSlug("/"), "home");
  assert.strictEqual(V.fileSlug("/about-us/"), "about-us");
  assert.strictEqual(V.fileSlug("/services/Botox & Fillers/"), "services-botox-fillers");
  assert.deepStrictEqual([V.PHONE.width, V.PHONE.height], [402, 874]);
  assert.deepStrictEqual(V.PHONE.video, { width: 402, height: 874 });
  assert.ok(V.MAX_BYTES <= 25 * 1024 * 1024);
});
t("recorder: scrolls by the clock to the very bottom, and waits there for late content", async () => {
  const V = require("./lib/qa/phone-video");
  // A fake page in plain Node: 3000 px tall, 874 px window.
  const win = { innerHeight: 874, scrollY: 0, scrollTo(x, y) { this.scrollY = y; } };
  const doc = { documentElement: { scrollHeight: 3000 } };
  const g = global;
  const saved = { window: g.window, document: g.document, performance: g.performance };
  let now = 0;
  g.window = win; g.document = doc; g.performance = { now: () => now };
  const realTimeout = g.setTimeout;
  g.setTimeout = (fn) => { now += 100; return realTimeout(fn, 0); };
  try {
    const r = await V.scrollToBottom({ pxPerSec: 1000, capMs: 60000 });
    assert.strictEqual(win.scrollY, 3000 - 874);
    assert.deepStrictEqual(r, { height: 3000, reached: true });
    assert.ok(now >= 2126 + 1500 && now < 2126 + 1500 + 400, `took ${now} ms of page time`);
  } finally { g.setTimeout = realTimeout; Object.assign(g, saved); }
});

(async () => {
  await new Promise((r) => ted.listen(0, "127.0.0.1", r));
  process.env.TED_BASE = `http://127.0.0.1:${ted.address().port}`;
  S = require("./server.js");
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${String(e.message).slice(0, 600)}`); fail++; }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
