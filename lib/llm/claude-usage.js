"use strict";
// How much of the Claude subscription is used, so TED can warn before a Regenerate or a migration starts
// a job that would run into the limit.
//
// Anthropic puts the subscription's usage on every reply, as headers: the 5-hour window and the weekly
// window (utilization 0..1+, status allowed / allowed_warning / rejected, reset time), and the monthly
// overage / spend cap. The CLI does not show us those headers, so this asks once with the same
// credential the jobs use: one Messages call with max_tokens 1 on the smallest model. Under the limit it
// costs one output token; over it the reply is a 429 that still carries the headers and costs nothing.
// (Claude Code's own /api/oauth/usage needs the user:profile scope, which a setup-token does not have:
// measured 2026-10-13, HTTP 403 oauth_scope_insufficient.)
//
// It never refreshes the token. Refresh tokens are single-use and the CLI owns that (claude-credential.js):
// an expired access token means "unknown until the next job refreshes it", not a refresh from here.
const cred = require("./claude-credential");

const MODEL = process.env.CLAUDE_USAGE_PROBE_MODEL || "claude-haiku-4-5";
const WARN_AT = 0.8;

/** The access token of the stored credential (a whole grant or a bare token), and when it expires. */
function tokenOf(stored) {
  const s = String(stored || "").trim();
  if (!s) return { token: "", expiresAt: null };
  try {
    const g = JSON.parse(s);
    const o = (g && g[cred.ROOT]) || g || {};
    return { token: String(o.accessToken || ""), expiresAt: o.expiresAt ? Number(o.expiresAt) : null };
  } catch (e) {
    return { token: s, expiresAt: null };
  }
}

const num = (v) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const at = (v) => (num(v) ? new Date(num(v) * 1000).toISOString() : null);

/** The usage headers of one reply, as a plain reading. Pure: tests feed it a Headers-like map. */
function readingOf(get, httpStatus, now = new Date()) {
  const w = (name) => ({
    utilization: num(get(`anthropic-ratelimit-unified-${name}-utilization`)),
    status: get(`anthropic-ratelimit-unified-${name}-status`) || null,
    resetAt: at(get(`anthropic-ratelimit-unified-${name}-reset`)),
  });
  const fiveHour = w("5h"), sevenDay = w("7d"), overage = w("overage");
  overage.reason = get("anthropic-ratelimit-unified-overage-disabled-reason") || null;
  const any = fiveHour.status || sevenDay.status || overage.status;
  const r = {
    checkedAt: now.toISOString(), httpStatus,
    status: get("anthropic-ratelimit-unified-status") || null,     // the window that decides: allowed / rejected
    representative: get("anthropic-ratelimit-unified-representative-claim") || null,  // five_hour / seven_day
    resetAt: at(get("anthropic-ratelimit-unified-reset")),
    fiveHour, sevenDay, overage,
    known: !!any,
  };
  r.level = levelOf(r);
  return r;
}

/**
 * limit: a window is rejected (a job now fails or pauses); warn: a window at WARN_AT or more, or Anthropic
 * already says allowed_warning; ok otherwise; unknown when there is no reading.
 */
function levelOf(r) {
  if (!r || !r.known) return "unknown";
  const ws = [r.fiveHour, r.sevenDay];
  if (r.status === "rejected" || ws.some((w) => w.status === "rejected")) return "limit";
  if (ws.some((w) => (w.utilization || 0) >= WARN_AT || w.status === "allowed_warning")) return "warn";
  return "ok";
}

/**
 * @param {object} d
 * @param {Function} [d.loadGrant]  () => Promise<string> (default: the stored credential)
 * @param {Function} [d.fetch]      fetch (tests)
 * @param {Function} [d.save]       (reading) => Promise (the history DB)
 */
function createClaudeUsage(d = {}) {
  const load = d.loadGrant || (() => cred.loadGrant());
  const fetchFn = d.fetch || ((...a) => fetch(...a));
  let last = null;
  let timer = null;

  async function check() {
    const { token, expiresAt } = tokenOf(await load());
    let reading;
    if (!token) {
      reading = { checkedAt: new Date().toISOString(), known: false, level: "unknown", error: "no Claude credential is stored" };
    } else if (expiresAt && expiresAt < Date.now()) {
      reading = { checkedAt: new Date().toISOString(), known: false, level: "unknown",
        error: "the access token has expired; the next Claude job refreshes it, then this reads again" };
    } else {
      try {
        const r = await fetchFn("https://api.anthropic.com/v1/messages", { method: "POST",
          headers: { Authorization: `Bearer ${token}`, "anthropic-beta": "oauth-2025-04-20", "anthropic-version": "2023-06-01", "content-type": "application/json" },
          body: JSON.stringify({ model: MODEL, max_tokens: 1, system: "You are Claude Code, Anthropic's official CLI for Claude.", messages: [{ role: "user", content: "." }] }),
          signal: AbortSignal.timeout(20000) });
        try { await r.text(); } catch (e) { /* drained */ }
        reading = readingOf((k) => r.headers.get(k), r.status);
        if (!reading.known) reading.error = r.status === 401 ? "the access token was refused; the next Claude job refreshes it" : `no usage headers (HTTP ${r.status})`;
      } catch (e) {
        reading = { checkedAt: new Date().toISOString(), known: false, level: "unknown", error: `could not reach Anthropic: ${e.message}` };
      }
    }
    last = reading;
    if (d.save) await d.save(reading).catch((e) => console.warn("claude usage: could not store the reading:", e.message));
    return reading;
  }

  function start(everyMs = Number(process.env.CLAUDE_USAGE_EVERY_MS) || 10 * 60 * 1000) {
    if (timer) return;
    timer = setInterval(() => check().catch(() => {}), everyMs);
    check().catch(() => {});
  }
  function stop() { if (timer) clearInterval(timer); timer = null; }

  return { check, start, stop, last: () => last };
}

module.exports = { createClaudeUsage, readingOf, levelOf, tokenOf, WARN_AT };
