// Onboarding QA - Forms & Interactive: the parts of a page a visitor uses, tried
// in a real browser on a computer and on a phone, without sending anything.
//
// From the team's Basecamp QA list: "Verify Growth99 contact form on all the
// pages for all views", "Verify the chatbot and virtual consultation for all the
// views", "Check if website logo is added to the chat bot", and the skill's
// forms / validation / popups / menus / accordions / tabs / sliders.
//
// Growth99 pieces, as they are built (btyco.gogroth.com, 2026-10-06):
//   - the contact form is an iframe from app.growth99.com/assets/static/form.html
//     ?bid=<business>&fid=<form>, served by widget-ui.growth99.com;
//   - the floating buttons ("Cliffhanger": Book Now, Contact, Reviews, chatbot,
//     virtual consultation ...) come from chatbot.growth99.com integration.js,
//     which reads the business from <div id="buisness-id" data-id="..."> - and
//     falls back to business 1413, someone else's, when that is missing - and asks
//     public-api-prod.growth99.com which buttons are on and which domains may show
//     them (allowedDomains). A domain not on that list shows no buttons at all.
//
// Nothing is sent: every request that is not a plain GET is stopped inside the
// browser for the whole visit, so pressing a form's submit button (to see that an
// empty form is refused) cannot reach anyone. Clicks are limited to accordion and
// tab titles, slider arrows and pop-up links - never a link that leaves the page.
"use strict";

