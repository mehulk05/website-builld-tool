// lib/novamira: connect a site, install and upgrade the g99-read abilities, read
// from them, and keep the Application Password encrypted - against a local
// stand-in for Novamira's MCP server (same JSON-RPC shapes as a real site).
"use strict";
const assert = require("assert");
const http = require("http");
const crypto = require("crypto");
const { createNovamira, NovamiraError } = require("./lib/novamira");
const { createConnectionStore, encrypt, decrypt, keyFrom } = require("./lib/novamira/store");
const { localSource } = require("./lib/novamira/install");
const { handleNovamira } = require("./lib/novamira/routes");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); pass++; console.log("  ok   " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + "\n       " + String(e.stack || e.message).split("\n").slice(0, 3).join("\n       ")); }
};

const USER = "g99-tool", PASS = "abcd EFGH ijkl MNOP";
const SECRET = "test-secret-key-0123456789";

function fakeSite() {
  const st = { staleReads: 0, installed: null, crashed: false, readMode: false, uploaded: null, calls: [] };
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    const send = (status, obj, headers = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(obj === undefined ? "" : JSON.stringify(obj)); };
    if (req.url === "/wp-json/novamira/v1/upload" && req.method === "PUT") {
      if (req.headers["x-novamira-upload-token"] !== "tok") return send(403, { message: "bad token" });
      st.uploaded = raw; return send(200, { bytes_written: raw.length });
    }
    if (req.url !== "/wp-json/mcp/novamira") return send(404, { message: "no route" });
    if (req.method === "DELETE") return send(200, {});
    const want = "Basic " + Buffer.from(`${USER}:${PASS.replace(/\s+/g, "")}`).toString("base64");
    if (req.headers.authorization !== want) return send(401, { code: "rest_forbidden", message: "Sorry, you are not allowed to do that." });
    const msg = JSON.parse(raw.toString("utf8"));
    if (msg.method === "initialize") return send(200, { jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", serverInfo: { name: "novamira" }, capabilities: {} } }, { "mcp-session-id": "sess-1" });
    if (msg.method === "notifications/initialized") return send(202);
    if (req.headers["mcp-session-id"] !== "sess-1") return send(400, { message: "no session" });
    const reply = (value, isError = false) => send(200, { jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) } });
    const { name, arguments: args } = msg.params;
    st.calls.push(name === "mcp-adapter-execute-ability" ? args.ability_name : name);
    if (name === "mcp-adapter-discover-abilities") {
      const all = ["novamira/read-file", ...(st.readMode ? [] : ["novamira/execute-php", "novamira/create-upload-link"]), ...(st.installed ? ["g99-read/deploy-status", "g99-read/menus"] : [])];
      // answer as an event stream once, like some servers do
      res.writeHead(200, { "content-type": "text/event-stream" });
      return res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: JSON.stringify({ abilities: all.map((n) => ({ name: n })) }) }] } })}\n\n`);
    }
    if (name !== "mcp-adapter-execute-ability") return reply({ message: "unknown tool" }, true);
    const ab = args.ability_name, p = args.parameters || {};
    if (ab.startsWith("g99-read/")) {
      if (!st.installed) return reply({ success: false, error: { message: `Ability "${ab}" not found` } }, true);
      // opcache: the old copy for a few reads after an install
      if (ab === "g99-read/deploy-status" && st.staleReads > 0 && st.previous) { st.staleReads--; return reply({ success: true, data: { ...(st.previous.version === "1.0.0" ? {} : { abilities_version: st.previous.version }) } }); }
      if (ab === "g99-read/deploy-status") return reply({ success: true, data: { ...(st.installed.version === "1.0.0" ? {} : { abilities_version: st.installed.version }), repo: "G99agency/x", branch: "beta", last_deployed_sha: "abc" } });
      if (ab === "g99-read/menus") return reply({ success: true, data: { menus: [{ name: "Master Menu", items: [] }] } });
    }
    if (ab === "novamira/create-upload-link") {
      if (st.readMode) return reply({ success: false, error: { message: "read mode" } }, true);
      assert.strictEqual(p.path, "wp-content/novamira-sandbox/tmp/g99-read-abilities.php.txt");
      return reply({ success: true, data: { upload_url: `http://127.0.0.1:${server.address().port}/wp-json/novamira/v1/upload`, upload_token: "tok", token_header: "X-Novamira-Upload-Token" } });
    }
    if (ab === "novamira/execute-php") {
      const code = p.code;
      if (/novamira-sandbox\/\.crashed'\)\];$/.test(code.trim())) return reply({ success: true, data: { success: true, return_value: { crashed: st.crashed } } });
      if (code.includes("token_get_all")) {
        if (st.crashed) return reply({ success: true, data: { success: true, return_value: { ok: false, error: "Novamira is in safe mode" } } });
        const want = /md5\(\$src\) !== '([a-f0-9]{32})'/.exec(code)[1];
        const got = crypto.createHash("md5").update(st.uploaded || "").digest("hex");
        if (got !== want) return reply({ success: true, data: { success: true, return_value: { ok: false, error: "checksum" } } });
        st.previous = st.installed;
        st.installed = { version: /G99_READ_ABILITIES_VERSION', '([^']+)'/.exec(st.uploaded.toString("utf8"))[1], md5: got };
        return reply({ success: true, data: { success: true, return_value: { ok: true, md5: got } } });
      }
    }
    return reply({ success: false, error: { message: "unexpected call" } }, true);
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ st, server, url: `http://127.0.0.1:${server.address().port}` })));
}

