"use strict";
// One MCP session with a client site's Novamira, over HTTP with a WordPress
// Application Password. The same protocol as mcp-client-tester's connectors
// (supabase/functions/_shared/connectors.ts): initialize, notifications/
// initialized, then tools/call of Novamira's mcp-adapter-execute-ability.
//
// This module only talks; what may be called is decided by lib/novamira/index.js.

const PROTOCOL = "2025-06-18";
const CLIENT_INFO = { name: "g99-website-build-tool", version: "1.0.0" };
const USER_AGENT = "G99-Website-Build-Tool/1.0 (+novamira)";
const TIMEOUT_MS = 30000;

class NovamiraError extends Error {
  /** code: auth | unreachable | bad_response | ability_error | bad_url */
  constructor(code, message) { super(message); this.code = code; }
}

/** The site's base URL: https, no query or trailing slash. http only for local tests. */
function siteBase(siteUrl, { allowHttp = false } = {}) {
  let u;
  try { u = new URL(/^https?:\/\//i.test(String(siteUrl)) ? String(siteUrl) : `https://${siteUrl}`); }
  catch (_) { throw new NovamiraError("bad_url", `Not a site address: ${siteUrl}`); }
  if (u.protocol !== "https:" && !(allowHttp && u.protocol === "http:")) throw new NovamiraError("bad_url", `Use the site's https address (got ${u.protocol})`);
  if (u.username || u.password) throw new NovamiraError("bad_url", "Leave the user name and password out of the address");
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

/** Novamira's MCP endpoint for Application Password sign-in. */
const mcpUrlFor = (siteUrl, opts) => `${siteBase(siteUrl, opts)}/wp-json/mcp/novamira`;

const basicAuth = (username, password) => "Basic " + Buffer.from(`${username}:${String(password).replace(/\s+/g, "")}`).toString("base64");

const parseJson = (t) => { try { return JSON.parse(t); } catch (_) { return null; } };

/** A JSON-RPC message from a JSON or event-stream body. */
function parseRpc(contentType, body) {
  if (/text\/event-stream/i.test(contentType || "")) {
    for (const line of String(body).split("\n")) {
      if (line.startsWith("data:")) { const m = parseJson(line.slice(5).trim()); if (m) return m; }
    }
    return null;
  }
  return parseJson(body);
}

/** One readable sentence for a body that is not the JSON we expected. */
function describe(contentType, body) {
  const d = parseJson(body);
  if (d && d.message) return String(d.message);
  if (d && d.error && d.error.message) return String(d.error.message);
  if (/text\/html/i.test(contentType || "") || /^\s*</.test(String(body))) return "the site answered with an HTML page instead of JSON (a firewall, cache or security plugin may be in the way)";
  return String(body || "").trim().slice(0, 200) || "empty response";
}

/**
 * The value of an MCP tools/call result. Novamira's execute-ability answers
 * { success, data } (or { success: false, error }); this returns data.
 */
function toolValue(result) {
  const text = Array.isArray(result && result.content) ? result.content.filter((c) => c && c.type === "text").map((c) => c.text).join("\n") : "";
  let v = result && result.structuredContent && typeof result.structuredContent === "object" ? result.structuredContent : (parseJson(text) ?? text);
  if (result && result.isError) {
    const msg = (v && typeof v === "object" && (v.error && (v.error.message || v.error) || v.message)) || text || "the ability returned an error";
    throw new NovamiraError("ability_error", String(typeof msg === "object" ? JSON.stringify(msg) : msg));
  }
  if (v && typeof v === "object" && v.success === false) {
    const e = v.error || v.message || (v.data && (v.data.message || v.data.error)) || "the ability failed";
    throw new NovamiraError("ability_error", typeof e === "object" ? (e.message || JSON.stringify(e)) : String(e));
  }
  if (v && typeof v === "object" && "success" in v && "data" in v) v = v.data;
  return v;
}

class Session {
  constructor({ mcpUrl, auth, sessionId, fetchImpl, timeoutMs }) {
    this.mcpUrl = mcpUrl; this.auth = auth; this.sessionId = sessionId; this.fetch = fetchImpl; this.timeoutMs = timeoutMs; this.nextId = 2;
  }

  /** @param {{siteUrl?:string, mcpUrl?:string, username:string, appPassword:string, fetch?:Function, timeoutMs?:number, allowHttp?:boolean}} o */
  static async open(o) {
    const fetchImpl = o.fetch || globalThis.fetch;
    const mcpUrl = o.mcpUrl || mcpUrlFor(o.siteUrl, { allowHttp: o.allowHttp });
    const auth = basicAuth(o.username, o.appPassword);
    const timeoutMs = o.timeoutMs || TIMEOUT_MS;
    const s = new Session({ mcpUrl, auth, sessionId: null, fetchImpl, timeoutMs });
    const init = await s.post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT_INFO } });
    if (init.status === 401 || init.status === 403) throw new NovamiraError("auth", `WordPress did not accept the user name and Application Password (HTTP ${init.status}): ${describe(init.contentType, init.body)}`);
    if (init.status === 404) throw new NovamiraError("bad_response", `No Novamira MCP endpoint at ${mcpUrl} (HTTP 404): is Novamira installed and active?`);
    if (init.status !== 200) throw new NovamiraError("bad_response", `Could not open a Novamira session (HTTP ${init.status}): ${describe(init.contentType, init.body)}`);
    const msg = parseRpc(init.contentType, init.body);
    if (!msg || msg.error) throw new NovamiraError("bad_response", `Novamira did not start a session: ${msg && msg.error ? msg.error.message : describe(init.contentType, init.body)}`);
    s.sessionId = init.sessionId;
    s.serverInfo = (msg.result && msg.result.serverInfo) || null;
    await s.post({ jsonrpc: "2.0", method: "notifications/initialized" });
    return s;
  }

  async post(message, timeoutMs) {
    const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: this.auth, "User-Agent": USER_AGENT };
    if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;
    let res;
    try {
      res = await this.fetch(this.mcpUrl, { method: "POST", headers, body: JSON.stringify(message), redirect: "manual", signal: AbortSignal.timeout(timeoutMs || this.timeoutMs) });
    } catch (e) {
      throw new NovamiraError("unreachable", `Could not reach ${this.mcpUrl} (${e.name === "TimeoutError" ? "timed out" : e.message})`);
    }
    return { status: res.status, sessionId: res.headers.get("mcp-session-id"), contentType: res.headers.get("content-type") || "", body: await res.text() };
  }

  /** Raw MCP tools/call result. */
  async callTool(name, args, timeoutMs) {
    const r = await this.post({ jsonrpc: "2.0", id: this.nextId++, method: "tools/call", params: { name, arguments: args || {} } }, timeoutMs);
    if (r.status === 401 || r.status === 403) throw new NovamiraError("auth", `WordPress refused the call (HTTP ${r.status}): ${describe(r.contentType, r.body)}`);
    const msg = parseRpc(r.contentType, r.body);
    if (r.status !== 200 || !msg) throw new NovamiraError("bad_response", `HTTP ${r.status}: ${describe(r.contentType, r.body)}`);
    if (msg.error) throw new NovamiraError("ability_error", msg.error.message || "JSON-RPC error");
    return msg.result;
  }

  /** Run one ability and return its data. */
  async ability(name, parameters, timeoutMs) {
    return toolValue(await this.callTool("mcp-adapter-execute-ability", { ability_name: name, parameters: parameters || {} }, timeoutMs));
  }

  /** Novamira's discover-abilities: names the site offers this connection. */
  async abilityNames() {
    const v = toolValue(await this.callTool("mcp-adapter-discover-abilities", {}, 60000));
    const list = (v && (v.abilities || v)) || [];
    return Array.isArray(list) ? list.map((a) => a && a.name).filter(Boolean) : [];
  }

  /** Run fixed PHP (never anything built from a request) and return its return value. */
  async php(code, timeoutMs = 90000) {
    const d = await this.ability("novamira/execute-php", { code }, timeoutMs);
    if (d && d.success === false) {
      const errs = Array.isArray(d.errors) ? d.errors.map((e) => (e && e.message) || String(e)).join("; ") : "";
      throw new NovamiraError("ability_error", errs || d.message || "the PHP failed");
    }
    return d && ("return_value" in d ? d.return_value : d.return);
  }

  async close() {
    if (!this.sessionId) return;
    try { await this.fetch(this.mcpUrl, { method: "DELETE", headers: { Authorization: this.auth, "Mcp-Session-Id": this.sessionId, "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(10000) }); }
    catch (_) { /* best effort */ }
  }
}

module.exports = { Session, NovamiraError, siteBase, mcpUrlFor, toolValue, parseRpc, basicAuth };
