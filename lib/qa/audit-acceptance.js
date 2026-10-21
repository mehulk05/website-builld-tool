// The Embodied build audit (2026-10-19) as an acceptance test: one pass/fail check per issue, each taken
// from that issue's "Correct build" line, measured on the live beta site and the repository it deploys.
// Issues that need infrastructure (plugins, launch settings) or were left out by decision report "skip".
//
//   const r = await runAcceptance({ site, repoDir, liveSite, designDir });
//   r.checks: [{ n, title, status: "pass"|"fail"|"skip", detail }]
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const SP = require("../site-plan");

const walk = (n, fn, parent = null) => { if (Array.isArray(n)) return n.forEach((x) => walk(x, fn, parent)); if (!n || typeof n !== "object") return; fn(n, parent); (n.elements || []).forEach((c) => walk(c, fn, n)); };
const count = (h, re) => (String(h).match(re) || []).length;
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return null; } };
const TEXT_KEYS = new Set(["title", "editor", "text", "html", "description_text", "title_text", "tab_title", "item_title"]);
const words = (s) => String(s).replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const textOf = (el) => { const out = []; (function v(o) { if (Array.isArray(o)) return o.forEach(v); if (!o || typeof o !== "object") return; for (const [k, x] of Object.entries(o)) { if (typeof x === "string" && TEXT_KEYS.has(k)) out.push(x); else if (x && typeof x === "object") v(x); } })(el); return words(out.join(" ")); };
const shapeOf = (el) => { const t = []; walk(el, (e) => { if (e.widgetType) t.push(e.widgetType); }); return t.join(","); };
const overlap = (a, b) => { if (!a.length || !b.length) return 0; const m = new Map(); for (const w of a) m.set(w, (m.get(w) || 0) + 1); let c = 0; for (const w of b) if (m.get(w)) { c++; m.set(w, m.get(w) - 1); } return c / Math.max(a.length, b.length); };

async function get(site, p) {
  const r = await fetch(site.replace(/\/$/, "") + p, { headers: { "User-Agent": "Mozilla/5.0 G99Acceptance" }, redirect: "follow" });
  return { status: r.status, html: await r.text() };
}

/**
 * @param {object} o
 * @param {string} o.site       the beta site, e.g. https://x.gogroth.com
 * @param {string} o.repoDir    a checkout of the branch the site deploys
 * @param {string} [o.liveSite] the client's own site (menu + URLs the beta must keep)
 * @param {string[]} [o.internalPages] page folders that are ours but not the client's (brand-guide, g99-media…)
 */
