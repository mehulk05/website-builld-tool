"use strict";
// Blind judging of Writer vs Claude copy for one section, and the 0-100 score.
// Shared by scripts/content-eval.js and the "Score" button on a job's content page.
//
// Judges see the two outputs as "A"/"B" in random order. Claude always judges;
// Gemini judges too when GEMINI_KEYS is set — two judges because Claude grading
// its own copy may favour it (in the 2026-10-01 eval it picked Claude 32/32,
// Gemini split 16/15).

const { claudeCallJSON } = require("../llm/claude-call.js");
const { factsText } = require("./facts.js");
const { textsOf } = require("./pack-schema.js");

const JUDGE_SCHEMA = {
  type: "object",
  properties: Object.fromEntries(["A", "B"].map((k) => [k, {
    type: "object",
    properties: {
      claims: { type: "array", items: { type: "object", properties: {
        claim: { type: "string" }, label: { type: "string", enum: ["supported", "unsupported", "contradicted"] },
      }, required: ["claim", "label"], additionalProperties: false } },
      tone: { type: "integer", minimum: 1, maximum: 5 },
      quality: { type: "integer", minimum: 1, maximum: 5 },
    },
    required: ["claims", "tone", "quality"], additionalProperties: false,
  }]).concat([["preferred", { type: "string", enum: ["A", "B", "tie"] }]])),
  required: ["A", "B", "preferred"], additionalProperties: false,
};

function judgePrompt(section, facts, a, b) {
  const show = (c) => textsOf(section, c).map(([p, t]) => `${p}: ${t || "(empty)"}`).join("\n");
  return [
    "You are grading website copy for a medical/aesthetic clinic against the facts it was given.",
    factsText({ ...facts, guidelines: "" }),
    "",
    `The copy is for: ${section.purpose}.`,
    "", "=== OUTPUT A ===", show(a), "", "=== OUTPUT B ===", show(b), "",
    "For EACH output:",
    "- claims: list every factual claim about the business (services, people, credentials, location, hours, prices, experience, results, awards). Skip pure marketing phrasing with no checkable content.",
    "  label each: supported (stated in the facts), unsupported (not in the facts — invented), contradicted (the facts say otherwise).",
    "- tone: 1-5, how well it fits a professional clinic website and the tone notes, if any.",
    "- quality: 1-5, clarity, grammar, persuasiveness, no repetition or rambling.",
    "preferred: which output you would publish, or tie.",
    "Reply with JSON only.",
  ].join("\n");
}

function geminiAvailable() { return !!(process.env.GEMINI_KEYS || process.env.GEMINI_API_KEY); }

async function geminiJSON(prompt) {
  const keys = String(process.env.GEMINI_KEYS || process.env.GEMINI_API_KEY).split(",").map((s) => s.trim()).filter(Boolean);
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  let lastErr;
  for (const key of keys) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0 } }),
        signal: AbortSignal.timeout(90000),
      });
      if (!r.ok) { lastErr = new Error(`gemini ${r.status}`); continue; }
      const d = await r.json();
      const t = d.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "";
      return JSON.parse(t.replace(/^```(json)?|```$/g, "").trim());
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

/** Both judges on one section. Returns { claude?: {writer, claude, preferred}, gemini?: …, errors[] }. */
async function judgeBoth(section, facts, writerC, claudeC, { gemini = geminiAvailable() } = {}) {
  const flip = Math.random() < 0.5;
  const [a, b] = flip ? [claudeC, writerC] : [writerC, claudeC];
  const prompt = judgePrompt(section, facts, a, b);
  const unflip = (j) => j && ({
    writer: flip ? j.B : j.A, claude: flip ? j.A : j.B,
    preferred: j.preferred === "tie" ? "tie" : ((j.preferred === "A") !== flip ? "writer" : "claude"),
  });
  const out = { errors: [] };
  const tasks = [claudeCallJSON([{ text: prompt }], JUDGE_SCHEMA).then((j) => (out.claude = unflip(j))).catch((e) => out.errors.push("claude: " + e.message))];
  if (gemini) tasks.push(geminiJSON(prompt).then((j) => (out.gemini = unflip(j))).catch((e) => out.errors.push("gemini: " + e.message)));
  await Promise.all(tasks);
  return out;
}

/**
 * 0-100 score for one output from its code gate and the judges' views of it.
 * fact 40% (judge claim labels, minus 20 per code-detected made-up detail),
 * instructions 20%, coverage 20%, tone+quality 20%.
 */
function score(g, judgeViews) {
  const views = judgeViews.filter(Boolean);
  const factJudge = views.length ? views.reduce((s, v) => {
    const c = v.claims || [];
    if (!c.length) return s + 100;
    const sup = c.filter((x) => x.label === "supported").length;
    const contra = c.filter((x) => x.label === "contradicted").length;
    return s + Math.max(0, 100 * (sup - contra) / c.length);
  }, 0) / views.length : null;
  const fact = Math.max(0, (factJudge ?? 100) - 20 * g.madeUp.length);
  const tq = views.length ? views.reduce((s, v) => s + ((v.tone + v.quality) / 10) * 100, 0) / views.length : null;
  const total = 0.4 * fact + 0.2 * g.instructionScore + 0.2 * g.coverageScore + 0.2 * (tq ?? 0);
  return { fact: Math.round(fact), factJudge: factJudge == null ? null : Math.round(factJudge), instructions: g.instructionScore,
    coverage: g.coverageScore, toneQuality: tq == null ? null : Math.round(tq), total: Math.round(total), gatePass: g.pass,
    madeUp: g.madeUp, unsupported: views.flatMap((v) => (v.claims || []).filter((c) => c.label !== "supported").map((c) => `${c.label}: ${c.claim}`)) };
}

module.exports = { judgeBoth, score, geminiAvailable, JUDGE_SCHEMA };
