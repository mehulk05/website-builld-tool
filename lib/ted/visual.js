// After the change is live on the beta site: look at the pages, and ask a
// model that can see whether each item actually shows.
//
// The diff check before shipping proves a file changed. It cannot prove the
// page changed — a deploy can apply nothing, a style can lose to another, a
// section can be hidden in one place and still render from a template. So each
// page an item touched is opened in a real browser, photographed, and judged
// against the item's own words.
//
// A full page is too tall to read as one picture (a vision model shrinks it
// until the text is noise), so it is cut into viewport-height slices. The
// model sees the slices of one page and every item that touched that page,
// and answers per item. Pages and slices are capped: this is a check, and it
// must not turn a five-minute run into an hour.
"use strict";

const MAX_PAGES = 12;
const MAX_SLICES = 6;
const WIDTH = 1280, SLICE = 1600;

async function screenshotPages(urls, opts = {}) {
  let chromium;
  try { ({ chromium } = require("playwright")); }
  catch (e) { throw new Error("no browser available for the screenshot check (playwright is not installed)"); }
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const out = [];
  try {
    // A phone or tablet screenshot is compared with the page at that size
    // (opts.viewport from lib/browser/inspector viewportFor), not with desktop.
    const vp = opts.viewport || { width: WIDTH, height: 900 };
    const W = vp.width || WIDTH;
    const ctx = await browser.newContext({ viewport: { width: W, height: vp.height || 900 }, deviceScaleFactor: 1,
      isMobile: !!vp.isMobile, hasTouch: !!vp.hasTouch, ...(vp.userAgent ? { userAgent: vp.userAgent } : {}) });
    for (const url of urls.slice(0, opts.maxPages || MAX_PAGES)) {
      const page = await ctx.newPage();
      try {
        // A cache-buster: the beta site sits behind a page cache, and a
        // photograph of the page as it was before the deploy would judge the
        // old version.
        const u = url + (url.includes("?") ? "&" : "?") + "g99check=" + Date.now();
        await page.goto(u, { waitUntil: "networkidle", timeout: 45000 }).catch(() => page.waitForTimeout(3000));
        // Lazy images and reveal-on-scroll sections only draw once scrolled to.
        await page.evaluate(async () => {
          for (let y = 0; y < document.body.scrollHeight; y += 700) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); }
          window.scrollTo(0, 0);
        }).catch(() => {});
        await page.waitForTimeout(800);
        const height = Math.min(await page.evaluate(() => document.documentElement.scrollHeight).catch(() => SLICE), SLICE * MAX_SLICES);
        const slices = [];
        for (let y = 0; y < height && slices.length < MAX_SLICES; y += SLICE) {
          slices.push(await page.screenshot({ type: "jpeg", quality: 62, clip: { x: 0, y, width: W, height: Math.min(SLICE, height - y) }, fullPage: true }));
        }
        // Where each change is, for the thread (lib/browser/spots): opts.spotsFor(url)
        // gives this page's items on this screen.
        let spots = null;
        const mine = opts.spotsFor ? opts.spotsFor(url) : [];
        if (mine.length) {
          const { readInPage } = require("../browser/inspector");
          const read = await page.evaluate(readInPage).catch(() => null);
          if (read) spots = await require("../browser/spots").shootSpots(page, read.elements, mine, { width: W, height: vp.height || 900, pageHeight: read.height }).catch(() => null);
        }
        out.push({ url, slices, spots, device: opts.device || "desktop", width: W });
      } catch (e) {
        out.push({ url, slices: [], error: String(e.message || e).slice(0, 160) });
      } finally { await page.close().catch(() => {}); }
    }
  } finally { await browser.close().catch(() => {}); }
  return out;
}

function judgePrompt(pageUrl, items, sliceCount, refCount, device = "desktop", width = 0) {
  const screen = device === "mobile" ? `a PHONE (${width || 390}px wide)` : device === "tablet" ? `a TABLET (${width || 768}px wide)` : `a desktop screen${width ? ` (${width}px wide)` : ""}`;
  return [
    `You are checking whether requested changes are now visible on a live web page.`,
    `The page ${pageUrl} is shown as ${screen} sees it, attached as ${sliceCount} screenshot slice(s), top to bottom${refCount ? `, followed by ${refCount} screenshot(s) the client sent WITH the request, showing the page BEFORE the change` : ""}.`,
    ``,
    `For each item below, look at the page and decide:`,
    `- "done": you can see the change was made as asked (or, for a removal, the thing is clearly gone).`,
    `- "not_done": you can see it was NOT made — the old text, section or style is still there, or it was made wrongly.`,
    `- "unsure": you cannot tell from the screenshots (the element is not visible, or the change is too subtle to judge, like an exact colour shade).`,
    `Be strict. Do not say "done" because something similar exists. Quote what you see in "note" (one short sentence).`,
    ``,
    `ITEMS:`,
    ...items.map((i) => `${i.n}. ${i.title}\n   Asked: ${i.quote.slice(0, 400)}\n   Change made: ${i.instruction.slice(0, 500)}`),
    ``,
    `Return ONLY JSON: {"results":[{"n":1,"status":"done|not_done|unsure","note":""}]}`,
  ].join("\n");
}

/**
 * @param {{url:string, items:object[], slices:Buffer[], refs:{mime,buf}[]}[]} pages
 * @param {(parts, opts)=>Promise<string>} call
 * @param {(raw:string)=>any} parse
 * @returns {Map<number, {status, note}>}  worst verdict per item across its pages
 */
async function judge(pages, call, parse) {
  const rank = { not_done: 3, unsure: 2, done: 1 };
  const out = new Map();
  for (const pg of pages) {
    if (!pg.slices || !pg.slices.length) {
      for (const i of pg.items) if (!out.has(i.n)) out.set(i.n, { status: "unsure", note: `the page ${pg.url} could not be opened for the check` });
      continue;
    }
    const refs = (pg.refs || []).slice(0, 3);
    const parts = [{ text: judgePrompt(pg.url, pg.items, pg.slices.length, refs.length, pg.device, pg.width) },
      ...pg.slices.map((b) => ({ inlineData: { mimeType: "image/jpeg", data: b.toString("base64") } })),
      ...refs.map((r) => ({ inlineData: { mimeType: r.mime, data: r.buf.toString("base64") } }))];
    let verdicts = [];
    try {
      const d = parse(await call(parts, { json: true, temperature: 0.1, maxOutputTokens: 8000, timeoutMs: 300000 }));
      verdicts = (d && Array.isArray(d.results)) ? d.results : [];
    } catch (e) { verdicts = []; }
    for (const i of pg.items) {
      const v = verdicts.find((x) => Number(x && x.n) === i.n);
      const next = v && rank[v.status] ? { status: v.status, note: String(v.note || "").slice(0, 240) } : { status: "unsure", note: "the screenshot check gave no answer for this item" };
      const prev = out.get(i.n);
      // An item on several pages is only as done as its worst page.
      if (!prev || rank[next.status] > rank[prev.status]) out.set(i.n, { ...next, note: next.status === "done" ? next.note : `${pg.url}: ${next.note}` });
    }
  }
  return out;
}

module.exports = { screenshotPages, judge, judgePrompt, MAX_PAGES };
