"use strict";
// The build tool's Novamira connections: connect a site once (URL, WordPress user,
// Application Password), keep the g99-read abilities installed and current, and
// read from them.
//
// Reads go through g99-read/* only. Novamira also offers PHP execution and file
// writes; the build tool uses those for one thing, installing its own abilities
// file (install.js), and never with anything taken from a request or a model.

const { Session, NovamiraError, mcpUrlFor, siteBase } = require("./client");
const { ensureAbilities, localSource } = require("./install");

const READ_ABILITY = /^g99-read\/[a-z0-9-]+$/;
const statusOf = (e) => (e instanceof NovamiraError ? ({ auth: "auth_failed", unreachable: "unreachable" }[e.code] || "error") : "error");

/**
 * @param {object} o
 * @param {ReturnType<import('./store').createConnectionStore>} o.store
 * @param {Function} [o.fetch]
 * @param {boolean} [o.allowHttp] local tests only
 * @param {object} [o.installOptions] passed to ensureAbilities (settleTries, settleMs)
 */
function createNovamira({ store, fetch: fetchImpl = globalThis.fetch, allowHttp = false, installOptions = {} }) {
  const open = (c) => Session.open({ mcpUrl: c.mcpUrl, username: c.username, appPassword: c.appPassword, fetch: fetchImpl });

  async function withSession(siteUrl, fn) {
    const c = await store.credentials(siteUrl);
    if (!c) throw new NovamiraError("bad_url", `No Novamira connection for ${siteUrl}: connect the site first`);
    let s;
    try {
      s = await open(c);
      return await fn(s, c);
    } catch (e) {
      if (e instanceof NovamiraError && (e.code === "auth" || e.code === "unreachable")) await store.mark(c.siteKey, { status: statusOf(e), lastError: e.message });
      throw e;
    } finally {
      if (s) await s.close();
    }
  }

  return {
    store,

    /**
     * Connect a site: prove the credential works, install or upgrade the
     * abilities, then save the connection (encrypted). Nothing is saved when any
     * step fails.
     */
    async connect({ siteUrl, username, appPassword, connectedBy = null }) {
      if (!siteUrl || !username || !appPassword) throw new NovamiraError("bad_url", "siteUrl, username and appPassword are required");
      if (!store.canStore) throw new Error("NOVAMIRA_SECRET_KEY is not set (16+ characters): connections cannot be stored");
      const base = siteBase(siteUrl, { allowHttp });
      const mcpUrl = mcpUrlFor(base, { allowHttp });
      const s = await Session.open({ mcpUrl, username, appPassword, fetch: fetchImpl });
      try {
        const install = await ensureAbilities(s, { ...installOptions, fetch: fetchImpl });
        const deploy = await s.ability("g99-read/deploy-status", {});
        const saved = await store.save({ siteUrl: base, mcpUrl, username, appPassword, abilitiesVersion: install.version, connectedBy });
        return { connection: saved, install, deploy };
      } finally { await s.close(); }
    },

    /**
     * Connect many sites: two at a time, each on its own (one failing does not stop
     * the rest). Results never carry a password.
     * @param {{siteUrl, username, appPassword}[]} sites
     */
    async connectMany(sites, { connectedBy = null, parallel = 2 } = {}) {
      const list = (Array.isArray(sites) ? sites : []).slice(0, 200);
      const out = new Array(list.length);
      let next = 0;
      const worker = async () => {
        while (next < list.length) {
          const i = next++;
          const s = list[i] || {};
          try {
            const r = await this.connect({ siteUrl: s.siteUrl, username: s.username, appPassword: s.appPassword, connectedBy });
            out[i] = { siteUrl: r.connection.siteUrl, ok: true, status: r.connection.status, abilitiesVersion: r.connection.abilitiesVersion, install: r.install.action };
          } catch (e) {
            out[i] = { siteUrl: String(s.siteUrl || ""), ok: false, code: e.code || null, error: String(e.message || e).slice(0, 300) };
          }
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, Math.min(parallel, list.length)) }, worker));
      return { connected: out.filter((r) => r.ok).length, failed: out.filter((r) => !r.ok).length, results: out };
    },

    /** Re-check a connected site and upgrade the abilities when this build has a newer file. */
    async ensure(siteUrl, { force = false } = {}) {
      try {
        return await withSession(siteUrl, async (s, c) => {
          const install = await ensureAbilities(s, { ...installOptions, force, fetch: fetchImpl });
          const connection = await store.mark(c.siteKey, { status: "connected", abilitiesVersion: install.version, lastError: null });
          return { connection, install };
        });
      } catch (e) {
        if (!(e instanceof NovamiraError && (e.code === "auth" || e.code === "unreachable"))) {
          const c = await store.get(siteUrl).catch(() => null);
          if (c) await store.mark(c.siteKey, { status: "error", lastError: e.message });
        }
        throw e;
      }
    },

    /** Run one g99-read ability on a connected site. */
    async read(siteUrl, ability, params = {}) {
      if (!READ_ABILITY.test(String(ability || ""))) throw new NovamiraError("ability_error", `Only g99-read/* abilities can be called here (got ${ability})`);
      return withSession(siteUrl, (s) => s.ability(ability, params || {}));
    },

    /** Several reads over one session: [{ability, params}] -> [{ok, data} | {ok: false, error}]. */
    async readMany(siteUrl, calls) {
      for (const c of calls) if (!READ_ABILITY.test(String(c.ability || ""))) throw new NovamiraError("ability_error", `Only g99-read/* abilities can be called here (got ${c.ability})`);
      return withSession(siteUrl, async (s) => {
        const out = [];
        for (const c of calls) {
          try { out.push({ ok: true, data: await s.ability(c.ability, c.params || {}) }); }
          catch (e) { out.push({ ok: false, error: e.message }); }
        }
        return out;
      });
    },

    list: () => store.list(),
    get: (siteUrl) => store.get(siteUrl),
    remove: (siteUrl) => store.remove(siteUrl),
    localVersion: () => localSource().version,
  };
}

module.exports = { createNovamira, NovamiraError };
