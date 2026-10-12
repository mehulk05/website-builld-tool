// One-shot build check (PROMPT.md): lint every Elementor document, render every HTML page at 1280px
// and 375px, and measure what broke real pages — stretched images, half-empty card rows, overflow.
// Also 1366px and the header's own width: the one-row header overflowed live laptops at 1280 and 1366
// (NUVO, 2026-10-09) because the mockup's nav had fewer items than menu.json.
// Usage: node check.cjs   (run from anywhere; paths are relative to this file)
const fs = require("fs"), path = require("path");
const WBT = "{{WBT}}";
const { lintDoc } = require(path.join(WBT, "lib/gitops/elementor-agent/lint.js"));
const { chromium } = require("{{MODULES}}/playwright");
const OUT = path.join(__dirname, "out");

(async () => {
  let bad = 0;
  const pagesDir = path.join(OUT, "pages");
  for (const slug of fs.existsSync(pagesDir) ? fs.readdirSync(pagesDir) : []) {
    try {
      const doc = JSON.parse(fs.readFileSync(path.join(pagesDir, slug, "elementor.json"), "utf8"));
      const r = lintDoc(doc);
      // Header/footer become Theme Builder templates and the menu a Nav Menu widget (lib/oneshot/chrome.js).
      const chromeJs = require(path.join(WBT, "lib/oneshot/chrome.js"));
      r.problems.push(...chromeJs.chromeProblems(doc), ...chromeJs.rowGapProblems(doc));
      const ok = !r.problems.length && r.nativeShare >= 0.95;
      if (!ok) bad++;
      console.log(`elementor ${slug.padEnd(30)} ${r.total} widgets ${(r.nativeShare * 100).toFixed(1)}% native ${r.problems.length ? "· " + r.problems.slice(0, 5).join(" | ") : "· ok"}`);
    } catch (e) { bad++; console.log(`elementor ${slug}: ${e.message}`); }
  }
  const htmlDir = path.join(OUT, "html");
  let menuTop = 0;
  try { menuTop = JSON.parse(fs.readFileSync(path.join(__dirname, "build", "menu.json"), "utf8")).length; } catch (e) { /* no menu yet */ }
  fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });
  const br = await chromium.launch();
  for (const f of fs.existsSync(htmlDir) ? fs.readdirSync(htmlDir).filter((x) => x.endsWith(".html")) : []) {
    for (const width of [1280, 1366, 375]) {
      const ctx = await br.newContext({ viewport: { width, height: 900 } });
      const page = await ctx.newPage();
      await page.goto("file:///" + path.join(htmlDir, f).replace(/\\/g, "/"), { waitUntil: "load", timeout: 60000 });
      await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 80)); } window.scrollTo(0, 0); });
      await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
      const m = await page.evaluate(() => {
        const imgs = [...document.images].filter((i) => !/logo/i.test(i.src + i.alt + i.className));
        const broken = imgs.filter((i) => !i.naturalWidth).length;
        const stretched = imgs.filter((i) => {
          if (!i.naturalWidth) return false;
          const r = i.getBoundingClientRect(); if (!r.width || !r.height) return false;
          const fit = getComputedStyle(i).objectFit;
          return fit !== "cover" && fit !== "contain" && Math.abs((r.width / r.height) / (i.naturalWidth / i.naturalHeight) - 1) > 0.05;
        }).length;
        let gappy = 0;
        for (const c of document.querySelectorAll("*")) {
          const cs = getComputedStyle(c); if (!/flex|grid/.test(cs.display)) continue;
          const kids = [...c.children].filter((k) => k.getBoundingClientRect().height > 120);
          if (kids.length < 2) continue;
          // A row = children whose vertical ranges overlap (a vertically centred split is ONE row, not two).
          const rowsArr = []; kids.forEach((k) => { const r = k.getBoundingClientRect(); const row = rowsArr.find((x) => r.top < x.bottom - 4 && r.bottom > x.top + 4); if (row) { row.items.push(k); row.top = Math.min(row.top, r.top); row.bottom = Math.max(row.bottom, r.bottom); } else rowsArr.push({ top: r.top, bottom: r.bottom, items: [k] }); });
          rowsArr.sort((x, y) => x.top - y.top); const rows = rowsArr.map((x) => x.items); const keys = rows.map((_, i) => i); if (keys.length < 2) continue;
          const cw = c.getBoundingClientRect().width;
          keys.slice(0, -1).forEach((t) => { const used = rows[t].reduce((s, k) => s + k.getBoundingClientRect().width, 0); if (used < cw * 0.7 && rows[t].length < rows[keys[keys.length - 1]].length + 3 && rows[t].length < kids.length) gappy++; });
        }
        // The header: anything in it past the right edge, and how many top-level items its nav shows.
        const hd = document.querySelector("header");
        const headerOver = hd ? Math.max(0, ...[...hd.querySelectorAll("*")].filter((e) => !e.parentElement.closest("ul ul, li li") && !(e.matches("ul ul, li li")) && getComputedStyle(e).visibility !== "hidden" && e.getClientRects().length).map((e) => e.getBoundingClientRect().right)) - window.innerWidth : 0;
        const ul = hd && hd.querySelector("nav ul");
        const navTop = ul ? [...ul.children].filter((li) => li.tagName === "LI").length : 0;
        return { broken, stretched, gappy, headerOver: Math.round(headerOver), navTop, overflow: document.documentElement.scrollWidth > window.innerWidth + 2, words: (() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (/^(SCRIPT|STYLE|NOSCRIPT)$/.test(n.parentNode.nodeName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) }); const parts = []; while (w.nextNode()) parts.push(w.currentNode.nodeValue); return parts.join(" "); })().split(/\s+/).filter(Boolean).length };
      });
      const shot = path.join(OUT, "shots", `${f.replace(/\.html$/, "")}-${width}.jpg`);
      await page.screenshot({ path: shot, fullPage: true, type: "jpeg", quality: 60 });
      const problems = [m.broken && `${m.broken} broken image(s)`, m.stretched && `${m.stretched} stretched image(s)`, m.gappy && `${m.gappy} half-empty row(s)`, m.overflow && "horizontal overflow",
        width >= 1280 && m.headerOver > 2 && `header overflows by ${m.headerOver}px`,
        width === 1280 && menuTop && m.navTop && m.navTop !== menuTop && `mockup header has ${m.navTop} top-level items, menu.json has ${menuTop}`].filter(Boolean);
      if (problems.length) bad++;
      console.log(`html ${f.padEnd(14)} ${width}px ${m.words} words ${problems.length ? "· " + problems.join(" | ") : "· ok"} · ${path.relative(__dirname, shot)}`);
      await ctx.close();
    }
  }
  await br.close();
  console.log(bad ? `${bad} check(s) failing` : "all checks pass");
})().catch((e) => { console.error(e); process.exit(1); });
