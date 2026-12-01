// The design agent on TED's Website tab. TED sends a chat message for the pages a person picked; this
// decides what it asks for (router.js), does it, and posts every step back to TED as events:
//   { type: "message", text, card? }                   — a reply (card: check | ask-move | info)
//   { type: "job", job }                               — a job's state changed (steps, status, before/after)
// Jobs: "native" (make a new-design page 100% Elementor: native.js → review PR → Ship merges + deploys)
//       "move"   (old page → new design: the same theme-migration job the Move dialog starts)
// One active job per page. Nothing reaches the beta site before a person presses Ship (native), or
// before the migration's own checks pass (move — exactly as the dialog does today).
//
// deps: { readPageDoc(repo, slug) → doc|null, writePR(repo, files, title, body) → {prUrl, number, branch},
//         mergePR(repo, number) → {sha}, awaitDeploy(betaUrl, sha) → {ok, error?}, convertPage, call,
//         answer(question, facts) → string, migrate({clientKey, tedClientId, slug, reference, contentMode, by}) → {id, existing?, error?},
//         migration(id) → {status, pages:[{slug,status,reason}]}, post(callbackUrl, event), clientKeyOf(repo),
//         store: { load() → jobs[], save(jobs) }, log, now() }

const { decide } = require("./router");
const { scoreDoc, scoreHtml } = require("./score");
const { convertBlocks } = require("./native");

const NATIVE_STEPS = ["Read the page", "Find the blocks that are HTML", "Rebuild them as Elementor widgets", "Check words and the new score", "Open the change for your review"];
const MOVE_STEPS = ["Start the move", "Read the old page", "Fit the words into the new design", "Check words and sections", "Ship to the beta site"];
const ACTIVE = new Set(["running", "review", "shipping"]);

