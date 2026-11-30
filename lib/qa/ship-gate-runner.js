"use strict";
// Runs the ship gate (./ship-gate.js) inside the build tool's jobs, and the repair loop around it.
//
//   const GATE = createGateRunner({ jobs, saveJobs, jobStep, enqueueEdit, resolveEditTarget, saveRows, onRepaired, onGaveUp });
//   const before = await GATE.before(liveUrl);                       // before the push
//   await GATE.afterShip(job, { step, liveUrl, repo, pages, before }); // after the deploy, before "done"
//   GATE.onEditDone(editJob);                                          // when any edit job ends
//
// A blocked ship ends as an error ("Ship gate: …") and, unless GATE_REPAIR=off, an edit job gets a repair brief
// that names only the failing checks. When that edit ships, the gate runs again on the same pages: a pass turns
// the ship back into done (onRepaired: TED is told "shipped"); after GATE_REPAIR_ROUNDS (3) it stays "needs
// attention" with the list. Every gate run is stored (saveRows) for the dashboard.

const G = require("./ship-gate");
const MG = require("../gitops/menu-guard");

function createGateRunner(deps) {
  const env = deps.env || process.env;
  const maxRounds = Math.max(0, Number(env.GATE_REPAIR_ROUNDS || 3));
  const repairOn = String(env.GATE_REPAIR || "on").toLowerCase() !== "off";
  const runGate = deps.runShipGate || G.runShipGate;
  const liveLinks = deps.liveHeaderLinks || MG.liveHeaderLinks;
  const log = deps.log || ((...a) => console.log("[ship-gate]", ...a));

  async function before(liveUrl) {
    try { return { headerLinks: await liveLinks(liveUrl) }; } catch (e) { return { headerLinks: [] }; }
  }

  /** What the gate stores on the job: no measurements (big), the checks and how to run it again. */
  const slim = (g) => ({ verdict: g.verdict, at: g.at, ms: g.ms, checks: g.checks.map(({ id, name, result, mode, detail, evidence }) => ({ id, name, result, mode, detail, evidence })) });

  function deployOf(job, o) {
    if (o.deploy) return o.deploy;
    if (o.noChanges) return { status: "none" };
    if (job.deployRejected) return { status: "rejected", error: job.deployRejected };
    if (job.deployUnconfirmed) return { status: "unconfirmed" };
    return { status: "success", commit: job.deployedSha || (job.pushed || {}).commit || null };
  }

  async function record(job, gate, round) {
    if (!deps.saveRows) return;
    try { await deps.saveRows({ jobId: job.draftId, jobType: job.type, repo: job.repo || (job.gate && job.gate.input.repo), siteUrl: job.liveUrl || (job.gate && job.gate.input.liveUrl), round, gate }); }
    catch (e) { log(`could not store gate rows for ${job.draftId}: ${e.message}`); }
  }

  /**
   * After a ship's deploy, before the job is marked done. Returns the gate; sets job.status = "error" when blocked.
   * o = { step, liveUrl, repo, pages:[{slug,url?,wpSlug?,isNew?,designUrl?}], before, noChanges, deploy, expectedPhone, menusDoc }
   */
  async function afterShip(job, o) {
    const base = String(o.liveUrl || "").replace(/\/+$/, "");
    const pages = (o.pages || []).map((p) => ({ slug: p.slug, isNew: !!p.isNew, designUrl: p.designUrl || null,
      url: p.url || (base ? base + (p.slug === "home" ? "/" : `/${p.wpSlug || p.slug}/`) : "") })).filter((p) => p.url);
    const input = { siteUrl: base, liveUrl: base, repo: o.repo || job.repo || "", pages, before: o.before || null, expectedPhone: o.expectedPhone || null, menusDoc: o.menusDoc || null };
    let gate;
    try { gate = await runGate({ ...input, deploy: deployOf(job, o) }, deps.gateDeps || {}); }
    catch (e) { log(`gate did not run for ${job.draftId}: ${e.message}`); job.agentWarnings = [...(job.agentWarnings || []), `Ship gate did not run: ${String(e.message || e).slice(0, 160)}`]; return null; }
    const d = G.describeGate(gate);
    job.gate = { ...slim(gate), input, rounds: [], repairJobs: [] };
    await record(job, gate, 0);
    if (deps.jobStep && o.step != null) deps.jobStep(job, o.step, "running", d.head);
    if (gate.warnings.length) job.agentWarnings = [...(job.agentWarnings || []), ...gate.warnings.map((c) => `Ship gate (warning) — ${c.name}: ${c.detail}`)];
    if (gate.verdict === "blocked") block(job, gate, 0);
    if (deps.saveJobs) deps.saveJobs();
    return gate;
  }

  function block(job, gate, round) {
    job.status = "error";
    job.needsAttention = true;
    job.error = `Ship gate: needs attention — ${gate.blockers.map((c) => `${c.name}: ${c.detail}`).join(" · ")}`.slice(0, 900);
    if (repairOn && round < maxRounds && G.repairBrief(gate)) startRepair(job, gate, round + 1);
    else if (deps.onGaveUp) Promise.resolve(deps.onGaveUp(job, gate, round)).catch((e) => log(`onGaveUp: ${e.message}`));
  }

  async function startRepairAsync(job, gate, round) {
    const target = deps.resolveEditTarget ? await deps.resolveEditTarget({ githubRepo: job.gate.input.repo, businessName: job.businessName, liveUrl: job.gate.input.liveUrl }) : {};
    const pagesLine = job.gate.input.pages.map((p) => p.url).join(", ");
    const edit = deps.enqueueEdit({
      jobId: `gate-${job.draftId}-r${round}`, siteId: job.gate.input.repo, businessName: job.businessName || "", githubRepo: job.gate.input.repo,
      liveUrl: job.gate.input.liveUrl, ...target,
      prompt: `${G.repairBrief(gate)}\nPages: ${pagesLine}\nThe shared header/footer templates and resources/menus.json may be changed when the failure is in them.`,
      forceApproval: false, source: "ship-gate", requestedBy: "Ship gate", gateOf: job.draftId, gateRound: round,
    });
    job.gate.repairJobs.push({ round, jobId: edit && edit.draftId, at: new Date().toISOString() });
    if (deps.jobStep) deps.jobStep(job, job.currentStep || 0, "running", `Ship gate: repair round ${round} queued (${edit && edit.draftId})`);
    if (deps.saveJobs) deps.saveJobs();
  }
  function startRepair(job, gate, round) {
    startRepairAsync(job, gate, round).catch((e) => {
      log(`repair round ${round} for ${job.draftId} not started: ${e.message}`);
      job.gate.repairJobs.push({ round, error: String(e.message || e).slice(0, 200) });
      if (deps.onGaveUp) Promise.resolve(deps.onGaveUp(job, gate, round - 1)).catch((e) => log(`onGaveUp: ${e.message}`));
      if (deps.saveJobs) deps.saveJobs();
    });
  }

  /** An edit job ended: if it was a gate repair, run the gate again on the original ship's pages. */
  async function onEditDone(edit) {
    const P = (edit && edit.payload) || {};
    if (!P.gateOf) return null;
    const job = deps.jobs.get(String(P.gateOf));
    if (!job || !job.gate) return null;
    const round = Number(P.gateRound) || 1;
    const deploy = edit.status === "done" ? { status: "success", commit: edit.deployedSha || null } : { status: "rejected", error: edit.error || "the repair did not ship" };
    let gate;
    try { gate = await runGate({ ...job.gate.input, deploy }, deps.gateDeps || {}); }
    catch (e) { log(`re-gate after round ${round} failed for ${job.draftId}: ${e.message}`); return null; }
    job.gate.rounds.push({ round, editJobId: edit.draftId, editStatus: edit.status, ...slim(gate) });
    job.gate.verdict = gate.verdict; job.gate.checks = slim(gate).checks; job.gate.at = gate.at;
    await record(job, gate, round);
    if (gate.verdict !== "blocked") {
      job.status = "done"; job.error = null; job.needsAttention = false; job.gateRepaired = round;
      if (deps.saveJobs) deps.saveJobs();
      if (deps.onRepaired) await Promise.resolve(deps.onRepaired(job, gate, round)).catch((e) => log(`onRepaired: ${e.message}`));
    } else {
      block(job, gate, round);
      if (deps.saveJobs) deps.saveJobs();
    }
    return gate;
  }

  return { before, afterShip, onEditDone, _internals: { deployOf, slim } };
}

module.exports = { createGateRunner };
