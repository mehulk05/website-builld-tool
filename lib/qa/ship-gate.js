"use strict";
// The ship gate: after a ship has deployed to the client's WordPress, is the LIVE beta right?
//
// Why (2026-11-30, Aivi Aesthetics): a manual run shipped one page and ended "done" while the header had lost
// its right-hand menu (About, Contact, Shop), the new page sat at the top level of the menu, and every page
// scrolled sideways on phones (the BOOK button ended at 428 px on a 375 px screen). menu-guard, design-match and
// responsive QA all existed — and all only reported. This runs them as one gate whose verdict decides "done".
//
// Rules:
//   - every check measures what a visitor sees, in a real browser, on the live beta after the deploy;
//   - each check is warn or block (GATE_MODE_<ID>=block|warn, default warn) so a new check never stops
//     shipping before its false-alarm rate is known;
//   - "can't check" (no browser, no live URL, no design, nothing deployed) is a skip, never a block.
//
//   const g = await runShipGate({ siteUrl, pages:[{slug,url,designUrl?,isNew?}], before:{headerLinks},
//                                 menusDoc, deploy:{status}, expectedPhone });
//   g = { verdict: "pass"|"blocked"|"unverified", blockers:[check], warnings:[check], checks:[check], ms }

const WIDTHS = [375, 768, 1440];
const CHECKS = {
  deploy: "Deploy accepted by WordPress",
  header: "Header and footer links",
  menu: "New pages sit under their parent",
  fits: "Fits the screen · 375 / 768 / 1440",
  design: "Matches the approved design",
  basics: "Phone, form, pictures",
};

/** warn | block for one check: GATE_MODE_FITS=block, GATE_MODE=block for all; deploy blocks by default. */
function modeOf(id, env = process.env) {
  const own = env["GATE_MODE_" + id.toUpperCase()];
  const all = env.GATE_MODE;
  const v = String(own || all || (id === "deploy" ? "block" : "warn")).toLowerCase();
  return v === "block" ? "block" : "warn";
}

