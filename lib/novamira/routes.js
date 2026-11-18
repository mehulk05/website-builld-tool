"use strict";
// /api/novamira/* - admin-only (server.js gates every /api/* on the admin key).
//
//   GET    /api/novamira/sites                    connections (never the password) + this build's abilities version
//   POST   /api/novamira/connect                  {siteUrl, username, appPassword} -> verify, install abilities, save
//   POST   /api/novamira/connect-many             {sites: [{siteUrl, username, appPassword}]} -> each connected on its own
//   POST   /api/novamira/ensure                   {siteUrl, force?} -> re-check, upgrade abilities when newer
//   POST   /api/novamira/read                     {siteUrl, ability: "g99-read/...", params?}
//   DELETE /api/novamira/site?siteUrl=...         forget a connection (the site keeps its file)

const { NovamiraError } = require("./client");

const HTTP = { auth: 401, unreachable: 502, bad_response: 502, ability_error: 422, bad_url: 400 };

/**
 * @returns {Promise<boolean>} true when the request was handled
 */
async function handleNovamira({ req, res, p, u, json, readBody, novamira, who = null }) {
  if (!p.startsWith("/api/novamira/")) return false;
  const body = async () => { try { return JSON.parse((await readBody(req)) || "{}"); } catch (_) { return null; } };
  const fail = (e) => {
    const status = e instanceof NovamiraError ? HTTP[e.code] || 500 : (/NOVAMIRA_SECRET_KEY/.test(e.message) ? 503 : 500);
    return json(res, status, { ok: false, error: e.message, code: e.code || null });
  };
  try {
    if (p === "/api/novamira/sites" && req.method === "GET") {
      return json(res, 200, { ok: true, persistent: novamira.store.persistent, canStore: novamira.store.canStore, abilitiesVersion: novamira.localVersion(), sites: await novamira.list() }), true;
    }
    if (p === "/api/novamira/connect" && req.method === "POST") {
      const b = await body();
      if (!b) return json(res, 400, { ok: false, error: "invalid JSON" }), true;
      const r = await novamira.connect({ siteUrl: b.siteUrl, username: b.username, appPassword: b.appPassword, connectedBy: who });
      return json(res, 200, { ok: true, ...r }), true;
    }
    if (p === "/api/novamira/connect-many" && req.method === "POST") {
      const b = await body();
      if (!b || !Array.isArray(b.sites) || !b.sites.length) return json(res, 400, { ok: false, error: "sites: [{siteUrl, username, appPassword}] required" }), true;
      if (b.sites.length > 200) return json(res, 400, { ok: false, error: "at most 200 sites per call" }), true;
      if (!novamira.store.canStore) return json(res, 503, { ok: false, error: "NOVAMIRA_SECRET_KEY is not set (16+ characters): connections cannot be stored" }), true;
      return json(res, 200, { ok: true, ...(await novamira.connectMany(b.sites, { connectedBy: who })) }), true;
    }
    if (p === "/api/novamira/ensure" && req.method === "POST") {
      const b = await body();
      if (!b || !b.siteUrl) return json(res, 400, { ok: false, error: "siteUrl required" }), true;
      return json(res, 200, { ok: true, ...(await novamira.ensure(b.siteUrl, { force: b.force === true })) }), true;
    }
    if (p === "/api/novamira/read" && req.method === "POST") {
      const b = await body();
      if (!b || !b.siteUrl || !b.ability) return json(res, 400, { ok: false, error: "siteUrl and ability required" }), true;
      return json(res, 200, { ok: true, data: await novamira.read(b.siteUrl, b.ability, b.params || {}) }), true;
    }
    if (p === "/api/novamira/site" && req.method === "DELETE") {
      const siteUrl = u.searchParams.get("siteUrl") || "";
      if (!siteUrl) return json(res, 400, { ok: false, error: "siteUrl required" }), true;
      return json(res, 200, { ok: true, removed: await novamira.remove(siteUrl) }), true;
    }
    return json(res, 404, { ok: false, error: "not found" }), true;
  } catch (e) {
    return fail(e), true;
  }
}

module.exports = { handleNovamira };