(async () => {
  const local = localSource();
  const site = await fakeSite();
  const store = createConnectionStore({ secretKey: SECRET });
  const nm = createNovamira({ store, allowHttp: true });

  await t("connect installs the abilities and saves the connection", async () => {
    const r = await nm.connect({ siteUrl: site.url + "/", username: USER, appPassword: PASS });
    assert.strictEqual(r.install.action, "installed");
    assert.strictEqual(r.install.version, local.version);
    assert.strictEqual(site.st.installed.md5, local.md5);
    assert.strictEqual(r.connection.status, "connected");
    assert.strictEqual(r.connection.abilitiesVersion, local.version);
    assert.ok(!("appPassword" in r.connection) && !JSON.stringify(r).includes(PASS), "password must not come back");
  });
  await t("the stored secret is encrypted, and decrypts", async () => {
    const list = await nm.list();
    assert.strictEqual(list.length, 1);
    assert.ok(!JSON.stringify(list).includes("EFGH"));
    const c = await store.credentials(site.url);
    assert.strictEqual(c.appPassword, PASS);
  });
  await t("ensure on a current site changes nothing", async () => {
    const before = site.st.calls.length;
    const r = await nm.ensure(site.url);
    assert.strictEqual(r.install.action, "none");
    assert.ok(!site.st.calls.slice(before).includes("novamira/execute-php"), "no PHP when nothing to do");
  });
  await t("ensure upgrades a site with the first copy (no version reported)", async () => {
    site.st.installed = { version: "1.0.0", md5: "old" };
    const r = await nm.ensure(site.url);
    assert.strictEqual(r.install.action, "upgraded");
    assert.strictEqual(r.install.previous, "1.0.0");
    assert.strictEqual(r.connection.abilitiesVersion, local.version);
  });
  await t("an upgrade waits out PHP's cache serving the old copy (Gentle Giant, 17 Nov)", async () => {
    site.st.installed = { version: "1.0.0", md5: "old" };
    site.st.staleReads = 2;
    const nmq = createNovamira({ store, allowHttp: true, installOptions: { settleMs: 10 } });
    const r = await nmq.ensure(site.url);
    assert.strictEqual(r.install.action, "upgraded");
    assert.strictEqual(r.install.version, local.version);
    assert.strictEqual(site.st.staleReads, 0);
  });
  await t("a site that keeps serving the old copy fails with a clear reason", async () => {
    site.st.installed = { version: "1.0.0", md5: "old" };
    site.st.staleReads = 99;
    const nmq = createNovamira({ store, allowHttp: true, installOptions: { settleMs: 5, settleTries: 3 } });
    await assert.rejects(nmq.ensure(site.url), /still reports version 1.0.0/);
    site.st.staleReads = 0;
  });
  await t("read runs a g99-read ability", async () => {
    const d = await nm.read(site.url, "g99-read/menus", {});
    assert.strictEqual(d.menus[0].name, "Master Menu");
  });
  await t("read refuses anything that is not g99-read/*", async () => {
    for (const ab of ["novamira/execute-php", "g99-read/../novamira/x", "rank-math/get-settings"]) {
      await assert.rejects(nm.read(site.url, ab, { code: "return 1;" }), (e) => e instanceof NovamiraError && /Only g99-read/.test(e.message));
    }
  });
  await t("a wrong password is refused and nothing is saved", async () => {
    const s2 = createConnectionStore({ secretKey: SECRET });
    const nm2 = createNovamira({ store: s2, allowHttp: true });
    await assert.rejects(nm2.connect({ siteUrl: site.url, username: USER, appPassword: "wrong" }), (e) => e.code === "auth");
    assert.strictEqual((await s2.list()).length, 0);
  });
  await t("a read-mode connection cannot install: clear reason, nothing saved", async () => {
    const other = await fakeSite();
    other.st.readMode = true;
    const s3 = createConnectionStore({ secretKey: SECRET });
    await assert.rejects(createNovamira({ store: s3, allowHttp: true }).connect({ siteUrl: other.url, username: USER, appPassword: PASS }), (e) => /read mode/.test(e.message));
    assert.strictEqual((await s3.list()).length, 0);
    other.server.close();
  });
  await t("a sandbox in safe mode is not written to", async () => {
    const other = await fakeSite();
    other.st.crashed = true;
    await assert.rejects(createNovamira({ store: createConnectionStore({ secretKey: SECRET }), allowHttp: true }).connect({ siteUrl: other.url, username: USER, appPassword: PASS }), (e) => /safe mode/.test(e.message));
    assert.strictEqual(other.st.installed, null);
    other.server.close();
  });
  await t("without NOVAMIRA_SECRET_KEY nothing connects", async () => {
    await assert.rejects(createNovamira({ store: createConnectionStore({}), allowHttp: true }).connect({ siteUrl: site.url, username: USER, appPassword: PASS }), /NOVAMIRA_SECRET_KEY/);
  });
  await t("plain http is refused outside tests", async () => {
    await assert.rejects(createNovamira({ store }).connect({ siteUrl: site.url, username: USER, appPassword: PASS }), (e) => e.code === "bad_url");
  });
  await t("encryption: random iv, tamper is detected, wrong key fails", async () => {
    const k = keyFrom(SECRET);
    const a = encrypt("pw", k), b = encrypt("pw", k);
    assert.notStrictEqual(a, b);
    assert.strictEqual(decrypt(a, k), "pw");
    const buf = Buffer.from(a.slice(3), "base64"); buf[buf.length - 1] ^= 1;
    assert.throws(() => decrypt("v1:" + buf.toString("base64"), k));
    assert.throws(() => decrypt(a, keyFrom("another-secret-key-xyz")));
  });
  await t("routes: list hides the password; read validates input", async () => {
    const call = async (method, p, body) => {
      let out = null;
      const res = {};
      const json = (r, status, obj) => { out = { status, obj }; };
      const req = { method };
      await handleNovamira({ req, res, p, u: new URL("http://x" + p), json, readBody: async () => JSON.stringify(body || {}), novamira: nm });
      return out;
    };
    const list = await call("GET", "/api/novamira/sites");
    assert.strictEqual(list.status, 200);
    assert.ok(!JSON.stringify(list.obj).includes("EFGH"));
    assert.strictEqual(list.obj.abilitiesVersion, local.version);
    assert.strictEqual((await call("POST", "/api/novamira/read", { siteUrl: site.url })).status, 400);
    assert.strictEqual((await call("POST", "/api/novamira/read", { siteUrl: site.url, ability: "novamira/execute-php" })).status, 422);
    assert.strictEqual((await call("POST", "/api/novamira/read", { siteUrl: site.url, ability: "g99-read/menus" })).status, 200);
  });

  await t("connectMany: each site on its own - one wrong password does not stop the rest", async () => {
    const a = await fakeSite(), b = await fakeSite();
    const s = createConnectionStore({ secretKey: SECRET });
    const r = await createNovamira({ store: s, allowHttp: true }).connectMany([
      { siteUrl: a.url, username: USER, appPassword: PASS },
      { siteUrl: b.url, username: USER, appPassword: "wrong" },
    ]);
    assert.strictEqual(r.connected, 1);
    assert.strictEqual(r.failed, 1);
    assert.strictEqual(r.results[0].ok, true);
    assert.strictEqual(r.results[1].code, "auth");
    assert.ok(!JSON.stringify(r).includes(PASS) && !JSON.stringify(r).includes("wrong"), "no password comes back");
    assert.strictEqual((await s.list()).length, 1);
    a.server.close(); b.server.close();
  });
  await t("route connect-many: needs a list, at most 200", async () => {
    const call = async (body) => { let out; await handleNovamira({ req: { method: "POST" }, res: {}, p: "/api/novamira/connect-many", u: new URL("http://x/"), json: (r, status, obj) => { out = { status, obj }; }, readBody: async () => JSON.stringify(body), novamira: nm }); return out; };
    assert.strictEqual((await call({})).status, 400);
    assert.strictEqual((await call({ sites: new Array(201).fill({ siteUrl: "x" }) })).status, 400);
  });
  await t("import script: finds WordPress logins in Claude configs, one per site", () => {
    const { loginsIn } = require("./scripts/novamira-connect-from-claude");
    const cfg = { mcpServers: {
      "novamira-a": { command: "cmd", env: { WP_API_URL: "https://a.gogroth.com/wp-json/mcp/novamira", WP_API_USERNAME: "u", WP_API_PASSWORD: "p p" } },
      figma: { command: "npx", env: {} },
      broken: { env: { WP_API_URL: "not a url", WP_API_USERNAME: "u", WP_API_PASSWORD: "p" } },
    }, projects: { "D:/x": { mcpServers: { "novamira-b": { env: { WP_API_URL: "https://b.gogroth.com/wp-json/mcp/novamira", WP_API_USERNAME: "v", WP_API_PASSWORD: "q" } } } } } };
    assert.deepStrictEqual(loginsIn(cfg, "f").map((l) => [l.siteUrl, l.username]), [["https://a.gogroth.com", "u"], ["https://b.gogroth.com", "v"]]);
  });

  site.server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