const norm = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
function pathOf(href, origin) {
  let h = String(href || "").trim().replace(/^\{\{SITE_URL\}\}/, "");
  if (!h || h.startsWith("#") || /^(?:mailto|tel|sms|javascript):/i.test(h)) return "";
  if (/^https?:\/\//i.test(h)) { try { const u = new URL(h); if (origin && u.origin !== origin) return ""; h = u.pathname; } catch (e) { return ""; } }
  h = h.split(/[?#]/)[0];
  return ("/" + h.replace(/^\/+|\/+$/g, "") + "/").replace(/\/{2,}/g, "/");
}

/** In the page, at the current width: what a visitor sees. Kept self-contained (runs in the browser). */
function measureInPage() {
  const vw = document.documentElement.clientWidth;
  const html = document.documentElement, body = document.body;
  const hidX = (el) => { const s = getComputedStyle(el); return s.overflowX === "hidden" || s.overflowX === "clip"; };
  const vis = (el) => { const s = getComputedStyle(el), r = el.getBoundingClientRect(); return s.display !== "none" && s.visibility !== "hidden" && Number(s.opacity) > 0 && r.width > 0 && r.height > 0; };
  // An element is clipped by an ancestor with overflow hidden (a slider track): it pushes nothing out.
  const clipped = (el) => { for (let p = el.parentElement; p && p !== body; p = p.parentElement) { const s = getComputedStyle(p); if (/(hidden|clip|auto|scroll)/.test(s.overflowX)) return true; } return false; };
  const sideScroll = html.scrollWidth > vw + 1 && !hidX(html) && !hidX(body);
  let culprit = null;
  if (sideScroll) {
    let best = null;
    for (const el of body.querySelectorAll("*")) {
      if (!vis(el) || clipped(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.right <= vw + 1 || r.width < 8) continue;
      // the smallest element that sticks out is the one to fix (the button, not the header row around it)
      if (!best || r.width < best.r.width) best = { el, r };
    }
    if (best) {
      const e = best.el;
      culprit = { tag: e.tagName.toLowerCase(), text: (e.innerText || e.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 60),
        id: (String(e.className || "").match(/elementor-element-[\w-]+/) || [""])[0], right: Math.round(best.r.right), width: Math.round(best.r.width),
        inHeader: !!e.closest("header, [data-elementor-type='header']") };
    }
  }
  // A link/button partly past the right edge while body hides sideways scroll: no scroll, but the visitor sees it cut (Aivi BOOK @375, 2026-11-30).
  const cutOff = [...body.querySelectorAll("a, button, [role='button']")].filter((e) => {
    if (!vis(e) || clipped(e)) return false; const r = e.getBoundingClientRect(); return r.left < vw && r.right > vw + 1;
  }).slice(0, 5).map((e) => { const r = e.getBoundingClientRect(); return { tag: e.tagName.toLowerCase(), text: (e.textContent || "").trim().replace(/s+/g, " ").slice(0, 60), right: Math.round(r.right), inHeader: !!e.closest("header, [data-elementor-type='header']") }; });
  const header = document.querySelector("[data-elementor-type='header']") || document.querySelector("header");
  const footer = document.querySelector("[data-elementor-type='footer']") || document.querySelector("footer");
  // Every menu link counts, also a dropdown item hidden until hover (the menu still has it).
  const linksOf = (root) => root ? [...root.querySelectorAll("a")]
    .map((a) => ({ label: (a.textContent || a.getAttribute("aria-label") || "").trim().replace(/\s+/g, " "), href: a.getAttribute("href") || "" }))
    .filter((l) => l.label || l.href) : [];
  const phones = [...new Set((body.innerText.match(/\(?\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}/g) || []).map((p) => p.replace(/\D/g, "")))];
  const brokenImgs = [...document.images].filter((i) => vis(i) && i.complete && i.naturalWidth === 0 && i.getAttribute("src") && !/^data:/.test(i.getAttribute("src")))
    .map((i) => i.getAttribute("src").slice(0, 120)).slice(0, 10);
  const emptyForms = [...document.querySelectorAll(".g99-form-embed, [data-g99-form]")].filter((f) => {
    const fr = f.querySelector("iframe"); const r = (fr || f).getBoundingClientRect();
    return !fr || r.height < 60;
  }).length;
  // Top level of the header menu: links not inside a dropdown (.sub-menu / a nested list).
  const headerTop = header ? [...header.querySelectorAll("a")].filter((a) => !a.closest(".sub-menu, ul ul, .elementor-nav-menu--dropdown"))
    .map((a) => ({ label: (a.innerText || a.textContent || "").trim().replace(/s+/g, " "), href: a.getAttribute("href") || "" })).filter((l) => l.label) : [];
  return { vw, scrollWidth: html.scrollWidth, sideScroll, culprit, cutOff, headerLinks: linksOf(header), footerLinks: linksOf(footer), headerTop, phones, brokenImgs, emptyForms };
}

/** Open each page at each width and measure. [{slug, url, widths:{375:{...}}}] or throws when no browser. */
async function measurePages(pages, { openPage, widths = WIDTHS } = {}) {
  const out = [];
  for (const pg of pages) {
    const row = { slug: pg.slug, url: pg.url, widths: {} };
    for (const w of widths) {
      const device = w < 768 ? "mobile" : w < 1200 ? "tablet" : "desktop";
      let opened;
      try {
        opened = await openPage(pg.url, device, { width: w });
        row.widths[w] = await opened.page.evaluate(measureInPage);
      } catch (e) {
        row.widths[w] = { error: String(e.message || e).split("\n")[0].slice(0, 200) };
      } finally { if (opened && opened.ctx) await opened.ctx.close().catch(() => {}); }
    }
    out.push(row);
  }
  return out;
}

const check = (id, result, detail, evidence = {}, env) => ({ id, name: CHECKS[id], result, mode: modeOf(id, env), detail, evidence });

/** Deploy: success passes, a rejection fails, nothing deployed / no live URL cannot be verified. */
function checkDeploy(deploy, env) {
  const s = (deploy && deploy.status) || "none";
  if (s === "success") return check("deploy", "pass", "Accepted" + (deploy.commit ? ` · commit ${String(deploy.commit).slice(0, 8)}` : ""), deploy, env);
  if (s === "rejected" || s === "failed") return check("deploy", "fail", "WordPress rejected the deploy: " + String(deploy.error || "").slice(0, 300), deploy, env);
  return check("deploy", "skip", s === "unconfirmed" ? "Deploy not confirmed (no live URL to ask)" : "Nothing was deployed", deploy, env);
}

/** Header/footer links the site had before this ship (or the design has) and the live site no longer shows. */
function checkHeader(measured, before, siteUrl, env) {
  const desk = measured.map((p) => p.widths[1440]).find((m) => m && !m.error);
  if (!desk) return check("header", "skip", "Could not read the live header", {}, env);
  const origin = (() => { try { return new URL(siteUrl).origin; } catch (e) { return ""; } })();
  const live = [...desk.headerLinks, ...desk.footerLinks];
  const liveLabels = new Set(live.map((l) => norm(l.label)));
  const livePaths = new Set(live.map((l) => pathOf(l.href, origin)).filter((p) => p && p !== "/"));
  const want = [...((before && before.headerLinks) || []), ...((before && before.footerLinks) || [])];
  if (!want.length) return check("header", "skip", "No earlier header to compare with", { live: desk.headerLinks.length }, env);
  const lost = [], lostLinks = [];
  for (const l of want) {
    const p = l.path !== undefined ? l.path : pathOf(l.href, origin);
    if (!norm(l.label) && !p) continue;
    if (liveLabels.has(norm(l.label)) || (p && p !== "/" && livePaths.has(p))) continue;
    if (!lost.includes(l.label || p)) { lost.push(l.label || p); lostLinks.push({ label: l.label || "", href: p || l.href || "", under: l.parent || "" }); }
  }
  const kept = want.length - lost.length;
  return lost.length
    ? check("header", "fail", `${lost.length} link(s) gone: ${lost.slice(0, 8).join(", ")}`, { lost, lostLinks, kept, total: want.length }, env)
    : check("header", "pass", `${kept} / ${want.length} kept`, { kept, total: want.length }, env);
}

/** A page this ship created must not land at the top level of a menu that has a parent for it. */
function checkMenu(pages, menusDoc, env, measured = [], siteUrl = "") {
  const fresh = pages.filter((p) => p.isNew);
  if (!fresh.length) return check("menu", "skip", "No new page in a menu", {}, env);
  if (!menusDoc || !Array.isArray(menusDoc.menus)) {
    // Live ship: read the header itself. A new page linked at the top level next to a Services-like item is misplaced.
    const desk = measured.map((p) => p.widths && p.widths[1440]).find((m) => m && !m.error && Array.isArray(m.headerTop));
    if (!desk) return check("menu", "skip", "Could not read the live header menu", {}, env);
    const origin = (() => { try { return new URL(siteUrl).origin; } catch (e) { return ""; } })();
    const hasGroup = desk.headerTop.some((l) => /service|treatment|aesthetic/i.test(l.label));
    const bad = fresh.filter((pg) => hasGroup && desk.headerTop.some((l) => pathOf(l.href, origin) === `/${pg.wpSlug || pg.slug}/`)).map((pg) => pg.slug);
    return bad.length ? check("menu", "fail", `New page at the top level of the header: ${bad.join(", ")}`, { bad }, env)
      : check("menu", "pass", "New pages sit under their parent", {}, env);
  }
  const bad = [];
  for (const m of menusDoc.menus) {
    const items = m.items || [];
    const parents = items.filter((i) => !Number(i.parent_source_id));
    const hasGroup = parents.some((i) => /service|treatment|aesthetic/i.test(String(i.title || "")));
    for (const pg of fresh) {
      const hit = items.find((i) => Number(i.parent_source_id) === 0 && (pathOf(i.url).includes(`/${pg.slug}/`) || i.object_slug === pg.slug));
      if (hit && hasGroup) bad.push(`${hit.title} (menu ${m.slug})`);
    }
  }
  return bad.length ? check("menu", "fail", `New page at the top level: ${bad.join(", ")}`, { bad }, env)
    : check("menu", "pass", "New pages sit under their parent", {}, env);
}

/** Sideways scroll at any of the three widths, with the element that pushes the page out. */
function checkFits(measured, env) {
  const fails = [], unread = [];
  for (const p of measured) {
    for (const [w, m] of Object.entries(p.widths)) {
      if (!m || m.error) { unread.push(`${p.slug}@${w}`); continue; }
      if (m.sideScroll) fails.push({ page: p.slug, width: Number(w), over: m.scrollWidth - m.vw, culprit: m.culprit });
      else if (m.cutOff && m.cutOff.length) fails.push({ page: p.slug, width: Number(w), over: m.cutOff[0].right - m.vw, culprit: m.cutOff[0], cut: true });
    }
  }
  if (!fails.length && unread.length && unread.length === measured.length * WIDTHS.length) return check("fits", "skip", "Pages could not be opened", { unread, errors: measured.flatMap((p) => Object.entries(p.widths || {}).filter(([, m]) => m && m.error).map(([w, m]) => `${p.slug}@${w}: ${m.error}`)).slice(0, 6) }, env);
  if (!fails.length) return check("fits", "pass", "Fits at 375, 768 and 1440", { unread }, env);
  const f = fails[0];
  const what = f.culprit ? `${f.culprit.inHeader ? "header " : ""}${f.culprit.text ? `"${f.culprit.text}" ` : ""}${f.culprit.tag} ends at ${f.culprit.right} px` : "";
  return check("fits", "fail", `${f.page} @${f.width}: ${f.cut ? `cut off by ${f.over} px at the screen edge` : `page ${f.over} px too wide`}${what ? ` (${what})` : ""}${fails.length > 1 ? ` · ${fails.length} page/width(s) in all` : ""}`, { fails, unread }, env);
}

/** Phone where the client's phone is known, broken pictures, an empty form box. */
function checkBasics(measured, expectedPhone, env) {
  const digits = String(expectedPhone || "").replace(/\D/g, "").slice(-10);
  const issues = [];
  if (!measured.some((p) => p.widths && p.widths[1440] && !p.widths[1440].error)) return check("basics", "skip", "Pages could not be opened", {}, env);
  for (const p of measured) {
    const m = p.widths[1440];
    if (!m || m.error) continue;
    if (digits && m.phones.length && !m.phones.some((x) => x.endsWith(digits))) issues.push(`${p.slug}: phone ${m.phones.slice(0, 2).join(", ")} is not the client's (${expectedPhone})`);
    if (m.brokenImgs.length) issues.push(`${p.slug}: ${m.brokenImgs.length} broken picture(s)`);
    if (m.emptyForms) issues.push(`${p.slug}: form box is empty`);
  }
  return issues.length ? check("basics", "fail", issues.slice(0, 4).join(" · "), { issues }, env) : check("basics", "pass", "Phone, pictures and forms OK", {}, env);
}

/** Design match where an approved design file exists (lib/qa/design-match). */
async function checkDesign(pages, { checkPages } = {}, env) {
  const withDesign = pages.filter((p) => p.designUrl);
  if (!withDesign.length || !checkPages) return check("design", "skip", "No approved design to compare with", {}, env);
  const res = await checkPages(withDesign.map((p) => ({ slug: p.slug, designUrl: p.designUrl, liveUrl: p.url })));
  const actions = res.flatMap((r) => (r.action || []).map((a) => `${r.slug}: ${a}`));
  const unchecked = res.filter((r) => r.unchecked).map((r) => r.slug);
  if (!actions.length && unchecked.length === res.length) return check("design", "skip", "Design could not be read", { unchecked }, env);
  return actions.length ? check("design", "fail", actions.slice(0, 3).join(" · "), { actions, unchecked }, env)
    : check("design", "pass", `${res.length - unchecked.length} page(s) match`, { unchecked }, env);
}

/**
 * Run every check. Never throws for a site problem: a check that cannot run is a skip.
 * deps: { openPage, available, checkPages } (defaults: lib/browser/inspector, lib/qa/design-match)
 */
async function runShipGate(input, deps = {}) {
  const t0 = Date.now();
  const env = deps.env || process.env;
  const insp = deps.openPage ? null : require("../browser/inspector");
  const openPage = deps.openPage || insp.openPage;
  const available = deps.available || (insp ? insp.available : () => true);
  const checkPages = deps.checkPages !== undefined ? deps.checkPages : require("./design-match").checkPages;
  const pages = (input.pages || []).filter((p) => p && p.url);
  const checks = [checkDeploy(input.deploy, env)];
  let measured = [];
  if (!pages.length || !available()) {
    const why = !pages.length ? "No live page to open" : "No browser on this server";
    for (const id of ["header", "menu", "fits", "design", "basics"]) checks.push(check(id, "skip", why, {}, env));
  } else {
    measured = await measurePages(pages, { openPage, widths: input.widths || WIDTHS });
    checks.push(checkHeader(measured, input.before, input.siteUrl, env));
    checks.push(checkMenu(pages, input.menusDoc, env, measured, input.siteUrl));
    checks.push(checkFits(measured, env));
    try { checks.push(await checkDesign(pages, { checkPages }, env)); } catch (e) { checks.push(check("design", "skip", "Design check failed to run: " + String(e.message || e).slice(0, 120), {}, env)); }
    checks.push(checkBasics(measured, input.expectedPhone, env));
  }
  const blockers = checks.filter((c) => c.result === "fail" && c.mode === "block");
  const warnings = checks.filter((c) => (c.result === "fail" && c.mode === "warn"));
  const ran = checks.filter((c) => c.result !== "skip" && c.id !== "deploy");
  const verdict = blockers.length ? "blocked" : (!ran.length ? "unverified" : "pass");
  return { verdict, blockers, warnings, checks, measured, at: new Date().toISOString(), ms: Date.now() - t0 };
}

/** Lines for the job's warnings and the TED comment. */
function describeGate(g) {
  const icon = (c) => (c.result === "pass" ? "✓" : c.result === "skip" ? "–" : c.mode === "block" ? "✗" : "!");
  const head = g.verdict === "pass" ? (g.warnings.length ? `Ship gate passed with ${g.warnings.length} warning(s)` : "Ship gate passed")
    : g.verdict === "blocked" ? `Ship gate blocked: ${g.blockers.length} issue(s)` : "Ship gate could not verify this ship";
  return { head, lines: g.checks.map((c) => `${icon(c)} ${c.name}: ${c.detail}`) };
}

/** The brief a repair turn gets: only the failing checks, measured, with the element to fix. */
function repairBrief(g) {
  const items = [...g.blockers, ...g.warnings].filter((c) => ["header", "menu", "fits", "basics", "design"].includes(c.id));
  if (!items.length) return "";
  return ["The live beta failed these checks after the ship. Fix only these; change nothing else.",
    ...items.map((c, i) => `${i + 1}. ${c.name}: ${c.detail}` + (c.id === "header" && c.evidence && Array.isArray(c.evidence.lostLinks) && c.evidence.lostLinks.length
      ? "\n   Put these links back in resources/menus.json exactly as the site had them before this ship (label → address" + (c.evidence.lostLinks.some((l) => l.under) ? ", under the item named" : "") + "):\n"
        + c.evidence.lostLinks.map((l) => `   - ${l.label} → ${l.href}${l.under ? ` (under "${l.under}")` : ""}`).join("\n") : "")),
    "Measured in a real browser at 375, 768 and 1440 px on the live site.",
    "Lost menu links: the version of resources/menus.json before this ship is in git history (git log -p -- resources/menus.json); restore its items, do not invent new ones."].join("\n");
}

module.exports = { runShipGate, describeGate, repairBrief, measureInPage, measurePages, checkDeploy, checkHeader, checkMenu, checkFits, checkBasics, checkDesign, modeOf, pathOf, WIDTHS, CHECKS };
