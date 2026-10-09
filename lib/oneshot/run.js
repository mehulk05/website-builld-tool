// One-shot build (PROMPT.md): one Claude agent session writes every page of the site as HTML and native
// Elementor, checks its own work (check.cjs) and fixes it. Measured on MilfordMD (2026-10-07): 3 pages in
// 10.7 min, Desktop's quality, clean in WordPress — where the per-page pipeline took ~23 min for 4 pages.
// Code here only prepares the folder, starts the agent, runs the check and pushes. The agent does the work.
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");

const WBT = path.resolve(__dirname, "..", "..").replace(/\\/g, "/");
const CORE = [
  { slug: "home", file: "home", title: "Home", page: "Home" },
  { slug: "services", file: "services", title: "Services", page: "Services landing — a card per service, each linking to its page" },
  { slug: "about", file: "about", title: "About", page: "About — the practice, its story and team" },
  { slug: "contact", file: "contact", title: "Contact", page: "Contact — address, phone, hours if known, booking CTA, map" },
];

/** Every page this run builds: the four core pages and one per service ({name, slug}). */
function pageList(services) {
  return [...CORE, ...(services || []).map((s) => ({ slug: s.slug, file: s.slug, title: s.name, page: `Service page: ${s.name}` }))];
}

const servicePages = (pages) => pages.filter((p) => !CORE.some((c) => c.slug === p.slug));

/** The prompt with this run's values. The same template is what a person pastes into Claude Desktop. */
function prompt(o) {
  const table = ["| file | slug | page |", "|---|---|---|", ...o.pages.map((p) => `| \`html/${p.file}.html\` | \`${p.slug}\` | ${p.page} |`)].join("\n");
  const svc = servicePages(o.pages);
  // Service pages share one layout, so their copy can be written by parallel writers from the first
  // one's content (writeServiceContent) while the agent writes the build script.
  const parallel = o.parallel && svc.length > 1
    ? [`Write the content of the core pages and of \`${svc[0].slug}\` yourself, first — save`,
      `\`${o.work}/build/content/${svc[0].slug}.json\`, and once its SHAPE is final (field names and nesting your build script will`,
      `read — wording may still change), write the empty file \`${o.work}/build/content/${svc[0].slug}.final\`. The writers start`,
      `from that moment, copying the shape of ${svc[0].slug}.json and choosing from the photos your core pages and ${svc[0].slug} use.`,
      `The other service pages (${svc.slice(1).map((p) => "`" + p.slug + "`").join(", ")}) are written by parallel writers into`,
      `\`${o.work}/build/content/<slug>.json\` in exactly that shape while you write the build script — do not write them yourself.`,
      `Before your first full check, run \`"${o.node}" ${o.work}/wait-content.cjs\`: it waits until every page's content file exists.`,
      `If it reports pages still missing, write those yourself in the same shape.`].join("\n")
    : "Not in this run: write every page's content yourself.";
  const builtNow = new Set(o.pages.map((p) => p.slug));
  const allServices = (o.allServices && o.allServices.length ? o.allServices : svc.map((p) => ({ name: p.title, slug: p.slug })))
    .map((x) => "    - " + x.name + " → `/" + x.slug + "/`" + (builtNow.has(x.slug) ? " (built now)" : " (built later)")).join("\n");
  const v = { WORK: o.work, CLIENT_URL: o.clientUrl, REFERENCE_URL: o.referenceUrl || o.clientUrl, PAGES: table, NODE: o.node, PARALLEL: parallel, ALL_SERVICES: allServices };
  return Object.entries(v).reduce((s, [k, x]) => s.split(`{{${k}}}`).join(x), fs.readFileSync(path.join(__dirname, "PROMPT.md"), "utf8"));
}

/**
 * The agent's folder: rules, facts, the client's home page, the check and stamp tools, the prompt.
 * @param {object} o {work, clientUrl, referenceUrl, facts, services, node, modules}
 */
