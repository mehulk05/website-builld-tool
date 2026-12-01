// Real dependencies for lib/page-agent (GitHub via the App token, WordPress deploy wait, Claude,
// theme migration, TED events) and the HTTP routes TED calls. server.js only creates it and hands
// requests over, so the agent itself stays testable with fakes.
//
// Routes (TED → build tool, X-Webhook-Secret = WEBHOOK_SECRET, same as /api/ted/build-page):
//   GET  /api/page-agent/elementor?repo=&slugs=a,b   → { pages: { slug: score|null }, checkedAt }
//   POST /api/page-agent/message  {requestId, tedClientId, repo, betaUrl, pages, text, by}  → 202
// Replies and job states go to TED's POST /api/page-agent/events with the TED API token (h.tedPost).
//   POST /api/page-agent/move     {…same ctx, slug, reference, contentMode}                                → 202
//   POST /api/page-agent/jobs/:id/ship | /discard                                                          → 200 {job}
//   GET  /api/page-agent/jobs?repo=                                                                        → {jobs}
const fs = require("fs");
const path = require("path");
const { createPageAgent } = require("./index");

function createWiring(h) {
  // h: { ghToken, resolveDeployBranch, waitForGitopsDeployment, themeMigration, claudeCall, bumpUsage, clientKey, tedSecret, dataDir, log }
  const file = path.join(h.dataDir, "page-agent-jobs.json");
  const gh = async (repo, p, opts = {}) => {
    const tok = await h.ghToken("write");
    const r = await fetch(`https://api.github.com/repos/${repo}${p}`, { ...opts,
      headers: { Authorization: `token ${tok}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", ...(opts.headers || {}) } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.message || `GitHub HTTP ${r.status} on ${p}`), { status: r.status });
    return d;
  };
  const branchCache = new Map();
  const deployBranch = async (repo) => { if (!branchCache.has(repo)) branchCache.set(repo, await h.resolveDeployBranch(repo)); return branchCache.get(repo); };
  const docCache = new Map();   // repo/slug@branch-sha → doc, 10 min

  const agent = createPageAgent({
    log: h.log,
    store: { load: () => { try { return JSON.parse(fs.readFileSync(file, "utf8")).map((j) => (["running", "shipping"].includes(j.status) ? { ...j, status: "failed", error: "the build tool restarted during this job" } : j)); } catch (e) { return []; } },
      save: (jobs) => fs.writeFileSync(file, JSON.stringify(jobs.slice(-500), null, 1)) },
    async readPageDoc(repo, slug) {
      const br = await deployBranch(repo);
      const key = `${repo}/${slug}@${br}`;
      const hit = docCache.get(key);
      if (hit && Date.now() - hit.at < 10 * 60 * 1000) return JSON.parse(hit.json);
      let d;
      try { d = await gh(repo, `/contents/resources/pages/${encodeURIComponent(slug)}/elementor.json?ref=${encodeURIComponent(br)}`); }
      catch (e) { if (e.status === 404) return null; throw e; }
      const json = Buffer.from(d.content || "", "base64").toString("utf8");
      docCache.set(key, { at: Date.now(), json });
      return JSON.parse(json);
    },
    async writePR(repo, files, title, body) {
      const base = await deployBranch(repo);
      const ref = await gh(repo, `/git/ref/heads/${base}`);
      const branch = `design-agent-${Date.now()}`;
      await gh(repo, "/git/refs", { method: "POST", body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: ref.object.sha }) });
      for (const f of files) {
        let sha; try { sha = (await gh(repo, `/contents/${f.path}?ref=${branch}`)).sha; } catch (e) { sha = undefined; }
        await gh(repo, `/contents/${f.path}`, { method: "PUT", body: JSON.stringify({ message: title, content: Buffer.from(f.content, "utf8").toString("base64"), branch, ...(sha ? { sha } : {}) }) });
      }
      const pr = await gh(repo, "/pulls", { method: "POST", body: JSON.stringify({ title, body, head: branch, base }) });
      return { prUrl: pr.html_url, number: pr.number, branch };
    },
    async mergePR(repo, number) {
      for (let i = 0; i < 6; i++) {   // GitHub computes mergeability after the PR opens
        try { const m = await gh(repo, `/pulls/${number}/merge`, { method: "PUT", body: JSON.stringify({ merge_method: "squash" }) }); docCache.clear(); return { sha: m.sha }; }
        catch (e) { if (i === 5 || ![405, 409].includes(e.status)) throw e; await new Promise((r) => setTimeout(r, 4000)); }
      }
      throw new Error("could not merge");
    },
    async closePR(repo, number) { await gh(repo, `/pulls/${number}`, { method: "PATCH", body: JSON.stringify({ state: "closed" }) }); },
    async awaitDeploy(betaUrl, sha, repo) {
      try { await h.waitForGitopsDeployment(betaUrl, sha, await deployBranch(repo)); return { ok: true }; }
      catch (e) { return { ok: false, error: e.message }; }
    },
    // The live beta page, for scoring a page with no elementor.json in the repo (score.js scoreHtml).
    async readLiveHtml(betaUrl, path) {
      const u = String(betaUrl).replace(/\/+$/, "") + (path || "/");
      const r = await fetch(u + (u.includes("?") ? "&" : "?") + "g99check=" + Date.now(), { redirect: "follow", signal: AbortSignal.timeout(20000) });
      return r.ok ? await r.text() : null;
    },
    convertPage: (x) => require("../gitops/elementor-agent").convertPage(x),
    call: async (parts, opts) => { const t = await h.claudeCall(parts, { ...opts, tag: "page-agent" }); if (h.bumpUsage) h.bumpUsage("claude"); return t; },
    async answer(question, facts) {
      const lines = (facts.pages || []).map((p) => { const s = facts.scores && facts.scores[p.slug]; return `- "${p.title || p.slug}": ${p.design} design${p.outside ? " (built outside TED)" : ""}${s ? (s.stub ? ", a placeholder with no content yet" : `, ${s.pct}% Elementor (${s.html} HTML block(s) to fix, ${s.allowed} allowed)`) : ""}`; });
      const prompt = `You are the design agent inside TED (Growth99's internal tool) on a client's Website tab. A designer asked:\n"${question}"\n\nPages they picked:\n${lines.join("\n") || "- none"}\n\n`
        + `What you can do: check a page's Elementor % and list blocks that are HTML, make a new-design page 100% Elementor (only HTML blocks change, words kept, reviewed before shipping), move an old page to the new design (same job as the Move to new design dialog).\n`
        + `Answer in at most 3 short sentences, plain English, no markdown. Call pages by the names in quotes above, never by their slugs. An old-design page can still be built in Elementor: go by the % given, not by the design. Do not claim you changed anything. If they ask for one of the actions above, tell them which button or words start it.`;
      const t = await h.claudeCall([{ text: prompt }], { timeoutMs: 90000, tag: "page-agent" });
      if (h.bumpUsage) h.bumpUsage("claude");
      const all = String(t || "").trim().replace(/\s+/g, " ");
      const sentences = all.match(/[^.!?]+[.!?]+(\s|$)/g) || [all];
      return sentences.slice(0, 3).join("").trim().slice(0, 900);   // the prompt asks for 3; a longer answer is cut, not shown whole
    },
    // Claude reads the message and says what it asks for and which ticked page(s) it means; router.decide()
    // then checks that answer, so a wrong reply can never start a job on a page nobody ticked.
    async intent(text, pages) {
      const lines = (pages || []).map((p) => `- slug "${p.slug}"${p.title ? `, title "${p.title}"` : ""}, ${p.design || "unknown"} design`);
      const prompt = `You route messages for the design agent in TED (Growth99's internal tool), on a client's Website tab.\n`
        + `The designer ticked these pages:\n${lines.join("\n") || "- none"}\n\nTheir message:\n"${String(text).slice(0, 1000)}"\n\n`
        + `Pick ONE action:\n`
        + `- "check": they want the Elementor % / score / which blocks are HTML, for one or more pages\n`
        + `- "native": they ask you to CHANGE a page to 100% / fully native Elementor (a request, not a question)\n`
        + `- "move": they ask you to move an old-design page into the new design\n`
        + `- "compare": compare a page with the approved design\n`
        + `- "answer": any other question, including what you can do, or why something is so\n`
        + `- "ask": you cannot tell what they want, or which page they mean\n\n`
        + `"slugs": the slugs (from the list only) the message is about. A page named in the message ("acne scar page") is that page, even if others are ticked. "these pages"/"all" = every ticked page. If no page is named and only one is ticked, use it. If no page is named and several are ticked, use [] for check/native/move/compare.\n`
        + `"question": only for "ask", one short plain question back to them.\n\n`
        + `Reply with only JSON: {"action": "...", "slugs": [...], "question": "..."}`;
      const t = await h.claudeCall([{ text: prompt }], { timeoutMs: 45000, tag: "page-agent-intent" });
      if (h.bumpUsage) h.bumpUsage("claude");
      return require("./router").parseIntent(t);
    },
    async migrate({ clientKey, tedClientId, slug, reference, contentMode, by }) {
      const r = await h.themeMigration().start({ clientKey, tedClientId, by: by || "design agent", source: "design-agent", slugs: [slug], reference: reference || null, contentMode: contentMode || "write" });
      return { id: r.migration && r.migration.id, existing: !!r.existing };
    },
    migration: (id) => h.themeMigration().get(id),
    clientKeyOf: (repo) => h.clientKey(repo),
    // Only ever to TED's own events route, with the build tool's TED API token (as the Content agent): a
    // callback address from the request is never used, so a request cannot send our token elsewhere.
    async post(_url, ev) { await h.tedPost(ev); },   // server.js: tedPost(ev) → POST /api/page-agent/events
  });

  const ctxOf = (b) => ({ requestId: String(b.requestId || ""), tedClientId: b.tedClientId || null, repo: String(b.repo || ""), betaUrl: String(b.betaUrl || ""),
    callbackUrl: String(b.callbackUrl || ""), by: String(b.by || ""), text: String(b.text || ""), pages: Array.isArray(b.pages) ? b.pages : [] });
  const okRepo = (r) => /^G99agency\/[A-Za-z0-9._-]+$/.test(String(r || ""));

  /** Returns true when it handled the request. */
  async function handle(p, req, res, { readBody, json, query }) {
    if (!p.startsWith("/api/page-agent/")) return false;
    if (p === "/api/page-agent/elementor" && req.method === "GET") {
      const repo = query.get("repo");
      if (!okRepo(repo)) { json(res, 400, { error: "repo G99agency/<name> is required" }); return true; }
      const slugs = String(query.get("slugs") || "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 200);
      // beta (optional): pages with no elementor.json in the repo are scored from the live beta page.
      const beta = String(query.get("beta") || "");
      const betaUrl = /^https:\/\/[A-Za-z0-9.-]+(\/|$)/.test(beta) ? beta : "";
      const live = String(query.get("live") || "").split(",").map((s) => s.trim()).filter(Boolean);
      try { json(res, 200, { pages: await agent.scores(repo, slugs, { betaUrl, live }), checkedAt: new Date().toISOString() }); }
      catch (e) { json(res, 502, { error: e.message }); }
      return true;
    }
    if (p === "/api/page-agent/jobs" && req.method === "GET") {
      const repo = query.get("repo");
      json(res, 200, { jobs: agent.jobs().filter((j) => !repo || j.repo === repo) }); return true;
    }
    if ((p === "/api/page-agent/message" || p === "/api/page-agent/move") && req.method === "POST") {
      const b = JSON.parse(await readBody(req) || "{}");
      const ctx = ctxOf(b);
      if (!okRepo(ctx.repo) || !ctx.requestId || !ctx.tedClientId) { json(res, 400, { error: "requestId, tedClientId and repo G99agency/<name> are required" }); return true; }
      json(res, 202, { accepted: true });
      const run = p.endsWith("/move") ? agent.startMove(ctx, { slug: String(b.slug || ""), reference: b.reference || null, contentMode: b.contentMode || "write" }) : agent.message(ctx);
      Promise.resolve(run).catch((e) => h.log(`page-agent ${ctx.requestId} failed: ${e.message}`));
      return true;
    }
    const m = p.match(/^\/api\/page-agent\/jobs\/([A-Za-z0-9-]+)\/(ship|discard)$/);
    if (m && req.method === "POST") {
      if (m[2] === "ship") {   // shipping waits for WordPress (minutes): check, answer now, report through events
        // Check BEFORE starting: ship() marks the job "shipping" at once, so checking after it said 409 to a
        // ship that was in fact going ahead (local end-to-end run, 30 Nov 2026).
        const j = agent.jobs().find((x) => x.id === m[1]);
        if (!j) { json(res, 404, { error: "no such job" }); return true; }
        if (j.status !== "review") { json(res, 409, { error: `job is ${j.status}, not in review` }); return true; }
        json(res, 202, { accepted: true });
        agent.ship(m[1]).catch((e) => h.log("page-agent ship failed " + e.message));
        return true;
      }
      const out = await agent.discard(m[1]);
      json(res, out.status || 200, out.job ? { job: out.job } : { error: out.error }); return true;
    }
    json(res, 404, { error: "unknown page-agent route" }); return true;
  }

  return { agent, handle };
}

module.exports = { createWiring };