async function runAcceptance(o) {
  const R = path.join(o.repoDir, "resources");
  const checks = [];
  const add = (n, title, ok, detail, status) => checks.push({ n, title, status: status || (ok ? "pass" : "fail"), detail });
  const skip = (n, title, why) => checks.push({ n, title, status: "skip", detail: why });

  // ---- repository: shipped pages (the generated ones), templates, kit, menus, site
  const internal = new Set(o.internalPages || ["brand-guide", "g99-media", "home-v1", "sample-page", "privacy-policy", "blog"]);
  const pageDirs = fs.readdirSync(path.join(R, "pages")).filter((d) => {
    const r = readJson(path.join(R, "pages", d, "resource.json"));
    return r && String(r.git_id || "").endsWith("-g99gen") && !internal.has(d);
  });
  const pages = pageDirs.map((d) => ({ dir: d, res: readJson(path.join(R, "pages", d, "resource.json")), doc: readJson(path.join(R, "pages", d, "elementor.json")) })).filter((p) => p.doc);
  const tpl = {};
  for (const d of fs.readdirSync(path.join(R, "templates"))) {
    const r = readJson(path.join(R, "templates", d, "resource.json"));
    if (r) tpl[d] = { res: r, doc: readJson(path.join(R, "templates", d, "elementor.json")) };
  }
  const byType = (t) => Object.values(tpl).filter((x) => x.res.elementor_template_type === t);
  const kit = Object.values(tpl).find((x) => x.res.elementor_template_type === "kit" && x.res.is_active_kit);
  const ks = (kit && kit.doc && kit.doc.document_settings) || {};
  const site = readJson(path.join(R, "site.json")) || {};
  const menus = (readJson(path.join(R, "menus.json")) || {}).menus || [];
  const header = byType("header")[0], footer = byType("footer")[0], popup = byType("popup")[0];
  const allDocs = [...pages.map((p) => ({ name: p.res.slug, doc: p.doc })), ...Object.entries(tpl).filter(([, t]) => t.doc).map(([k, t]) => ({ name: "template " + k, doc: t.doc }))];

  // ---- live pages
  const urls = { home: "/", ...Object.fromEntries(pages.filter((p) => p.res.slug !== "home").map((p) => [p.res.slug, `/${p.res.slug}/`])) };
  const live = {};
  for (const [k, u] of Object.entries(urls)) live[k] = await get(o.site, u);
  const sys = { single: await get(o.site, "/hello-world/"), archive: await get(o.site, "/category/uncategorized/"), search: await get(o.site, "/?s=test"), notFound: await get(o.site, "/no-such-page-xyz/"), blog: await get(o.site, "/blog/") };
  const liveAll = [...Object.values(live), ...Object.values(sys)];

  // ---- A. Theme Builder and structure
  add(1, "Header template on the whole site", header && (header.res.conditions || []).includes("include/general") && liveAll.every((p) => count(p.html, /data-elementor-type="header"/g) === 1 && !/id="site-header"/.test(p.html)),
    `${liveAll.filter((p) => count(p.html, /data-elementor-type="header"/g) === 1).length}/${liveAll.length} URLs render the template`);
  add(2, "Footer template on the whole site", footer && (footer.res.conditions || []).includes("include/general") && liveAll.every((p) => count(p.html, /data-elementor-type="footer"/g) === 1),
    `${liveAll.filter((p) => count(p.html, /data-elementor-type="footer"/g) === 1).length}/${liveAll.length} URLs render the template`);
  add(3, "Pages on the Default template", pages.every((p) => p.res.page_template === "default"), pages.filter((p) => p.res.page_template !== "default").map((p) => `${p.res.slug}: ${p.res.page_template}`).join(", ") || `${pages.length}/${pages.length} default`);
  add(4, "Single post, archive, search and 404 templates", byType("single-post").length && byType("archive").length >= 2 && byType("error-404").length
    && /data-elementor-type="single-post"/.test(sys.single.html) && /data-elementor-type="archive"/.test(sys.archive.html) && /data-elementor-type="archive"/.test(sys.search.html)
    && /data-elementor-type="error-404"/.test(sys.notFound.html) && sys.blog.status === 200,
    `single ${/data-elementor-type="single-post"/.test(sys.single.html)}, archive ${/data-elementor-type="archive"/.test(sys.archive.html)}, search ${/data-elementor-type="archive"/.test(sys.search.html)}, 404 ${/data-elementor-type="error-404"/.test(sys.notFound.html)}, /blog/ ${sys.blog.status}`);
  const home = pages.find((p) => p.res.slug === "home");
  add(5, "Static homepage", site.show_on_front === "page" && home && site.front_page_git_id === home.res.git_id && /\bhome\b/.test((live.home.html.match(/<body[^>]*class="([^"]*)"/) || [])[1] || ""),
    `show_on_front=${site.show_on_front}, front=${site.front_page_git_id}`);
  {
    const hd = JSON.stringify((header && header.doc) || {});
    const opens = /name=\\?"popup\\?"/.test(hd);
    const pm = popup && JSON.stringify(popup.doc || {});
    const leftovers = Object.values(live).reduce((a, p) => a + count(p.html, /mockupMobileMenu|g99-nav-toggle|id="mobileMenu"/g), 0);
    add(6, "Mobile menu is a popup on the WordPress menu", !!popup && opens && /"nav-menu"/.test(pm || "") && /"dropdown":\s*"none"/.test(pm || "") && leftovers === 0,
      `popup ${!!popup}, opened by a popup tag ${opens}, mockup menus left ${leftovers}`);
  }
  {
    // Every block two pages share (same widgets, ≥90% the same words) must be one saved template, and a bar
    // the design fixes to the bottom of every page must live in the footer template.
    const blocks = [];
    for (const p of pages) (p.doc.elements || []).forEach((e, i) => { if (e.elType === "container" && !/^Site (header|footer)$/.test((e.settings || {})._title || "")) blocks.push({ page: p.res.slug, i, shape: shapeOf(e), words: textOf(e), tw: JSON.stringify(e).includes('"widgetType": "template"') || JSON.stringify(e).includes('"widgetType":"template"') }); });
    const dup = [];
    for (let a = 0; a < blocks.length; a++) for (let b = a + 1; b < blocks.length; b++) {
      const x = blocks[a], y = blocks[b];
      if (x.page === y.page || x.tw || y.tw || x.shape !== y.shape || x.words.length < 6) continue;
      if (overlap(x.words, y.words) >= 0.9) dup.push(`${x.page}#${x.i} = ${y.page}#${y.i}`);
    }
    const designBar = o.designDir ? fs.readdirSync(o.designDir).filter((f) => /\.html?$/.test(f)).some((f) => /class="sticky-cta|id="sticky-?cta|class="[^"]*sticky[^"]*bar/i.test(fs.readFileSync(path.join(o.designDir, f), "utf8"))) : false;
    const fd = JSON.stringify((footer && footer.doc) || {});
    const barInFooter = /"_position": "fixed"|"_position":"fixed"/.test(fd) || /Sticky CTA bar/.test(fd);
    const used = pages.filter((p) => JSON.stringify(p.doc).includes('"template_id"')).length;
    add(7, "Repeated sections are saved templates", dup.length === 0 && (!designBar || barInFooter),
      `${dup.length ? "copied blocks: " + dup.slice(0, 4).join("; ") + ". " : "no block is copied across pages. "}${designBar ? `sticky CTA bar in the footer template: ${barInFooter}. ` : ""}Template widget on ${used} page(s)`);
  }

  // ---- B. Widgets and build method
  {
    const bad = [];
    for (const { name, doc } of allDocs) walk(doc.elements || [], (e) => {
      if (e.widgetType !== "html") return;
      const h = String((e.settings || {}).html || "");
      const embed = /g99-form-embed|<iframe\b|er-ticker|ticker|marquee/i.test(h) || /^\s*<div hidden data-g99-(section-)?css/.test(h);
      if (!embed || /<(section|header|footer|form)\b/i.test(h)) bad.push(`${name}: ${h.replace(/\s+/g, " ").slice(0, 50)}`);
    });
    add(8, "HTML widgets only for embeds", bad.length === 0, bad.length ? bad.slice(0, 4).join(" | ") : "every HTML widget is an embed (form, map, ticker)");
  }
  {
    const hd = JSON.stringify((header && header.doc) || {});
    const navInHtml = allDocs.some(({ doc }) => { let f = false; walk(doc.elements || [], (e) => { if (e.widgetType === "html" && /<nav\b/i.test((e.settings || {}).html || "")) f = true; }); return f; });
    add(9, "Navigation from a WordPress menu", /"nav-menu"/.test(hd) && menus.length > 0 && !navInHtml, `header nav-menu ${/"nav-menu"/.test(hd)}, menus ${menus.length}, nav in html ${navInHtml}`);
  }
  {
    let htmlTabs = 0;
    for (const { doc } of allDocs) walk(doc.elements || [], (e) => { if (e.widgetType === "html" && /role=["']tab|<details\b/i.test((e.settings || {}).html || "")) htmlTabs++; });
    add(10, "Tabs and FAQs are native widgets", htmlTabs === 0, `${htmlTabs} hand-coded tab/accordion block(s)`);
  }
  {
    const top = header && header.doc && (header.doc.elements || [])[0];
    const sticky = top && (top.settings || {}).sticky === "top";
    const js = Object.values(live).some((p) => /classList\.toggle\(['"]scrolled/.test(p.html));
    add(11, "Sticky header in Elementor", !!sticky && !js, `sticky ${!!sticky}, scroll script ${js}`);
  }
  {
    const hd = JSON.stringify((header && header.doc) || {}), fd = JSON.stringify((footer && footer.doc) || {});
    const logo = /"theme-site-logo"/.test(hd), year = /current-date-time/.test(fd);
    add(12, "Dynamic logo and year", logo && year, `Site Logo widget ${logo}, dynamic year ${year}`);
  }
  {
    let n = 0; const where = [];
    for (const { name, doc } of allDocs) walk(doc.elements || [], (e) => {
      const s = e.settings || {};
      for (const k of ["editor", "title", "description_text"]) if (typeof s[k] === "string" && /\sstyle\s*=/i.test(s[k])) { n++; where.push(name); }
    });
    add(13, "No inline styles in text", n === 0, n ? `${n} widget(s) with style= (${[...new Set(where)].slice(0, 4).join(", ")})` : "0 inline styles");
  }
  {
    let videos = 0, raw = 0, big = [];
    for (const { doc } of allDocs) walk(doc.elements || [], (e) => { if (e.widgetType === "video") videos++; if (e.widgetType === "html" && /<video\b/i.test((e.settings || {}).html || "")) raw++; });
    const mdir = path.join(R, "media");
    const used = new Set(); for (const { doc } of allDocs) for (const m of JSON.stringify(doc).matchAll(/media:([a-z0-9-]+)/g)) used.add(m[1]);
    for (const f of fs.readdirSync(mdir).filter((f) => /\.(mp4|webm|mov|m4v)$/i.test(f))) {
      const ref = (readJson(path.join(mdir, f.replace(/\.\w+$/, ".json"))) || {}).ref || f.replace(/\.\w+$/, "");
      if (!used.has(ref)) continue;
      // Compressed = a web bitrate (≤ 2.6 Mbps), measured with ffprobe; a longer video is legitimately bigger.
      const bytes = fs.statSync(path.join(mdir, f)).size;
      let secs = 0;
      try { secs = parseFloat(require("child_process").execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path.join(mdir, f)]).toString()); } catch (e) { /* no ffprobe */ }
      const mbps = secs ? (bytes * 8) / secs / 1e6 : null;
      if (mbps ? mbps > 2.6 : bytes > 25 * 1048576) big.push(`${f} ${(bytes / 1048576).toFixed(0)} MB${mbps ? ` (${mbps.toFixed(1)} Mbps)` : ""}`);
    }
    let posters = 0; for (const { doc } of allDocs) walk(doc.elements || [], (e) => { if (e.widgetType === "video" && (e.settings || {}).poster && e.settings.poster.url) posters++; });
    add(14, "Videos: Video widget, compressed, poster", raw === 0 && big.length === 0 && posters === videos, `${videos} Video widget(s), ${raw} raw <video>, ${posters} with a poster${big.length ? ", too large: " + big.join(", ") : ""}`);
  }

  // ---- C. Global styles, CSS and scripts
  add(15, "Site Kit: colours, fonts, buttons", (ks.system_colors || []).length === 4 && (ks.system_typography || []).length >= 2 && !!ks.button_background_color,
    `${(ks.system_colors || []).length} system + ${(ks.custom_colors || []).length} custom colours, ${(ks.system_typography || []).length} system fonts, ${(ks.custom_typography || []).length} presets`);
  add(16, "No font @import in pages", Object.values(live).every((p) => count(p.html, /@import/g) === 0), `${Object.values(live).reduce((a, p) => a + count(p.html, /@import/g), 0)} @import`);
  {
    let colours = 0, fonts = 0, linkedC = 0, linkedT = 0; const per = {};
    for (const { name, doc } of allDocs) walk(doc.elements || [], (e) => {
      const s = e.settings || {}, g = s.__globals__ || {};
      for (const [k, v] of Object.entries(s)) {
        if (/(^|_)color(_|$)/.test(k) && typeof v === "string" && /^#|^rgb/i.test(v)) { if (g[k]) linkedC++; else { colours++; per[name] = (per[name] || 0) + 1; } }
        const m = k.match(/^(.*?)typography_typography$/);
        if (m && v === "custom") { if (g[k]) linkedT++; else fonts++; }
      }
    });
    const worst = Object.entries(per).sort((a, b) => b[1] - a[1])[0];
    add(17, "Styles linked to globals", colours <= pages.length * 10 && fonts <= pages.length * 3 && (!worst || worst[1] <= 15),
      `linked: ${linkedC} colours, ${linkedT} typography; still typed in: ${colours} colours (most on ${worst ? worst.join(": ") : "-"}), ${fonts} typography groups (reference home: 7 colours, 3 fonts)`);
  }
  {
    const sizes = pages.map((p) => `${p.res.slug} ${String((p.doc.document_settings || {}).custom_css || "").length} B`);
    const big = pages.filter((p) => String((p.doc.document_settings || {}).custom_css || "").trim().length > 0);
    add(18, "No page-level custom CSS", big.length === 0, big.length ? sizes.join(", ") : "0 bytes on every page (rules live on elements or kit classes)");
  }
  {
    let scripts = 0;
    for (const { doc } of allDocs) walk(doc.elements || [], (e) => { if (e.widgetType === "html") for (const m of String((e.settings || {}).html || "").matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) if (!/src=["']https:\/\/app\.growth99\.com/.test(m[1])) scripts++; });
    add(19, "No scripts in page content", scripts === 0, `${scripts} script(s) besides the Growth99 form tracker`);
  }

  // ---- D. Menus, URLs, links
  add(20, "WordPress menu exists and is used", menus.length > 0 && menus[0].items.length > 0, menus.map((m) => `${m.slug}: ${m.items.length} items`).join(", "));
  skip(21, "Service pages as a custom post type", "needs WP Portfolio (infra) and the services build");
  let liveMenu = [];
  if (o.liveSite) { try { liveMenu = SP.parseMenu((await get(o.liveSite, "/")).html, "header"); } catch (e) { /* unreachable */ } }
  const livePaths = []; (function w(items) { for (const it of items || []) { const h = SP.splitHref(it.href, o.liveSite); if (h.path) livePaths.push({ path: h.path, label: it.label }); w(it.children); } })(liveMenu);
  {
    const items = (menus[0] || {}).items || [];
    const hrefs = new Set(items.map((i) => String(i.url).replace("{{SITE_URL}}", "").replace(/\/?$/, "/")));
    const missing = livePaths.filter((p) => !hrefs.has(p.path) && p.path !== "/");
    const hashes = items.filter((i) => i.url === "#");
    // Every internal link on the pages: either a page that exists, or a page of the live menu still to build.
    const links = new Set();
    for (const p of Object.values(live)) for (const m of p.html.matchAll(/href="(?:https?:\/\/[^"/]*gogroth\.com)?(\/[^"#?]*)/g)) if (!/^\/(wp-|feed|xmlrpc)/.test(m[1])) links.add(m[1].replace(/\/?$/, "/"));
    const broken = [], toBuild = [];
    // Still to build: a live-site URL, a menu item, or a page the site plan has but the beta has not built yet
    // (o.plannedPages: the onboarding services). Anything else that 404s is broken.
    const planned = new Set((o.plannedPages || []).map((s) => `/${s}/`));
    for (const l of links) { const r = await fetch(o.site.replace(/\/$/, "") + l, { method: "HEAD", redirect: "follow" }).catch(() => null); if (r && r.status === 404) (livePaths.some((p) => p.path === l) || hrefs.has(l) || planned.has(l) ? toBuild : broken).push(l); }
    add(22, "No broken internal links (menu pages still to build are listed)", broken.length === 0, `${links.size} internal links; broken: ${broken.join(", ") || "none"}; still to build (live-site URLs in the menu): ${toBuild.join(", ") || "none"}`);
    add(23, "Menu = live site's menu with real URLs, no \"#\"", hashes.length === 0 && (!o.liveSite || missing.length === 0),
      `${items.length} items, ${hashes.length} "#"${o.liveSite ? `, live-menu URLs missing: ${missing.map((m) => m.path).join(", ") || "none"}` : ""}`);
    // Page URLs = the live site's: a shipped page whose subject is a live menu item lives at that item's URL.
    const off = [];
    for (const p of pages) {
      if (p.res.slug === "home") continue;
      const t = String(p.res.title || "");
      const match = livePaths.find((lp) => lp.label.toLowerCase() === t.toLowerCase() || SP.sameThing(lp.label, t));
      if (match && match.path !== `/${p.res.slug}/`) off.push(`${p.res.slug} → ${match.path}`);
    }
    add(24, "Page URLs and titles match the live site", off.length === 0, off.length ? off.join(", ") : `${pages.length} pages at their live URL (or new)`);
  }

  // ---- E. Forms
  {
    const fake = Object.values(live).reduce((a, p) => a + count(p.html, /<form(?![^>]*\baction=)[^>]*>/g), 0);
    const g99 = Object.values(live).reduce((a, p) => a + count(p.html, /widget-ui\.growth99\.com\/assets\/widgets\/new-form\.html\?bid=/g), 0);
    add(25, "Growth99 form, no fake forms", fake === 0 && g99 > 0, `${g99} Growth99 form embed(s), ${fake} form(s) without an action`);
  }

  // ---- F. Images and media
  add(26, "No /_blob/ images", Object.values(live).every((p) => !/\/_blob\//.test(p.html)), "");
  {
    let noId = 0, total = 0;
    for (const { doc } of allDocs) walk(doc.elements || [], (e) => { if (e.widgetType === "image" || e.widgetType === "theme-site-logo") { total++; if (!String(((e.settings || {}).image || {}).id || "").startsWith("media:")) noId++; } });
    const imgs = Object.values(live).reduce((a, p) => a + count(p.html, /<img\b(?![^>]*\.svg)[^>]*>/g), 0), srcset = Object.values(live).reduce((a, p) => a + count(p.html, /<img\b(?![^>]*\.svg)[^>]*srcset=/g), 0);
    add(27, "Images from the Media Library with srcset", noId === 0 && srcset >= imgs - 1, `${total - noId}/${total} image widgets linked; srcset on ${srcset}/${imgs} images`);
  }
  add(28, "No hotlinked images", Object.values(live).every((p) => !/<img[^>]+src="https?:\/\/(?![^"]*gogroth\.com)[^"]+"/.test(p.html)), "");
  {
    const mdir = path.join(R, "media");
    const used = new Set(); for (const { doc } of allDocs) for (const m of JSON.stringify(doc).matchAll(/media:([a-z0-9-]+)/g)) used.add(m[1]);
    for (const m of JSON.stringify(site).matchAll(/media:([a-z0-9-]+)/g)) used.add(m[1]);
    const side = fs.readdirSync(mdir).filter((f) => f.endsWith(".json")).map((f) => readJson(path.join(mdir, f))).filter(Boolean);
    const noAlt = side.filter((s) => used.has(s.ref) && /\.(webp|jpe?g|png|gif|svg)$/i.test(s.file || "") && !String(s.alt || "").trim()).map((s) => s.ref);
    const sums = new Map(); const dups = [];
    for (const s of side) { if (!used.has(s.ref)) continue; const f = path.join(mdir, s.file || ""); if (!fs.existsSync(f)) continue; const h = crypto.createHash("sha1").update(fs.readFileSync(f)).digest("hex"); if (sums.has(h)) dups.push(`${s.ref} = ${sums.get(h)}`); else sums.set(h, s.ref); }
    const altLive = Object.values(live).reduce((a, p) => a + count(p.html, /<img\b(?![^>]*alt="[^"]+")[^>]*>/g), 0);
    add(29, "Media: alt text, no duplicate uploads", noAlt.length === 0 && dups.length === 0 && altLive === 0, `${used.size} media used; without alt: ${noAlt.length}${noAlt.length ? " (" + noAlt.slice(0, 3).join(", ") + ")" : ""}; live <img> without alt: ${altLive}; identical uploads: ${dups.length ? dups.join(", ") : "none"}`);
  }

  // ---- G. Markup, identity, the rest
  add(30, "One <title> and one H1 per page", Object.values(live).every((p) => count(p.html, /<title>/g) === 1 && count(p.html, /<h1\b/g) === 1), Object.entries(live).filter(([, p]) => count(p.html, /<h1\b/g) !== 1).map(([k, p]) => `${k}: ${count(p.html, /<h1\b/g)} H1`).join(", ") || "all pages");
  add(31, "Site title, logo and icon", !!site.blogname && /\s/.test(site.blogname) && !!site.custom_logo && !!site.site_icon && /rel="icon"/.test(live.home.html),
    `title "${site.blogname || ""}", logo ${site.custom_logo || "none"}, icon ${site.site_icon || "none"}`);
  skip(32, "Internal pages public", "left as it is by decision");
  skip(33, "Default content", "infra");
  skip(34, "SEO output", "needs Rank Math (infra); seo.json is written per page");
  skip(35, "Plugin stack", "infra");
  skip(36, "Pre-launch checklist", "infra, at launch");
  checks.sort((a, b) => a.n - b.n);
  return { checks, pass: checks.filter((c) => c.status === "pass").length, fail: checks.filter((c) => c.status === "fail").length, skip: checks.filter((c) => c.status === "skip").length };
}

module.exports = { runAcceptance };
