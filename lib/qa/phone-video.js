// Phone-view videos of a site's pages (user, 2026-10-13): each page opened at the
// size of an iPhone 17 Pro and recorded while it scrolls from the top to the
// bottom, the way a visitor reads it. Made when a developer marks the
// pre-release Responsive sub-task Completed, and attached to that sub-task.
//
// Playwright records the page itself (WebM, VP8) - no screen grabbing, so it
// runs on the server like every other browser check here.
const fs = require("fs");
const os = require("os");
const path = require("path");

// iPhone 17 Pro: 402 x 874 CSS px at 3x. The video is the screen's own size:
// Playwright does not scale the page up to a larger video - at 804 x 1748 the
// page filled only the top-left quarter, the rest grey.
const PHONE = {
  name: "iPhone 17 Pro", width: 402, height: 874, scale: 3, video: { width: 402, height: 874 },
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
};
// A steady reading pace, and a cap so one endless page cannot fill the upload.
const SCROLL_PX_PER_SEC = Number(process.env.PHONE_VIDEO_PX_PER_SEC || 700);
const MAX_SECONDS = Number(process.env.PHONE_VIDEO_MAX_SECONDS || 150);
// TED's task upload form allows 25 MB a file.
const MAX_BYTES = Number(process.env.PHONE_VIDEO_MAX_MB || 24) * 1024 * 1024;

// In the page: scroll at an even speed until the bottom has stayed the bottom
// for a moment (images and sections that load late make the page longer).
// Position by the clock, not by frames: while recording, a headless browser
// paints only a few frames a second, and frame-by-frame steps scrolled the
// prodteam home page at a tenth of the speed (163 s, 18 MB).
async function scrollToBottom({ pxPerSec, capMs }) {
  const start = performance.now();
  let stillSince = 0;
  await new Promise((done) => {
    const tick = () => {
      const now = performance.now();
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const want = Math.min(max, ((now - start) / 1000) * pxPerSec);
      window.scrollTo(0, want);
      if (want >= max - 1) { stillSince = stillSince || now; if (now - stillSince > 1500) return done(); }
      else stillSince = 0;
      if (now - start > capMs) return done();
      setTimeout(tick, 16);
    };
    tick();
  });
  return { height: document.documentElement.scrollHeight, reached: window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2 };
}

const fileSlug = (p) => String(p || "").replace(/^\/+|\/+$/g, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 60) || "home";

/**
 * Records one video per page, one page at a time.
 * @param {{url:string,label:string,path?:string}[]} pages
 * @param {string} outDir  where the .webm files are written
 * @returns {Promise<{url,label,file?,bytes?,seconds?,height?,reached?,tooLarge?,error?}[]>}
 */
async function recordPhoneVideos(pages, outDir, opts = {}) {
  const { chromium } = opts.playwright || require("playwright");
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const out = [];
  try {
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "g99-phone-video-"));
      const row = { url: p.url, label: p.label };
      let context = null;
      const began = Date.now();
      try {
        context = await browser.newContext({
          viewport: { width: PHONE.width, height: PHONE.height }, deviceScaleFactor: PHONE.scale, isMobile: true, hasTouch: true,
          userAgent: PHONE.userAgent, recordVideo: { dir: scratch, size: PHONE.video },
        });
        const page = await context.newPage();
        await page.goto(p.url, { waitUntil: "load", timeout: 60000 });
        await page.waitForTimeout(1500);                       // the top of the page, still, for a moment
        const r = await page.evaluate(scrollToBottom, { pxPerSec: opts.pxPerSec || SCROLL_PX_PER_SEC, capMs: (opts.maxSeconds || MAX_SECONDS) * 1000 });
        await page.waitForTimeout(1000);
        const video = page.video();
        await context.close();
        context = null;
        const file = `phone-${String(i + 1).padStart(2, "0")}-${fileSlug(p.path || new URL(p.url).pathname)}.webm`;
        fs.copyFileSync(await video.path(), path.join(outDir, file));
        const bytes = fs.statSync(path.join(outDir, file)).size;
        Object.assign(row, { file, bytes, seconds: Math.round((Date.now() - began) / 1000), height: r.height, reached: r.reached, tooLarge: bytes > (opts.maxBytes || MAX_BYTES) });
      } catch (e) {
        row.error = String((e && e.message) || e).split("\n")[0].slice(0, 200);
      } finally {
        if (context) await context.close().catch(() => {});
        fs.rmSync(scratch, { recursive: true, force: true });
      }
      out.push(row);
      if (opts.onProgress) opts.onProgress(i + 1, pages.length, row);
    }
  } finally {
    await browser.close().catch(() => {});
  }
  return out;
}

module.exports = { recordPhoneVideos, scrollToBottom, fileSlug, PHONE, MAX_BYTES };
