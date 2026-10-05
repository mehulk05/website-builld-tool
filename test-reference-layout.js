"use strict";
// Live site = content + brand; reference site = layout inspiration only.
// Offline: scrape / crawl / render / tokens are stubbed, and a fake agent captures
// the prompt it is given and writes minimal pages so the build completes.
// Run: node test-reference-layout.js
const fs = require("fs");
const os = require("os");
const path = require("path");

const stub = (rel, exports) => {
  const f = require.resolve(rel);
  require.cache[f] = { id: f, filename: f, loaded: true, exports };
};

const SHOT = "A".repeat(2000);   // passes the >1000-char screenshot filter; valid base64
const scrapedBy = {};
stub("./lib/designgen", {
  scrape: async (url) => {
    scrapedBy[url] = (scrapedBy[url] || 0) + 1;
    const host = new URL(url).host;
    if (host === "down.example") throw new Error("reference site could not be read — direct fetch: fetch failed");
    // A real site says something; a placeholder says next to nothing (live-site.js).
    const text = host === "comingsoon.example" ? "Coming soon" : `TEXT-FROM-${host} ` + Array.from({ length: 80 }, (_, i) => "w" + i).join(" ");
    return {
      url, title: host, text, themePalette: [], computedPalette: [host], computedFonts: [host],
      shots: [SHOT, SHOT, SHOT], subShots: [{ kind: "services", b64: SHOT }],
    };
  },
});
const crawled = [];
stub("./lib/sitegen/crawl.js", {
  crawlReference: async (url) => { crawled.push(url); return { images: [], nav: [], navHtml: "" }; },
});
stub("./lib/sitegen/tokens.js", {
  deriveTokens: (s) => ({ colors: { brand: `BRAND-${s.computedPalette[0]}`, ink: "#111", cream: "#fff", bg: "#fff", inkBand: "#222" },
    fonts: { display: `FONT-${s.computedFonts[0]}`, body: "Inter" }, images: [] }),
  deriveColorsAI: async () => null,
  applyConfirmedBrand: (t) => t,
});
stub("./lib/sitegen/render.js", {
  render: async () => ({ hiddenText: [], brokenImages: [], overflowPx: 0, height: 100, imageCount: 0, shot: null }),
  holdBrowser: () => {},
  closeBrowser: async () => {},
});

const { generateAgentSite } = require("./lib/sitegen/agent.js");

let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; console.log("  ok  ", name); } else { fail++; console.log("  FAIL", name); } };

async function run(opts) {
  let prompt = "";
  const siteDir = fs.mkdtempSync(path.join(os.tmpdir(), "reflayout-"));
  const call = async (parts) => {
    const text = parts.map((p) => p.text || "").join("\n");
    // The live-site question (live-site.js): a placeholder is skipped, a real site used.
    if (/USE, or SKIP/.test(text)) return /Text \(start\):\nComing soon/.test(text) ? "SKIP: a coming-soon page" : "USE";
    prompt = text;
    for (const m of prompt.matchAll(/(\S+\/(index|services|about|contact)\.html)/g)) {
      const html = "<html><body><header>H</header><main>page</main><footer>F</footer></body></html>";
      try { fs.writeFileSync(m[1], html); } catch (e) { /* not a write path */ }
    }
    return "built";
  };
  const r = await generateAgentSite({
    ...opts, siteDir, client: { name: "Ruma" }, services: [], call, log: () => {},
  });
  return { r, prompt };
}