const INSPECTOR = require("../browser/inspector");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- in the page: what is there --------------------------------------------------
function inventoryInPage() {
  const visible = (el) => {
    if (!el) return false;
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const docOf = (el) => { const d = el.closest("[data-elementor-type]"); return d ? { type: d.getAttribute("data-elementor-type") || "", id: d.getAttribute("data-elementor-id") || "" } : null; };
  const bizEl = document.getElementById("buisness-id") || document.getElementById("business-id");
  const integration = [...document.scripts].some((s) => /chatbot\.growth99\.com\/assets\/js\/integration/.test(s.src));
  const g99Forms = [...document.querySelectorAll("iframe")].filter((f) => /\/assets\/(static\/form|widgets\/new-form)/.test(f.src || f.getAttribute("data-src") || ""))
    .map((f) => {
      const src = f.src || f.getAttribute("data-src") || "";
      const q = (k) => { try { return new URL(src).searchParams.get(k) || ""; } catch (_) { return ""; } };
      const r = f.getBoundingClientRect();
      // The newer form addresses carry the ids in base64 (bid=Mzc1OA== is business 3758).
      const id = (v) => { try { const d = /^[A-Za-z0-9+/]+={0,2}$/.test(v) && v.length % 4 === 0 ? atob(v) : ""; return /^\d+$/.test(d) ? d : v; } catch (_) { return v; } };
      return { src, bid: id(q("bid")), fid: id(q("fid")), shown: visible(f), h: Math.round(r.height), w: Math.round(r.width), doc: docOf(f) };
    });
  const otherForms = [...document.querySelectorAll("form")].filter((f) => !f.closest("[role=search]") && !f.querySelector("input[type=search]") && !/search/i.test(f.getAttribute("role") || f.className || f.action || ""))
    .map((f) => ({ id: f.id || f.getAttribute("name") || "", action: f.getAttribute("action") || "", shown: visible(f), fields: f.querySelectorAll("input:not([type=hidden]),select,textarea").length, doc: docOf(f),
      widget: ((f.closest("[data-widget_type]") || { getAttribute: () => "" }).getAttribute("data-widget_type") || "").replace(/\.default$/, "") }));
  const buttons = [...document.querySelectorAll("#feature-buttons .feature-button, .feature-buttons-container .feature-button")]
    .map((b) => ({ text: (b.innerText || b.getAttribute("aria-label") || b.title || "").replace(/\s+/g, " ").trim(), shown: visible(b) }));
  return { business: bizEl ? String(bizEl.getAttribute("data-id") || "") : null, integration, g99Forms, otherForms, buttons,
    autoPopups: [...document.querySelectorAll("[data-elementor-type=popup]")].filter(visible).map((p) => p.getAttribute("data-elementor-id") || "") };
}

// ---- in the page: try each accordion, tab, slider and pop-up link -----------------
// Runs inside the page. `seen` = shared-template elements already tried this run.
async function tryInteractiveInPage(arg) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (el) => {
    if (!el) return false;
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const docOf = (el) => { const d = el.closest("[data-elementor-type]"); return d ? { type: d.getAttribute("data-elementor-type") || "", id: d.getAttribute("data-elementor-id") || "" } : null; };
  const SHARED = /^(header|footer|popup|single-post|single|single-page|product|archive|loop-item)$/;
  const idOf = (el) => { const x = el.closest("[data-id]"); return x ? x.getAttribute("data-id") : ""; };
  const label = (el) => String(el.innerText || el.getAttribute("aria-label") || el.title || "").replace(/\s+/g, " ").trim().slice(0, 70);
  const out = [];
  const seen = new Set(arg.seen || []);
  const take = (el, kind) => {
    const d = docOf(el), shared = !!(d && SHARED.test(d.type));
    const key = `${kind}|${shared ? d.type + ":" + d.id : "page"}|${idOf(el)}`;
    if (shared && seen.has(key)) return null;
    seen.add(key);
    return { kind, key, shared, doc: d, id: idOf(el), text: label(el) };
  };
  const inHeader = (el) => !!el.closest("[data-elementor-type=header], .elementor-location-header, body > header");
  // inspector.openPage opened every <details> so its words could be read; put them back.
  document.querySelectorAll("details[data-g99-opened]").forEach((d) => d.removeAttribute("open"));

  // Accordions, toggles, tabs: a title that controls a panel.
  const titles = [...document.querySelectorAll("[aria-controls], details > summary")]
    .filter((el) => visible(el) && !inHeader(el) && !el.closest("#feature-buttons, .feature-buttons-container") && !/menu|nav|search|cart/i.test(el.getAttribute("aria-controls") || "")
      // A search box also "controls" a panel (its results), which opens on typing, not on a click.
      && !/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && !/combobox|searchbox|listbox/i.test(el.getAttribute("role") || "") && !el.closest("[data-widget_type^='search'], [role=search], form"));
  let tried = 0;
  for (const el of titles) {
    if (tried >= arg.max) break;
    const isSummary = el.tagName === "SUMMARY";
    const panel = isSummary ? el.parentElement.querySelector(":scope > :not(summary)") : document.getElementById(el.getAttribute("aria-controls"));
    if (!panel) continue;
    const kind = el.getAttribute("role") === "tab" ? "tab" : "accordion";
    if (visible(panel) && kind !== "tab") continue;        // open already: the first item usually is
    const rec = take(el, kind);
    if (!rec) continue;
    tried++;
    el.scrollIntoView({ block: "center" });
    el.click();
    await wait(600);
    rec.ok = visible(panel) && panel.getBoundingClientRect().height > 4;
    if (!rec.ok) rec.why = kind === "tab" ? "clicking the tab did not show its content" : "clicking the title did not open its content";
    out.push(rec);
  }

  // Sliders: the next arrow moves the slides.
  const sliders = [...document.querySelectorAll(".swiper, .swiper-container, .slick-slider")].filter((s) => visible(s));
  for (const s of sliders.slice(0, arg.max)) {
    const slides = s.querySelectorAll(".swiper-slide:not(.swiper-slide-duplicate), .slick-slide:not(.slick-cloned)").length;
    if (slides < 2) continue;
    const scope = s.closest("[data-widget_type]") || s.parentElement || s;
    const next = [...scope.querySelectorAll(".elementor-swiper-button-next, .swiper-button-next, .slick-next, [aria-label*='Next' i]")].find(visible);
    const rec = take(s, "slider");
    if (!rec) continue;
    rec.text = rec.text.slice(0, 40);
    if (!next) { rec.ok = true; rec.note = "no arrows (dots or autoplay)"; out.push(rec); continue; }
    const track = s.querySelector(".swiper-wrapper, .slick-track") || s;
    const state = () => getComputedStyle(track).transform + "|" + (s.swiper ? s.swiper.activeIndex : "") + "|" + ((s.querySelector(".swiper-slide-active, .slick-current") || {}).outerHTML || "").slice(0, 200);
    const before = state();
    next.scrollIntoView({ block: "center" });
    next.click();
    await wait(900);
    rec.ok = before !== state();
    // A slider stopped at its last slide (no loop) cannot go further: the
    // previous arrow moving it proves the arrows work.
    if (!rec.ok) {
      const prev = [...scope.querySelectorAll(".elementor-swiper-button-prev, .swiper-button-prev, .slick-prev, [aria-label*='Prev' i]")].find(visible);
      if (prev) { const b2 = state(); prev.click(); await wait(900); rec.ok = b2 !== state(); }
    }
    if (!rec.ok) rec.why = "clicking its arrows did not move the slides";
    rec.slides = slides;
    out.push(rec);
  }

  // Pop-up links (Elementor "open pop-up" actions), outside the header menu.
  const popLinks = [...document.querySelectorAll("a[href*='elementor-action'][href*='popup']")].filter((a) => visible(a) && !inHeader(a));
  for (const a of popLinks.slice(0, arg.max)) {
    let id = "";
    try { const s = decodeURIComponent(a.getAttribute("href")).match(/settings=([A-Za-z0-9+/=]+)/); id = s ? String(JSON.parse(atob(s[1])).id || "") : ""; } catch (_) { /* unreadable */ }
    const rec = take(a, "popup");
    if (!rec) continue;
    rec.key += "|" + id;
    rec.popup = id;
    a.scrollIntoView({ block: "center" });
    a.click();
    await wait(900);
    const pop = id ? document.querySelector(`[data-elementor-type=popup][data-elementor-id="${id}"]`) : [...document.querySelectorAll("[data-elementor-type=popup]")].find(visible);
    rec.ok = visible(pop);
    if (!rec.ok) rec.why = "clicking it did not open the pop-up";
    else {
      const close = [...document.querySelectorAll(".dialog-close-button, .elementor-popup-modal .dialog-close-button, [aria-label='Close']")].find(visible);
      if (close) { close.click(); await wait(500); rec.closes = !visible(pop); if (!rec.closes) { rec.ok = false; rec.why = "the pop-up opens but its close button does not close it"; } }
      else { rec.closes = false; rec.note = "no close button"; document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true })); await wait(300); }
    }
    out.push(rec);
  }
  window.scrollTo(0, 0);
  return { tried: out, seen: [...seen] };
}

