// The pre-release Business Details check against the client's CONFIRMED details
// (user, 2026-11-05). Until then it only asked whether the site agreed with itself,
// so one wrong phone number used everywhere passed. The confirmed phone, email and
// address are written in the description of "Obtain beta site release approval"
// (lib/qa/intake.js reads them; Onboarding QA reads the same lines).
//
// A detail that is not written there is "Needs Verification" - never guessed, and
// never a reason not to run.
// Pure: no network, no disk.
"use strict";

const digits10 = (s) => String(s || "").replace(/\D/g, "").slice(-10);
const showPhone = (d) => (d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d);
// The identity check keys an address by street number and ZIP ("1110|27609").
function addressKey(addr) {
  const s = String(addr || "");
  const num = (s.match(/^\s*(\d{2,6})\b/) || s.match(/\b(\d{2,6})\s+[A-Za-z]/) || [])[1] || "";
  const zip = (s.match(/\b(\d{5})(?:-\d{4})?\s*$/) || s.match(/\b(\d{5})(?:-\d{4})?\b(?!.*\b\d{5}\b)/) || [])[1] || "";
  return { num, zip };
}

/**
 * compareConfirmed(values, fields) -> { rows: [{ kind, label, confirmed, status, onSite, others }], findings: [{ kind, severity, text }] }
 *   values: the identity check's values ({ phones, emails, addresses }: Map key -> { shown })
 *   fields: mergeClientInfo(...).fields - phone: [10 digits], email: [lowercase], address: [text]
 * status: "match" (confirmed and on the site), "missing" (confirmed, not on the site),
 * "unconfirmed" (nothing written in the release approval task).
 */
function compareConfirmed(values, fields) {
  const V = values || {};
  const F = fields || {};
  const rows = [], findings = [];
  const site = (kind) => [...((V[kind] instanceof Map ? V[kind] : new Map()).entries())];

  // Phone and email: every confirmed one should be on the site, and nothing else.
  for (const [kind, label, list, norm, show] of [
    ["phones", "Phone number", F.phone || [], digits10, showPhone],
    ["emails", "Email", F.email || [], (e) => String(e || "").trim().toLowerCase(), (e) => e],
  ]) {
    const confirmed = [...new Set(list.map(norm).filter(Boolean))];
    if (!confirmed.length) { rows.push({ kind, label, confirmed: [], status: "unconfirmed", onSite: site(kind).map(([, v]) => v.shown), others: [] }); continue; }
    const onSite = site(kind);
    const missing = confirmed.filter((c) => !onSite.some(([k]) => k === c));
    const others = onSite.filter(([k]) => !confirmed.includes(k)).map(([, v]) => v.shown);
    for (const m of missing) findings.push({ kind, severity: "high", text: `The confirmed ${label.toLowerCase()} ${show(m)} is not on the site` });
    for (const o of others) findings.push({ kind, severity: "high", text: `${o} is on the site, but the confirmed ${label.toLowerCase()} is ${confirmed.map(show).join(" / ")}` });
    rows.push({ kind, label, confirmed: confirmed.map(show), status: missing.length || others.length ? "missing" : "match", onSite: onSite.map(([, v]) => v.shown), others });
  }

  // Address: matched by street number and ZIP, the way the identity check reads them.
  const addrs = (F.address || []).filter(Boolean);
  if (!addrs.length) rows.push({ kind: "addresses", label: "Address", confirmed: [], status: "unconfirmed", onSite: site("addresses").map(([, v]) => v.shown), others: [] });
  else {
    const onSite = site("addresses");
    const found = (a) => {
      const { num, zip } = addressKey(a);
      if (!num) return null;
      return onSite.some(([k]) => { const [n, z] = String(k).split("|"); return n === num && (!zip || !z || z === zip); });
    };
    const missing = addrs.filter((a) => found(a) === false);
    const unread = addrs.filter((a) => found(a) === null);
    const others = onSite.filter(([k]) => !addrs.some((a) => { const { num, zip } = addressKey(a); const [n, z] = String(k).split("|"); return n === num && (!zip || !z || z === zip); })).map(([, v]) => v.shown);
    for (const m of missing) findings.push({ kind: "addresses", severity: "high", text: `The confirmed address "${m}" is not on the site` });
    for (const o of others) findings.push({ kind: "addresses", severity: "medium", text: `"${o}" is on the site, but it is not a confirmed address` });
    rows.push({ kind: "addresses", label: "Address", confirmed: addrs, status: missing.length || others.length ? "missing" : unread.length ? "unconfirmed" : "match", onSite: onSite.map(([, v]) => v.shown), others });
  }
  return { rows, findings };
}

// Report lines for one row: what was confirmed, and what the site shows.
function confirmedLines(row, where = "the \"Obtain beta site release approval\" task") {
  if (row.status === "unconfirmed" && !row.confirmed.length) {
    return [`Confirmed: not written in ${where} - Needs Verification.`];
  }
  const L = [`Confirmed: ${row.confirmed.join(" / ")} (from ${where})`];
  if (row.status === "match") L.push("On the site: matches.");
  else if (row.status === "unconfirmed") L.push("On the site: could not be compared - Needs Verification.");
  else {
    const notThere = row.confirmed.filter((c) => !row.onSite.some((s) => s === c || s.replace(/\D/g, "") === c.replace(/\D/g, "")));
    if (row.kind !== "addresses" && notThere.length) L.push(`Not on the site: ${notThere.join(" / ")}`);
    if (row.others.length) L.push(`On the site but not confirmed: ${row.others.join(" / ")}`);
  }
  return L;
}

module.exports = { compareConfirmed, confirmedLines, addressKey, digits10 };