(async () => {
  console.log("live site + reference site");
  {
    const { r, prompt } = await run({ liveUrl: "https://ruma.com", referenceUrl: "https://abc.com" });
    ok(crawled.includes("https://ruma.com") && !crawled.includes("https://abc.com"), "photos/nav are crawled from the LIVE site only");
    ok(prompt.includes("BRAND-ruma.com") && !prompt.includes("BRAND-abc.com"), "brand colour comes from the live site");
    ok(prompt.includes("FONT-ruma.com") && !prompt.includes("FONT-abc.com"), "fonts come from the live site");
    ok(prompt.includes("TEXT-FROM-ruma.com") && !prompt.includes("TEXT-FROM-abc.com"), "published text comes from the live site");
    ok(/LAYOUT INSPIRATION[^\n]*abc\.com/.test(prompt), "prompt carries a layout-inspiration block for the reference");
    ok(/_layout-reference\/\S+abc\.com\S*\.jpg/.test(prompt), "reference screenshots are staged as files the agent can Read");
    ok(/Do NOT take from them: any text, any photograph, any colour or any font/.test(prompt), "prompt forbids taking text/photos/colours/fonts from the reference");
    ok(prompt.includes("from the client's own live site"), "brand block is labelled as the live site");
    ok(r.contentUrl === "https://ruma.com" && r.layoutUrls.join() === "https://abc.com", "result reports content vs layout sources");
    ok(r.layoutShotCount === 4, "3 home + 1 inner screenshot of the reference");
  }

  console.log("reference only (no live site) — layout + palette from the reference, nothing else");
  {
    crawled.length = 0;
    const { prompt, r } = await run({ referenceUrl: "https://abc.com" });
    ok(!crawled.length, "no photos or menu are crawled from another business's site");
    ok(prompt.includes("BRAND-abc.com") && prompt.includes("FONT-abc.com"), "palette and fonts come from the reference");
    ok(!prompt.includes("TEXT-FROM-abc.com"), "the reference's text is never handed over as the client's");
    ok(/LAYOUT INSPIRATION[^\n]*abc\.com[^\n]*no usable website/.test(prompt), "layout block names the reference as a stand-in");
    ok(/Do NOT take from them: any text, any business name, any photograph or logo/.test(prompt), "prompt forbids its text, name, photos and logo");
    ok(r.fallback && r.fallback.layoutFrom === "https://abc.com" && /no existing website/.test(r.fallback.reason), "result reports the fallback and why");
    ok(r.contentUrl === "" && r.layoutUrls.join() === "https://abc.com", "no content site; abc.com is the layout source");
  }

  console.log("no live site and no reference — ruma.com layout by default");
  {
    crawled.length = 0;
    const { prompt, r } = await run({});
    ok(r.fallback && r.fallback.layoutFrom === "https://ruma.com", "falls back to ruma.com instead of throwing");
    ok(!crawled.length && !prompt.includes("TEXT-FROM-ruma.com"), "ruma's text, photos and menu are not used");
    ok(/LAYOUT INSPIRATION[^\n]*ruma\.com/.test(prompt), "ruma.com screenshots are the layout inspiration");
  }

  console.log("placeholder live site (comingsoon) — falls back to the named reference");
  {
    crawled.length = 0;
    const { prompt, r } = await run({ liveUrl: "https://comingsoon.example", referenceUrl: "https://abc.com" });
    ok(r.fallback && r.fallback.layoutFrom === "https://abc.com" && /coming-soon/.test(r.fallback.reason), "a placeholder site is not built from");
    ok(!crawled.includes("https://comingsoon.example") && !prompt.includes("Coming soon"), "nothing is taken from the placeholder");
  }

  console.log("unreadable live site — falls back, no error");
  {
    const { r } = await run({ liveUrl: "https://down.example" });
    ok(r.fallback && r.fallback.layoutFrom === "https://ruma.com" && /could not be read/.test(r.fallback.reason), "an unreadable site no longer fails the build");
    ok(r.pages.length === 4, "the four pages are still written");
  }

  console.log("same host for both");
  {
    const { prompt } = await run({ liveUrl: "https://ruma.com", referenceUrl: "https://www.ruma.com/" });
    ok(!/LAYOUT INSPIRATION/.test(prompt), "a reference on the live site's own host adds no layout block");
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