async function prepare(o) {
  fs.rmSync(o.work, { recursive: true, force: true });
  for (const d of ["out", "site", "build"]) fs.mkdirSync(path.join(o.work, d), { recursive: true });
  fs.copyFileSync(path.join(WBT, "lib/gitops/elementor-agent/RULES.md"), path.join(o.work, "RULES.md"));
  fs.writeFileSync(path.join(o.work, "client.json"), JSON.stringify(o.facts, null, 1));
  fs.writeFileSync(path.join(o.work, "check.cjs"), fs.readFileSync(path.join(__dirname, "check.cjs"), "utf8")
    .split("{{WBT}}").join(WBT).split("{{MODULES}}").join(o.modules.replace(/\\/g, "/")));
  fs.copyFileSync(path.join(__dirname, "stamp.cjs"), path.join(o.work, "stamp.cjs"));
  fs.writeFileSync(path.join(o.work, "package.json"), '{"type":"commonjs"}');
  // The client's home page, fetched once here so the agent reads a file instead of the network (it spent
  // 2–3.5 min of a 10-min run reading inputs, MilfordMD 2026-10-07).
  try {
    const r = await fetch(o.clientUrl, { headers: { "User-Agent": "Mozilla/5.0" }, redirect: "follow" });
    fs.writeFileSync(path.join(o.work, "site", "home.html"), await r.text());
  } catch (e) { fs.writeFileSync(path.join(o.work, "site", "home.html"), `<!-- could not fetch ${o.clientUrl}: ${e.message} -->`); }
  const pages = pageList(o.services);
  fs.mkdirSync(path.join(o.work, "build", "content"), { recursive: true });
  // wait-content.cjs: the agent's way to wait for the parallel writers (up to 8 min).
  fs.writeFileSync(path.join(o.work, "wait-content.cjs"), `const fs = require("fs"), path = require("path");
const want = ${JSON.stringify(pages.map((p) => p.slug))}.map((s) => path.join(__dirname, "build", "content", s + ".json"));
const t0 = Date.now();
(function poll() {
  const missing = want.filter((f) => { try { JSON.parse(fs.readFileSync(f, "utf8")); return false; } catch (e) { return true; } });
  if (!missing.length) return console.log("all content files present");
  if (Date.now() - t0 > 480000) { console.log("still missing after 8 min: " + missing.map((f) => path.basename(f)).join(", ")); process.exit(1); }
  setTimeout(poll, 3000);
})();
`);
  const text = prompt({ ...o, pages });
  fs.writeFileSync(path.join(o.work, "PROMPT.txt"), text);
  return { pages, prompt: text };
}

/** The agent's progress, read from its own stamps (timings.md). */
function stamps(work) {
  try {
    return fs.readFileSync(path.join(work, "timings.md"), "utf8").split("\n")
      .map((l) => l.match(/^\| (\S+Z) \| (.+) \|$/)).filter(Boolean).map((m) => ({ at: m[1], step: m[2] }));
  } catch (e) { return []; }
}

/** check.cjs output and whether every check passed. */
function check(o) {
  let out;
  try { out = execFileSync(o.node, [path.join(o.work, "check.cjs")], { encoding: "utf8", timeout: 600000 }); }
  catch (e) { out = String(e.stdout || "") + String(e.stderr || e.message); }
  return { out, pass: /all checks pass/.test(out) };
}


/** A JSON Schema with the exact shape of an example value — what each parallel writer must return. */
function schemaOf(x) {
  if (Array.isArray(x)) return { type: "array", items: x.length ? schemaOf(x[0]) : {}, minItems: Math.max(1, x.length - 1), maxItems: x.length + 2 };
  if (x && typeof x === "object") {
    const props = {}; for (const [k, v] of Object.entries(x)) props[k] = schemaOf(v);
    return { type: "object", properties: props, required: Object.keys(x), additionalProperties: false };
  }
  return { type: typeof x === "number" ? "number" : typeof x === "boolean" ? "boolean" : "string" };
}

/**
 * The other service pages' content, written in parallel while the agent builds: one JSON call per page,
 * in the exact shape of the agent's first service page (the service template). Waits for that file.
 * @param {object} o {work, pages, facts, callJSON(parts, schema), log, timeoutMs}
 * @returns {Promise<string[]>} slugs written
 */
