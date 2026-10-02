"use strict";
// Our own Writer model (writer.gogroth.com) — an OpenAI-compatible endpoint
// served by Ollama. Used for site copy, with Claude as the fallback.
//
// Measured 2026-10-01: it follows short, single-task prompts and ignores long
// instruction lists; it runs until max_tokens and invents names/addresses when
// the prompt leaves gaps. So callers keep prompts small and gate the output.

const BASE_URL = process.env.WRITER_BASE_URL || "https://writer.gogroth.com/v1";
// The server lists the id with a hyphen; "g99writer:latest" (as first handed over) 404s.
const MODEL = process.env.WRITER_MODEL || "g99-writer:latest";
const TIMEOUT_MS = Number(process.env.WRITER_TIMEOUT_MS) || 180000;

function available() { return !!process.env.WRITER_API_KEY; }

/**
 * One chat completion. Returns { text, finishReason, usage, ms }.
 * Retries once on network/5xx; a 4xx is a real error and is thrown as is.
 */
async function writerCall(messages, opts = {}) {
  if (!available()) throw new Error("writer: WRITER_API_KEY is not set");
  const body = JSON.stringify({
    model: opts.model || MODEL,
    messages,
    max_tokens: opts.maxTokens || 600,
    temperature: opts.temperature ?? 0.4,
  });
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    const started = Date.now();
    try {
      const res = await fetch(`${BASE_URL}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.WRITER_API_KEY}`, "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        const msg = `writer: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`;
        if (res.status < 500) throw Object.assign(new Error(msg), { fatal: true });
        throw new Error(msg);
      }
      const json = await res.json();
      const choice = json.choices[0];
      // Measured: ~1 call in 3 comes back with content "" and the actual copy in
      // message.reasoning (Ollama's think-tag parser misfiring on this model).
      const text = (choice.message.content || "").trim() || (choice.message.reasoning || "").trim();
      return { text, finishReason: choice.finish_reason, usage: json.usage, ms: Date.now() - started };
    } catch (e) {
      if (e.fatal) throw e;
      lastErr = e;
    }
  }
  throw lastErr;
}

module.exports = { writerCall, available, MODEL, BASE_URL };
