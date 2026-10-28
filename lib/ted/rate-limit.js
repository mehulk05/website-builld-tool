"use strict";
// TED limits each API token (120/min, burst 60) and answers 429 with Retry-After (seconds) when the
// token is over. A rebuild makes many TED calls in a row (client info, the request's work, one call
// per design file), so a burst or a quick "Try again" runs into it. Client 2326, 2026-10-28: the client
// lookup got a 429 and the build tool reported "TED has no client 2326".
//
// withRetry(doFetch) calls doFetch() and, on a 429, waits as TED asks (default 5 s, at most 60 s per
// wait) and calls again, until maxWaitMs of waiting is spent. It returns the last Response either way;
// the caller decides what a final 429 means. Every other status is returned at once.

const DEFAULT_RETRY_MS = 5000;
const MAX_ONE_WAIT_MS = 60000;
const MAX_WAIT_MS = 60000;

const realSleep = (ms) => new Promise((res) => setTimeout(res, ms));

/** ms to wait for a 429 answer: its Retry-After in seconds, else the default. */
function waitFor(res) {
  const h = res && res.headers && typeof res.headers.get === "function" ? res.headers.get("retry-after") : null;
  const secs = Number(h);
  return Number.isFinite(secs) && secs > 0 ? Math.min(secs * 1000, MAX_ONE_WAIT_MS) : DEFAULT_RETRY_MS;
}

/**
 * @param {() => Promise<Response>} doFetch one TED call (a fresh one each time)
 * @param {{maxWaitMs?:number, sleep?:(ms:number)=>Promise<void>}} [opt]
 * @returns {Promise<Response>}
 */
async function withRetry(doFetch, opt = {}) {
  let left = opt.maxWaitMs ?? MAX_WAIT_MS;
  const sleep = opt.sleep || realSleep;
  for (;;) {
    const res = await doFetch();
    if (res.status !== 429) return res;
    const wait = waitFor(res);
    if (left < wait) return res;
    left -= wait;
    await sleep(wait);
  }
}

/** The message for a call TED still refused after waiting. */
const RATE_LIMITED = "TED is rate-limiting the build tool's token (HTTP 429, too many requests) — try again in a minute";

module.exports = { withRetry, waitFor, RATE_LIMITED, DEFAULT_RETRY_MS, MAX_WAIT_MS };
