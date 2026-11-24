"use strict";

// H-02 (scan 2026-10-13): the /api admin gate used to be open whenever ADMIN_PASSWORD was unset, so a
// deployment without the variable served the whole API to anyone. Now:
//   - no ADMIN_PASSWORD  -> /api answers 503 (closed), except the routes that carry their own credential
//   - ADMIN_PASSWORD set -> /api needs x-admin-key (or the job runner's per-process x-internal-key)
//   - ADMIN_AUTH_DISABLED=1 -> open, on purpose, for local development and these tests only
// Each case boots server.js as a real process, because the env is read at request time.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const PORT_BASE = 59441;
const PASSWORD = require("crypto").randomBytes(16).toString("hex");

function boot(port, env) {
  const child = spawn(process.execPath, [path.join(__dirname, "server.js")], {
    env: {
      ...process.env,
      PORT: String(port),
      JOBS_FILE: path.join(require("os").tmpdir(), `admin-gate-${port}.json`),
      REAUDIT_HOURS: "0",
      NOCODB_TOKEN: "",
      WEBHOOK_SECRET: "",
      TED_SUBTASK_WEBHOOK_SECRET: "",
      PRE_RELEASE_WEBHOOK_SECRET: "",
      ADMIN_PASSWORD: "",
      ADMIN_AUTH_DISABLED: "",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const out = [];
  child.stdout.on("data", (d) => out.push(String(d)));
  child.stderr.on("data", (d) => out.push(String(d)));
  return { child, log: () => out.join("") };
}

async function ready(port) {
  for (let i = 0; i < 90; i++) {
    try { await fetch(`http://127.0.0.1:${port}/version`); return true; }
    catch (e) { await new Promise((r) => setTimeout(r, 200)); }
  }
  return false;
}

const call = (port, p, headers = {}, method = "GET", body) =>
  fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { ...headers }, body }).then(async (r) => ({ status: r.status, text: await r.text() }));

(async () => {
  let pass = 0, fail = 0;
  const t = async (name, fn) => {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
  };

  const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  t("the gate no longer treats an unset password as open", () => {
    assert.ok(!/if \(ADMIN && p\.startsWith/.test(src), "old fail-open gate is back");
    assert.ok(src.includes("const ADMIN_CLOSED = !ADMIN && !ADMIN_AUTH_OFF;"));
  });
  t("the internal key is checked before the closed-gate refusal, so job hops pass when closed", () => {
    // Regression: the closed check used to run first and refused the job runner's own calls (every job failed).
    const at = src.indexOf("const internal = safeEq(req.headers[\"x-internal-key\"], INTERNAL_KEY);");
    const closed = src.indexOf("if (!internal && ADMIN_CLOSED) return json(res, 503");
    assert.ok(at > 0 && closed > at, "internal check must come before the closed refusal");
  });
  t("the job runner's calls back into the server carry the internal key", () => {
    assert.ok(src.includes('"x-internal-key": INTERNAL_KEY'));
    assert.ok(/const INTERNAL_KEY = crypto\.randomBytes\(32\)/.test(src));
  });

  // ---- A: no password, no opt-out: closed
  {
    const port = PORT_BASE;
    const s = boot(port, {});
    try {
      assert.ok(await ready(port), "server did not start: " + s.log().slice(-300));
      await t("closed: /version stays public", async () => assert.strictEqual((await call(port, "/version")).status, 200));
      await t("closed: /api/auth-check without a key says closed (503), not 'not gated'", async () => {
        const r = await call(port, "/api/auth-check");
        assert.strictEqual(r.status, 503);
        assert.strictEqual(JSON.parse(r.text).configured, false);
      });
      await t("closed: a gated route is refused even with some key", async () => {
        assert.strictEqual((await call(port, "/api/job?id=x", { "x-admin-key": "anything" })).status, 503);
      });
      await t("closed: a gated route with no key is refused", async () => {
        assert.strictEqual((await call(port, "/api/job?id=x")).status, 503);
      });
      await t("closed: sso-exchange cannot hand out an empty admin key", async () => {
        assert.strictEqual((await call(port, "/api/sso-exchange?token=x")).status, 503);
      });
      await t("closed: /api/busy stays public (deploy pipeline polls it)", async () => assert.strictEqual((await call(port, "/api/busy")).status, 200));
      await t("closed: webhooks keep their own check, not the closed gate", async () => {
        const r = await call(port, "/api/webhook/pre-release", { "content-type": "application/json" }, "POST", "{}");
        assert.notStrictEqual(r.status, 503, "webhook was caught by the admin gate");
      });
      await t("closed: the boot log says the API is closed", () => {
        assert.ok(s.log().includes("ADMIN_PASSWORD is not set"), "no boot warning");
      });
    } finally { s.child.kill(); }
  }

  // ---- B: password set
  {
    const port = PORT_BASE + 1;
    const s = boot(port, { ADMIN_PASSWORD: PASSWORD });
    try {
      assert.ok(await ready(port), "server did not start: " + s.log().slice(-300));
      await t("set: no key -> 401 on a gated route", async () => assert.strictEqual((await call(port, "/api/job?id=x")).status, 401));
      await t("set: wrong key -> 401", async () => assert.strictEqual((await call(port, "/api/job?id=x", { "x-admin-key": "nope" })).status, 401));
      await t("set: empty key -> 401", async () => assert.strictEqual((await call(port, "/api/job?id=x", { "x-admin-key": "" })).status, 401));
      await t("set: right key gets past the gate", async () => {
        const r = await call(port, "/api/job?id=x", { "x-admin-key": PASSWORD });
        assert.notStrictEqual(r.status, 401);
        assert.notStrictEqual(r.status, 503);
      });
      await t("set: a wrong internal key is refused", async () => {
        assert.strictEqual((await call(port, "/api/job?id=x", { "x-internal-key": "guess" })).status, 401);
      });
      await t("set: auth-check keyless still answers 200 (health), with a key it validates", async () => {
        assert.strictEqual((await call(port, "/api/auth-check")).status, 200);
        assert.strictEqual((await call(port, "/api/auth-check", { "x-admin-key": "nope" })).status, 401);
        assert.strictEqual((await call(port, "/api/auth-check", { "x-admin-key": PASSWORD })).status, 200);
      });
      await t("set: sso-exchange with a bad ticket is still refused", async () => {
        assert.strictEqual((await call(port, "/api/sso-exchange?token=x")).status, 401);
      });
    } finally { s.child.kill(); }
  }

  // ---- C: explicit opt-out for local development
  {
    const port = PORT_BASE + 2;
    const s = boot(port, { ADMIN_AUTH_DISABLED: "1" });
    try {
      assert.ok(await ready(port), "server did not start: " + s.log().slice(-300));
      await t("opt-out: gated route reachable without a key (local development)", async () => {
        const r = await call(port, "/api/job?id=x");
        assert.notStrictEqual(r.status, 401);
        assert.notStrictEqual(r.status, 503);
      });
      await t("opt-out: the boot log says the API is open", () => {
        assert.ok(s.log().includes("ADMIN_AUTH_DISABLED=1"), "no boot warning");
      });
    } finally { s.child.kill(); }
  }

  // ---- D: the TED handoff issues a session cookie and never the admin key (H-02)
  {
    const SSO = require("crypto").randomBytes(16).toString("hex");
    const ticket = () => {
      const payload = Buffer.from(JSON.stringify({ email: "tester@growth99.net", name: "Tester", photo: "", exp: Math.floor(Date.now() / 1000) + 60 })).toString("base64url");
      const sig = require("crypto").createHmac("sha256", SSO).update(Buffer.from(payload, "base64url").toString("utf8")).digest("base64url");
      return `${payload}.${sig}`;
    };
    const raw = (port, p, headers = {}) => fetch(`http://127.0.0.1:${port}${p}`, { headers })
      .then(async (r) => ({ status: r.status, text: await r.text(), setCookie: r.headers.get("set-cookie") || "" }));
    const port = PORT_BASE + 3, other = PORT_BASE + 4;
    const s = boot(port, { ADMIN_PASSWORD: PASSWORD, TED_SSO_SECRET: SSO });
    const s2 = boot(other, { ADMIN_PASSWORD: "rotated-" + PASSWORD, TED_SSO_SECRET: SSO });
    try {
      assert.ok(await ready(port), "server did not start: " + s.log().slice(-300));
      assert.ok(await ready(other), "second server did not start: " + s2.log().slice(-300));
      const handoff = await raw(port, "/api/sso-exchange?token=" + encodeURIComponent(ticket()));
      const m = /^g99_bt_session=([^;]+)/.exec(handoff.setCookie);
      const cookie = m ? "g99_bt_session=" + m[1] : "";
      await t("handoff: a valid ticket is accepted and sets a session cookie", () => {
        assert.strictEqual(handoff.status, 200, handoff.text);
        assert.ok(cookie, "no session cookie: " + handoff.setCookie);
      });
      await t("handoff: the reply carries the person, never the admin key", () => {
        const body = JSON.parse(handoff.text);
        assert.strictEqual(body.email, "tester@growth99.net");
        assert.ok(!("adminKey" in body), "admin key still in the handoff reply");
        assert.ok(!handoff.text.includes(PASSWORD), "password leaked into the reply");
      });
      await t("handoff: the cookie is HttpOnly, SameSite=Strict, for the whole site", () => {
        assert.ok(/HttpOnly/.test(handoff.setCookie), handoff.setCookie);
        assert.ok(/SameSite=Strict/.test(handoff.setCookie), handoff.setCookie);
        assert.ok(/Path=\//.test(handoff.setCookie), handoff.setCookie);
      });
      await t("handoff: the session passes the gate with no key header", async () => {
        const r = await raw(port, "/api/job?id=x", { cookie });
        assert.notStrictEqual(r.status, 401);
        assert.notStrictEqual(r.status, 503);
      });
      await t("handoff: no cookie and no key is still refused on a gated route", async () => {
        assert.strictEqual((await raw(port, "/api/job?id=x")).status, 401);
      });
      await t("handoff: a tampered cookie is refused", async () => {
        const bad = cookie.slice(0, -1) + (cookie.endsWith("A") ? "B" : "A");
        assert.strictEqual((await raw(port, "/api/job?id=x", { cookie: bad })).status, 401);
      });
      await t("handoff: a stale admin-key header does not block a valid session", async () => {
        assert.notStrictEqual((await raw(port, "/api/job?id=x", { cookie, "x-admin-key": "stale" })).status, 401);
      });
      await t("handoff: auth-check passes a session, so nav.js sees a signed-in browser", async () => {
        assert.strictEqual((await raw(port, "/api/auth-check", { cookie, "x-login": "1" })).status, 200);
        assert.strictEqual((await raw(port, "/api/auth-check", { "x-login": "1" })).status, 401);
      });
      await t("handoff: a bad ticket gets no cookie", async () => {
        const r = await raw(port, "/api/sso-exchange?token=x");
        assert.strictEqual(r.status, 401);
        assert.strictEqual(r.setCookie, "");
      });
      await t("logout: the reply clears the session cookie", async () => {
        const r = await raw(port, "/api/session-logout", { cookie });
        assert.strictEqual(r.status, 200);
        assert.ok(/^g99_bt_session=;/.test(r.setCookie) && /Max-Age=0/.test(r.setCookie), r.setCookie);
      });
      await t("rotation: a session minted under the old ADMIN_PASSWORD is refused on a rotated server", async () => {
        assert.ok(await ready(other));
        assert.strictEqual((await raw(other, "/api/job?id=x", { cookie })).status, 401);
      });
      await t("source: sso-exchange no longer returns ADMIN", () => {
        assert.ok(!src.includes("adminKey: ADMIN"), "sso-exchange still hands out ADMIN_PASSWORD");
      });
      await t("source: nav.js never stores a key from the handoff", () => {
        const nav = fs.readFileSync(path.join(__dirname, "public", "nav.js"), "utf8");
        assert.ok(!nav.includes("data.adminKey"), "nav.js still stores the handoff key");
      });
    } finally { s.child.kill(); s2.child.kill(); }
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