// ---- in a form's frame: fields, height, and pressing submit with nothing filled ----
function formInFrame() {
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && s.display !== "none"; };
  const fields = [...document.querySelectorAll("input:not([type=hidden]),select,textarea")].filter((e) => visible(e) && !/recaptcha/i.test(e.name || ""))
    .map((e) => ({ name: e.name || e.placeholder || e.id || e.type, type: e.type, required: !!(e.required || e.getAttribute("aria-required") === "true") }));
  const names = [...new Set(fields.map((f) => f.name))];
  const bottom = Math.max(0, ...[...document.body.querySelectorAll("*")].filter(visible).map((e) => e.getBoundingClientRect().bottom + window.scrollY));
  const submit = [...document.querySelectorAll("button[type=submit], input[type=submit], button")].find((b) => visible(b) && /submit|send|book|request/i.test(b.innerText || b.value || ""));
  return { fields: names.map((n) => ({ name: n, required: fields.some((f) => f.name === n && f.required) })), contentHeight: Math.round(bottom), viewHeight: window.innerHeight, submit: submit ? (submit.innerText || submit.value || "").trim() : "" };
}
async function emptySubmitInFrame() {
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && s.display !== "none"; };
  const submit = [...document.querySelectorAll("button[type=submit], input[type=submit], button")].find((b) => visible(b) && /submit|send|book|request/i.test(b.innerText || b.value || ""));
  if (!submit) return { pressed: false };
  const errorsBefore = document.querySelectorAll("[aria-invalid=true], .error:not(:empty), .invalid-feedback, .text-danger, .mat-error, .field-error").length;
  submit.click();
  await new Promise((r) => setTimeout(r, 1200));
  const invalid = [...document.querySelectorAll("input,select,textarea")].filter((e) => e.matches(":invalid") || e.getAttribute("aria-invalid") === "true").length;
  const shownErrors = [...document.querySelectorAll("[aria-invalid=true], .error, .invalid-feedback, .text-danger, .mat-error, .field-error, [class*=error], [role=alert]")].filter((e) => visible(e) && (e.innerText || "").trim()).length;
  return { pressed: true, invalid, shownErrors, errorsBefore };
}

