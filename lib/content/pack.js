"use strict";
// The content pack for one build: which model writes the site copy, and the
// per-section fallback to Claude.
//
// Modes (resolveMode — first one set wins: job payload, then CONTENT_SOURCE env,
// then writer-first):
//   claude        the old behaviour. No pack; the agent writes its own copy.
//   shadow        Writer and Claude both write every section and both are stored
//                 for comparison. The build is untouched — run it in the background.
//   writer-first  (default) the Writer writes each section. Per section:
//                   passes the gate          → Claude still reviews it ("reviewed"); the
//                                              Writer copy stands if that edit fails
//                   fails the gate           → Claude EDITS it (claude-edit.js: cut,
//                                              fix facts, style — no new content),
//                                              gate again
//                   empty / error, or the edit still fails → fresh Claude copy
//                 The pack is handed to the agent as the copy to use.
//
// Nothing here throws on a model failure: a section either gets copy or is
// marked with the error, so the Writer being down can never fail a build.

const { buildFacts } = require("./facts.js");
const { sectionsFor, textsOf } = require("./pack-schema.js");
const { writerSection } = require("./writer-gen.js");
const { claudeSection } = require("./claude-gen.js");
const { claudeEdit } = require("./claude-edit.js");
const { gate, preservation } = require("./gate.js");
const writer = require("../llm/writer-call.js");

const MODES = ["claude", "shadow", "writer-first"];

function resolveMode(payload) {
  // Beta site and service pages are written by Claude (Nov 2026). The G99 Writer runs only when this job
  // asks for it by name; the CONTENT_SOURCE env var no longer switches every build to it.
  const raw = String((payload && payload.contentSource) || "claude").toLowerCase().trim();
  const mode = MODES.includes(raw) ? raw : "claude";
  // Without a key there is no Writer to run: fall back rather than fail every section.
  if (mode !== "claude" && !writer.available()) return { mode: "claude", requested: mode, reason: "WRITER_API_KEY is not set" };
  return { mode, requested: raw };
}

/** Why the gate rejected Writer copy, in words for the job log and the page. */
function rejectReason(g, error) {
  if (error) return `Writer error: ${error}`;
  const out = [];
  if (g.madeUp.length) out.push("made up " + g.madeUp.map((d) => `${d.kind} "${d.value}"`).join(", "));
  if (g.overLimit.length) out.push("over the word limit in " + g.overLimit.join(", "));
  if (g.fieldsFilled < g.fieldsTotal) out.push(`${g.fieldsTotal - g.fieldsFilled} empty field(s)`);
  if (g.missingMentions.length) out.push("did not mention " + g.missingMentions.join(", "));
  if (g.echoed && g.echoed.length) out.push("copied the instructions into " + g.echoed.join(", "));
  if (g.duplicates && g.duplicates.length) out.push("repeated an earlier item in " + g.duplicates.join(", "));
  if (g.notQuestions && g.notQuestions.length) out.push("not a question in " + g.notQuestions.join(", "));
  if (g.stuffed && g.stuffed.length) out.push("keyword-stuffed " + g.stuffed.join(", "));
  if (g.offTopic && g.offTopic.length) out.push("the intro is not about the service");
  return out.join("; ") || "failed the gate";
}

async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

/**
 * Run the pack for one build.
 * @param {object} o
 *   mode       "shadow" | "writer-first"
 *   answers    G99 onboarding answers ({ question_key: value })
 *   siteText   flattened text of the client's existing site
 *   onSection  async (row) => void — called once per finished section (to store it)
 *   part       "core" | "services" (see sectionsFor); services = [{ name, slug }] for "services"
 *   log        (msg) => void
 * @returns {{ facts, sections, rows, pack }} pack = { [sectionId]: content } of the
 *   copy actually chosen (writer-first only; {} in shadow).
 */
async function runContentPack({ mode, answers, siteText = "", part, services, onSection, log = () => {}, parallel = 3 }) {
  const facts = buildFacts(answers, siteText);
  const sections = sectionsFor(facts, { part, services });
  const pack = {};

  const rows = await pool(sections, parallel, async (s) => {
    const row = { sectionId: s.id, page: s.page, mode };
    const safe = (p) => p.then((r) => r, (e) => ({ content: {}, parseOk: false, error: e.message }));

    // Shadow runs both side by side. Writer-first only pays for Claude when needed.
    const [w, c0] = await Promise.all([
      safe(writerSection(s, facts)),
      mode === "shadow" ? safe(claudeSection(s, facts)) : Promise.resolve(null),
    ]);
    const wg = gate(s, w, facts);
    let c = c0;
    if (mode === "writer-first") {
      // The Writer's copy is the content. Claude only aligns it to the rules;
      // it writes fresh copy only when there is nothing to align (empty/error)
      // or its own edit still fails the gate.
      const empty = w.error || textsOf(s, w.content).every(([, t]) => !String(t || "").trim());
      if (!empty && wg.pass) {
        // Passing the gate is not the same as good copy (measured 2026-10-02: passing sections had
        // text cut off mid-sentence and keyword-list headings). So Claude still reviews it; its edit
        // is used when it passes too, otherwise the Writer's passing copy stands.
        const e = await safe(claudeEdit(s, facts, w.content, wg));
        row.editMs = e.ms; row.editError = e.error || null;
        if (!e.error) {
          row.editedContent = e.content;
          row.editedGate = gate(s, { content: e.content, parseOk: true }, facts);
          row.preservation = preservation(s, w.content, e.content);
        }
        if (!e.error && row.editedGate.pass) { row.path = "reviewed"; row.usedSource = "edited"; pack[s.id] = e.content; }
        else { row.path = "writer"; row.usedSource = "writer"; pack[s.id] = w.content; }
      } else {
        row.fallbackReason = rejectReason(wg, w.error);
        if (!empty) {
          const e = await safe(claudeEdit(s, facts, w.content, wg));
          row.editMs = e.ms; row.editError = e.error || null;
          if (!e.error) {
            row.editedContent = e.content;
            row.editedGate = gate(s, { content: e.content, parseOk: true }, facts);
            row.preservation = preservation(s, w.content, e.content);
            if (row.editedGate.pass) { row.path = "edited"; row.usedSource = "edited"; pack[s.id] = e.content; }
          }
        }
        if (!row.usedSource) {
          // Nothing usable from the Writer (decision b: a failed edit also lands here).
          row.path = empty ? "fresh (writer empty)" : row.editError ? "fresh (edit error)" : "fresh (edit still failed)";
          c = await safe(claudeSection(s, facts));
          row.usedSource = c.error ? null : "claude";
          if (!c.error) pack[s.id] = c.content;
        }
      }
    }
    Object.assign(row, {
      writerContent: w.content, writerGate: wg, writerError: w.error, writerMs: w.ms,
      claudeContent: c ? c.content : null, claudeGate: c ? gate(s, c, facts) : null,
      claudeError: c ? c.error : null, claudeMs: c ? c.ms : null,
    });
    log(`content ${s.id}: writer ${wg.pass ? "pass" : "fail"}${row.path ? ` → ${row.path}` : ""}`
      + `${row.preservation ? ` (kept ${row.preservation.words}% words, ${row.preservation.phrases}% phrases)` : ""}`
      + `${row.fallbackReason && row.path !== "edited" ? ` (${row.fallbackReason})` : ""}`);
    if (onSection) { try { await onSection(row); } catch (e) { log(`content ${s.id}: could not store (${e.message})`); } }
    return row;
  });

  return { facts, sections, rows, pack };
}

module.exports = { resolveMode, runContentPack, rejectReason, MODES };
