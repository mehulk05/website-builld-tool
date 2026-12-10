// Growth99 Website Studio — app shell (left rail + sticky header + ⌘K palette)
// and the small helper namespace every Studio page script builds on.
// Injected on every page. Opt a page out of the chrome with <body data-shell="none">.
(function () {
  "use strict";

  // The head bootstrap resolves the choice before first paint. Keep this in
  // sync when a user changes it or the operating system preference changes.
  const themeKey = "g99ColorTheme";
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  function applyTheme(choice) {
    const resolved = choice === "system" ? (media.matches ? "dark" : "light") : choice;
    document.documentElement.dataset.theme = resolved;
    document.documentElement.dataset.themeChoice = choice;
    document.documentElement.style.colorScheme = resolved;
    const button = document.getElementById("g99theme");
    if (button) {
      button.innerHTML = svg(choice === "system" ? "desktop" : resolved === "dark" ? "moon" : "sun", 18);
      button.setAttribute("aria-label", `Appearance: ${choice}. Choose theme`);
      button.setAttribute("title", `Appearance: ${choice}`);
    }
    document.querySelectorAll("#g99thememenu [data-theme-choice]").forEach((option) => {
      option.setAttribute("aria-checked", String(option.dataset.themeChoice === choice));
    });
  }
  function setTheme(choice) {
    applyTheme(choice);
    try { localStorage.setItem(themeKey, choice); } catch (e) { /* storage may be disabled */ }
  }
  let savedTheme = document.documentElement.dataset.themeChoice || "light";
  if (!["light", "dark", "system"].includes(savedTheme)) savedTheme = "light";
  media.addEventListener("change", () => {
    if (document.documentElement.dataset.themeChoice === "system") applyTheme("system");
  });

  // ---------------------------------------------------------------- helpers
  // One admin-key fetch wrapper for the whole app. Idempotent: older page
  // scripts install their own, and wrapping twice only re-sets the header.
  if (!window.__g99Fetch) {
    const raw = window.fetch.bind(window);
    window.__g99Fetch = raw;
    window.fetch = (url, opts = {}) => {
      if (String(url).startsWith("/api/")) opts.headers = { ...(opts.headers || {}), "x-admin-key": localStorage.getItem("g99AdminKey") || "" };
      return raw(url, opts);
    };
  }

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  // Deterministic per-site colour, drawn from the design's accent family so the
  // avatars across Overview / Sites / Activity read as one palette.
  // Avatars carry white initials, so every entry clears 4.5:1 against #fff.
  const PALETTE = ["#5b4df0", "#0c8378", "#a76809", "#c64c6c", "#2563eb", "#64748b", "#7c3aed", "#07809e"];
  function avatarColor(s) {
    let h = 0;
    for (const c of String(s || "?")) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return PALETTE[h % PALETTE.length];
  }
  const initials = (name) => (name || "?").replace(/[^A-Za-z0-9 ]/g, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
  const host = (url) => { try { return new URL(url).host; } catch (e) { return String(url || "").replace(/^https?:\/\//, "").replace(/\/$/, ""); } };

  function thumbBg(color) { return `linear-gradient(135deg, color-mix(in srgb, ${color} 13%, #ffffff), var(--surface-2))`; }

  // CRO score → the design's three-band colour ramp.
  // croColor is for display-size numbers (≥18.66px bold / ≥24px), where 3:1 applies.
  // croInk is the same ramp for anything smaller, where 4.5:1 does.
  function croColor(c) { return c == null ? "var(--muted)" : c >= 80 ? "var(--good)" : c >= 65 ? "var(--accent)" : "var(--warn)"; }
  function croInk(c) { return c == null ? "var(--muted)" : c >= 80 ? "var(--good-ink)" : c >= 65 ? "var(--accent)" : "var(--warn-ink)"; }
  // Signed deltas are always small text.
  const deltaInk = (d) => (d == null ? "var(--muted)" : d >= 0 ? "var(--good-ink)" : "var(--bad-ink)");

  function relTime(iso) {
    if (!iso) return "";
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (!isFinite(s)) return "";
    if (s < 60) return "just now";
    if (s < 3600) return Math.round(s / 60) + "m ago";
    if (s < 86400) return Math.round(s / 3600) + "h ago";
    if (s < 172800) return "yesterday";
    return Math.round(s / 86400) + "d ago";
  }

  let toastT;
  function toast(m) {
    let t = document.getElementById("toast");
    if (!t) { t = document.createElement("div"); t.id = "toast"; t.className = "toast"; document.body.appendChild(t); }
    // Announced to screen readers: the toast is this app's only feedback channel.
    t.setAttribute("role", "status");
    t.setAttribute("aria-live", "polite");
    t.textContent = m; t.classList.add("show");
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 3600);
  }

  // Promise<boolean> confirmation for anything irreversible or expensive.
  // Resolves false on cancel, scrim click or Escape. Focus lands on the cancel
  // button so a stray Enter never confirms.
  function confirmAction({ title, body, details, confirmLabel = "Confirm", cancelLabel = "Cancel", tone = "primary" }) {
    return new Promise((resolve) => {
      const scrim = document.createElement("div");
      scrim.className = "g99scrim";
      scrim.innerHTML = `
        <div class="g99panel" role="dialog" aria-modal="true" aria-labelledby="g99cft">
          <div class="pb">
            <h2 id="g99cft">${esc(title)}</h2>
            ${body ? `<p>${esc(body)}</p>` : ""}
            ${details ? `<dl>${Object.entries(details).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : ""}
          </div>
          <div class="pf">
            <button class="btn" data-x="no">${esc(cancelLabel)}</button>
            <button class="btn ${tone === "danger" ? "danger" : tone === "warn" ? "warn" : "primary"}" data-x="yes">${esc(confirmLabel)}</button>
          </div>
        </div>`;
      const done = (v) => { window.removeEventListener("keydown", onKey, true); scrim.remove(); resolve(v); };
      const onKey = (e) => {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(false); }
      };
      scrim.addEventListener("click", (e) => { if (e.target === scrim) done(false); });
      scrim.querySelector('[data-x="no"]').onclick = () => done(false);
      scrim.querySelector('[data-x="yes"]').onclick = () => done(true);
      window.addEventListener("keydown", onKey, true);
      document.body.appendChild(scrim);
      scrim.querySelector('[data-x="no"]').focus();
    });
  }

  // ---------------------------------------------------------- password gate
  // A link to this tool should not be the same thing as access to it. This is a
  // doorlock, not an identity system: one shared password, checked by the same
  // /api/auth-check the API gate uses, and remembered in localStorage so it is
  // asked once per browser rather than once per visit.
  //
  // Carries its own stylesheet because edit.html sets data-shell="none" and so
  // never reaches the chrome CSS below.
  function gateStyles() {
    if (document.getElementById("g99gatecss")) return;
    const s = document.createElement("style");
    s.id = "g99gatecss";
    s.textContent = `
      .g99gate {
        position: fixed; inset: 0; z-index: 200; display: grid; place-items: center;
        padding: 24px; background: var(--surface-2, #f7f7f5); font-family: var(--sans, system-ui, sans-serif);
      }
      .g99gate form {
        width: 100%; max-width: 344px; text-align: center;
        background: var(--surface, #fff); border: 1px solid var(--line, #e6e6e3);
        border-radius: 16px; padding: 34px 30px 30px;
        box-shadow: 0 1px 2px rgba(16,16,20,.04), 0 12px 32px rgba(16,16,20,.07);
      }
      .g99gate .lg {
        width: 40px; height: 40px; border-radius: 11px; margin: 0 auto 16px;
        background: var(--ink-btn, #1b1b1f); color: var(--ink-btn-ink, #fff);
        display: grid; place-items: center; font-weight: 800; font-size: 19px;
      }
      .g99gate h1 { margin: 0; font-size: 19px; font-weight: 800; letter-spacing: -.02em; color: var(--ink, #1b1b1f); }
      .g99gate .sub { margin: 3px 0 24px; font-size: 12.5px; font-weight: 600; color: var(--muted, #6e6e75); }
      .g99gate label { display: block; text-align: left; font-size: 12.5px; font-weight: 700; color: var(--ink-2, #52525b); margin-bottom: 7px; }
      .g99gate input {
        width: 100%; box-sizing: border-box; padding: 11px 13px; font: inherit; font-size: 14px;
        color: var(--ink, #1b1b1f); background: var(--surface, #fff);
        border: 1px solid var(--line, #e6e6e3); border-radius: 10px; transition: border-color .14s, box-shadow .14s;
      }
      .g99gate input:focus-visible {
        outline: none; border-color: var(--accent, #5b4df0);
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent, #5b4df0) 18%, transparent);
      }
      /* Reserved so the card does not jump the first time it says no. */
      .g99gate .err { min-height: 17px; margin: 8px 0 0; text-align: left; font-size: 12.5px; font-weight: 600; color: var(--bad, #e5484d); }
      .g99gate button {
        width: 100%; margin-top: 14px; padding: 11px 16px; font: inherit; font-size: 14px; font-weight: 700;
        color: var(--ink-btn-ink, #fff); background: var(--ink-btn, #1b1b1f);
        border: none; border-radius: 10px; cursor: pointer; transition: opacity .14s;
      }
      .g99gate button:hover { opacity: .88; }
      .g99gate button[disabled] { opacity: .55; cursor: default; }
      .g99gate .foot { margin: 16px 0 0; font-size: 11.5px; color: var(--muted, #6e6e75); }`;
    document.head.appendChild(s);
  }

  function passwordGate() {
    return new Promise((resolve) => {
      gateStyles();
      const el = document.createElement("div");
      el.className = "g99gate";
      el.innerHTML = `
        <form role="dialog" aria-modal="true" aria-labelledby="g99gt" novalidate>
          <span class="lg" aria-hidden="true">g</span>
          <h1 id="g99gt">Growth99</h1>
          <p class="sub">Website Build Tool</p>
          <label for="g99pw">Enter password to access</label>
          <input id="g99pw" type="password" autocomplete="current-password" spellcheck="false" autocapitalize="off">
          <p class="err" role="alert"></p>
          <button type="submit">Continue</button>
          <p class="foot">You will only be asked once on this browser.</p>
        </form>`;
      document.body.appendChild(el);
      const prevOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = "hidden";

      const form = el.querySelector("form"), input = el.querySelector("#g99pw");
      const err = el.querySelector(".err"), btn = el.querySelector("button");
      input.focus();

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const key = input.value.trim();
        if (!key) { err.textContent = "Enter the password to continue."; return; }
        btn.disabled = true; btn.textContent = "Checking…"; err.textContent = "";
        // The fetch wrapper above reads the key straight out of localStorage,
        // so the candidate is written before it is tested — and removed again
        // if it turns out to be wrong, so a bad key is never left behind.
        localStorage.setItem("g99AdminKey", key);
        let ok = false, reachable = true;
        try { ok = (await fetch("/api/auth-check", { headers: { "x-login": "1" } })).status !== 401; }
        catch (e2) { reachable = false; }
        btn.disabled = false; btn.textContent = "Continue";
        if (ok) {
          document.documentElement.style.overflow = prevOverflow;
          el.remove();
          return resolve(true);
        }
        localStorage.removeItem("g99AdminKey");
        err.textContent = reachable ? "That password is not right." : "Could not reach the server — try again.";
        input.value = ""; input.focus();
      });
    });
  }

  // A browser arriving back from a successful TED login carries ?ted_sso=<ticket> instead of
  // ADMIN_PASSWORD. Redeemed once, then scrubbed from the URL so a bookmark/share of this link
  // never carries a (short-lived, but still real) credential in it.
  async function consumeTedSso() {
    const params = new URLSearchParams(location.search);
    const token = params.get("ted_sso");
    if (!token) return;
    try {
      const r = await fetch("/api/sso-exchange?token=" + encodeURIComponent(token));
      const data = await r.json().catch(() => null);
      if (data && data.ok) {
        // H-02: the session is an HttpOnly cookie now, so no key reaches the page. Drop any admin key an older
        // build stored, so the header wrapper stops sending it.
        localStorage.removeItem("g99AdminKey");
        // Carried along so the profile chip (top-right) can show who's signed in without a second
        // round trip to TED — cleared together with the key on logout.
        localStorage.setItem("g99UserName", data.name || "");
        localStorage.setItem("g99UserPhoto", data.photo || "");
        // The header is built synchronously as soon as this script runs, straight off whatever was
        // ALREADY in localStorage — which on this exact page load is nothing, since the exchange
        // above is what just wrote it. Without this, the chip shows the generic fallback until the
        // next full page load, even though the user is correctly signed in right now.
        refreshProfileChip();
      }
    } catch (e) { /* falls through to the normal gate below */ }
    params.delete("ted_sso");
    const qs = params.toString();
    history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
  }

  async function logout() {
    // Clears the session cookie first, so the redirect below really lands logged out.
    try { await fetch("/api/session-logout", { method: "POST" }); } catch (e) { /* offline: still leave */ }
    localStorage.removeItem("g99AdminKey");
    localStorage.removeItem("g99UserName");
    localStorage.removeItem("g99UserPhoto");
    // Straight to /login with loggedOut=1 — NOT a plain reload. A reload would hit ensureAuth()'s
    // normal 401 path, which auto-forwards through TED and, since TED's own session is still very
    // much alive, bounces straight back in — logout would never actually show a logged-out state.
    // loggedOut=1 tells /login to wait for an explicit "Continue with TED" click instead of
    // auto-redirecting, so a deliberate logout actually lands somewhere and stays there.
    location.href = "/login?loggedOut=1";
  }

  // "Claude is near its limit", on every page (lib/llm/claude-usage.js reads it every 10 minutes): red when
  // a window is over (a job started now fails or pauses until the reset), amber at 80% or more, nothing
  // otherwise. Each window says when it resets: the weekly one can be days away while the 5-hour one is hours.
  function claudeUsageStrip() {
    const when = (iso) => {
      if (!iso) return "";
      const t = new Date(iso), ms = t - Date.now(), mins = Math.max(0, Math.round(ms / 60000));
      const clock = t.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).toLowerCase();
      const day = t.toDateString() === new Date().toDateString() ? clock : `${t.toLocaleDateString([], { month: "short", day: "numeric" })}, ${clock}`;
      const left = mins < 60 ? `${mins}m` : mins < 2880 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${Math.round(mins / 1440)} days`;
      return `${day} (in ${left})`;
    };
    const pct = (w) => (w && w.utilization != null ? Math.round(w.utilization * 100) : null);
    const draw = (u) => {
      let el = document.getElementById("g99-claude-usage");
      const level = u && u.level;
      if (level !== "limit" && level !== "warn") { if (el) el.remove(); return; }
      const five = u.fiveHour || {}, week = u.sevenDay || {};
      const over = five.status === "rejected" ? five : week.status === "rejected" ? week : (pct(five) || 0) >= (pct(week) || 0) ? five : week;
      const red = level === "limit";
      const head = red ? "Claude's limit is reached — new jobs will stop" : `Claude is at ${Math.max(pct(five) || 0, pct(week) || 0)}% of its limit`;
      const body = red ? `A job started now fails or pauses until ${over.resetAt ? when(over.resetAt) : "the reset"}.`
        : `A big job may run into the limit partway${over.resetAt ? `; it resets ${when(over.resetAt)}` : ""}.`;
      const cap = u.overage && u.overage.status === "rejected" && /spend_cap/.test(u.overage.reason || "") ? " The monthly spend cap is also reached." : "";
      const foot = `5-hour ${pct(five) ?? "–"}%${five.resetAt ? ` (resets ${when(five.resetAt)})` : ""} · weekly ${pct(week) ?? "–"}%${week.resetAt ? ` (resets ${when(week.resetAt)})` : ""}`;
      if (!el) {
        el = document.createElement("div");
        el.id = "g99-claude-usage";
        el.setAttribute("role", red ? "alert" : "status");
        const main = document.querySelector("main") || document.body.firstElementChild;
        (main && main.parentNode ? main.parentNode : document.body).insertBefore(el, main || null);
      }
      el.style.cssText = `margin:12px auto 0;max-width:1240px;box-sizing:border-box;padding:10px 14px;border-radius:10px;font:13px/1.5 inherit;`
        + (red ? "background:#fef0ec;border:1px solid #f7c1c1;color:#912018;" : "background:#fef6e7;border:1px solid #fac775;color:#7a4f00;");
      el.innerHTML = `<b style="font-weight:600">${head}</b> · ${body}${cap}<br><span style="font-size:12px;opacity:.85">${foot}. Running migrations pause and resume by themselves at the reset.</span>`;
    };
    const load = () => fetch("/api/claude/usage", { headers: authHeaders() }).then((r) => (r.ok ? r.json() : null)).then(draw).catch(() => {});
    load();
    setInterval(load, 5 * 60 * 1000);
  }

  async function ensureAuth() {
    await consumeTedSso();
    // No password set on this deployment, or one already stored and still good:
    // nothing is shown at all.
    const r = await fetch("/api/auth-check", { headers: { "x-login": "1" } }).catch(() => null);
    if (!r) return false;              // server unreachable — not an auth failure
    if (r.status !== 401) { claudeUsageStrip(); return true; }
    const body = await r.json().catch(() => ({}));
    if (body && body.tedLoginUrl) {
      // Bounce through our own /login page rather than straight to TED — it is the one place that
      // decides "already signed into TED" (instant bounce back) vs "needs the Google form", and
      // gives a stable landing page after logout instead of a silent redirect from wherever the
      // 401 happened to fire. /login itself carries the buildToolReturnTo handoff to TED; on success
      // TED redirects back here with a ticket, which consumeTedSso() above redeems.
      window.location.href = "/login?next=" + encodeURIComponent(location.pathname + location.search + location.hash);
      return new Promise(() => {});   // navigating away — never resolve
    }
    return passwordGate();             // no TED login configured — old in-page prompt, unchanged
  }

  // Every /api/* route is gated by ADMIN_PASSWORD when deployed. app.js patches window.fetch to add
  // the key, but pages that only load nav.js (job, jobs, ...) never got it and silently 401'd.
  function authHeaders(extra) {
    return { ...(extra || {}), "x-admin-key": localStorage.getItem("g99AdminKey") || "" };
  }
  // Surfaces the HTTP status so callers can tell "unauthorized" from "genuinely missing".
  function httpError(status, message) {
    const e = new Error(message || "request failed (" + status + ")");
    e.status = status;
    return e;
  }
  async function getJSON(url) {
    const r = await fetch(url, { headers: authHeaders() });
    const d = await r.json().catch(() => ({}));
    // Trust the HTTP status only. A 200 body may legitimately carry an `error`
    // field (a failed job, or a soft {active:false,error} status) — that is data
    // to render, NOT a failed request. Throwing on it hid the whole job UI.
    if (!r.ok) throw httpError(r.status, d.error || d.message);
    return d;
  }
  async function postJSON(url, body) {
    const r = await fetch(url, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body || {}),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.error) throw httpError(r.status, d.error);
    return d;
  }

  const IC = {
    home: `<path stroke-linecap="round" stroke-linejoin="round" d="M3 12l9-9 9 9M5 10v10a1 1 0 001 1h4v-6h4v6h4a1 1 0 001-1V10"/>`,
    sites: `<rect x="3" y="4" width="18" height="16" rx="2"/><path stroke-linecap="round" d="M3 9h18"/><circle cx="6.5" cy="6.5" r=".6" fill="currentColor"/>`,
    plus: `<path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14m7-7H5"/>`,
    activity: `<path stroke-linecap="round" stroke-linejoin="round" d="M22 12h-4l-3 9L9 3l-3 9H2"/>`,
    bell: `<path stroke-linecap="round" stroke-linejoin="round" d="M15 17h5l-1.4-1.4A2 2 0 0118 14.2V11a6 6 0 10-12 0v3.2a2 2 0 01-.6 1.4L4 17h5m6 0a3 3 0 11-6 0m6 0H9"/>`,
    sun: `<circle cx="12" cy="12" r="4"/><path stroke-linecap="round" d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>`,
    moon: `<path stroke-linecap="round" stroke-linejoin="round" d="M20.5 15.5A8.5 8.5 0 018.5 3.5 8.5 8.5 0 1020.5 15.5z"/>`,
    search: `<path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-4.3-4.3M17 11a6 6 0 11-12 0 6 6 0 0112 0z"/>`,
    edit: `<path stroke-linecap="round" stroke-linejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.4-9.4a2 2 0 112.8 2.8L11.8 15H9v-2.8l8.6-8.6z"/>`,
    build: `<path stroke-linecap="round" stroke-linejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z"/>`,
    chart: `<path stroke-linecap="round" stroke-linejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m0 0v-6a2 2 0 012-2h2a2 2 0 012 2v6a2 2 0 01-2 2h-2a2 2 0 01-2-2z"/>`,
    ext: `<path stroke-linecap="round" stroke-linejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"/>`,
    back: `<path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7"/>`,
    check: `<path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/>`,
    warn: `<path stroke-linecap="round" stroke-linejoin="round" d="M12 9v4m0 4h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L14.7 3.9a2 2 0 00-3.4 0z"/>`,
    arrow: `<path stroke-linecap="round" stroke-linejoin="round" d="M13 7l5 5-5 5M5 12h13"/>`,
    close: `<path stroke-linecap="round" stroke-linejoin="round" d="M6 6l12 12M18 6L6 18"/>`,
    globe: `<path stroke-linecap="round" stroke-linejoin="round" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0zM3.6 9h16.8M3.6 15h16.8M12 3a15 15 0 010 18 15 15 0 010-18z"/>`,
    repo: `<path stroke-linecap="round" stroke-linejoin="round" d="M4 4v13.5A2.5 2.5 0 006.5 20H20M4 4h13a3 3 0 013 3v13M8 8h6"/>`,
    spark: `<path stroke-linecap="round" stroke-linejoin="round" d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.3 6.9L21 12l-5.7 2.1L13 21l-2.3-6.9L5 12l5.7-2.1L13 3z"/>`,
    desktop: `<rect x="3" y="4" width="18" height="12" rx="2"/><path stroke-linecap="round" d="M8 20h8M12 16v4"/>`,
    mobile: `<rect x="7" y="3" width="10" height="18" rx="2"/><path stroke-linecap="round" d="M11 18h2"/>`,
    refresh: `<path stroke-linecap="round" stroke-linejoin="round" d="M3 3v5h5M3.05 13A9 9 0 106 5.3L3 8"/>`,
    code: `<path stroke-linecap="round" stroke-linejoin="round" d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4"/>`,
    chevron: `<path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7"/>`,
    menu: `<path stroke-linecap="round" stroke-linejoin="round" d="M4 7h16M4 12h16M4 17h16"/>`,
    panel: `<rect x="3" y="4" width="18" height="16" rx="2"/><path stroke-linecap="round" d="M10 4v16"/>`,
    clock: `<circle cx="12" cy="12" r="9"/><path stroke-linecap="round" stroke-linejoin="round" d="M12 7v5l3.5 2"/>`,
    copy: `<rect x="9" y="9" width="11" height="11" rx="2"/><path stroke-linecap="round" stroke-linejoin="round" d="M5 15H4a1 1 0 01-1-1V4a1 1 0 011-1h10a1 1 0 011 1v1"/>`,
    download: `<path stroke-linecap="round" stroke-linejoin="round" d="M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2"/>`,
    file: `<path stroke-linecap="round" stroke-linejoin="round" d="M14 3v5a1 1 0 001 1h5M6 3h8l6 6v10a2 2 0 01-2 2H6a2 2 0 01-2-2V5a2 2 0 012-2z"/>`,
    // download's arrow, reversed — the designer hand-back is its mirror image.
    upload: `<path stroke-linecap="round" stroke-linejoin="round" d="M12 15V3m0 0l-4 4m4-4l4 4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2"/>`,
    logout: `<path stroke-linecap="round" stroke-linejoin="round" d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9"/>`,
    minus: `<path stroke-linecap="round" d="M5 12h14"/>`,
    dots: `<circle cx="5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="19" cy="12" r="1.3" fill="currentColor"/>`,
    history: `<path stroke-linecap="round" stroke-linejoin="round" d="M3 3v5h5M3.05 13A9 9 0 106 5.3L3 8M12 7v5l3 2"/>`,
    eye: `<path stroke-linecap="round" stroke-linejoin="round" d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>`,
    filter: `<path stroke-linecap="round" stroke-linejoin="round" d="M4 5h16l-6 8v5l-4 2v-7L4 5z"/>`,
    linkoff: `<path stroke-linecap="round" stroke-linejoin="round" d="M9 15l-1.5 1.5a3.5 3.5 0 01-5-5L4 10m6-6l1.5-1.5a3.5 3.5 0 015 5L15 9M3 3l18 18"/>`,
    sort: `<path stroke-linecap="round" stroke-linejoin="round" d="M7 4v16m0 0l-3-3m3 3l3-3M17 20V4m0 0l-3 3m3-3l3 3"/>`,
    beaker: `<path stroke-linecap="round" stroke-linejoin="round" d="M9 3h6M10 3v6L4.5 19a1.5 1.5 0 001.3 2h12.4a1.5 1.5 0 001.3-2L14 9V3M7 15h10"/>`,
    pages: `<path stroke-linecap="round" stroke-linejoin="round" d="M8 7h8M8 11h8M8 15h5M6 3h12a2 2 0 012 2v14a2 2 0 01-2 2H6a2 2 0 01-2-2V5a2 2 0 012-2z"/>`,
  };
  // svg(name) → a 1em icon; svg(name, 18) → sized.
  const svg = (name, size, sw) =>
    `<svg style="width:${size || 15}px;height:${size || 15}px;flex:none" fill="none" stroke="currentColor" stroke-width="${sw || 2}" viewBox="0 0 24 24">${IC[name] || ""}</svg>`;

  // --------------------------------------------------- cross-system emission
  // A build here is only half the job: g99-product-service records it, and the TED
  // dashboard closes its tasks from what product-service wrote. Both hops used to be
  // invisible from this tool, so "the site built but the ticket never closed" had no
  // evidence anywhere. server.js now records the outcome of every callback on
  // job.emit; this turns it into something a screen can paint.
  //
  // States, deliberately distinct: pending (not attempted yet) / sending / retrying /
  // ok / error / unknown (product-service answered without saying what it wrote —
  // an older deployment) / disabled (no callback URL configured here at all).
  const EMIT_UI = {
    ok:       { cls: "done",    pill: "good", label: "Delivered" },
    sending:  { cls: "running", pill: "",     label: "Sending\u2026" },
    retrying: { cls: "running", pill: "warn", label: "Retrying\u2026" },
    // Grey (the bare .dot) is deliberate for pending/disabled: nothing has gone wrong,
    // it just has not happened. Amber is reserved for states that need a human to look.
    pending:  { cls: "",        pill: "",     label: "Pending" },
    unknown:  { cls: "queued",  pill: "warn", label: "Unconfirmed" },
    error:    { cls: "error",   pill: "bad",  label: "Failed" },
    disabled: { cls: "",        pill: "",     label: "Not configured" },
  };
  function emitHops(j) {
    // Only build jobs call back. An enrich/edit run reports through its parent build,
    // so claiming a state of its own would be a lie; callers show a pointer instead.
    if (!j || j.type !== "build") return null;
    const e = j.emit || {
      productService: { state: "pending", at: null, attempts: 0, httpStatus: null, error: null },
      ted: { state: "pending", at: null, events: [], error: null },
      history: [],
    };
    const hop = (key, name, why, d) => ({
      key, name, why,
      state: d.state || "pending",
      ui: EMIT_UI[d.state] || EMIT_UI.pending,
      at: d.at || null,
      error: d.error || null,
      httpStatus: d.httpStatus != null ? d.httpStatus : null,
      attempts: d.attempts || 0,
      events: d.events || [],
    });
    return {
      hops: [
        hop("productService", "Growth99 product service",
            "Build status posted to the onboarding webhook", e.productService || {}),
        // Worth stating plainly: TED polls the ledger and acks nothing back, so the
        // honest claim is "the event TED reads exists", never "TED processed it".
        hop("ted", "TED dashboard",
            "Ledger event written for TED to pick up on its next poll", e.ted || {}),
      ],
      history: e.history || [],
      failed: [e.productService, e.ted].some((x) => x && x.state === "error"),
    };
  }

  // Which ledger events a given pipeline step is responsible for producing. Declared, not guessed:
  // this is what lets the UI show "expected but never emitted" — the state that explains an open TED
  // task — rather than only showing what did happen.
  //
  // service_pages is the enrich run: it writes the service-page content AND captures the mockups,
  // so both events belong to that step. WEBSITE_BUILD_COMPLETED is emitted when the job finishes,
  // which is the same moment, but it is listed against the job rather than a step (stepFor = null)
  // so a build that ends early still shows it as missing in the right place.
  const STEP_EVENTS = {
    service_pages: ["SERVICE_PAGES_CREATED", "MOCKUPS_CAPTURED"],
  };
  const EVENT_LABEL = {
    WEBSITE_BUILD_TRIGGERED: "Build accepted",
    WEBSITE_BUILD_QUEUED: "Build queued",
    WEBSITE_BUILD_RUNNING: "Build running",
    WEBSITE_BUILD_COMPLETED: "Build completed",
    WEBSITE_BUILD_FAILED: "Build failed",
    WEBSITE_BUILD_CANCELLED: "Build cancelled",
    SERVICE_PAGES_CREATED: "Content created",
    MOCKUPS_CAPTURED: "Mockups captured",
  };
  // TED closes these tasks off these events. Naming the task makes the panel answer the question
  // people actually arrive with ("mockup ka ticket band kyun nahi hua").
  const EVENT_TASK = {
    SERVICE_PAGES_CREATED: "content.create",
    MOCKUPS_CAPTURED: "mockup.create",
    WEBSITE_BUILD_COMPLETED: "beta_site.develop",
    WEBSITE_BUILD_FAILED: "beta_site.develop",
  };

  /**
   * The delivery story for ONE pipeline step, as rows the UI can paint.
   *
   * Two hops, reported separately because they fail separately and mean different things:
   *
   *   post   — a status callback was POSTed to product-service while the job was on this step.
   *            Every step transition posts one, so a done step with no post row is a real gap.
   *   event  — that callback wrote a ledger event, which is what TED polls. Most posts write
   *            nothing (product-service only writes on a status change) and that is NOT a failure,
   *            so the absence of an event row is only called out for steps that owe one.
   *
   * A step that has not finished owes nothing yet — flagging it would cry wolf on every running
   * build. Old jobs with no stepLog at all show nothing rather than a page full of false gaps.
   */
  function stepEmissions(job, stepIndex, stepKey, stepStatus) {
    if (!job || job.type !== "build") return [];
    const emit = job.emit || {};
    const stepLog = emit.stepLog || {};
    const eventLog = emit.eventLog || {};
    const haveStepData = Object.keys(stepLog).length > 0;
    const row = stepLog[String(stepIndex)];
    const out = [];

    if (row) {
      const failed = !!row.error;
      out.push({
        kind: "post",
        label: "Posted to product service",
        detail: (row.httpStatus ? "HTTP " + row.httpStatus : "no response")
                + (row.attempts > 1 ? " \u00b7 " + row.attempts + " calls" : "")
                + (row.status ? " \u00b7 " + row.status : ""),
        at: row.lastAt || row.firstAt,
        state: failed ? "missing" : "ok",
        error: row.error || null,
      });
    } else if (haveStepData && stepStatus === "done") {
      out.push({
        kind: "post", label: "Posted to product service",
        detail: "no callback recorded for this step", at: null, state: "missing", error: null,
      });
    }

    // Ledger events, attributed to the step they were written from.
    for (const [type, rec] of Object.entries(eventLog)) {
      if (rec && String(rec.step) === String(stepIndex)) {
        out.push({
          kind: "event", label: EVENT_LABEL[type] || type, type,
          task: EVENT_TASK[type] || null,
          detail: "ledger event for TED", at: rec.at, state: "ok", error: null,
        });
      }
    }
    for (const type of STEP_EVENTS[stepKey] || []) {
      if (!eventLog[type] && stepStatus === "done") {
        out.push({
          kind: "event", label: EVENT_LABEL[type] || type, type,
          task: EVENT_TASK[type] || null,
          detail: "expected from this step", at: null, state: "missing", error: null,
        });
      }
    }
    return out;
  }

  // ------------------------------------------------------------ job mapping
  // Both build and edit jobs carry a `steps[]` of {label,status,detail}; every
  // screen that shows a run derives its pill / bar / caption from these three.
  function jobProgress(j) {
    const st = j.steps || [];
    // List rows arrive without `steps` (dropped for size) and carry the
    // server-computed progressPct instead.
    if (!st.length) return typeof j.progressPct === "number" ? j.progressPct : (j.status === "done" ? 100 : 0);
    return Math.round((st.filter((s) => s.status === "done").length / st.length) * 100);
  }
  function jobState(j) {
    if (j.awaitingApproval && !j.approved) return { key: "approval", label: "Needs approval", cls: "warn", bar: "var(--warn)" };
    return ({
      running: { key: "running", label: "Running", cls: "accent", bar: "var(--accent)" },
      queued: { key: "queued", label: "Queued", cls: "", bar: "var(--muted)" },
      paused: { key: "paused", label: "Paused", cls: "warn", bar: "var(--warn)" },
      done: { key: "done", label: "Done", cls: "good", bar: "var(--good)" },
      error: { key: "error", label: "Failed", cls: "bad", bar: "var(--bad)" },
      cancelled: { key: "cancelled", label: "Cancelled", cls: "bad", bar: "var(--bad)" },
    })[j.status] || { key: j.status, label: j.status, cls: "", bar: "var(--muted)" };
  }
  // Claude runs on the subscription, so a call has no per-call price to add to
  // the dollar estimate — but a Claude-only build read "$0.00" as if it did
  // nothing. Show how many calls it made instead. The count comes from the call
  // trail (claudeCalls, or claudeCallCount on list rows); cost.claude only ever
  // counted the site agent's own calls.
  function jobCost(j) {
    const c = j.cost || {};
    const usd = "$" + ((c.gemini || 0) * 0.001 + (c.stitch || 0) * 0.01).toFixed(2);
    const n = typeof j.claudeCallCount === "number" ? j.claudeCallCount
      : Array.isArray(j.claudeCalls) ? j.claudeCalls.length : (c.claude || 0);
    return n ? `${usd} · ${n} Claude call${n === 1 ? "" : "s"}` : usd;
  }
  function jobStepLabel(j) {
    const st = j.steps || [];
    const running = st.find((s) => s.status === "running");
    if (running) return running.label;
    const err = st.find((s) => s.status === "error");
    if (err) return err.label;
    const done = st.filter((s) => s.status === "done");
    return done.length ? done[done.length - 1].label : (st[0] || {}).label || "";
  }
  const isActiveJob = (j) => j.status === "running" || j.status === "queued";

  // Runs belonging to one NocoDB website. Edit jobs carry payload.siteId; build
  // jobs don't, so a site's history is its edit runs. /api/jobs is newest-first.
  const siteJobs = (siteId, jobs) => (jobs || []).filter((j) => j.payload && j.payload.siteId === siteId);
  function siteStatus(site, jobs) {
    const mine = siteJobs(site.siteId, jobs);
    // Same guard as the Activity screen: only a live run can be awaiting you.
    if (mine.some((j) => j.awaitingApproval && !j.approved && isActiveJob(j))) return { key: "attention", label: "Needs approval", cls: "warn", dot: "var(--warn)" };
    if (mine.some(isActiveJob)) return { key: "building", label: "Building", cls: "accent", dot: "var(--accent)" };
    if (!site.githubRepo || !site.liveUrl) return { key: "attention", label: "Needs setup", cls: "warn", dot: "var(--warn)" };
    if (mine.length && mine[0].status === "error") return { key: "attention", label: "Last run failed", cls: "bad", dot: "var(--bad)" };
    return { key: "live", label: "Live", cls: "good", dot: "var(--good)" };
  }

  // "N pages still to build" → build the next batch straight from the reminder.
  // Only pages the scan found missing are built (a partial page needs a person),
  // six at a time, the same as the scan screen's button.
  const BUILD_BATCH = 6;
  function buildCount(r) {
    const missing = r && r.kind === "pages_pending" && r.meta ? Number(r.meta.missing) || 0 : 0;
    return Math.min(BUILD_BATCH, missing);
  }
  async function buildPagesNow(r) {
    const n = buildCount(r);
    if (!n) return;
    const ok = await confirmAction({
      title: `Build ${n} page${n === 1 ? "" : "s"} for ${r.client}?`,
      body: "Claude writes the next missing pages from the live site's content, in the site's current design. It takes 15–50 minutes. You get a preview first; nothing reaches the beta site until someone ships it.",
      confirmLabel: `Build ${n} now`,
    });
    if (!ok) return;
    try {
      const d = await postJSON("/api/build-pages/next", { client: r.client, business: (r.meta && r.meta.business) || "", count: n });
      if (!r.read) postJSON("/api/reminders/read", { ids: [r.id] }).catch(() => {});
      location.href = d.jobUrl;
    } catch (e) { toast(e.message || "Could not start the build"); }
  }

  // A run's summary can quote HTML the agent edited (a table row): read it as page text,
  // cells joined. Older runs stored it that way; new ones are written plain.
  function plain(s) {
    return String(s || "")
      .replace(/<\/t[dh]>\s*<t[dh]\b[^>]*>/gi, " · ")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/\s+/g, " ")
      .trim();
  }

  window.G99 = {
    plain,
    esc, avatarColor, initials, host, thumbBg, croColor, croInk, deltaInk, relTime, toast,
    ensureAuth, getJSON, postJSON, authHeaders, IC, svg, confirm: confirmAction, buildCount, buildPagesNow,
    jobProgress, jobState, jobCost, jobStepLabel, isActiveJob, siteJobs, siteStatus,
    emitHops, stepEmissions,
  };

  // ------------------------------------------------------------ shell chrome
  if (document.body.dataset.shell === "none") { injectPalette(); return; }

  const path = location.pathname;
  // Sites is gone from the rail: it lists the NocoDB websites table, three rows
  // against the client pool's forty-four, and people opened it expecting their
  // clients. The page and its API are untouched — Overview and Review links still
  // read them — it is only off the menu.
  const NAV = [
    { href: "/", label: "Clients", icon: "sites", exact: true },
    { href: "/dashboard", label: "Build a site", icon: "plus" },
    { href: "/jobs", label: "Activity", icon: "activity" },
    { href: "/pipeline", label: "Beta Pipeline", icon: "chart" },
    { href: "/guidelines", label: "Content guidelines", icon: "panel" },
  ];
  // Pages with no rail entry of their own: a client and a run both belong under
  // Clients and Activity respectively, so the rail still shows where you are.
  const CHILD = { "/site": "/", "/client": "/", "/job": "/jobs", "/overview": "/", "/revisions": "/jobs" };
  const active = CHILD[path] || (NAV.find((n) => (n.exact ? path === n.href || path === "/index.html" : path.startsWith(n.href))) || {}).href;

  const css = `
    :root { --g99rail: 240px; --g99head: 64px; }
    body { padding-left: var(--g99rail); padding-top: var(--g99head); }

    /* The shell is injected into legacy pages too, and those re-declare a
       lighter --muted/--ink-3 in their own stylesheet. Pin the chrome's text
       colours so it stays above 4.5:1 wherever it lands. */
    .g99rail, .g99head, .g99pal, .g99scrim { --muted: #6e6e75; --ink-3: #5c5c65; --ink-2: #52525b; }

    .g99rail {
      position: fixed; left: 0; top: 0; bottom: 0; width: var(--g99rail);
      background: var(--surface); border-right: 1px solid var(--line);
      padding: 18px 14px; display: flex; flex-direction: column; gap: 2px;
      z-index: 60; font-family: var(--sans);
    }
    .g99rail .brand { display: flex; align-items: center; gap: 10px; padding: 2px 8px 22px; }
    .g99rail .brand .lg {
      width: 34px; height: 34px; border-radius: 9px; flex: none;
      background: var(--ink-btn); color: var(--ink-btn-ink);
      display: grid; place-items: center; font-weight: 600; font-size: 15px;
    }
    .g99rail .brand b { display: block; font-weight: 600; font-size: 14px; color: #18181b; letter-spacing: -.01em; line-height: 1.2; }
    .g99rail .brand i { display: block; font-style: normal; font-size: 12.5px; color: #71717a; font-weight: 400; line-height: 1.2; }
    .g99rail a {
      display: flex; align-items: center; gap: 10px; height: 40px; padding: 0 12px;
      border-radius: 10px; text-decoration: none; color: #3f3f46;
      font-size: 14px; font-weight: 500; transition: background .14s, color .14s;
    }
    .g99rail a.on { font-weight: 500; }
    .g99rail a:hover { background: #f4f4f5; color: #18181b; }
    .g99rail a.on { background: #eef0ff; color: #4f46e5; }
    .g99rail .sp { flex: 1; }
    .g99rail .me {
      display: flex; align-items: center; gap: 10px; padding: 9px 8px;
      border-top: 1px solid #ededf0; margin-top: 6px; padding-top: 12px;
    }
    .g99rail .me .av {
      width: 34px; height: 34px; border-radius: 9px; flex: none; color: #fff;
      background: #7c3aed;
      display: grid; place-items: center; font-weight: 700; font-size: 12px;
    }
    .g99rail .me b { display: block; font-size: 13.5px; font-weight: 500; color: #18181b; line-height: 1.25; }
    .g99rail .me i { display: block; font-style: normal; font-size: 12px; color: #71717a; font-weight: 400; }

    .g99head {
      position: fixed; top: 0; left: var(--g99rail); right: 0; height: var(--g99head);
      display: flex; align-items: center; gap: 12px; padding: 0 32px; z-index: 55;
      background: var(--surface); border-bottom: 1px solid var(--line);
    }
    .g99head .ttl { font-weight: 500; font-size: 14.5px; color: #18181b; }
    .g99head button, .g99rail button, .g99pal button, .g99pal input { font-family: var(--sans); }
    .g99head .newsite { height: 40px; padding: 0 16px; border-radius: 10px; font-weight: 500; font-size: 14px; display: inline-flex; align-items: center; gap: 6px; background: #18181b; }
    .g99head .searchbtn {
      margin-left: auto; display: flex; align-items: center; gap: 8px; width: 300px; height: 40px;
      background: var(--surface); border: 1px solid var(--line); border-radius: 10px;
      padding: 0 10px; color: #71717a; font: inherit; font-size: 13.5px; border-color: #e4e4e7 !important;
      cursor: pointer; box-shadow: none; transition: border-color .14s;
    }
    .g99head .searchbtn:hover { border-color: var(--ink-3); }
    .g99head .searchbtn span { flex: 1; text-align: left; }
    .g99head kbd {
      font-family: var(--mono); font-size: 11px; font-weight: 500;
      background: var(--line-2); border: 1px solid var(--line);
      border-radius: 5px; padding: 1px 6px; color: #71717a; background: #f4f4f5 !important; border-color: transparent !important;
    }
    /* Profile — avatar + name button, always rightmost, after "New site". Clicking it opens a
       small popover with just the logout action, so the header shows who's signed in at a glance
       without a wide always-open pill. */
    .g99head .profile { position: relative; flex: none; }
    .g99head .profile .avbtn {
      display: flex; align-items: center; gap: 8px; flex: none; max-width: 200px;
      border: 1px solid #e4e4e7; background: var(--surface); padding: 3px 10px 3px 3px;
      border-radius: 999px; cursor: pointer; box-shadow: none;
      transition: border-color .14s, background .14s;
    }
    .g99head .profile .avbtn:hover { background: var(--line-2); }
    .g99head .profile .avbtn[aria-expanded="true"] { border-color: var(--accent); }
    .g99head .profile .av {
      width: 32px; height: 32px; border-radius: 50%; flex: none; object-fit: cover;
      background: #e4e4e7; color: #18181b;
      display: grid; place-items: center; font-weight: 600; font-size: 12px;
    }
    .g99head .profile .nm {
      font-size: 14px; font-weight: 500; color: #18181b; min-width: 0;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .g99head .profile .avbtn .chev {
      flex: none; color: var(--muted); transition: transform .14s;
    }
    .g99head .profile .avbtn[aria-expanded="true"] .chev { transform: rotate(180deg); }
    @media (max-width: 640px) { .g99head .profile .nm, .g99head .profile .chev { display: none; } .g99head .profile .avbtn { padding: 3px; } }

    .g99head .profile .dropdown {
      position: absolute; top: calc(100% + 10px); right: 0; z-index: 70; display: block;
      width: 160px; background: var(--surface); border: 1px solid var(--line);
      border-radius: 12px; box-shadow: var(--shadow-lg); padding: 6px;
      opacity: 0; transform: translateY(-4px) scale(.98); pointer-events: none;
      transition: opacity .14s, transform .14s;
    }
    .g99head .profile .dropdown.open { opacity: 1; transform: none; pointer-events: auto; }
    /* Notifications panel: open reminders, grouped by site, unread first-class, paged on scroll. */
    .g99head .bell { position: relative; flex: none; }
    .g99head .bellbtn {
      position: relative; display: grid; place-items: center; width: 40px; height: 40px;
      border: 1px solid #e4e4e7; background: var(--surface); border-radius: 10px;
      color: var(--ink-2); cursor: pointer; box-shadow: none;
    }
    .g99head .bellbtn:hover, .g99head .bellbtn[aria-expanded="true"] { border-color: var(--accent); color: var(--accent); }
    .g99head .bellbtn .count {
      position: absolute; top: -6px; right: -6px; min-width: 18px; height: 18px; padding: 0 5px;
      border-radius: 9px; background: var(--bad, #e5484d); color: #fff; font: 700 10.5px/18px var(--sans);
      text-align: center; box-shadow: 0 0 0 2px var(--bg);
    }
    .g99head .bellmenu {
      position: absolute; top: calc(100% + 10px); right: 0; z-index: 70; width: min(420px, calc(100vw - 24px));
      display: flex; flex-direction: column; max-height: min(580px, calc(100vh - 90px));
      background: var(--surface); border: 1px solid color-mix(in srgb, var(--line) 80%, transparent); border-radius: 16px;
      box-shadow: 0 24px 48px -12px rgba(15, 23, 42, .18), 0 6px 16px -6px rgba(15, 23, 42, .08);
      opacity: 0; transform: translateY(-4px) scale(.98); transform-origin: top right; pointer-events: none;
      transition: opacity .16s ease, transform .16s ease;
    }
    .g99head .bellmenu.open { opacity: 1; transform: none; pointer-events: auto; }
    /* On a phone the bell sits mid-bar, so a panel anchored to it runs off the left edge. */
    @media (max-width: 720px) {
      .g99head .bellmenu { position: fixed; top: calc(var(--g99head) + 6px); left: 12px; right: 12px; width: auto; }
    }
    .g99head .bellmenu .bhead { display: flex; align-items: center; gap: 8px; padding: 16px 18px 12px; flex: none; }
    .g99head .bellmenu .bhead h3 { margin: 0; font-size: 15px; font-weight: 700; color: var(--ink); letter-spacing: -.01em; }
    .g99head .bellmenu .bhead .pill { font: 600 11px/1 var(--sans); padding: 4px 8px; border-radius: 20px; background: var(--accent-soft); color: var(--accent); }
    .g99head .bellmenu .bhead .pill[hidden], .g99head .bellbtn .count[hidden] { display: none; }
    .g99head .bellmenu .bhead .markall {
      margin-left: auto; border: none; background: none; color: var(--ink-3); font: 500 12px/1 var(--sans);
      cursor: pointer; padding: 6px 8px; border-radius: 7px; transition: color .12s, background .12s;
    }
    .g99head .bellmenu .bhead .markall:hover { color: var(--accent); background: var(--accent-soft); }
    .g99head .bellmenu .bhead .markall:disabled { color: var(--muted); opacity: .6; cursor: default; background: none; }
    .g99head .bellmenu .blist { overflow-y: auto; padding: 0 0 6px; display: flex; flex-direction: column; overscroll-behavior: contain; border-top: 1px solid var(--line-2, var(--line)); }
    .g99head .bellmenu .bgroup { flex: none; padding: 4px 0 2px; }
    .g99head .bellmenu .bgroup + .bgroup { border-top: 1px solid var(--line-2, var(--line)); }
    /* Site divider: a quiet label, not a box. */
    .g99head .bellmenu .bsite {
      display: flex; align-items: center; gap: 8px; padding: 10px 18px 4px;
      font-size: 12px; font-weight: 500; color: var(--muted); text-decoration: none;
    }
    .g99head .bellmenu .bsite:hover { color: var(--accent); }
    .g99head .bellmenu .bsite .av { width: 18px; height: 18px; border-radius: 5px; display: grid; place-items: center; color: #fff; font: 700 9.5px/1 var(--sans); flex: none; }
    .g99head .bellmenu .bsite .host { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .g99head .bellmenu .bsite .n { margin-left: auto; font-size: 11px; }
    .g99head .bellmenu a.item {
      position: relative; display: grid; grid-template-columns: 36px minmax(0, 1fr); gap: 12px; align-items: start;
      margin: 2px 8px; padding: 10px; border-radius: 12px; text-decoration: none; color: var(--ink);
      transition: background .12s;
    }
    .g99head .bellmenu a.item:hover, .g99head .bellmenu a.item:focus-visible { background: var(--line-2); outline: none; }
    /* Unread: a light tint and a heavier title. No dots, no borders. */
    .g99head .bellmenu a.item.unread { background: color-mix(in srgb, var(--accent) 7%, var(--surface)); }
    .g99head .bellmenu a.item.unread:hover { background: color-mix(in srgb, var(--accent) 11%, var(--surface)); }
    .g99head .bellmenu .kic { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; }
    .g99head .bellmenu .kic svg { width: 17px; height: 17px; }
    .g99head .bellmenu .kic.pages_pending { background: var(--warn-soft); color: var(--warn-ink); }
    .g99head .bellmenu .kic.restyle_ready { background: var(--good-soft); color: var(--good-ink); }
    .g99head .bellmenu .kic.upload_to_approve { background: var(--accent-soft); color: var(--accent); }
    .g99head .bellmenu .kic.job_failed { background: var(--bad-soft); color: var(--bad-ink); }
    .g99head .bellmenu .kic.scan_failed { background: var(--bad-soft); color: var(--bad-ink); }
    .g99head .bellmenu .kic.scan_incomplete { background: var(--warn-soft); color: var(--warn-ink); }
    .g99head .bellmenu a.item .top { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
    .g99head .bellmenu a.item b { flex: 1; min-width: 0; font-size: 13.5px; font-weight: 600; line-height: 1.35; color: var(--ink); }
    .g99head .bellmenu a.item.unread b { font-weight: 700; }
    .g99head .bellmenu a.item .when { flex: none; font-size: 11px; color: var(--muted); transition: opacity .12s; }
    .g99head .bellmenu a.item .msg {
      display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
      font-size: 12px; color: var(--ink-3); margin-top: 3px; line-height: 1.45;
    }
    /* Quick actions: always shown under the text, so nothing moves or overlaps. */
    .g99head .bellmenu .qa { display: flex; gap: 6px; margin-top: 8px; }
    .g99head .bellmenu .qa span {
      display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 10px; border-radius: 8px; cursor: pointer;
      font-size: 12px; font-weight: 600; color: var(--ink-2); background: var(--surface); border: 1px solid var(--line);
      transition: background .12s, border-color .12s, color .12s;
    }
    .g99head .bellmenu .qa span:hover { border-color: var(--accent); color: var(--accent); }
    .g99head .bellmenu .qa span.go { background: var(--accent); border-color: var(--accent); color: #fff; }
    .g99head .bellmenu .qa span.go:hover { filter: brightness(1.08); color: #fff; }
    .g99head .bellmenu .qa span.x { margin-left: auto; color: var(--muted); border-color: transparent; background: none; }
    .g99head .bellmenu .qa span.x:hover { color: var(--bad-ink); background: var(--bad-soft); border-color: transparent; }
    .g99head .bellmenu .bfoot { padding: 10px; text-align: center; font-size: 12px; color: var(--muted); flex: none; }
    .g99head .bellmenu .none { padding: 40px 16px; text-align: center; color: var(--muted); font-size: 12.5px; line-height: 1.6; }
    .g99head .bellmenu .none svg { width: 28px; height: 28px; color: var(--line); display: block; margin: 0 auto 10px; }
    .g99head .profile .logout {
      display: flex; align-items: center; gap: 10px; width: 100%;
      border: none; background: none; color: var(--bad, #e5484d); text-align: left;
      font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
      padding: 9px 10px; border-radius: 9px; transition: background .12s;
    }
    .g99head .profile .logout:hover { background: var(--danger-soft, #fdecec); }
    .g99head .appearance { position: relative; flex: none; }
    .g99head .appearance .appearance-btn {
      display: grid; place-items: center; width: 40px; height: 40px;
      border: 1px solid var(--line); background: var(--surface); color: var(--ink-2);
      border-radius: 10px; cursor: pointer; padding: 0;
    }
    .g99head .appearance .appearance-btn:hover,
    .g99head .appearance .appearance-btn[aria-expanded="true"] { border-color: var(--accent); color: var(--accent); }
    .g99head .appearance .appearance-menu {
      position: absolute; top: calc(100% + 10px); right: 0; z-index: 72; width: 154px;
      background: var(--surface); border: 1px solid var(--line); border-radius: 12px;
      box-shadow: var(--shadow-lg); padding: 6px; opacity: 0;
      transform: translateY(-4px) scale(.98); pointer-events: none;
      transition: opacity .14s, transform .14s;
    }
    .g99head .appearance .appearance-menu.open { opacity: 1; transform: none; pointer-events: auto; }
    .g99head .appearance .appearance-menu button {
      display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 10px;
      border: 0; border-radius: 8px; background: none; color: var(--ink-2);
      text-align: left; font: inherit; font-size: 13px; cursor: pointer;
    }
    .g99head .appearance .appearance-menu button:hover { background: var(--surface-2); color: var(--ink); }
    .g99head .appearance .appearance-menu button[aria-checked="true"] { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
    /* hamburger — only exists below the drawer breakpoint */
    .g99head .menu { display: none; }
    .g99railscrim { display: none; }

    .g99pal {
      position: fixed; inset: 0; z-index: 300; background: rgba(18, 18, 26, .32);
      backdrop-filter: blur(3px); justify-content: center; align-items: flex-start;
      padding-top: 12vh; display: none;
    }
    .g99pal.open { display: flex; }
    .g99pal .box {
      width: min(560px, 92vw); background: var(--surface); border: 1px solid var(--line);
      border-radius: 16px; box-shadow: var(--shadow-lg); overflow: hidden;
      animation: g99pop .18s ease both;
    }
    .g99pal .top { display: flex; align-items: center; gap: 11px; padding: 15px 18px; border-bottom: 1px solid var(--line); }
    .g99pal .top input { flex: 1; border: none; outline: none; background: none; font: inherit; font-size: 15px; color: var(--ink); padding: 0; box-shadow: none; }
    .g99pal .top input:focus { box-shadow: none; }
    .g99pal .list { padding: 8px; max-height: 52vh; overflow: auto; }
    .g99pal .grp { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); padding: 8px 10px 4px; }
    .g99pal .it { display: flex; align-items: center; gap: 12px; padding: 10px 11px; border-radius: 10px; cursor: pointer; }
    .g99pal .it:hover, .g99pal .it.cur { background: var(--line-2); }
    .g99pal .it .ic { width: 28px; height: 28px; border-radius: 8px; flex: none; display: grid; place-items: center; background: var(--accent-soft); color: var(--accent); }
    .g99pal .it .lb { flex: 1; min-width: 0; font-size: 13.5px; font-weight: 600; color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .g99pal .it .hint { font-size: 11px; color: var(--muted); font-weight: 600; }

    /* Below 900px the rail becomes an off-canvas drawer behind a hamburger,
       so navigation costs 60px of chrome instead of ~170px. */
    @media (max-width: 900px) {
      :root { --g99rail: 0px; }
      body { padding-left: 0; }
      .g99rail {
        width: 264px; transform: translateX(-100%);
        transition: transform .2s ease; box-shadow: var(--shadow-lg);
      }
      .g99rail.open { transform: none; }
      .g99railscrim {
        display: block; position: fixed; inset: 0; z-index: 59;
        background: rgba(18, 18, 26, .32); opacity: 0; pointer-events: none;
        transition: opacity .2s ease;
      }
      .g99railscrim.open { opacity: 1; pointer-events: auto; }
      .g99head { left: 0; padding: 0 14px; gap: 10px; }
      .g99head .menu {
        display: grid; place-items: center; width: 38px; height: 38px; flex: none;
        border: 1px solid var(--line); background: var(--surface); color: var(--ink-2);
        border-radius: 10px; cursor: pointer; padding: 0;
      }
      .g99head .searchbtn { width: auto; padding: 8px 10px; }
      .g99head .searchbtn span, .g99head kbd { display: none; }
      .g99head .newsite span { display: none; }
    }
    @media (prefers-reduced-motion: reduce) {
      .g99rail, .g99railscrim { transition: none; }
    }
  `;
  const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  // Primary navigation is a real <nav> landmark, with the current page marked
  // via aria-current rather than colour alone.
  const rail = document.createElement("nav");
  rail.className = "g99rail";
  rail.setAttribute("aria-label", "Primary");
  rail.innerHTML = `
    <div class="brand"><span class="lg" aria-hidden="true">g</span><div><b>Growth99</b><i>Studio</i></div></div>
    ${NAV.map((n) => `<a href="${n.href}" class="${active === n.href ? "on" : ""}"${active === n.href ? ' aria-current="page"' : ""}>${svg(n.icon, 17)}${n.label}</a>`).join("")}
    <div class="sp"></div>
    <div class="me"><span class="av" aria-hidden="true">G</span><div><b>Growth99 team</b><i>Internal Beta</i></div></div>`;

  // Page title: <body data-title="…"> wins, else the part of <title> after "· ".
  const title = document.body.dataset.title || (document.title.split("·").pop() || "Studio").trim();
  const head = document.createElement("header");
  head.className = "g99head";
  // "New site" is the header's primary action — pointless on the page it opens.
  const onBuild = path === "/dashboard" || path === "/dashboard.html";
  function profileChipHtml() {
    const userName = localStorage.getItem("g99UserName") || "";
    const userPhoto = localStorage.getItem("g99UserPhoto") || "";
    const initial = (userName.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("") || "G").toUpperCase();
    return `
      ${userPhoto ? `<img class="av" src="${esc(userPhoto)}" alt="" referrerpolicy="no-referrer">` : `<span class="av" aria-hidden="true">${esc(initial)}</span>`}
      <span class="nm">${esc(userName || "Growth99 team")}</span>
      <span class="chev" aria-hidden="true">${svg("chevron", 13, 2.4)}</span>`;
  }
  // Re-reads localStorage and repaints the chip in place — needed because consumeTedSso() can
  // populate g99UserName/g99UserPhoto AFTER this header has already been built from whatever was
  // (or wasn't) in localStorage at script-load time. Only touches the button's contents, not the
  // button element itself, so the click listener attached to it below stays intact.
  function refreshProfileChip() {
    const btn = document.getElementById("g99profile");
    if (btn) btn.innerHTML = profileChipHtml();
  }
  head.innerHTML = `
    <button class="menu" id="g99menu" aria-label="Open navigation" aria-expanded="false" aria-controls="g99rail">${svg("menu", 18)}</button>
    <div class="ttl">${esc(title)}</div>
    <button class="searchbtn" id="g99search" aria-label="Search sites and actions">${svg("search", 15)}<span>Search sites, actions…</span><kbd>${/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘K" : "Ctrl K"}</kbd></button>
    ${onBuild ? "" : `<a class="btn primary newsite" href="/dashboard">${svg("plus", 15, 2.2)}<span>New site</span></a>`}
    <div class="bell">
      <button class="bellbtn" id="g99bell" aria-haspopup="true" aria-expanded="false" aria-label="Reminders">${svg("bell", 17)}<span class="count" id="g99bellcount" hidden></span></button>
      <div class="bellmenu" id="g99bellmenu" role="dialog" aria-label="Notifications">
        <div class="bhead"><h3>Notifications</h3><span class="pill" id="g99bellunread" hidden></span>
          <button class="markall" id="g99markall" type="button">Mark all as read</button></div>
        <div class="blist" id="g99belllist"></div>
      </div>
    </div>
    <div class="appearance">
      <button class="appearance-btn" id="g99theme" type="button" aria-haspopup="true" aria-expanded="false" aria-controls="g99thememenu"></button>
      <div class="appearance-menu" id="g99thememenu" role="menu" aria-label="Appearance">
        <button type="button" role="menuitemradio" data-theme-choice="light" aria-checked="false">${svg("sun", 16)}Light</button>
        <button type="button" role="menuitemradio" data-theme-choice="dark" aria-checked="false">${svg("moon", 16)}Dark</button>
        <button type="button" role="menuitemradio" data-theme-choice="system" aria-checked="false">${svg("desktop", 16)}System</button>
      </div>
    </div>
    <div class="profile">
      <button class="avbtn" id="g99profile" aria-haspopup="true" aria-expanded="false" aria-label="Account menu">${profileChipHtml()}</button>
      <div class="dropdown" id="g99profilemenu" role="menu">
        <button class="logout" id="g99logout" role="menuitem">${svg("logout", 15)}<span>Log out</span></button>
      </div>
    </div>`;

  const skip = document.createElement("a");
  skip.className = "g99skip";
  skip.textContent = "Skip to main content";

  const railScrim = document.createElement("div");
  railScrim.className = "g99railscrim";

  // Point the skip link at the page's main region. Pages keep whatever id their
  // own script already queries (site/job render into #wrap), so adopt it rather
  // than renaming and breaking them.
  const wrap = document.querySelector("main, .wrap, .shell");
  if (wrap) {
    if (!wrap.id) wrap.id = "g99main";
    if (wrap.tagName !== "MAIN") wrap.setAttribute("role", "main");
    if (!wrap.hasAttribute("tabindex")) wrap.setAttribute("tabindex", "-1");
    skip.href = "#" + wrap.id;
  } else {
    skip.style.display = "none";
  }

  document.body.insertBefore(railScrim, document.body.firstChild);
  document.body.insertBefore(head, document.body.firstChild);
  document.body.insertBefore(rail, document.body.firstChild);
  document.body.insertBefore(skip, document.body.firstChild);
  head.querySelector("#g99search").onclick = () => openPalette();
  head.querySelector("#g99logout").onclick = () => logout();
  setTheme(savedTheme);
  const themeBtn = head.querySelector("#g99theme");
  const themeMenu = head.querySelector("#g99thememenu");
  const setThemeMenu = (open) => {
    themeMenu.classList.toggle("open", open);
    themeBtn.setAttribute("aria-expanded", String(open));
  };
  themeBtn.onclick = (e) => {
    e.stopPropagation();
    const open = !themeMenu.classList.contains("open");
    setThemeMenu(open);
    if (open) themeMenu.querySelector('[aria-checked="true"]').focus();
  };
  themeMenu.addEventListener("click", (e) => {
    const option = e.target.closest("[data-theme-choice]");
    if (!option) return;
    setTheme(option.dataset.themeChoice);
    setThemeMenu(false);
    themeBtn.focus();
  });
  themeMenu.addEventListener("keydown", (e) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const choices = [...themeMenu.querySelectorAll("[data-theme-choice]")];
    const current = choices.indexOf(document.activeElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? choices.length - 1
      : (current + (e.key === "ArrowDown" ? 1 : -1) + choices.length) % choices.length;
    choices[next].focus();
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#g99theme, #g99thememenu")) setThemeMenu(false);
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && themeMenu.classList.contains("open")) { setThemeMenu(false); themeBtn.focus(); }
  });

  // ---- profile menu ----
  const profileBtn = head.querySelector("#g99profile");
  const profileMenu = head.querySelector("#g99profilemenu");
  const setProfileMenu = (open) => {
    profileMenu.classList.toggle("open", open);
    profileBtn.setAttribute("aria-expanded", String(open));
  };
  profileBtn.onclick = (e) => { e.stopPropagation(); setProfileMenu(!profileMenu.classList.contains("open")); };
  document.addEventListener("click", (e) => {
    if (!profileMenu.classList.contains("open")) return;
    if (!e.target.closest("#g99profilemenu, #g99profile")) setProfileMenu(false);
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && profileMenu.classList.contains("open")) { setProfileMenu(false); profileBtn.focus(); }
  });

  // ---- notifications bell ----
  // Open reminders, grouped by site, newest first; 20 at a time with more loaded as
  // the list scrolls, so the panel stays light however many pile up. Opening one
  // marks it read before following its link; "Mark all as read" clears the badge.
  const bellBtn = head.querySelector("#g99bell");
  const bellMenu = head.querySelector("#g99bellmenu");
  const bellCount = head.querySelector("#g99bellcount");
  const bellList = head.querySelector("#g99belllist");
  const bellUnread = head.querySelector("#g99bellunread");
  const markAll = head.querySelector("#g99markall");
  const PAGE = 20;
  const KIND_ICON = {
    pages_pending: '<path stroke-linecap="round" stroke-linejoin="round" d="M9 12h6m-6 4h6M7 3h7l5 5v11a2 2 0 01-2 2H7a2 2 0 01-2-2V5a2 2 0 012-2z"/>',
    restyle_ready: '<path stroke-linecap="round" stroke-linejoin="round" d="M5 3v4M3 5h4M6 17v4m-2-2h4M13 3l2.3 6.9L22 12l-6.7 2.1L13 21l-2.3-6.9L4 12l6.7-2.1L13 3z"/>',
    upload_to_approve: '<path stroke-linecap="round" stroke-linejoin="round" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M12 4v12m0-12l-4 4m4-4l4 4"/>',
    job_failed: '<path stroke-linecap="round" stroke-linejoin="round" d="M12 9v4m0 4h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z"/>',
    scan_failed: '<path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-4.3-4.3M10 17a7 7 0 110-14 7 7 0 010 14zM8 8l4 4m0-4l-4 4"/>',
    scan_incomplete: '<path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-4.3-4.3M10 17a7 7 0 110-14 7 7 0 010 14zM10 7v3m0 3h.01"/>',
  };
  const kic = (k) => `<span class="kic ${esc(k)}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${KIND_ICON[k] || KIND_ICON.pages_pending}</svg></span>`;
  // The client page's Alerts section draws the same icons.
  window.G99.kindIcon = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${KIND_ICON[k] || KIND_ICON.pages_pending}</svg>`;
  const bell = { items: [], next: 0, loading: false, unread: 0, open: 0 };

  const badge = () => {
    bellCount.hidden = !bell.unread;
    bellCount.textContent = bell.unread > 99 ? "99+" : String(bell.unread);
    bellUnread.hidden = !bell.unread;
    bellUnread.textContent = `${bell.unread} new`;
    markAll.disabled = !bell.unread;
    bellBtn.setAttribute("aria-label", bell.unread ? `Notifications: ${bell.unread} unread` : "Notifications: none unread");
  };
  // The one next step for each kind, right on the row.
  const quickActions = (r) => {
    const n = buildCount(r);
    if (r.kind === "pages_pending" && n) return `<span class="go" role="button" data-qa="build">Build ${n} now</span>`;
    if (!r.link) return "";
    const label = { restyle_ready: "Preview ↗", upload_to_approve: "Review upload", job_failed: "Open run", pages_pending: "View scan" }[r.kind] || "Open";
    return `<span class="${r.kind === "job_failed" ? "" : "go"}" role="button" data-qa="open">${label}</span>`;
  };
  const drawBell = () => {
    badge();
    if (!bell.items.length && bell.next === null) {
      bellList.innerHTML = `<div class="none"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">${IC.bell}</svg>You're all caught up.<br>Nothing needs doing right now.</div>`;
      return;
    }
    // Grouped by site in the order each site first appears, so a later page adds
    // to a site's card instead of starting a second one.
    const groups = new Map();
    for (const r of bell.items) { if (!groups.has(r.client)) groups.set(r.client, []); groups.get(r.client).push(r); }
    bellList.innerHTML = [...groups].map(([site, rows]) => `<section class="bgroup">
        <a class="bsite" href="/client?key=${encodeURIComponent(site)}#alerts"><span class="av" style="background:${avatarColor(site)}">${esc(initials(site))}</span>
          <span class="host">${esc(site)}</span><span class="n">${rows.length}</span></a>
        ${rows.map((r) => `<a class="item${r.read ? "" : " unread"}" data-id="${r.id}" href="/client?key=${encodeURIComponent(site)}#alerts">
          ${kic(r.kind)}<span><span class="top"><b>${esc(r.title)}</b><span class="when">${r.updatedAt ? esc(relTime(r.updatedAt)) : ""}</span></span>
          ${r.message ? `<span class="msg">${esc(r.message)}</span>` : ""}
          <span class="qa">${quickActions(r)}<span class="x" role="button" data-qa="dismiss" title="Dismiss">Dismiss</span></span></span></a>`).join("")}
      </section>`).join("")
      + `<div class="bfoot" id="g99bellmore">${bell.next === null ? (bell.items.length > PAGE ? "That's everything." : "") : '<span class="spin"></span>'}</div>`;
    const more = bellList.querySelector("#g99bellmore");
    if (more && bell.next !== null) bellObs.observe(more);
  };
  const loadPage = async (reset) => {
    if (bell.loading || (!reset && bell.next === null)) return;
    bell.loading = true;
    try {
      const from = reset ? 0 : bell.next;
      const d = await getJSON(`/api/reminders?limit=${PAGE}&offset=${from}`);
      bell.items = reset ? (d.reminders || []) : bell.items.concat(d.reminders || []);
      bell.next = d.nextOffset == null ? null : d.nextOffset;
      bell.unread = d.unread || 0; bell.open = d.open || 0;
      drawBell();
    } catch (e) { /* the bell is optional */ }
    bell.loading = false;
  };
  // Next page when the last row scrolls into view inside the panel.
  const bellObs = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) { bellObs.disconnect(); loadPage(false); } },
    { root: bellList, rootMargin: "80px" });
  // Between opens only the badge is kept fresh: one row, and the counts.
  const refreshBadge = async () => {
    try { const d = await getJSON("/api/reminders?limit=1"); bell.unread = d.unread || 0; bell.open = d.open || 0; badge(); } catch (e) { /* optional */ }
  };
  const setBell = (open) => {
    bellMenu.classList.toggle("open", open);
    bellBtn.setAttribute("aria-expanded", String(open));
    if (open) loadPage(true);
  };
  bellBtn.onclick = (e) => { e.stopPropagation(); setBell(!bellMenu.classList.contains("open")); };
  bellList.addEventListener("click", async (e) => {
    const a = e.target.closest("a.item");
    if (!a) return;
    const r = bell.items.find((x) => String(x.id) === a.dataset.id);
    const qa = e.target.closest("[data-qa]");
    if (qa && r) {
      e.preventDefault();
      if (qa.dataset.qa === "build") return buildPagesNow(r);
      if (qa.dataset.qa === "dismiss") {
        try {
          await postJSON("/api/reminders/dismiss", { id: Number(r.id) });
          bell.items = bell.items.filter((x) => x !== r);
          bell.open = Math.max(0, bell.open - 1);
          if (!r.read) bell.unread = Math.max(0, bell.unread - 1);
          drawBell();
        } catch (err) { toast("Could not dismiss it"); }
        return;
      }
      // "open": the reminder's own link; a preview opens beside the app.
      if (!r.read) { r.read = true; bell.unread = Math.max(0, bell.unread - 1); badge(); postJSON("/api/reminders/read", { ids: [r.id] }).catch(() => {}); }
      if (r.kind === "restyle_ready") { window.open(r.link, "_blank", "noopener"); a.classList.remove("unread"); return; }
      location.href = r.link;
      return;
    }
    if (!r || r.read) return;
    e.preventDefault();
    r.read = true; bell.unread = Math.max(0, bell.unread - 1); a.classList.remove("unread"); badge();
    try { await postJSON("/api/reminders/read", { ids: [r.id] }); } catch (err) { /* navigating anyway */ }
    location.href = a.href;
  });
  markAll.onclick = async (e) => {
    e.stopPropagation();
    markAll.disabled = true;
    try {
      await postJSON("/api/reminders/read", { all: true });
      for (const r of bell.items) r.read = true;
      bell.unread = 0; drawBell();
    } catch (err) { markAll.disabled = false; toast("Could not mark them read", true); }
  };
  document.addEventListener("click", (e) => {
    if (bellMenu.classList.contains("open") && !e.target.closest("#g99bellmenu, #g99bell")) setBell(false);
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && bellMenu.classList.contains("open")) { setBell(false); bellBtn.focus(); }
  });
  badge();
  refreshBadge();
  // A page that marks reminders read (the client page's Alerts) refreshes the badge through this.
  window.G99.refreshBell = refreshBadge;
  setInterval(() => { if (!bellMenu.classList.contains("open")) refreshBadge(); }, 60000);

  // ---- mobile drawer ----
  rail.id = "g99rail";
  const menuBtn = head.querySelector("#g99menu");
  const setDrawer = (open) => {
    rail.classList.toggle("open", open);
    railScrim.classList.toggle("open", open);
    menuBtn.setAttribute("aria-expanded", String(open));
    menuBtn.setAttribute("aria-label", open ? "Close navigation" : "Open navigation");
    if (open) rail.querySelector("a").focus();
  };
  menuBtn.onclick = () => setDrawer(!rail.classList.contains("open"));
  railScrim.onclick = () => setDrawer(false);
  rail.addEventListener("click", (e) => { if (e.target.closest("a")) setDrawer(false); });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && rail.classList.contains("open")) { setDrawer(false); menuBtn.focus(); }
  });

  injectPalette();

  // ---------------------------------------------------------- ⌘K palette
  function injectPalette() {
    const ACTIONS = [
      { label: "Build a new site", hint: "Create", icon: "plus", go: "/dashboard" },
      { label: "Edit a live site", hint: "Change", icon: "edit", go: "/edit" },
      { label: "View all sites", hint: "Go to", icon: "sites", go: "/sites" },
      { label: "Open activity log", hint: "Go to", icon: "activity", go: "/jobs" },
      { label: "Open revisions", hint: "Go to", icon: "edit", go: "/revisions" },
      { label: "Overview dashboard", hint: "Go to", icon: "home", go: "/" },
      // The original 6-step build wizard. Kept out of the rail to match the
      // design, but it must be reachable from somewhere.
      { label: "Step-by-step build wizard", hint: "Advanced", icon: "build", go: "/wizard" },
    ];
    let sites = [];      // lazily loaded on first open
    let items = [];      // current filtered rows
    let cur = 0;

    const pal = document.createElement("div");
    pal.className = "g99pal";
    pal.innerHTML = `
      <div class="box" role="dialog" aria-modal="true" aria-label="Command palette">
        <div class="top">${svg("search", 17)}<input id="g99palq" placeholder="Type a command or search…"
          role="combobox" aria-expanded="true" aria-controls="g99pallist" aria-autocomplete="list" autocomplete="off"><button class="btn sm" id="g99palx" aria-label="Close" style="padding:5px 7px">${svg("close", 15, 2.2)}</button></div>
        <div class="list" id="g99pallist" role="listbox" aria-label="Results"></div>
      </div>`;
    document.body.appendChild(pal);
    const q = pal.querySelector("#g99palq");
    const list = pal.querySelector("#g99pallist");

    function rows() {
      const term = q.value.toLowerCase().trim();
      const acts = ACTIONS.filter((a) => !term || a.label.toLowerCase().includes(term))
        .map((a) => ({ grp: "Actions", label: a.label, hint: a.hint, icon: a.icon, go: a.go }));
      const hits = (term ? sites.filter((s) => (s.businessName + " " + (s.liveUrl || "") + " " + (s.githubRepo || "")).toLowerCase().includes(term)) : sites.slice(0, 5))
        .slice(0, 6)
        .map((s) => ({ grp: "Sites", label: s.businessName, hint: host(s.liveUrl) || "no domain", icon: "sites", go: "/site?id=" + encodeURIComponent(s.siteId) }));
      return acts.concat(hits);
    }
    function paint() {
      items = rows();
      if (cur >= items.length) cur = Math.max(0, items.length - 1);
      let html = "", grp = null;
      items.forEach((it, i) => {
        if (it.grp !== grp) { grp = it.grp; html += `<div class="grp" role="presentation">${esc(grp)}</div>`; }
        html += `<div class="it${i === cur ? " cur" : ""}" id="g99opt${i}" role="option" aria-selected="${i === cur}" data-i="${i}"><span class="ic" aria-hidden="true">${svg(it.icon, 15)}</span><span class="lb">${esc(it.label)}</span><span class="hint">${esc(it.hint)}</span></div>`;
      });
      list.innerHTML = html || `<div class="empty">No matches.</div>`;
      // The input keeps focus; the active option is announced via activedescendant.
      if (items.length) q.setAttribute("aria-activedescendant", "g99opt" + cur);
      else q.removeAttribute("aria-activedescendant");
      list.querySelectorAll(".it").forEach((el) => { el.onclick = () => run(items[+el.dataset.i]); });
    }
    function run(it) { if (it) { close(); location.href = it.go; } }
    function close() { pal.classList.remove("open"); }
    function open() {
      pal.classList.add("open"); q.value = ""; cur = 0; paint(); q.focus();
      if (!sites.length) {
        getJSON("/api/sites").then((d) => { sites = d.sites || []; if (pal.classList.contains("open")) paint(); }).catch(() => {});
      }
    }
    window.G99.openPalette = open;
    pal.onclick = (e) => { if (e.target === pal) close(); };
    pal.querySelector("#g99palx").onclick = close;
    q.oninput = () => { cur = 0; paint(); };
    q.onkeydown = (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); cur = Math.min(items.length - 1, cur + 1); paint(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); cur = Math.max(0, cur - 1); paint(); }
      else if (e.key === "Enter") { e.preventDefault(); run(items[cur]); }
    };
    window.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && String(e.key).toLowerCase() === "k") { e.preventDefault(); pal.classList.contains("open") ? close() : open(); }
      else if (e.key === "Escape" && pal.classList.contains("open")) close();
    });
  }
  function openPalette() { window.G99.openPalette(); }
})();
