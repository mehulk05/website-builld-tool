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
    return {
      url, text: `TEXT-FROM-${host}`, themePalette: [], computedPalette: [host], computedFonts: [host],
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
    prompt = parts.map((p) => p.text || "").join("\n");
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

  console.log("reference only (no live site) — previous behaviour");
  {
    crawled.length = 0;
    const { prompt, r } = await run({ referenceUrl: "https://abc.com" });
    ok(crawled.includes("https://abc.com") && prompt.includes("BRAND-abc.com"), "reference does everything when there is no live site");
    ok(!/LAYOUT INSPIRATION/.test(prompt) && r.layoutShotCount === 0, "no separate layout block when there is only one site");
  }

  console.log("same host for both");
  {
    const { prompt } = await run({ liveUrl: "https://ruma.com", referenceUrl: "https://www.ruma.com/" });
    ok(!/LAYOUT INSPIRATION/.test(prompt), "a reference on the live site's own host adds no layout block");
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