async function writeServiceContent(o) {
  // o.example: a service page already on the site (a later services run) — its content is final, and every
  // page in o.targets is written in its shape. Otherwise: the first service page of this run, as it is written.
  const svc = o.example ? [o.example, ...o.targets] : servicePages(o.pages);
  if (svc.length < 2) return [];
  const dir = path.join(o.work, "build", "content");
  const firstFile = path.join(dir, svc[0].slug + ".json");
  const marker = path.join(dir, svc[0].slug + ".final");
  if (o.example && !fs.existsSync(marker)) fs.writeFileSync(marker, "");
  const t0 = Date.now(), limit = o.timeoutMs || 900000;
  // Start only when the agent marks the first service page's shape final: writers that started on a
  // draft wrote an older shape, and the agent had to adapt its build script and rewrite three of them
  // (MilfordMD, 2026-10-07). Without a marker after 6 min, a file that stopped changing is used.
  let example = null, lastSize = -1;
  while (!example) {
    if (Date.now() - t0 > limit) throw new Error(`the agent never wrote ${svc[0].slug}.json`);
    try {
      const size = fs.statSync(firstFile).size;
      const marked = fs.existsSync(marker);
      if (marked || (Date.now() - t0 > 360000 && size === lastSize)) example = JSON.parse(fs.readFileSync(firstFile, "utf8"));
      lastSize = size;
    } catch (e) { /* not there yet, or still being written */ }
    if (!example) await new Promise((r) => setTimeout(r, 3000));
  }
  // Photos: first the ones the agent already chose for its pages (it has judged them — no banners, no
  // tiny thumbnails), then the rest of the client's home page. Writers picking from the raw site list
  // used a doctor-name banner and 400px menu thumbnails as heroes (MilfordMD, 2026-10-07).
  const urlsIn = (s) => [...String(s).matchAll(/https?:\/\/[^"'\s)]+\.(?:jpe?g|png|webp)/gi)].map((m) => m[0]);
  const chosen = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
    try { chosen.push(...urlsIn(fs.readFileSync(path.join(dir, f), "utf8"))); } catch (e) { /* skip */ }
  }
  const html = fs.readFileSync(path.join(o.work, "site", "home.html"), "utf8");
  const bad = /logo|icon|badge|banner|sprite|category-menu|-menu\.|thumb|150x150|300x300/i;
  const fromSite = [...new Set([...html.matchAll(/\b(?:src|data-src|srcset)=["']([^"' ]+\.(?:jpe?g|png|webp))/gi)].map((m) => m[1]))]
    .filter((u) => /^https?:/.test(u) && !bad.test(u));
  const vetted = [...new Set(chosen)].filter((u) => !/logo/i.test(u));
  const photos = [...vetted, ...fromSite.filter((u) => !vetted.includes(u))].slice(0, 60);
  const text = html.replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 15000);
  const schema = schemaOf(example);
  o.log && o.log(`parallel writers: ${svc.length - 1} service page(s) from ${svc[0].slug}'s shape`);
  const done = [];
  await Promise.all(svc.slice(1).map(async (p) => {
    const ask = [
      `Write the content for the service page "${p.title}" (slug ${p.slug}) of this client's website, as JSON with`,
      `exactly the same shape as the example (the content of another service page of the same site, "${svc[0].title}").`,
      "Match the example's length per field, tone and HTML tags; never copy its facts. Every fact from the client facts",
      "or the client's site text below; no number (years, counts, prices, percentages) that is not there; phone number at",
      "most once; cautious medical wording (may, can, results vary). Images: absolute URLs from the photo list below —",
      `prefer the first ${vetted.length} (already chosen for this site's pages), pick the ones whose file names fit this treatment,`,
      "and never a logo, banner, graphic or small thumbnail. Links in the same form as the example.",
      "", "CLIENT FACTS:", JSON.stringify(o.facts, null, 1),
      "", "EXAMPLE (another service page):", JSON.stringify(example, null, 1),
      "", "PHOTOS (the first ones are already used on this site's pages):", photos.join("\n") || "(none found — reuse the example's photos)",
      "", "CLIENT'S SITE TEXT:", text,
    ].join("\n");
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const out = await o.callJSON([{ text: ask }], schema);
        fs.writeFileSync(path.join(dir, p.slug + ".json"), JSON.stringify(out, null, 1));
        done.push(p.slug);
        o.log && o.log(`parallel writers: ${p.slug} written (${done.length}/${svc.length - 1})`);
        return;
      } catch (e) { if (attempt === 2) o.log && o.log(`parallel writers: ${p.slug} failed — ${e.message}`); }
    }
  }));
  return done;
}

/**
 * The build job's page step, one-shot: called by sitegen/agent.js generateAgentSite in place of
 * buildSiteAgent, after its scrape, brand and live-site fallback. Writes every page (core + service) to
 * ctx.siteDir with the core file names the rest of the build expects (index.html …) and returns each
 * page's native Elementor document — the build ships those instead of converting page by page.
 * @param {object} ctx  buildSiteAgent's ctx plus ctx.oneshot = {work, clientUrl, referenceUrl, facts, node,
 *                      modules, call(parts, opts), callJSON(parts, schema)}
 * @returns buildSiteAgent's result shape plus docs {slug: elementorDoc}, pushPages [{file, slug, title}], timings
 */
async function buildOneshotSite(ctx) {
  const { lintDoc } = require("../gitops/elementor-agent/lint");
  const O = ctx.oneshot, log = ctx.log || (() => {});
  const t0 = Date.now();
  const services = (ctx.services || []).map((s) => ({ name: s.name, slug: s.slug }));
  const { pages, prompt: text } = await prepare({ work: O.work, clientUrl: O.clientUrl, referenceUrl: O.referenceUrl,
    facts: O.facts || {}, services, allServices: O.allServices, node: O.node, modules: O.modules, parallel: true });
  log(`one-shot: one agent building ${pages.length} page(s) — content, design, HTML + Elementor, self-check…`);
  const tick = setInterval(() => { const s = stamps(O.work).pop(); if (s) log(`one-shot agent: ${s.step} · ${((Date.now() - t0) / 60000).toFixed(1)} min`); }, 15000);
  if (tick.unref) tick.unref();
  const writers = writeServiceContent({ work: O.work, pages, facts: O.facts || {}, callJSON: O.callJSON, log })
    .catch((e) => { log(`one-shot writers: ${e.message}`); return []; });
  let reply = "";
  try {
    reply = String(await O.call([{ text }], {
      tools: "Read,Write,Edit,Glob,Grep,Bash",
      allowedTools: `Bash(${O.node}:*) Bash("${O.node}":*) Bash(node:*) Bash(curl:*)`,
      permissionMode: "acceptEdits", addDir: O.work, timeoutMs: 3600000,
    }));
  } finally { clearInterval(tick); }
  await writers;
  const c = check({ node: O.node, work: O.work });
  // Pages under the names the build uses: home → index.html, the rest by slug.
  const fileOf = (slug) => (slug === "home" ? "index" : slug);
  // The build removes its folder before the page step ("never mix a prior engine's pages"); like
  // buildSiteAgent, this step creates it.
  fs.mkdirSync(ctx.siteDir, { recursive: true });
  const faults = {}, docs = {}, docReport = {};
  for (const p of pages) {
    const src = path.join(O.work, "out", "html", p.file + ".html");
    if (!fs.existsSync(src)) { faults[fileOf(p.slug) + ".html"] = ["one-shot: page not written"]; continue; }
    fs.copyFileSync(src, path.join(ctx.siteDir, fileOf(p.slug) + ".html"));
    try {
      const doc = JSON.parse(fs.readFileSync(path.join(O.work, "out", "pages", p.slug, "elementor.json"), "utf8"));
      const r = lintDoc(doc);
      // A document that fails the rules is left out: that page is converted the old way instead.
      if (!r.problems.length && r.nativeShare >= 0.85) { docs[p.slug] = doc; docReport[p.slug] = { widgets: r.total, native: Math.round(r.nativeShare * 100), oneshot: true }; }
      else docReport[p.slug] = { fallback: r.problems.slice(0, 2).join("; ") || `${Math.round(r.nativeShare * 100)}% native` };
    } catch (e) { docReport[p.slug] = { fallback: "no valid elementor.json" }; }
  }
  for (const l of c.out.split("\n").filter((x) => /^(elementor|html) /.test(x) && !/· ok/.test(x))) {
    const m = l.match(/^(?:elementor|html) (\S+)/); const k = m ? m[1].replace(/\.html$/, "") : "site";
    (faults[fileOf(k) + ".html"] ||= []).push(l.replace(/\s+/g, " ").slice(0, 200));
  }
  // The push writes each page's resource.json from this title: use the agent's SEO title ("NUVO | Morpheus8
  // in Lehi, UT"), not the bare page name, which went live as "About – tedtest.gogroth.com" (2026-10-08).
  const seoTitle = (slug, fallback) => {
    try { return JSON.parse(fs.readFileSync(path.join(O.work, "out", "pages", slug, "resource.json"), "utf8")).title || fallback; }
    catch (e) { return fallback; }
  };
  const pushPages = pages.map((p) => ({ file: fileOf(p.slug) + ".html", slug: p.slug, title: seoTitle(p.slug, p.title) }));
  const total = Object.values(faults).reduce((n, l) => n + l.length, 0);
  const minutes = (Date.now() - t0) / 60000;
  log(`one-shot: ${pages.length} page(s) in ${minutes.toFixed(1)} min · ${Object.keys(docs).length} Elementor document(s) pass · ${c.pass ? "all checks pass" : total + " check(s) failing"}`);
  // Photos into the client's Media Library instead of hotlinked from the live site.
  const F = O.facts || {};
  const media = await require("./media").localiseDocs(ctx.siteDir, docs, { businessName: F.businessName || F.business_name || "", location: F.location || F.city || "", log });
  let menu = null;
  try { menu = JSON.parse(fs.readFileSync(path.join(O.work, "build", "menu.json"), "utf8")); } catch (e) { log("one-shot: no build/menu.json written"); }
  // Header + footer for the Theme Builder templates, after the media pass so the logo is local too.
  const chrome = require("./chrome").saveChrome(ctx.siteDir, docs.home, menu);
  log(chrome ? `one-shot: site header/footer + menu saved for the Theme Builder templates` : "one-shot: home page has no marked header/footer — pages keep their own");
  return { menu, pages: pages.map((p) => fileOf(p.slug)), per: {}, chromeOk: true, faults, rounds: 1, clean: c.pass, work: O.work,
    reply: reply.slice(0, 2000), selfAudit: true, docs, docReport, pushPages, timings: stamps(O.work), minutes, check: c.out.slice(-4000), media };
}

/**
 * A later services run, one-shot: the build's own folder (its build script and content) adds the new service
 * pages — parallel writers write their content in the shape of a service page already on the site, then one
 * short agent turn adds them to the menu and the services landing page, rebuilds and checks. Every page is
 * rebuilt (the menu changed on all of them), so every page's document comes back.
 * @param {object} o {work, siteDir, services [{name, slug}] to add, existing [{file, slug, title}] (the build's
 *                    pages), facts, node, call, callJSON, log}
 * @returns {{pushPages, docs, docReport, faults, pass, check, minutes}}
 */
async function addServicePages(o) {
  const { lintDoc } = require("../gitops/elementor-agent/lint");
  const log = o.log || (() => {});
  const t0 = Date.now();
  const core = new Set(CORE.map((c) => c.slug));
  const example = o.existing.find((p) => !core.has(p.slug) && fs.existsSync(path.join(o.work, "build", "content", p.slug + ".json")));
  if (!example) throw new Error("no service page of the build to copy the shape from");
  const targets = o.services.map((s) => ({ slug: s.slug, file: s.slug, title: s.name, page: `Service page: ${s.name}` }));
  log(`one-shot: writing ${targets.length} service page(s) in the shape of ${example.slug}…`);
  await writeServiceContent({ work: o.work, example: { slug: example.slug, title: example.title }, targets, facts: o.facts || {}, callJSON: o.callJSON, log });
  const missing = targets.filter((t) => !fs.existsSync(path.join(o.work, "build", "content", t.slug + ".json")));
  // The build made the menu complete (build/menu.json): when it already links every new page, nothing but the
  // new pages changes — no other page is rebuilt or pushed. A service the menu does not know is added to it.
  let menuHrefs = [];
  try {
    const flat = (items) => (items || []).flatMap((i) => [i.href, ...flat(i.children)]);
    menuHrefs = flat(JSON.parse(fs.readFileSync(path.join(o.work, "build", "menu.json"), "utf8"))).filter(Boolean);
  } catch (e) { /* no menu.json: the menu gets the new pages added */ }
  const menuComplete = targets.every((t) => menuHrefs.includes("/" + t.slug + "/"));
  const menuRule = menuComplete
    ? "The menu, the footer and the services landing page already link these pages (build/menu.json) — do NOT change them or any other page's content. Only make sure build.cjs builds the new pages."
    : "Read build/build.cjs to see how it lists pages, the header menu, the services landing page and the footer. Add the new pages so the menu's treatments dropdown, the footer's treatment list and the services landing page link every service, old and new.";
  const text = fs.readFileSync(path.join(__dirname, "ADD-PAGES.md"), "utf8")
    .split("{{WORK}}").join(o.work).split("{{NODE}}").join(o.node).split("{{EXAMPLE}}").join(example.slug)
    .split("{{MENU_RULE}}").join(menuRule).split("{{NEW_PAGES}}").join(targets.map((t) => `- \`${t.slug}\` — ${t.title}${missing.includes(t) ? " (content NOT written yet — write it yourself in the same shape)" : ""}`).join("\n"));
  log(`one-shot: agent adding ${targets.length} page(s) to the menu and the services page…`);
  await o.call([{ text }], {
    tools: "Read,Write,Edit,Glob,Grep,Bash",
    allowedTools: `Bash(${o.node}:*) Bash("${o.node}":*) Bash(node:*)`,
    permissionMode: "acceptEdits", addDir: o.work, timeoutMs: 2400000,
  });
  const c = check({ node: o.node, work: o.work });
  const fileOf = (slug) => (slug === "home" ? "index" : slug);
  // Menu already complete: only the new pages go out. Otherwise every page changed (its menu) and all go out.
  const all = [...(menuComplete ? [] : o.existing.map((p) => ({ slug: p.slug, title: p.title }))), ...targets.map((t) => ({ slug: t.slug, title: t.title }))];
  fs.mkdirSync(o.siteDir, { recursive: true });
  const docs = {}, docReport = {}, faults = {};
  for (const p of all) {
    const src = path.join(o.work, "out", "html", p.slug + ".html");
    if (!fs.existsSync(src)) { faults[fileOf(p.slug) + ".html"] = ["one-shot: page not written"]; continue; }
    fs.copyFileSync(src, path.join(o.siteDir, fileOf(p.slug) + ".html"));
    try {
      const doc = JSON.parse(fs.readFileSync(path.join(o.work, "out", "pages", p.slug, "elementor.json"), "utf8"));
      const r = lintDoc(doc);
      if (!r.problems.length && r.nativeShare >= 0.85) { docs[p.slug] = doc; docReport[p.slug] = { widgets: r.total, native: Math.round(r.nativeShare * 100), oneshot: true }; }
      else docReport[p.slug] = { fallback: r.problems.slice(0, 2).join("; ") || `${Math.round(r.nativeShare * 100)}% native` };
    } catch (e) { docReport[p.slug] = { fallback: "no valid elementor.json" }; }
  }
  const seoTitle = (slug, fallback) => {
    try { return JSON.parse(fs.readFileSync(path.join(o.work, "out", "pages", slug, "resource.json"), "utf8")).title || fallback; }
    catch (e) { return fallback; }
  };
  const pushPages = all.map((p) => ({ file: fileOf(p.slug) + ".html", slug: p.slug, title: seoTitle(p.slug, p.title) }));
  const minutes = (Date.now() - t0) / 60000;
  log(`one-shot: ${targets.length} page(s) added in ${minutes.toFixed(1)} min · ${Object.keys(docs).length}/${all.length} documents pass · ${c.pass ? "all checks pass" : "checks failing"}`);
  const F = o.facts || {};
  const media = await require("./media").localiseDocs(o.siteDir, docs, { businessName: F.businessName || F.business_name || "", location: F.location || F.city || "", log });
  return { pushPages, docs, docReport, faults, pass: c.pass, check: c.out.slice(-4000), minutes, menuComplete, media };
}

module.exports = { pageList, prompt, prepare, stamps, check, writeServiceContent, schemaOf, buildOneshotSite, addServicePages, CORE };
