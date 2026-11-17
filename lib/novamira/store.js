"use strict";
// Where the build tool keeps each site's Novamira connection
// (migrations/023-novamira-connections.sql). Postgres when the history database
// is configured, memory otherwise (connections are then lost on restart).
//
// The Application Password is admin access to a client's site, so it is only
// ever stored encrypted: AES-256-GCM under NOVAMIRA_SECRET_KEY. Without that key
// nothing can be saved - there is no plain-text fallback.

const crypto = require("crypto");

/** The site's key: host without www, plus the path without its trailing slash. */
function siteKeyOf(siteUrl) {
  try {
    const u = new URL(/^https?:\/\//i.test(String(siteUrl)) ? String(siteUrl) : `https://${siteUrl}`);
    return u.host.toLowerCase().replace(/^www\./, "") + u.pathname.replace(/\/+$/, "");
  } catch (_) { return ""; }
}

function keyFrom(secretKey) {
  if (!secretKey || String(secretKey).length < 16) return null;
  return crypto.createHash("sha256").update(String(secretKey)).digest();
}

function encrypt(plain, key) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return "v1:" + Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}

function decrypt(stored, key) {
  const m = /^v1:(.+)$/.exec(String(stored || ""));
  if (!m) throw new Error("unknown secret format");
  const buf = Buffer.from(m[1], "base64");
  const d = crypto.createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8");
}

const iso = (v) => (v ? new Date(v).toISOString() : null);

/** A connection as callers see it: never the secret. */
function publicRow(r) {
  return {
    siteKey: r.site_key, siteUrl: r.site_url, mcpUrl: r.mcp_url, username: r.username,
    abilitiesVersion: r.abilities_version || null, status: r.status, lastError: r.last_error || null,
    checkedAt: iso(r.checked_at), connectedBy: r.connected_by || null, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
  };
}

/**
 * @param {object} o
 * @param {Function} [o.q] HISTORY_DB's never-throwing query (null on failure); memory when absent
 * @param {string} [o.secretKey] NOVAMIRA_SECRET_KEY
 */
function createConnectionStore({ q = null, secretKey = "" } = {}) {
  const key = keyFrom(secretKey);
  const mem = new Map();
  const needKey = () => { if (!key) throw new Error("NOVAMIRA_SECRET_KEY is not set (16+ characters): the build tool will not store a site's Application Password without it"); };

  async function getRow(siteKey) {
    if (!q) return mem.get(siteKey) || null;
    const r = await q("SELECT * FROM novamira_connections WHERE site_key = $1", [siteKey]);
    if (!r) throw new Error("the history database did not answer");
    return r.rows[0] || null;
  }

  return {
    persistent: !!q,
    canStore: !!key,
    siteKeyOf,

    /** Save (or replace) a site's connection. */
    async save({ siteUrl, mcpUrl, username, appPassword, abilitiesVersion = null, status = "connected", lastError = null, connectedBy = null }) {
      needKey();
      const siteKey = siteKeyOf(siteUrl);
      if (!siteKey) throw new Error(`not a site address: ${siteUrl}`);
      const now = new Date();
      const row = {
        site_key: siteKey, site_url: siteUrl, mcp_url: mcpUrl, username, secret: encrypt(appPassword, key),
        abilities_version: abilitiesVersion, status, last_error: lastError, checked_at: now, connected_by: connectedBy,
        created_at: now, updated_at: now,
      };
      if (!q) { const old = mem.get(siteKey); mem.set(siteKey, { ...row, created_at: old ? old.created_at : now }); return publicRow(mem.get(siteKey)); }
      const r = await q(
        `INSERT INTO novamira_connections (site_key, site_url, mcp_url, username, secret, abilities_version, status, last_error, checked_at, connected_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (site_key) DO UPDATE SET site_url = EXCLUDED.site_url, mcp_url = EXCLUDED.mcp_url, username = EXCLUDED.username,
           secret = EXCLUDED.secret, abilities_version = EXCLUDED.abilities_version, status = EXCLUDED.status, last_error = EXCLUDED.last_error,
           checked_at = EXCLUDED.checked_at, connected_by = EXCLUDED.connected_by, updated_at = now()
         RETURNING *`,
        [siteKey, siteUrl, mcpUrl, username, row.secret, abilitiesVersion, status, lastError, now, connectedBy]);
      if (!r) throw new Error("the history database did not save the connection");
      return publicRow(r.rows[0]);
    },

    /** Record a check's outcome (status, version, error) without touching the secret. */
    async mark(siteUrlOrKey, { status, abilitiesVersion, lastError = null }) {
      const siteKey = siteKeyOf(siteUrlOrKey);  // a key reads back as itself
      const now = new Date();
      if (!q) {
        const r = mem.get(siteKey);
        if (!r) return null;
        Object.assign(r, { status, last_error: lastError, checked_at: now, updated_at: now }, abilitiesVersion !== undefined ? { abilities_version: abilitiesVersion } : {});
        return publicRow(r);
      }
      const r = await q(
        `UPDATE novamira_connections SET status = $2, last_error = $3, checked_at = $4, updated_at = now(),
           abilities_version = COALESCE($5, abilities_version) WHERE site_key = $1 RETURNING *`,
        [siteKey, status, lastError, now, abilitiesVersion === undefined ? null : abilitiesVersion]);
      return r && r.rows[0] ? publicRow(r.rows[0]) : null;
    },

    /** The connection with its decrypted password, for opening a session. Null when none. */
    async credentials(siteUrl) {
      const row = await getRow(siteKeyOf(siteUrl));
      if (!row) return null;
      needKey();
      return { ...publicRow(row), appPassword: decrypt(row.secret, key) };
    },

    async get(siteUrl) {
      const row = await getRow(siteKeyOf(siteUrl));
      return row ? publicRow(row) : null;
    },

    async list() {
      if (!q) return [...mem.values()].map(publicRow).sort((a, b) => a.siteKey.localeCompare(b.siteKey));
      const r = await q("SELECT * FROM novamira_connections ORDER BY site_key", []);
      return r ? r.rows.map(publicRow) : [];
    },

    async remove(siteUrl) {
      const siteKey = siteKeyOf(siteUrl);
      if (!q) return mem.delete(siteKey);
      const r = await q("DELETE FROM novamira_connections WHERE site_key = $1", [siteKey]);
      return !!(r && r.rowCount);
    },
  };
}

module.exports = { createConnectionStore, siteKeyOf, encrypt, decrypt, keyFrom };