function createPageAgent(deps) {
  const log = deps.log || (() => {});
  const now = deps.now || (() => new Date().toISOString());
  let jobs = (deps.store && deps.store.load()) || [];
  let seq = jobs.reduce((m, j) => Math.max(m, Number(String(j.id).replace(/\D/g, "")) || 0), 0);
  const save = () => { try { deps.store && deps.store.save(jobs); } catch (e) { log("page-agent: save failed " + e.message); } };
  const emit = async (ctx, ev) => { try { await deps.post(ctx.callbackUrl, { requestId: ctx.requestId, tedClientId: ctx.tedClientId, ...ev }); } catch (e) { log("page-agent: event failed " + e.message); } };
  // Live progress for the waiting bubble in TED ("Reading your message"); replaced by the next status or reply.
  const status = (ctx, text) => emit(ctx, { type: "status", text });
  const say = (ctx, text, card) => emit(ctx, { type: "message", text, ...(card ? { card } : {}) });
  const pub = (j) => ({ id: j.id, kind: j.kind, slug: j.slug, repo: j.repo, status: j.status, step: j.step, steps: j.steps, error: j.error || null,
    before: j.before, after: j.after, changed: j.changed || [], prUrl: j.prUrl || null, migrationId: j.migrationId || null, createdAt: j.createdAt, updatedAt: j.updatedAt });
  const touch = async (j, patch) => { Object.assign(j, patch, { updatedAt: now() }); save(); await emit(j.ctx, { type: "job", job: pub(j) }); };
  const activeOn = (repo, slug) => jobs.find((j) => j.repo === repo && j.slug === slug && ACTIVE.has(j.status));

  // Score from the repo's elementor.json; a page with no file there (built before TED or outside it) is scored
  // from the live beta page instead (source "live"), so old-design and hand-built pages get a real number.
  // live: slugs to score from the live page even when the repo has a file (pages edited outside TED: the repo copy is stale;
  // Aivi's About: repo 65 widgets, live 80, 1 Dec 2026).
  async function scores(repo, slugs, { betaUrl = "", pathOf = (s) => (s === "home" ? "/" : `/${s}/`), live = [] } = {}) {
    const out = {};
    const one = async (slug) => {
      let doc = null;
      if (!(live.includes(slug) && betaUrl && deps.readLiveHtml)) { try { doc = await deps.readPageDoc(repo, slug); } catch (e) { doc = null; } }
      if (doc) { out[slug] = { ...scoreDoc(doc), source: "repo" }; return; }
      out[slug] = null;
      if (betaUrl && deps.readLiveHtml) {
        try { const html = await deps.readLiveHtml(betaUrl, pathOf(slug)); out[slug] = html ? scoreHtml(html) : null; } catch (e) { out[slug] = null; }
      }
    };
    // Six at a time: TED's table scores every page (44 on Aivi) and each live read is a page fetch.
    const queue = [...slugs];
    await Promise.all(Array.from({ length: Math.min(6, queue.length) }, async () => { while (queue.length) await one(queue.shift()); }));
    return out;
  }
  const nameOf = (pages, slug) => { const p = pages.find((x) => x.slug === slug); return (p && p.title) || slug; };
  const liveOf = (pages) => pages.filter((p) => p.outside).map((p) => p.slug);
  const pathsOf = (pages) => (s) => { const p = pages.find((x) => x.slug === s); return (p && p.path) || (s === "home" ? "/" : `/${s}/`); };

  function newJob(ctx, kind, slug) {
    seq += 1;
    const j = { id: "pa-" + seq, kind, slug, repo: ctx.repo, betaUrl: ctx.betaUrl, ctx, status: "running", step: 0,
      steps: kind === "native" ? NATIVE_STEPS : MOVE_STEPS, createdAt: now(), updatedAt: now(), by: ctx.by || "" };
    jobs.push(j); save();
    return j;
  }

  async function runNative(j) {
    try {
      const doc = await deps.readPageDoc(j.repo, j.slug);
      if (!doc) throw new Error("the page file was not found on the beta branch");
      const before = scoreDoc(doc);
      await touch(j, { step: 1, before: before.pct });
      const todo = before.blocks.filter((b) => b.kind === "html");
      if (!todo.length) { await touch(j, { status: "done", step: 4, after: before.pct }); await say(j.ctx, `${j.slug} is already ${before.pct}% Elementor. Nothing to change.`); return; }
      await touch(j, { step: 2 });
      const r = await convertBlocks(doc, todo.map((b) => b.id), { convertPage: deps.convertPage, call: deps.call, slug: j.slug, log });
      await touch(j, { step: 3, changed: r.changed });
      const okN = r.changed.filter((c) => c.ok).length;
      if (!okN) { await touch(j, { status: "failed", error: r.changed.map((c) => `${c.title}: ${c.why}`).join(" · ") }); await say(j.ctx, `I could not rebuild any block on ${j.slug} without losing words, so nothing changed. ${r.changed.map((c) => c.title + ": " + c.why).join(" · ")}`); return; }
      await touch(j, { step: 4 });
      const pr = await deps.writePR(j.repo, [{ path: `resources/pages/${j.slug}/elementor.json`, content: JSON.stringify(r.doc, null, 2) + "\n" }],
        `Design agent: ${j.slug} ${before.pct}% → ${r.after.pct}% Elementor`,
        `Rebuilt as native Elementor: ${r.changed.filter((c) => c.ok).map((c) => c.title).join(", ")}.\nKept as HTML: ${r.changed.filter((c) => !c.ok).map((c) => c.title + " (" + c.why + ")").join(", ") || "none"}.\nRequested in TED by ${j.by || "the design agent"}. Waiting for Ship in TED.`);
      await touch(j, { status: "review", step: 4, after: r.after.pct, prUrl: pr.prUrl, prNumber: pr.number, branch: pr.branch });
    } catch (e) {
      await touch(j, { status: "failed", error: String(e.message || e).slice(0, 300) });
      await say(j.ctx, `The job on ${j.slug} stopped: ${String(e.message || e).slice(0, 200)}. Nothing changed on the beta site.`);
    }
  }

  async function followMove(j) {
    const map = { pending: 1, running: 2, checked: 3, shipping: 4, shipped: 5, kept_old: 5, failed: 5 };
    for (let i = 0; i < 720; i++) {   // up to 2 h, every 10 s
      let m; try { m = await deps.migration(j.migrationId); } catch (e) { m = null; }
      const pg = m && (m.pages || []).find((p) => p.slug === j.slug);
      const st = pg ? pg.status : m ? m.status : null;
      if (st && map[st] !== undefined && map[st] - 1 !== j.step) await touch(j, { step: Math.min(map[st], 4) });
      if (st === "shipped") { await touch(j, { status: "shipped", step: 4 }); await say(j.ctx, `${j.slug} is in the new design on the beta site.`); return; }
      if (st === "kept_old" || st === "failed" || (m && ["cancelled", "failed"].includes(m.status))) {
        // The migration's reason can list dozens of gate lines: the job and the chat get its first line and a
        // count, the full list stays on the migration (local run 1 Dec 2026 overflowed the panel).
        const lines = String((pg && pg.reason) || (m && m.status) || "stopped").split("\n").map((s) => s.trim()).filter(Boolean);
        const brief = lines[0].replace(/:$/, "").slice(0, 200) + (lines.length > 1 ? ` (${lines.length - 1} problem${lines.length > 2 ? "s" : ""} found)` : "");
        await touch(j, { status: "failed", error: brief });
        await say(j.ctx, `The move of ${j.slug} did not finish: ${brief}. The page keeps its old design.`); return;
      }
      await new Promise((r) => setTimeout(r, deps.pollMs || 10000));
    }
  }

  return {
    jobs: () => jobs.map(pub),
    scores,

    /** One chat message from TED. Answers right away (202); the rest arrives as events. */
    async message(ctx) {
      const pages = (ctx.pages || []).filter((p) => p && p.slug);
      // Claude reads the message; decide() checks its answer against the ticked pages. If Claude can't be
      // asked, say so: never fall back to guessing which page or action was meant.
      await status(ctx, "Reading your message");
      let intent;
      try { intent = await deps.intent(ctx.text, pages); } catch (e) { intent = null; log(`page-agent ${ctx.requestId}: intent failed ${e.message}`); }
      if (!intent) return say(ctx, "I couldn't read that message just now (Claude did not answer). Nothing was started. Please send it again.");
      const d = decide(intent, pages);
      const r = { ...d, slug: d.slugs[0] || null };
      log(`page-agent ${ctx.requestId}: "${String(ctx.text).slice(0, 60)}" → ${r.action} ${d.slugs.join(",")}`);
      if (r.action === "ask") return say(ctx, d.text);
      if (r.action === "check") {
        await status(ctx, `Checking ${d.slugs.map((s) => nameOf(pages, s)).join(", ")} on the beta site`);
        const all = await scores(ctx.repo, d.slugs, { betaUrl: ctx.betaUrl, pathOf: pathsOf(pages), live: liveOf(pages) });
        for (const slug of d.slugs) {
          const s = all[slug], n = nameOf(pages, slug);
          if (!s) await say(ctx, `I could not open ${n} on the beta site, so I can't score it. It may not be published.`);
          else if (s.stub) await say(ctx, `${n} is a placeholder page with no content yet, so there is nothing to score. Build or move it first.`, { kind: "check", slug, ...s });
          else await say(ctx, `${n} is ${s.pct}% native Elementor${s.source === "live" ? " (read from the live page)" : ""}.`, { kind: "check", slug, ...s });
        }
        return null;
      }
      if (r.action === "native") {
        const busy = activeOn(ctx.repo, r.slug);
        if (busy) return say(ctx, `${r.slug} already has a job (${busy.kind}, ${busy.status}). One job at a time per page.`, { kind: "info", jobId: busy.id });
        // A page with no elementor.json in the repo (built before TED or outside it) cannot be changed by a PR:
        // say what its blocks are and how to fix them, instead of starting a job that cannot work.
        await status(ctx, `Checking ${nameOf(pages, r.slug)} on the beta site`);
        const sc = (await scores(ctx.repo, [r.slug], { betaUrl: ctx.betaUrl, pathOf: pathsOf(pages), live: liveOf(pages) }))[r.slug];
        const n = nameOf(pages, r.slug);
        if (!sc) return say(ctx, `I could not open ${n} in the repo or on the beta site, so nothing was started.`);
        if (sc.stub) return say(ctx, `${n} is a placeholder page with no content yet, so there is nothing to convert. Build or move it first.`, { kind: "check", slug: r.slug, ...sc });
        if (sc && sc.source === "live") {
          if (!sc.html) return say(ctx, `${n} is already ${sc.pct}% native Elementor (read from the live page). Nothing to change.`, { kind: "check", slug: r.slug, ...sc });
          return say(ctx, `${n} is ${sc.pct}% native Elementor, with ${sc.html} HTML block${sc.html > 1 ? "s" : ""}. It was built outside TED, so its Elementor file is not in the repo and I can't change it with a reviewed PR. Fix the blocks below in the WordPress editor, or move the page to the new design, which rebuilds it in native Elementor.`, { kind: "check", slug: r.slug, ...sc });
        }
        if (sc && !sc.html) return say(ctx, `${n} is already ${sc.pct}% native Elementor. Nothing to change.`, { kind: "check", slug: r.slug, ...sc });
        await status(ctx, `Starting the job on ${n}`);
        const j = newJob(ctx, "native", r.slug);
        await touch(j, {});
        runNative(j);
        return null;
      }
      if (r.action === "move") {
        const busy = activeOn(ctx.repo, r.slug);
        if (busy) return say(ctx, `${r.slug} already has a job (${busy.kind}, ${busy.status}). One job at a time per page.`, { kind: "info", jobId: busy.id });
        return say(ctx, `Before I move ${r.slug}, two choices. They are prefilled from your page templates.`, { kind: "ask-move", slug: r.slug });
      }
      if (r.action === "answer" && d.text) return say(ctx, d.text);
      await status(ctx, "Looking at the pages you picked");
      const facts = await scores(ctx.repo, pages.map((p) => p.slug), { betaUrl: ctx.betaUrl, pathOf: pathsOf(pages), live: liveOf(pages) }).catch(() => ({}));
      await status(ctx, "Writing an answer");
      let text;
      try { text = await deps.answer(ctx.text, { pages, scores: facts }); } catch (e) { text = ""; }
      return say(ctx, text || "I can check a page's Elementor %, make a new-design page 100% Elementor, or move an old page to the new design.");
    },

    /** The person answered the move card: start the same migration the Move dialog starts. */
    async startMove(ctx, { slug, reference = null, contentMode = "write" }) {
      const busy = activeOn(ctx.repo, slug);
      if (busy) return say(ctx, `${slug} already has a job (${busy.kind}, ${busy.status}).`, { kind: "info", jobId: busy.id });
      const j = newJob(ctx, "move", slug);
      await touch(j, {});
      let m;
      try { m = await deps.migrate({ clientKey: deps.clientKeyOf(ctx.betaUrl || ctx.repo), tedClientId: ctx.tedClientId, slug, reference, contentMode, by: ctx.by }); }
      catch (e) { m = { error: e.message }; }
      if (!m || m.error) { await touch(j, { status: "failed", error: (m && m.error) || "could not start" }); return say(ctx, `The move did not start: ${(m && m.error) || "unknown error"}.`); }
      if (m.existing) { await touch(j, { status: "failed", error: "another move is running for this client" }); return say(ctx, "Another move is already running for this client. I'll be able to start this one when it finishes."); }
      await touch(j, { migrationId: m.id, step: 1 });
      followMove(j);
      return null;
    },

    /** Ship a native job in review: merge its PR, wait for WordPress, measure the page again. */
    async ship(id) {
      const j = jobs.find((x) => x.id === id);
      if (!j) return { error: "no such job", status: 404 };
      if (j.status !== "review") return { error: `job is ${j.status}, not in review`, status: 409 };
      await touch(j, { status: "shipping" });
      try {
        const m = await deps.mergePR(j.repo, j.prNumber);
        const d = await deps.awaitDeploy(j.betaUrl, m && m.sha, j.repo);
        if (d && d.ok === false) throw new Error(d.error || "WordPress did not deploy the change");
        const s = (await scores(j.repo, [j.slug]))[j.slug];
        await touch(j, { status: "shipped", after: s ? s.pct : j.after });
        await say(j.ctx, `${j.slug} is on the beta site at ${s ? s.pct : j.after}% Elementor.`);
      } catch (e) {
        await touch(j, { status: "failed", error: String(e.message || e).slice(0, 300) });
        await say(j.ctx, `Shipping ${j.slug} failed: ${String(e.message || e).slice(0, 200)}. The pull request is still open: ${j.prUrl}`);
      }
      return { job: pub(j) };
    },

    /** Discard a native job in review: close its PR; the beta site never changed. */
    async discard(id) {
      const j = jobs.find((x) => x.id === id);
      if (!j) return { error: "no such job", status: 404 };
      if (j.status !== "review") return { error: `job is ${j.status}, not in review`, status: 409 };
      try { if (deps.closePR) await deps.closePR(j.repo, j.prNumber); } catch (e) { log("page-agent: close PR failed " + e.message); }
      await touch(j, { status: "discarded" });
      await say(j.ctx, `Discarded. ${j.slug} on the beta site did not change.`);
      return { job: pub(j) };
    },
  };
}

module.exports = { createPageAgent, NATIVE_STEPS, MOVE_STEPS };
