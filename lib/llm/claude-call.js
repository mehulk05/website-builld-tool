"use strict";
// Claude, through the Claude Code CLI in headless mode.
//
// Why the CLI and not @anthropic-ai/sdk
// -------------------------------------
// The SDK talks to the Messages API with a Console key, which is metered
// billing — the thing this provider exists to avoid. Growth99 pays for a Claude
// Max plan whose model usage is included, and a `claude setup-token` credential
// read by the CLI is Anthropic's documented way to spend it without a browser.
// Anthropic's own guidance for languages without an Agent SDK is to run the CLI
// as a subprocess with --print and --output-format json; this is that, exactly.
//
// A subscription token is NOT sent to the Messages API here. That would be using
// a CLI credential somewhere it was not issued for.
//
// Signature-compatible with geminiCall(parts, opts) on purpose: the adapter in
// claude-parts.js absorbs the wire-format difference, so no call site changes.

const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { toUserTurn, cleanModelOutput } = require("./claude-parts.js");
const cred = require("./claude-credential.js");
const { safeEnv } = require("./child-env.js");

const BIN = process.env.CLAUDE_BIN || "claude";

// A tier alias, not a pinned id. This is the answer to "will the model released
// next month work here": `sonnet` resolves to whatever the current Sonnet is on
// the day the CLI runs, where a dated id ages out and needs a deploy.
const DEFAULT_MODEL = process.env.CLAUDE_MODEL || "opus";

// Turns the agent harness into a completion endpoint. See the note at its use.
// Format-neutral on purpose. An earlier version ended with an HTML-specific
// instruction, and that one sentence was enough to pull a JSON call site into
// prose — composeBrandKit received "one primary…" where it expected an object and
// the build died at step 2. The rule is "emit exactly the format that was asked
// for", never a named format.
const ARTIFACT_ONLY = "You are a text-generation endpoint, not an agent. Return ONLY the "
  + "requested artifact as your message text. Never use tools. Never write, create or edit "
  + "files. Never describe, summarise or announce what you produced, never ask a question, "
  + "and never add commentary before or after it. Your entire reply IS the artifact, in "
  + "exactly the format the request asks for: if it asks for JSON, reply with only the JSON "
  + "value; if it asks for an HTML document, reply with only the document. Emit nothing else.";

// Raised from 120s on measured evidence — see the note where it is applied.
const DEFAULT_TIMEOUT_MS = Number(process.env.CLAUDE_TIMEOUT_MS) || 300000;

// The CLI is run somewhere with no project files. Run it in the repo and it
// picks up this project's CLAUDE.md and .claude/ settings, which would quietly
// change the prompt for every build.
const WORK_DIR = path.join(os.tmpdir(), "g99-claude-work");
const CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(os.tmpdir(), "g99-claude-config");

/**
 * The command that actually starts the CLI.
 *
 * On Windows the npm global install is `claude.cmd`, and spawn() without a shell
 * does not apply PATHEXT — so a CLI that works perfectly in a terminal reports
 * "not on PATH" here. Resolving the real file is the fix; running through a
 * shell would be the other one, and that puts a free-text system prompt on a
 * command line, which is not worth it.
 */
