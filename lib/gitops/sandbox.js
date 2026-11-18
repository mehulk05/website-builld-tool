"use strict";
// A ship can go to a sandbox site instead of the client's beta: the client's approved design, form, menu and
// facts, pushed to a site that is free to overwrite. Ships were being proven on live client betas and broke them
// (Magnolia About, 17 Nov 2026). Only the sandboxes listed here are accepted: a ship can never be pointed at
// another client's site by a request.
//
// SANDBOX_TARGETS (optional): JSON {"name": {"repo": "owner/name", "liveUrl": "https://..."}}. Default: tedtest.

const DEFAULT = { sandbox: { repo: "G99agency/tedtest.gogroth.com", liveUrl: "https://tedtest.gogroth.com" } };

function targets(env = process.env) {
  const raw = env.SANDBOX_TARGETS;
  if (!raw) return DEFAULT;
  try {
    const t = JSON.parse(raw);
    const ok = {};
    for (const [name, v] of Object.entries(t || {})) {
      if (v && /^[\w.-]+\/[\w.-]+$/.test(String(v.repo || "")) && /^https:\/\/[^/]+\/?$/.test(String(v.liveUrl || ""))) ok[name] = { repo: v.repo, liveUrl: String(v.liveUrl).replace(/\/$/, "") };
    }
    return Object.keys(ok).length ? ok : DEFAULT;
  } catch (e) { return DEFAULT; }
}

/**
 * @param {string|undefined} name  the ship request's "target"
 * @returns {{name:string, repo:string, liveUrl:string}|null}  null when no target was asked for
 * @throws when a target was asked for that is not a listed sandbox
 */
function resolveTarget(name, env = process.env) {
  if (name === undefined || name === null || name === "") return null;
  const t = targets(env)[String(name)];
  if (!t) throw new Error(`unknown ship target "${name}": only these sandboxes are allowed: ${Object.keys(targets(env)).join(", ")}`);
  return { name: String(name), ...t };
}

/** The source job as the ship sees it: the sandbox's repo and site, everything else the client's. Never mutates src. */
function asTarget(src, target) {
  if (!target) return src;
  return { ...src, repo: target.repo, liveUrl: target.liveUrl };
}

module.exports = { resolveTarget, asTarget, targets, DEFAULT };