// ---- in Node --------------------------------------------------------------------
// The page's inventory once its Growth99 pieces have arrived: every form's frame has
// its fields and, when the script is on the page, a floating button shows. Gives up
// after `max` ms and returns what is there (then the re-check below decides).
async function formFramesReady(page) {
  let ready = 0;
  for (const fr of page.frames()) {
    if (!/\/assets\/(static\/form|widgets\/new-form)/.test(fr.url())) continue;
    const n = await fr.evaluate(() => document.querySelectorAll("input:not([type=hidden]),select,textarea").length).catch(() => 0);
    if (n > 0) ready++;
  }
  return ready;
}
async function waitForWidgets(page, max = 10000) {
  let inv = null;
  for (let waited = 0; ; waited += 500) {
    inv = await page.evaluate(inventoryInPage);
    const formsOk = !inv.g99Forms.some((f) => f.shown) || (await formFramesReady(page)) >= inv.g99Forms.filter((f) => f.shown).length;
    const buttonsOk = !inv.integration || inv.buttons.some((b) => b.shown);
    if ((formsOk && buttonsOk) || waited >= max) return inv;
    await sleep(500);
  }
}
/**
 * runInteractive({ pages: [{ url, label, kind }], devices, concurrency, max, booking, liveUrl })
 *  -> { pages, perPage, interactive, forms, widget, unread, ms }
 */