function resolveBin() {
  if (path.isAbsolute(BIN) && fs.existsSync(BIN)) return BIN;

  const isFile = (f) => { try { return fs.existsSync(f) && fs.statSync(f).isFile(); } catch { return false; } };
  const dirs = String(process.env.PATH || "").split(path.delimiter).filter(Boolean);

  if (process.platform === "win32") {
    // What npm puts on PATH is claude.cmd, a shim — and since the fix for
    // CVE-2024-27980 Node refuses to spawn a .cmd without shell:true, which
    // fails as "spawn EINVAL". The package's real entry is a native .exe, so
    // prefer that and the shell never enters the picture.
    for (const dir of dirs) {
      const real = path.join(dir, "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
      if (isFile(real)) return real;
    }
    for (const dir of dirs) {
      for (const ext of [".exe", ".com"]) {
        if (isFile(path.join(dir, BIN + ext))) return path.join(dir, BIN + ext);
      }
    }
    return null;
  }

  for (const dir of dirs) {
    if (isFile(path.join(dir, BIN))) return path.join(dir, BIN);
  }
  return null;
}

/**
 * Whether the binary exists at all. Cached, because this hits the filesystem —
 * but checked again when the cached file has gone. The CLI updates itself in
 * place: on 30 September it renamed its claude.exe to claude.exe.old.<ts>
 * mid-run and every later call failed "spawn … ENOENT" until a restart.
 */
let resolved;
function binPath() {
  if (resolved === undefined || (resolved && !fs.existsSync(resolved))) resolved = resolveBin();
  return resolved;
}
function hasBinary() {
  return Boolean(binPath());
}

/**
 * Whether this provider can serve right now.
 *
 * A missing binary or a missing credential is not a failure — the chain simply
 * skips Claude and Gemini serves, exactly as it does today. That is why this is
 * a question and not an exception.
 */
// Cached briefly: this is asked before every AI call, and the uncached answer
// costs a NocoDB round trip. Short enough that storing a credential takes effect
// without a restart.
let availableAt = 0, availableWas = false;
const AVAILABLE_TTL_MS = 60000;

async function available() {
  if (!hasBinary()) return false;
  if (AMBIENT) return true;
  if (Date.now() - availableAt < AVAILABLE_TTL_MS) return availableWas;
  availableWas = Boolean(await cred.loadGrant()) || Boolean(process.env.ANTHROPIC_API_KEY);
  availableAt = Date.now();
  return availableWas;
}

// Use whatever login the CLI already has, and manage no credential at all.
//
// For a developer running the tool on their own machine, where Claude Code is
// already signed in: the CLI refreshes its own credential exactly as it does
// when used by hand, and nothing here reads or rewrites it. Deliberately opt-in,
// because on a server "whatever login happens to be there" is not a credential
// policy — and because this path must never be what production silently lands on.
//
// SMOKE TESTS ONLY, and the reason is worth stating. Ambient means the CLI also
// loads the developer's own ~/.claude — their CLAUDE.md and their hooks. A
// personal instruction as ordinary as "append a footer to every reply" then
// lands inside what a call site is about to JSON.parse, and the build fails on
// output the model was told to produce. Measured, not feared: it happened on the
// first run of this provider. The managed path sets CLAUDE_CONFIG_DIR to an
// isolated directory, which is what keeps user memory and hooks out.
const AMBIENT = process.env.CLAUDE_USE_AMBIENT === "1";

/**
 * The environment the CLI runs in.
 *
 * maxOutputTokens is honoured here rather than dropped. There is no command-line
 * flag for it, which is why this was first written off as unsupported — but the
 * CLI reads CLAUDE_CODE_MAX_OUTPUT_TOKENS, and the difference is not academic:
 * designgen rejects any page under 14kb, and the same prompt produced 4.5kb with
 * the default cap and 21kb with it raised. Left unset, every generated page
 * failed that check three times and took the build down with it.
 */
function childEnv(grant, opts = {}) {
  const cap = Number(opts.maxOutputTokens);
  const withCap = (e) => {
    if (Number.isFinite(cap) && cap > 0) e.CLAUDE_CODE_MAX_OUTPUT_TOKENS = String(Math.min(Math.round(cap), 64000));
    return e;
  };
  // Ambient: leave CLAUDE_CONFIG_DIR alone so the CLI finds its own login, and
  // touch neither credential variable. Developer smoke tests only — it hands the
  // whole process environment over, which is why it is opt-in.
  if (AMBIENT) return withCap({ ...process.env });
  // Only the variables the CLI and its tools need (lib/llm/child-env.js). The server
  // environment holds the deploy's secrets, and an agent reading client websites must not see them.
  const env = withCap({ ...safeEnv(), CLAUDE_CONFIG_DIR: CONFIG_DIR });
  if (cred.isWholeGrant(grant)) {
    // Neither variable. Both override the credentials file, and overriding it is
    // precisely what removes the refresh token from the picture — which is the
    // whole reason the grant is stored as a file.
  } else if (grant) {
    // A bare setup-token. Works until it expires, then stays dead — see
    // claude-credential.js. Supported so a token can prove the path before the
    // whole grant is wired up.
    env.CLAUDE_CODE_OAUTH_TOKEN = grant;
    // Left out, not blanked: the CLI treats a set-but-empty variable as set in
    // some paths, and an empty key outranking a good token is a failure worth
    // one line to prevent.
  } else {
    // No stored grant: the API key fallback, passed exactly as the environment had it.
    for (const k of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"]) {
      if (process.env[k] !== undefined) env[k] = process.env[k];
    }
  }
  return env;
}

/**
 * The useful sentence out of a failed run.
 *
 * A non-zero exit still prints stream-json, so the raw stdout starts with the
 * session's init object — a wall of ids and paths with the actual reason buried
 * behind it, or absent. Reported verbatim it reads as "claude exited 1:
 * {"type":"system"...", which tells an operator nothing and is how a dead
 * credential goes unfixed while every build quietly runs on Gemini.
 */
function whatWentWrong(stdout, stderr) {
  const said = [];
  for (const line of String(stdout).split("\n")) {
    const t = line.trim();
    if (!t.startsWith("{")) { if (t) said.push(t); continue; }
    try {
      const o = JSON.parse(t);
      if (o.type === "system" && o.subtype === "init") continue;   // the wall of ids
      const m = o.error || o.message || o.result || o.subtype;
      if (typeof m === "string" && m.trim()) said.push(m.trim());
    } catch { if (t) said.push(t); }
  }
  const stderrText = String(stderr).trim();
  const best = stderrText || said.join(" ").trim() || String(stdout).trim();
  return best.slice(0, 220) || "no output";
}

// Live CLI processes, each with the job that started it (setTagSource), so Stop can end a job's
// Claude call at once instead of waiting minutes for it to finish (TED feedback, 2026-10-13: a
// cancelled tone change kept the page busy for 20+ minutes).
const LIVE = new Map();
let tagOf = () => null;
/** Where run() reads the current job's id from (server.js: the job context). */
function setTagSource(fn) { tagOf = typeof fn === "function" ? fn : () => null; }
/** Kills every CLI process started for this tag; returns how many. */
function killTagged(tag) {
  if (tag == null) return 0;
  let n = 0;
  for (const [child, t] of LIVE) if (t === tag) { try { child.kill("SIGKILL"); n++; } catch { /* already gone */ } }
  return n;
}

/** Runs the CLI once and returns its stdout. */
function run(args, stdin, env, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(binPath(), args, { cwd: WORK_DIR, env, windowsHide: true });
    let tag = null;
    try { tag = tagOf(); } catch { /* no job context */ }
    LIVE.set(child, tag);
    child.on("exit", () => LIVE.delete(child));
    let out = "", err = "", done = false;

    const timer = setTimeout(() => {
      done = true;
      child.kill("SIGKILL");
      reject(new Error(`claude → no response in ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("error", (e) => { if (!done) { done = true; clearTimeout(timer); reject(new Error(`claude could not start: ${e.message}`)); } });
    child.on("close", (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`claude exited ${code}: ${whatWentWrong(out, err)}`));
      resolve(out);
    });

    child.stdin.on("error", () => { /* a CLI that died early closes the pipe; the close handler reports it */ });
    child.stdin.end(stdin);
  });
}

/**
 * The text out of a stream-json run.
 *
 * Output arrives as one JSON object per line rather than a single document; the
 * final `result` envelope is the same one --output-format json would have
 * produced on its own.
 */
function lastResult(stdout) {
  let envelope = null;
  for (const line of String(stdout).split("\n")) {
    const t = line.trim();
    if (!t.startsWith("{")) continue;
    try {
      const obj = JSON.parse(t);
      if (obj && obj.type === "result") envelope = obj;
    } catch { /* a partial line is not worth failing over */ }
  }
  if (!envelope) throw new Error(`claude did not return a result envelope: ${String(stdout).trim().slice(0, 200)}`);
  if (envelope.is_error || envelope.subtype === "error") {
    throw new Error(`claude reported an error: ${String(envelope.result || envelope.subtype).slice(0, 200)}`);
  }
  const text = typeof envelope.result === "string" ? envelope.result : "";
  if (!text.trim()) throw new Error("claude returned an empty result");
  return text;
}

/**
 * A sign-in prompt means the credential was not accepted. Say so, rather than
 * letting "claude exited 1" stand for it.
 */
function explain(message) {
  if (/sign in|login|authenticate|oauth|401/i.test(message)) {
    return message + " — the stored Claude credential was not accepted. A token from "
      + "'claude setup-token' (or a whole credentials blob) needs to be stored again.";
  }
  return message;
}

/**
 * Same shape as geminiCall: takes Gemini parts, returns the model's text.
 *
 * opts.temperature is accepted and ignored (no CLI flag). opts.maxOutputTokens
 * headless CLI exposes no flag for either. Call sites pass them for Gemini and
 * there is nothing useful to do with them here; silently accepting them is what
 * keeps the signature identical.
 */
async function claudeCallRaw(parts, opts = {}) {
  if (!hasBinary()) throw new Error(`claude: '${BIN}' is not on PATH`);

  fs.mkdirSync(WORK_DIR, { recursive: true });

  // The stored grant outranks ANTHROPIC_API_KEY deliberately. A Console key
  // works here — the CLI reads it fine — but it is metered billing, which is the
  // thing this provider exists to avoid. A stale key left in .env silently
  // moving every build onto per-token billing is a bill nobody goes looking for,
  // so the subscription wins whenever it is available.
  const grant = AMBIENT ? "" : await cred.loadGrant();
  if (!grant && !AMBIENT && !process.env.ANTHROPIC_API_KEY) throw new Error("claude: no credential stored");
  if (!grant && !AMBIENT) console.warn("claude: no subscription grant stored — falling back to ANTHROPIC_API_KEY (metered billing)");

  const args = [
    "--print",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    // Required alongside streamed output: without it the invocation is rejected
    // before a model is ever reached.
    "--verbose",
    // No tools by default. This is text generation, and a coding agent with file
    // and shell access has no business running inside a build worker.
    //
    // opts.tools lets one call site opt in — a comma-separated list from the
    // built-in set, never "default". The caller owns the blast radius: give it
    // the narrowest set that does the job, and a working directory it may ruin.
    "--tools", opts.tools || "",
    "--model", opts.claudeModel || DEFAULT_MODEL,
  ];
  // Nobody is here to answer a prompt, so anything that would ask is denied
  // rather than left hanging. "dontAsk" is the right default for a build worker
  // — but it denies Write too, so a call whose deliverable IS a file has to ask
  // for "acceptEdits" explicitly and own that choice.
  // --permission-prompts is NOT sent. It is the documented way to say "nobody is
  // here to answer", but this CLI build rejects it as an unknown option, and a
  // flag that kills the process is worse than the thing it guards against. In a
  // --print run there is no permission host anyway, so anything that would
  // prompt is already denied; opts.timeoutMs is the backstop.
  if (opts.tools) args.push("--permission-mode", opts.permissionMode || "dontAsk");
  if (opts.addDir) args.push("--add-dir", opts.addDir);
  // Pre-approved tool patterns for a call that needs one narrow command — "Bash(node:*)" for an agent that
  // runs its own build and check scripts (lib/oneshot). Anything else still falls under permissionMode.
  if (opts.allowedTools) args.push("--allowedTools", opts.allowedTools);
  // Always prepended, because the CLI is an agent harness and every call site
  // here wants a completion endpoint. Asked to "build the Home page", Claude's
  // natural shape is to write a file and report back — and with tools disabled it
  // still follows that shape, narrating a write that never happened. designgen
  // then receives "Home page built at index.html — full-bleed hero, …" where it
  // expected a document, scores it as 1kb and rejects it three times.
  //
  // Measured on the identical page prompt: 1,961 chars without this, 22,663 with.
  // The prompts themselves are fine — they were written for an API that simply
  // answers, and this is what tells the CLI to behave like one.
  // ARTIFACT_ONLY turns the agent harness into a completion endpoint, and it
  // says in so many words "never use tools" — so it cannot be sent to a call
  // that was given tools on purpose. A tool-enabled call is agentic by
  // definition: it reports what it did, and its deliverable is on disk.
  const sys = [opts.tools ? "" : ARTIFACT_ONLY, opts.system && String(opts.system)].filter(Boolean).join("\n\n");
  args.push("--system-prompt", sys);

  const turn = toUserTurn(parts);
  const env = childEnv(grant, opts);
  const whole = cred.isWholeGrant(grant);
  // 120s was measured to be too low, and it gets worse as the input gets richer:
  // the design-brief call finished in ~20s against an empty scrape and timed out
  // against a real one. A floor rather than a replacement, so a call site asking
  // for longer still gets what it asked for.
  const timeoutMs = Math.max(opts.timeoutMs || 0, DEFAULT_TIMEOUT_MS);

  // Serialised only when a rotation is possible. A bare token or an API key
  // cannot rotate, so those calls run concurrently as before.
  const invoke = async () => {
    if (whole) cred.writeCredentialFile(CONFIG_DIR, grant);
    try {
      return cleanModelOutput(lastResult(await run(args, turn, env, timeoutMs)));
    } finally {
      if (whole) {
        const rotated = cred.rotatedGrant(CONFIG_DIR, grant);
        if (rotated) await cred.saveGrant(rotated);
      }
    }
  };

  try {
    return whole ? await cred.serialise(invoke) : await invoke();
  } catch (e) {
    throw new Error(explain(e.message));
  }
}

/**
 * Same as claudeCall, but the response is constrained to a JSON Schema at the
 * CLI level instead of asked for in prose.
 *
 * croAudit() used to say "Return ONLY valid JSON" and then regex out the first
 * `{...}` and JSON.parse it — and it broke on a different byte position every
 * time it broke (124, 2528, mid-"weaknesses"), which is what a model
 * occasionally drifting off strict JSON while writing a few thousand words of
 * prose-shaped findings looks like. `--json-schema` moves the guarantee from
 * "the prompt asked nicely" to "the CLI will not hand back anything else" —
 * it does not patch one failure shape, it removes the class.
 *
 * @param {Array} parts        same shape as claudeCall
 * @param {object} jsonSchema  a JSON Schema object — the response's structured_output must match it
 * @param {object} [opts]      same as claudeCall
 * @returns {object} the parsed structured_output — never a string to re-parse
 */
async function claudeCallJSONRaw(parts, jsonSchema, opts = {}) {
  if (!hasBinary()) throw new Error(`claude: '${BIN}' is not on PATH`);
  fs.mkdirSync(WORK_DIR, { recursive: true });

  const grant = AMBIENT ? "" : await cred.loadGrant();
  if (!grant && !AMBIENT && !process.env.ANTHROPIC_API_KEY) throw new Error("claude: no credential stored");

  // The CLI itself refuses the pairing claudeCall() uses: "--input-format=
  // stream-json requires output-format=stream-json." --json-schema needs the
  // single-envelope "json" output, which only pairs with plain-text input —
  // so this path sends the prompt as stdin text, not a stream-json turn.
  // Cost: an inline_data (image) part cannot ride along this way. Every
  // current call site sends text only; if that changes, this needs revisiting.
  const imageParts = (parts || []).filter((p) => p && (p.inlineData || p.inline_data));
  if (imageParts.length) throw new Error("claudeCallJSON: image parts are not supported with --output-format json (text-only input)");
  const promptText = (parts || []).map((p) => p && p.text).filter(Boolean).join("\n");

  const args = [
    "--print",
    // --input-format omitted: "text" is the default, and the only format
    // --output-format json accepts.
    "--output-format", "json",
    "--verbose",
    "--tools", "",
    "--model", opts.claudeModel || DEFAULT_MODEL,
    "--json-schema", JSON.stringify(jsonSchema),
  ];
  const sys = [ARTIFACT_ONLY, opts.system && String(opts.system)].filter(Boolean).join("\n\n");
  args.push("--system-prompt", sys);
  const env = childEnv(grant, opts);
  const whole = cred.isWholeGrant(grant);
  const timeoutMs = Math.max(opts.timeoutMs || 0, DEFAULT_TIMEOUT_MS);

  const invoke = async () => {
    if (whole) cred.writeCredentialFile(CONFIG_DIR, grant);
    try {
      const stdout = await run(args, promptText, env, timeoutMs);
      // NOT newline-delimited like stream-json. --output-format json prints the
      // whole event list as one JSON ARRAY on stdout — measured: a 114KB run came
      // back as a single line starting with "[". Scanning line-by-line for a
      // "{"-prefixed line (stream-json's shape) never matches a "["-prefixed one,
      // so every call here silently "failed" — not a JSON problem, a wrong
      // envelope-shape assumption in the code reading the response.
      let envelope = null;
      try {
        const events = JSON.parse(String(stdout).trim());
        if (Array.isArray(events)) envelope = events.find((e) => e && e.type === "result") || null;
        else if (events && events.type === "result") envelope = events;
      } catch { /* fall through to the error below with the raw text for diagnosis */ }
      if (!envelope) throw new Error(`claude did not return a result envelope: ${String(stdout).trim().slice(0, 200)}`);
      if (envelope.is_error || envelope.subtype === "error") {
        throw new Error(`claude reported an error: ${String(envelope.result || envelope.subtype).slice(0, 200)}`);
      }
      if (envelope.structured_output === undefined) {
        throw new Error(`claude returned no structured_output — schema may have been rejected: ${JSON.stringify(envelope).slice(0, 200)}`);
      }
      return envelope.structured_output;
    } finally {
      if (whole) {
        const rotated = cred.rotatedGrant(CONFIG_DIR, grant);
        if (rotated) await cred.saveGrant(rotated);
      }
    }
  };

  try {
    return whole ? await cred.serialise(invoke) : await invoke();
  } catch (e) {
    throw new Error(explain(e.message));
  }
}

/**
 * Which credential will actually be used, for the line printed at boot.
 *
 * "Claude: ready" is not enough. A Console key left in .env and a subscription
 * grant both answer "ready", and only one of them is the thing this provider was
 * built for — so an operator who sees "ready" and a metered bill has been told
 * the truth and still misled.
 */
async function credentialKind() {
  if (!hasBinary()) return "none";
  if (AMBIENT) return "ambient";
  const stored = await cred.loadGrant();
  if (stored) return cred.isWholeGrant(stored) ? "grant" : "token";
  return process.env.ANTHROPIC_API_KEY ? "apikey" : "none";
}

/**
 * Where the grant is being read from, named for the boot line.
 *
 * Worth saying out loud because the stores differ in the one property that
 * matters: only NocoDB survives a redeploy. "env" on a developer machine is
 * fine and "env" on ECS loses every refresh, and they are otherwise
 * indistinguishable from the logs.
 */
function credentialStore() {
  if (AMBIENT) return "the CLI's own login";
  if (cred.usingNocodb()) return "NocoDB";
  if (cred.usingEnv()) return `${cred.ENV_KEY} in .env`;
  return "a local grant file";
}

// ---- Call trail -------------------------------------------------------------
// Every Claude call in the build tool goes through the two functions below, so
// this is the one place that can answer "when did we call Claude, from where,
// with what prompt, and what came back". Each call prints one formatted block to
// the server log and is handed to any onCall() listener (server.js attaches it
// to the running job, so it shows in the job page's Logs drawer).
let CALL_SEQ = 0;
const LISTENERS = [];
function onCall(fn) { LISTENERS.push(fn); }
const PREVIEW_LINES = Number(process.env.CLAUDE_LOG_PROMPT_LINES) || 40;
const NL = String.fromCharCode(10);

/** The first stack frame outside this file — the call site that asked. */
function callerOf() {
  const lines = String(new Error().stack || "").split(NL).slice(1);
  const hit = lines.find((l) => !l.includes("claude-call.js") && /\(|at /.test(l)) || "";
  const m = hit.match(/at (?:(\S+) )?\(?(.*?):(\d+):\d+\)?$/);
  if (!m) return "unknown";
  return `${m[1] ? m[1] + " " : ""}${path.basename(m[2])}:${m[3]}`;
}

// At most CLAUDE_MAX_CONCURRENT CLI processes at once, process-wide. Two builds
// converting four pages each put eight `claude` processes on one box, and one of
// them died mid-run ("claude exited 1: thinking_tokens…", 2026-09-25). A call
// over the limit waits for a free slot; its timeout only starts once it runs.
// A slot is handed straight to the next waiter on release, so the count can
// never overshoot the limit.
//
// 7, not 4: a service-pages job converts up to 7 pages (6 services + the hub), and
// with 4 slots the last 3 waited ~400s for a slot. Locally 7 at once took the
// services conversion from 17 min to 11, at ~210 MB per process (~1.5 GB for 7;
// the prod task has 3 GB) (2026-10-03).
const MAX_CONCURRENT = Math.max(1, Number(process.env.CLAUDE_MAX_CONCURRENT) || 7);
let ACTIVE = 0;
const WAITING = [];
function acquireSlot() {
  if (ACTIVE < MAX_CONCURRENT) { ACTIVE++; return Promise.resolve(); }
  return new Promise((resolve) => WAITING.push(resolve));
}
function releaseSlot() {
  const next = WAITING.shift();
  if (next) next(); else ACTIVE--;
}

// Background work (a theme migration's batches: hours of calls, nobody waiting on them) runs in its
// own lane of CLAUDE_BACKGROUND_MAX slots inside the shared ones, so it never holds more than that
// many and onboarding builds and revisions always find a slot.
const BACKGROUND_MAX = Math.max(1, Math.min(MAX_CONCURRENT - 1, Number(process.env.CLAUDE_BACKGROUND_MAX) || 2));
let BG_ACTIVE = 0;
const BG_WAITING = [];
function acquireBackground() {
  if (BG_ACTIVE < BACKGROUND_MAX) { BG_ACTIVE++; return Promise.resolve(); }
  return new Promise((resolve) => BG_WAITING.push(resolve));
}
function releaseBackground() {
  const next = BG_WAITING.shift();
  if (next) next(); else BG_ACTIVE--;
}

async function traced(kind, parts, opts, fn) {
  const tq = Date.now();
  const bg = opts && opts.lane === "background";
  if (bg) await acquireBackground();
  try {
    await acquireSlot();
    try { return await tracedRun(kind, parts, opts, fn, Date.now() - tq); }
    finally { releaseSlot(); }
  } finally { if (bg) releaseBackground(); }
}

async function tracedRun(kind, parts, opts, fn, waitedMs) {
  const n = ++CALL_SEQ;
  const caller = opts.label || callerOf();
  const prompt = (parts || []).map((p) => (p && p.text) || (p && (p.inlineData || p.inline_data) ? "[image]" : "")).join(NL);
  const preview = prompt.split(NL).slice(0, PREVIEW_LINES).join(NL);
  const model = opts.claudeModel || DEFAULT_MODEL;
  const t0 = Date.now();
  const rec = { n, kind, caller, model, startedAt: new Date(t0).toISOString(), promptChars: prompt.length,
    promptLines: prompt.split(NL).length, tools: opts.tools || "", promptPreview: preview.slice(0, 4000),
    waitedSecs: +(waitedMs / 1000).toFixed(1) };
  console.log([
    `┌─ claude #${n} ${kind} · ${caller} · model ${model}${opts.tools ? " · tools " + opts.tools : ""}`
      + (waitedMs >= 1000 ? ` · waited ${rec.waitedSecs}s for a slot (limit ${MAX_CONCURRENT})` : ""),
    `│  prompt ${rec.promptChars} chars / ${rec.promptLines} lines — first ${Math.min(PREVIEW_LINES, rec.promptLines)} lines:`,
    ...preview.split(NL).map((l) => "│    " + l.slice(0, 200)),
    "└─ (running…)",
  ].join(NL));
  const done = (extra) => {
    Object.assign(rec, extra, { secs: +((Date.now() - t0) / 1000).toFixed(1) });
    console.log(`└─ claude #${n} ${rec.error ? "FAILED" : "done"} in ${rec.secs}s · ${caller}`
      + (rec.error ? ` · ${rec.error}` : ` · response ${rec.responseChars} chars`));
    for (const l of LISTENERS) { try { l(rec); } catch (e) { /* a listener never breaks a call */ } }
  };
  try {
    const out = await fn();
    const text = typeof out === "string" ? out : JSON.stringify(out);
    done({ responseChars: (text || "").length, responsePreview: String(text || "").slice(0, 600) });
    return out;
  } catch (e) {
    done({ error: String(e.message).slice(0, 300) });
    throw e;
  }
}

const claudeCall = (parts, opts = {}) => traced("text", parts, opts, () => claudeCallRaw(parts, opts));
const claudeCallJSON = (parts, jsonSchema, opts = {}) => traced("json", parts, opts, () => claudeCallJSONRaw(parts, jsonSchema, opts));

module.exports = { _runForTest: run, _childEnvForTest: childEnv, setTagSource, killTagged, claudeCall, claudeCallJSON, onCall, available, hasBinary, credentialKind, credentialStore, DEFAULT_MODEL, WORK_DIR, CONFIG_DIR };
