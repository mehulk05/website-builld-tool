#!/usr/bin/env node
// Connect to the build tool every site whose Novamira login is already in your
// Claude configs (Claude Desktop's claude_desktop_config.json and Claude Code's
// ~/.claude.json - entries with WP_API_URL / WP_API_USERNAME / WP_API_PASSWORD).
//
//   node scripts/novamira-connect-from-claude.js              list what it found (no passwords shown)
//   node scripts/novamira-connect-from-claude.js --send       connect them all (asks for the admin password)
//     --tool https://buildtool.gogroth.com                   which build tool (default: production)
//     --only magnoliafammed.gogroth.com,amaniaesthetics.gogroth.com
//
// The passwords go from your machine straight to the build tool, which checks each
// site, installs the g99-read abilities and stores the login encrypted
// (POST /api/novamira/connect-many). The admin password can also come from
// G99_ADMIN_KEY; it is never printed.
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, dflt = "") => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : dflt; };

/** Every Claude config file that can hold MCP servers. */
function configFiles() {
  const files = [path.join(os.homedir(), ".claude.json")];
  const roots = [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Claude-Data"), process.env.APPDATA && path.join(process.env.APPDATA, "Claude"),
    path.join(os.homedir(), "Library", "Application Support", "Claude"), path.join(os.homedir(), ".config", "Claude")].filter(Boolean);
  for (const r of roots) {
    try {
      if (fs.existsSync(path.join(r, "claude_desktop_config.json"))) files.push(path.join(r, "claude_desktop_config.json"));
      for (const d of fs.readdirSync(r)) { const f = path.join(r, d, "claude_desktop_config.json"); if (fs.existsSync(f)) files.push(f); }
    } catch (_) { /* not there */ }
  }
  return [...new Set(files)];
}

/** The WordPress (Novamira) logins in a config: [{ name, siteUrl, username, appPassword, from }]. */
function loginsIn(json, from) {
  const out = [];
  const lists = [json.mcpServers || {}, ...Object.values(json.projects || {}).map((p) => (p && p.mcpServers) || {})];
  for (const servers of lists) {
    for (const [name, s] of Object.entries(servers)) {
      const env = (s && s.env) || {};
      if (!env.WP_API_URL || !env.WP_API_USERNAME || !env.WP_API_PASSWORD) continue;
      let site;
      try { const u = new URL(env.WP_API_URL); site = u.origin; } catch (_) { continue; }
      out.push({ name, siteUrl: site, username: String(env.WP_API_USERNAME), appPassword: String(env.WP_API_PASSWORD), from });
    }
  }
  return out;
}

function findLogins(files = configFiles()) {
  const byHost = new Map();
  for (const f of files) {
    let json;
    try { json = JSON.parse(fs.readFileSync(f, "utf8")); } catch (_) { continue; }
    for (const l of loginsIn(json, f)) {
      const host = new URL(l.siteUrl).host;
      if (!byHost.has(host)) byHost.set(host, l);   // the first config that has the site wins
    }
  }
  return [...byHost.values()];
}

function askHidden(question) {
  return new Promise((resolve) => {
    process.stdout.write(question);
    const stdin = process.stdin;
    if (!stdin.isTTY) { let s = ""; stdin.on("data", (d) => (s += d)).on("end", () => resolve(s.trim())); return; }
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding("utf8");
    let s = "";
    const on = (ch) => {
      if (ch === "\r" || ch === "\n" || ch === "\u0004") { stdin.setRawMode(false); stdin.pause(); stdin.off("data", on); process.stdout.write("\n"); resolve(s); }
      else if (ch === "\u0003") process.exit(130);
      else if (ch === "\u007f" || ch === "\b") { if (s.length) { s = s.slice(0, -1); process.stdout.write("\b \b"); } }
      else { s += ch; process.stdout.write("*"); }
    };
    stdin.on("data", on);
  });
}

async function main() {
  const only = opt("only").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  let logins = findLogins();
  if (only.length) logins = logins.filter((l) => only.includes(new URL(l.siteUrl).host.toLowerCase()));
  if (!logins.length) { console.log("No WordPress (Novamira) logins found in your Claude configs."); return; }
  console.log(`Found ${logins.length} site(s):`);
  for (const l of logins) console.log(`  ${new URL(l.siteUrl).host.padEnd(40)} user ${l.username.padEnd(16)} password ${"*".repeat(8)}  (${path.basename(l.from)})`);
  if (!flag("send")) { console.log("\nNothing sent. Run again with --send to connect them to the build tool."); return; }

  const tool = opt("tool", "https://buildtool.gogroth.com").replace(/\/+$/, "");
  const key = process.env.G99_ADMIN_KEY || await askHidden(`\nBuild tool admin password for ${tool}: `);
  if (!key) { console.log("No admin password - nothing sent."); return; }
  console.log(`\nConnecting ${logins.length} site(s) to ${tool} (each is checked, the read abilities installed, the login stored encrypted)…`);
  const r = await fetch(`${tool}/api/novamira/connect-many`, {
    method: "POST", headers: { "content-type": "application/json", "x-admin-key": key },
    body: JSON.stringify({ sites: logins.map(({ siteUrl, username, appPassword }) => ({ siteUrl, username, appPassword })) }),
    signal: AbortSignal.timeout(30 * 60 * 1000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) { console.log(`The build tool refused (HTTP ${r.status}): ${j.error || "no answer"}`); process.exitCode = 1; return; }
  for (const x of j.results) console.log(`  ${x.ok ? "OK  " : "FAIL"} ${new URL(x.siteUrl || "https://?").host.padEnd(40)} ${x.ok ? `abilities ${x.abilitiesVersion} (${x.install})` : x.error}`);
  console.log(`\n${j.connected} connected, ${j.failed} failed.`);
  if (j.failed) process.exitCode = 1;
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { loginsIn, findLogins, configFiles };