async function runInteractive(opts) {
  const t0 = Date.now();
  const pages = opts.pages || [];
  const devices = opts.devices || [{ name: "desktop", w: 1440, h: 900 }, { name: "phone", w: 390, h: 844 }];
  const LIMIT = Math.max(1, Number(opts.concurrency || process.env.BROWSER_CONCURRENCY || 3));
  const MAX = opts.max || 8;
  const perPage = [], unread = [], interactive = [];
  const seen = { desktop: [], phone: [] };
  const formTests = new Map();      // `${fid}|${device}` -> result of the empty-submit try
  let features = null;              // the floating buttons' settings, as the page asked for them
  const attempted = [];             // anything that tried to leave the browser (stopped)

  // One fresh load per device, in that device's own browser (a phone gets a phone):
  // a page resized after loading is not what a visitor at that size gets.
  const open = (pg, d) => INSPECTOR.openPage(pg.url, d.name === "phone" ? "mobile" : d.name, { block: true, noMedia: true, width: d.w, height: d.h, setup: async (ctx) => {
    await ctx.route("**/*", (r) => {
      const m = r.request().method();
      if (m === "GET" || m === "OPTIONS" || m === "HEAD") return r.fallback();
      attempted.push({ page: pg.url, url: r.request().url(), method: m });
      return r.abort();
    });
    ctx.on("response", async (res) => {
      if (!features && /public-api-prod\.growth99\.com\/public\/cliffhanger\/features/.test(res.url())) features = await res.json().catch(() => null);
    });
  } });
  async function onePage(pg) {
    const rec = { ...pg, devices: {} };
    try {
      for (const d of devices) {
        let opened = null;
        try {
          opened = await open(pg, d);
          if (opened.status >= 400 && !INSPECTOR.isOwn404(pg, opened.status)) { unread.push({ ...pg, why: `HTTP ${opened.status}` }); return; }
          const page = opened.page;
          // The floating buttons and the form load after the page, later still when the
          // network is busy: wait (up to 10 s) until both are there before judging -
          // a fixed 1.5 s reported 7 working forms as "does not load" (btyco, 2026-10-06).
          const inv = await waitForWidgets(page);
          // Each Growth99 form: loaded? fits its box? and, once per form and device, refuses an empty submit?
          let pressed = false;
          for (const f of inv.g99Forms) {
            const frame = page.frames().find((fr) => /\/assets\/(static\/form|widgets\/new-form)/.test(fr.url()) && fr.url().includes(`fid=${f.fid}`))
              || page.frames().find((fr) => /\/assets\/widgets\/new-form/.test(fr.url()));
            f.loaded = false;
            if (!frame) continue;
            const info = await frame.evaluate(formInFrame).catch(() => null);
            if (info) { f.loaded = info.fields.length > 0; f.fields = info.fields; f.contentHeight = info.contentHeight; f.cut = f.shown && info.contentHeight > f.h + 8; f.submit = info.submit; }
            const key = `${f.fid}|${d.name}`;
            if (f.loaded && f.shown && !formTests.has(key)) {
              formTests.set(key, { pending: true });
              const before = attempted.length;
              const r = await frame.evaluate(emptySubmitInFrame).catch((e) => ({ error: String(e.message || e).slice(0, 100) }));
              // A submission, not the noise around it: Growth99's form-tracking script
              // logs the click, analytics log everything. And a form that showed its
              // error messages refused the empty submission, whatever else was requested.
              const sent = attempted.slice(before).filter((x) => !/recaptcha|google|gstatic|doubleclick|facebook|form-tracking|track|analytics|beacon|collect|pixel|event|log|hotjar|clarity/i.test(x.url));
              const refused = r && (r.invalid > 0 || r.shownErrors > r.errorsBefore);
              formTests.set(key, { ...r, triedToSend: sent.length > 0 && !refused, sentTo: sent.slice(0, 3).map((x) => `${x.method} ${x.url.slice(0, 120)}`), page: pg, device: d.name, fid: f.fid, bid: f.bid });
              pressed = true;
            }
          }
          // Pressing submit leaves error messages on the page: start the clicks from a clean load.
          if (pressed) { await page.reload({ waitUntil: "load" }).catch(() => {}); await sleep(1500); }
          const t = await page.evaluate(tryInteractiveInPage, { max: MAX, seen: seen[d.name] || [] }).catch((e) => ({ tried: [], seen: seen[d.name] || [], error: String(e.message || e) }));
          seen[d.name] = t.seen;
          for (const x of t.tried) interactive.push({ ...x, device: d.name, page: pg });
          rec.devices[d.name] = inv;
        } finally { if (opened) await opened.ctx.close().catch(() => {}); }
      }
      perPage.push(rec);
    } catch (e) {
      unread.push({ ...pg, why: INSPECTOR.shortError(e) });
    } finally {
      if (opts.onProgress) opts.onProgress(perPage.length + unread.length, pages.length);
    }
  }
  const queue = pages.slice();
  if (queue.length) await onePage(queue.shift());
  await Promise.all(Array.from({ length: LIMIT }, async () => { while (queue.length) await onePage(queue.shift()); }));
  await INSPECTOR.retryUnread(unread, onePage);
  // Anything still missing gets one more look on its own fresh load - nothing else
  // loading at the same time - before it can be reported (as the responsive check
  // confirms its findings). Only what this look still finds missing is reported.
  for (const rec of perPage) for (const d of devices) {
    const inv = rec.devices[d.name];
    if (!inv) continue;
    const formBad = inv.g99Forms.some((f) => f.shown && !f.loaded);
    const btnBad = inv.integration && !inv.buttons.some((b) => b.shown);
    if (!formBad && !btnBad) continue;
    let o = null;
    try {
      o = await open(rec, d);
      const again = await waitForWidgets(o.page, 15000);
      if (btnBad) inv.buttons = again.buttons;
      if (formBad && (await formFramesReady(o.page)) >= again.g99Forms.filter((f) => f.shown).length) for (const f of inv.g99Forms) f.loaded = true;
      inv.rechecked = true;
    } catch (_) { /* keep what the first look saw */ } finally { if (o) await o.ctx.close().catch(() => {}); }
  }
  return { perPage, interactive, formTests: [...formTests.values()], features, attempted, unread, pagesChecked: perPage.length, devices, ms: Date.now() - t0 };
}

module.exports = { runInteractive, inventoryInPage, tryInteractiveInPage, formInFrame, emptySubmitInFrame };
