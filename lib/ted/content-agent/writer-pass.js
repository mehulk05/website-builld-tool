"use strict";
// Content Agent "writing agent" switch (TED: Claude agent | G99 Writer).
// Claude always reads the site and decides WHAT changes (it can open files; the Writer cannot).
// With writer = "g99-writer", our own Writer model then writes the new words of each change.
// Every Writer text is gated; a text that fails keeps Claude's words and says why.

const WRITERS = ["claude", "g99-writer"];

/** "claude" unless TED asked for the G99 Writer by name. */
function writerOf(work) {
  const w = String((work && work.writer) || "").toLowerCase().trim();
  return WRITERS.includes(w) ? w : "claude";
}

const numbersIn = (s) => (String(s || "").match(/\d[\d,.:/-]*/g) || []).map((n) => n.replace(/[.,:/-]+$/, ""));

/**
 * Why a Writer text cannot replace Claude's, or "" when it can.
 * The Writer invents names and numbers when a prompt leaves gaps (writer-call.js), so: no number that is not in
 * the request, the old text or Claude's text; no more than twice Claude's length; never empty.
 */
function rejectWriterText(text, { after, before, asked }) {
  const t = String(text || "").trim();
  if (!t) return "empty reply";
  const known = new Set([...numbersIn(after), ...numbersIn(before), ...numbersIn(asked)]);
  const madeUp = numbersIn(t).filter((n) => !known.has(n));
  if (madeUp.length) return `made up ${madeUp.slice(0, 3).join(", ")}`;
  const limit = Math.max(40, String(after || "").length * 2);
  if (t.length > limit) return `too long (${t.length} > ${limit} characters)`;
  return "";
}

/** Short, single-task prompt: the Writer ignores long instruction lists (measured 2026-10-01). */
function prompt(change, { asked, rules }) {
  return [
    "Rewrite the NEW TEXT for one section of a medical practice's website.",
    "Keep every fact, name, number and link in it. Add no new facts. Reply with the rewritten text only.",
    rules ? `House rules (short):\n${String(rules).slice(0, 1500)}` : "",
    asked ? `What the client asked: ${String(asked).slice(0, 600)}` : "",
    change.before ? `OLD TEXT: ${change.before}` : "",
    `NEW TEXT: ${change.after}`,
  ].filter(Boolean).join("\n\n");
}

/**
 * Runs the Writer over each change that has new words. Mutates plan.changes[i].after / .writtenBy.
 * Returns { requested, used, kept, notes } for the job page and TED.
 */
async function writerPass(plan, { writerCall, available, asked = "", rules = "", log = () => {} }) {
  const out = { requested: "g99-writer", used: 0, kept: 0, notes: [] };
  const changes = (plan && plan.changes) || [];
  if (!available()) {
    changes.forEach((c) => { if (c.after) c.writtenBy = "claude"; });
    out.notes.push("G99 Writer is not configured (WRITER_API_KEY) — Claude wrote every change.");
    out.kept = changes.filter((c) => c.after).length;
    return out;
  }
  for (const c of changes) {
    if (!c.after) continue;
    try {
      const r = await writerCall([{ role: "user", content: prompt(c, { asked, rules }) }], { maxTokens: 800 });
      const why = rejectWriterText(r.text, { after: c.after, before: c.before, asked });
      if (why) { c.writtenBy = "claude"; out.kept++; out.notes.push(`${c.section || c.page || "change"}: kept Claude's words (${why})`); continue; }
      c.after = r.text.trim();
      c.writtenBy = "g99-writer";
      out.used++;
    } catch (e) {
      c.writtenBy = "claude"; out.kept++;
      out.notes.push(`${c.section || c.page || "change"}: kept Claude's words (Writer error: ${String(e.message || e).slice(0, 100)})`);
    }
    log(`${out.used + out.kept} of ${changes.filter((x) => x.after).length}`);
  }
  return out;
}

module.exports = { writerOf, writerPass, rejectWriterText, WRITERS };
