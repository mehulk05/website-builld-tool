"use strict";
/**
 * The "batch-pages" job: N service pages in one run, shipped as one PR.
 *
 *   1 Read the site repo (deploy branch)        4 Write pages, menu, links (one page per treatment)
 *   2 Plan: replace same-treatment pages        5 Ship: commit, PR, merge, wait for the deploy
 *   3 Write the pages (parallel JSON calls)     6 Check the live site (each page 200, drafts gone, menu once)
 *
 * Server helpers come in `d` (git, GitHub, Claude, fetch, step logging) so this file runs in tests without the server.
 */
const fs = require("fs");
const path = require("path");
const B = require("./index");
const D = require("./dedupe");
const L = require("./listing");

const CORE = ["home", "services", "about", "contact", "pricing", "specials", "concerns", "blog", "treatments", "gallery", "reviews", "faq"];

const readJson = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return dflt; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 4) + "\n"); };

/** The service page every batch page copies: the one asked for, else the newest TED-built service page. */
function pickTemplate(repo, pages, want) {
  const ok = (p) => p && p.status !== "draft" && fs.existsSync(path.join(repo, "resources", p.kind || "pages", p.dir, "elementor.json"));
  // want: a slug ("botox-dysport") or a path ("/portfolio/botox-dysport/"). A portfolio item can be the design
  // (aiviaesthetics, 2026-12-01: the service design is /portfolio/botox-dysport/, not a TED page).
  if (want) {
    const w = String(want).replace(/^\/+|\/+$/g, "");
    const p = pages.find((x) => x.url === `/${w}/`) || pages.find((x) => x.slug === w.split("/").pop());
    if (!ok(p)) throw new Error(`template page /${w}/ is not in the site repo`);
    return p;
  }
  // TED "Build a page" service pages carry the city in their slug (hydrafacial-in-agoura-hills-ca); every
  // generated resource has a "…-g99gen" git_id, so that is no signal.
  const ted = pages.filter((p) => p.kind === "pages" && /-in-[a-z0-9-]+$/.test(p.slug) && !CORE.includes(p.slug) && ok(p));
  if (!ted.length) throw new Error("no service page built by TED on this site to copy the layout from — build one page first, or pick a template");
  // Newest: the git log of each folder is not in a shallow clone, so the folder written last on disk is not a
  // signal either; the highest-numbered "…-g99gen" is not ordered. Prefer the one the caller's history names, else the first.
  return ted.sort((a, b) => a.slug.localeCompare(b.slug))[0];
}

/**
 * @param {object} job  {payload: {pages:[{slug,title,doc?,notes?}], template?, location, facts, cleanup?}, repo, liveUrl}
 * @param {object} d    {cloneRepo(dir) → {branch}, callJSON, askJson, commitAndShip({dir, branch, message, title, body}) → {prUrl, sha},
 *                       waitDeploy(sha) → {conclusion}, fetchText(url) → {status, text}, step(i, status, msg), log, tmp}
 */
async function runBatch(job, d) {
  const P = job.payload || {};
  const log = d.log || (() => {});
  const out = { pages: [], notes: [], duplicates: [], live: [], prUrl: null };
  job.batch = out;
  const repo = path.join(d.tmp, "repo");

  d.step(0, "running", "Reading the site");
  const { branch } = await d.cloneRepo(repo);
  const pages = D.readPages(repo);
  d.step(0, "done", `${pages.length} pages on ${branch}`);

  d.step(1, "running", "Planning: one page per treatment");
  const tpl = pickTemplate(repo, pages, P.template);
  const liveBase = String(job.liveUrl || P.client || "").replace(/\/+$/, "");
  const tplUrl = tpl.kind === "astra-portfolios" ? `/portfolio/${tpl.slug}/` : `/${tpl.slug}/`;
  const verdict = await designOnLive(d, liveBase, tplUrl);
  if (verdict && verdict.design !== "new") {
    // Copying a page that draws its own header copies that header too (tedtest /lip-filler-in-agoura-hills-ca/ put
    // another brand's "Contour" header on NUVO's Sculptra page, 2026-12-01). Stop before anything is written.
    throw new Error(`The design ${tplUrl} is not in the new design on the live site (${verdict.why}). Choose a page that uses the site's shared header and footer.`);
  }
  // The template is never drafted: when a batch page is its treatment, the template is the page replaced in place
  // (its document was read above, before anything is written).
  const protect = [...CORE];
  const { plan, notes } = D.planTargets(pages, P.pages || [], P.location || "", protect, [tpl.slug]);
  out.notes.push(...notes);
  // A page that is on the site but not in Git (made in wp-admin) is written to a new folder at its OWN slug, type
  // and address, with its live text and its post id: the site plugin then claims that post by slug (or by
  // wp_post_id) and updates it in place. A new slug would make WordPress add a second "-2" page beside it
  // (tedtest /training-foundation/ post 735 was claimed this way, 2026-12-01).
  // Cleanup off: no page outside the batch goes to draft.
  if (!P.cleanup) for (const p of plan) { if ((p.drafts || []).length) out.notes.push(`${p.url}: duplicate(s) left as they are (cleanup off): ${p.drafts.map((s) => "/" + s + "/").join(", ")}`); p.drafts = []; p.draftItems = []; }
  // A repo page the site redirects (aivi /hydrafacial/ → /portfolio/hydrafacial/, a WordPress-only portfolio item) is
  // not what visitors see: rewriting it changes nothing. The page it redirects to is the one to update.
  for (const p of plan) {
    if (!p.replaces) continue;
    const to = await redirectOf(d, liveBase, p.url);
    const m = to && to.match(/^\/(?:portfolio\/)?([a-z0-9][a-z0-9-]*)\/$/);
    if (!m) continue;
    const wp = await wordpressOnly(d, liveBase, m[1], to.startsWith("/portfolio/") ? "astra-portfolios" : "pages");
    if (!wp || wp.url !== to) { out.notes.push(`${p.url} redirects to ${to}, which is not a page the batch can write: left as planned`); continue; }
    // The post at `to` was this repo page once and was switched to a portfolio item in wp-admin: it still holds the
    // page folder's git_id, so the plugin finds it by that id only (aivi post 121 = pages/hydrafacial, 2026-12-02).
    // A new folder with a new id made WordPress add "-2" copies (aivi PR #25). So the folder MOVES to the address
    // visitors see, keeping its git_id, and the post is updated in place.
    if (pages.some((x) => x.kind === wp.kind && x.slug === wp.slug)) throw new Error(`${p.url} redirects to ${to}, but ${wp.kind}/${wp.slug} is already in the repo: move or rename that folder first`);
    out.notes.push(`${p.url} redirects to ${to} (post ${wp.id}): repo folder pages/${p.replaces} moved to ${wp.kind}/${wp.slug}, same git_id, so that post is updated`);
    wp.hadTwo = !!(await wordpressOnly(d, liveBase, `${wp.slug}-2`, wp.kind));
    const move = { dir: p.replaces, kind: p.kind || "pages" };
    Object.assign(p, { replaces: null, move, wp, slug: wp.slug, kind: wp.kind, url: wp.url, drafts: [], draftItems: [],
      target: { ...p.target, slug: wp.slug, ...(!p.target.doc && wp.text ? { doc: wp.text.slice(0, 20000) } : {}) } });
  }
  for (const p of plan) {
    if (p.replaces || p.move) continue;
    const wp = await wordpressOnly(d, liveBase, p.target.slug);
    if (!wp) continue;
    if (pages.some((x) => x.kind === wp.kind && x.slug === wp.slug)) throw new Error(`${wp.url} is already in the repo`);
    wp.hadTwo = !!(await wordpressOnly(d, liveBase, `${wp.slug}-2`));
    Object.assign(p, { slug: wp.slug, kind: wp.kind, url: wp.url, wp });
    if (!p.target.doc && wp.text) p.target = { ...p.target, doc: wp.text.slice(0, 20000) };
    out.notes.push(`${wp.url} is only in WordPress (post ${wp.id}): written to Git at the same address, so the site updates that post`);
  }
  if (tpl.kind === "astra-portfolios") {
    const place = D.placeWords(P.location || "");
    for (const p of plan) {
      if (p.replaces || p.wp) continue;
      const words = p.slug.split("-"); let end = words.length;
      while (end > 1 && place.has(words[end - 1])) end--;
      p.slug = words.slice(0, end).join("-"); p.kind = "astra-portfolios"; p.url = `/portfolio/${p.slug}/`;
      if (pages.some((x) => x.kind === "astra-portfolios" && x.slug === p.slug)) throw new Error(`/portfolio/${p.slug}/ is already in the repo`);
    }
  }
  // Older duplicates on the site (outside this batch), when asked: one page per treatment everywhere.
  const cleanup = P.cleanup ? D.siteDuplicates(pages, P.location || "", [...protect, tpl.slug]).filter((g) => !plan.some((p) => p.slug === g.slug)) : [];
  for (const g of cleanup) out.notes.push(`site duplicate: /${g.slug}/ kept${g.from ? ` with the content of /${g.from.slug}/` : ""}; draft: ${g.drafts.map((s) => "/" + s + "/").join(", ")}`);
  d.step(1, "done", `${plan.filter((p) => p.replaces).length} replace an existing page, ${plan.filter((p) => !p.replaces).length} new${cleanup.length ? `, ${cleanup.length} older duplicate(s) cleaned` : ""}`);

  d.step(2, "running", `Writing ${plan.length} page(s) in the layout of /${tpl.slug}/`);
  const pdir = (dir, kind = "pages") => path.join(repo, "resources", kind, dir);
  const template = { slug: tpl.slug, title: tpl.title, doc: readJson(path.join(pdir(tpl.dir, tpl.kind), "elementor.json")),
    resource: readJson(path.join(pdir(tpl.dir, tpl.kind), "resource.json"), {}), seo: readJson(path.join(pdir(tpl.dir, tpl.kind), "seo.json"), null) };
  const photos = B.sitePhotos(pages.map((p) => readJson(path.join(pdir(p.dir, p.kind), "elementor.json"), {})));
  // A page being replaced keeps its own facts: with no content doc given, its current text is the doc (how the AIVI
  // rebuild in the /portfolio/botox-dysport/ design was run by hand, 2026-12-01).
  const { textOf } = require("./designs");
  for (const p of plan) {
    if (!p.replaces || p.target.doc) continue;
    const cur = readJson(path.join(pdir(p.replaces, p.kind || "pages"), "elementor.json"), null);
    const text = cur ? textOf(cur) : "";
    if (text) p.target = { ...p.target, doc: text.slice(0, 20000) };
  }
  const res = await B.buildBatch({ template, targets: plan.map((p) => ({ ...p.target, slug: p.slug })), photos, facts: P.facts || {},
    callJSON: d.callJSON, concurrency: P.concurrency || 7, rules: P.rules || "", keepPhotos: !!P.keepPhotos, log });
  const bySlug = Object.fromEntries(res.pages.map((r) => [r.slug, r]));
  // Checked against the design it copies; a page that misses sections or leaves text empty is written once more.
  const { refCheck } = require("./refcheck");
  const refProblems = (r) => { try { return refCheck(template.doc, JSON.parse(r.files[`resources/pages/${r.slug}/elementor.json`])); } catch (e) { return ["unreadable page"]; } };
  const again = plan.filter((p) => bySlug[p.slug] && bySlug[p.slug].ok && refProblems(bySlug[p.slug]).length);
  if (again.length) {
    out.notes.push(`written again (did not match the design): ${again.map((p) => "/" + p.slug + "/").join(", ")}`);
    const res2 = await B.buildBatch({ template, targets: again.map((p) => ({ ...p.target, slug: p.slug })), photos, facts: P.facts || {},
      callJSON: d.callJSON, concurrency: P.concurrency || 7, rules: P.rules || "", keepPhotos: !!P.keepPhotos, log });
    for (const r of res2.pages) if (r.ok) bySlug[r.slug] = r;
  }
  for (const p of plan) {
    const r = bySlug[p.slug];
    if (!r || !r.ok) continue;
    const prob = refProblems(r);
    if (prob.length) bySlug[p.slug] = { ...r, ok: false, error: "Does not match the design: " + prob.join("; ") };
  }
  d.step(2, "done", `${plan.filter((p) => (bySlug[p.slug] || {}).ok).length}/${plan.length} written in ${res.minutes.toFixed(1)} min`);

  d.step(3, "running", "Saving pages, menu and links");
  const { lintDoc } = require("../gitops/elementor-agent/lint");
  // A page fails only on problems its template does not have: the template is already live, and its own warnings
  // (aivi /portfolio/botox-dysport/: "child of a row container without width", renders fine) came with every copy.
  // Element ids are kept, so an inherited problem reads the same on the copy.
  const inherited = new Set(lintDoc(template.doc).problems);
  const drafts = [];
  const moves = [];
  for (const p of plan) {
    const r = bySlug[p.slug];
    if (!r || !r.ok) { out.pages.push({ slug: p.slug, title: p.target.title, ok: false, error: (r && r.error) || "not written" }); continue; }
    const doc = JSON.parse(r.files[`resources/pages/${p.slug}/elementor.json`]);
    const lint = lintDoc(doc);
    lint.problems = lint.problems.filter((x) => !inherited.has(x));
    if (lint.problems.length) { out.pages.push({ slug: p.slug, title: p.target.title, ok: false, error: "Elementor check: " + lint.problems.slice(0, 2).join("; ") }); continue; }
    const dir = p.replaces || p.slug, kind = p.kind || "pages";
    // Replacing: the existing post keeps its git_id (WordPress updates the same post, same URL), published.
    const resource = p.replaces
      ? { ...readJson(path.join(pdir(dir, kind), "resource.json"), {}), title: p.target.title, excerpt: p.target.title, status: "publish", publication_approved: true }
      : JSON.parse(r.files[`resources/pages/${p.slug}/resource.json`]);
    // Always written, never left out: a resource without page_template keeps the post's OLD value on deploy (aivi,
    // 2026-12-01: three replaced portfolio items stayed on Elementor Canvas with no site header). The template's
    // own value, or "default" (theme header and footer), like /portfolio/botox-dysport/.
    resource.page_template = template.resource.page_template || "default";
    if (p.move) {
      const old = readJson(path.join(pdir(p.move.dir, p.move.kind), "resource.json"), {});
      if (!old.git_id) throw new Error(`pages/${p.move.dir} has no git_id: cannot move it`);
      Object.assign(resource, { git_id: old.git_id, wp_post_id: p.wp.id, type: p.wp.type, slug: p.wp.slug, public_url: `{{SITE_URL}}${p.wp.url}` });
      fs.rmSync(pdir(p.move.dir, p.move.kind), { recursive: true, force: true });
    } else if (p.wp) { resource.wp_post_id = p.wp.id; resource.type = p.wp.type; resource.slug = p.wp.slug;
      resource.git_id = `${p.wp.type === "page" ? "page" : p.wp.type}-${p.wp.slug}-g99gen`;
      if (p.wp.kind === "astra-portfolios") resource.public_url = `{{SITE_URL}}${p.wp.url}`; }
    else if (kind === "astra-portfolios" && !p.replaces) { resource.public_url = `{{SITE_URL}}/portfolio/${p.slug}/`; resource.type = template.resource.type || "astra-portfolio"; }
    writeJson(path.join(pdir(dir, kind), "elementor.json"), doc);
    writeJson(path.join(pdir(dir, kind), "resource.json"), resource);
    writeJson(path.join(pdir(dir, kind), "seo.json"), JSON.parse(r.files[`resources/pages/${p.slug}/seo.json`]));
    out.pages.push({ slug: p.slug, url: p.url, kind, title: p.target.title, ok: true, secs: r.secs, replaced: !!p.replaces, native: Math.round(lint.nativeShare * 100) });
    for (const it of p.draftItems || []) { drafts.push(it); moves.push({ from: it.slug, to: p.slug, toUrl: p.url }); }
  }
  for (const g of cleanup) {
    if (g.from) for (const f of ["elementor.json", "seo.json"]) fs.copyFileSync(path.join(pdir(g.from.dir, g.from.kind), f), path.join(pdir(g.dir, g.kind), f));
    if (g.from) { const f = path.join(pdir(g.dir, g.kind), "resource.json"); writeJson(f, { ...readJson(f, {}), title: g.title, status: "publish", publication_approved: true }); }
    for (const it of g.draftItems) { drafts.push(it); moves.push({ from: it.slug, to: g.slug, toUrl: g.url }); }
  }
  // Duplicates to draft (the plugin never deletes from Git; draft takes the page off the site, restorable).
  for (const it of drafts) {
    const f = path.join(pdir(it.dir, it.kind), "resource.json");
    writeJson(f, { ...readJson(f, {}), status: "draft" });
    const m = moves.find((x) => x.from === it.slug);
    out.duplicates.push({ slug: it.slug, url: it.url, keptAs: m.toUrl });
  }
  // Cleanup off: only the chosen pages change — no menu, no links or cards on other pages (aivi, 2026-12-01: a run
  // for 9 pages would also have drafted 8 pages and re-pointed 15 menu items).
  const menusFile = path.join(repo, "resources", "menus.json");
  // addToMenu (TED New service pages): cleanup stays off (no other page changes), but the new pages join the menu.
  if ((P.cleanup || P.addToMenu) && fs.existsSync(menusFile)) {
    const shipped = plan.filter((p) => (bySlug[p.slug] || {}).ok);
    const all = [...shipped, ...cleanup.map((g) => ({ target: { slug: g.slug, title: g.title }, slug: g.slug, url: g.url, drafts: g.drafts }))];
    const m = D.fixMenu(readJson(menusFile), all, P.location || "");
    writeJson(menusFile, m.doc);
    out.notes.push(...m.notes);
  }
  // Links and cards on every page: nothing links to a draft, no grid shows a treatment twice.
  const known = pages.map((p) => p.slug).filter((s) => !CORE.includes(s));
  // The slugs this batch kept/wrote: shown once per section on any listing (one card each).
  const once = [...out.pages.filter((p) => p.ok).map((p) => p.slug), ...cleanup.map((g) => g.slug)];
  for (const p of P.cleanup ? D.readPages(repo) : []) {
    if (!moves.length && !once.length) break;
    const f = path.join(pdir(p.dir, p.kind), "elementor.json");
    const doc = readJson(f, null);
    if (!doc) continue;
    const r = L.fixLinks(doc, moves, known, once);
    if (r.removed.length || r.repointed.length) {
      writeJson(f, r.doc);
      out.notes.push(`${p.url}: ${r.removed.length ? `removed ${r.removed.length} duplicate card(s)` : ""}${r.removed.length && r.repointed.length ? ", " : ""}${r.repointed.length ? `re-pointed links from ${r.repointed.map((s) => "/" + s + "/").join(", ")}` : ""}`);
    }
  }
  // Every batch page is on /services/ once: a card is added for any page the listing does not link yet (a new page,
  // or a replaced one the listing never had — tedtest, 2026-12-01: Botox and Microneedling had none). Pages it
  // already links are left alone (addListingCards checks), so a re-run adds nothing twice.
  const fresh = out.pages.filter((p) => p.ok);
  if (P.cleanup && fresh.length && d.askJson) {
    try {
      const r = await require("../gitops/page-links").addListingCards(path.join(repo, "resources"), fresh.map((p) => ({ slug: p.slug, title: p.title })), d.askJson);
      out.notes.push(...r.notes);
    } catch (e) { out.notes.push(`NOT listed on /services/: ${e.message}`); }
  }
  d.step(3, "done", `${out.pages.filter((p) => p.ok).length} page(s) saved, ${out.duplicates.length} duplicate(s) to draft`);

  if (!out.pages.some((p) => p.ok)) throw new Error("no page passed: nothing to ship");
  if (P.dryRun) { d.step(4, "skipped", "dry run: not shipped"); d.step(5, "skipped", "dry run"); return out; }

  d.step(4, "running", "Shipping: one PR for the whole batch");
  const ok = out.pages.filter((p) => p.ok);
  const ship = await d.commitAndShip({ dir: repo, branch,
    message: `GitOps: ${P.business || "site"} batch service pages (${ok.map((p) => p.slug).join(", ")})`,
    title: `Batch service pages: ${ok.length} page(s)${out.duplicates.length ? `, ${out.duplicates.length} duplicate(s) to draft` : ""}`,
    body: ["Built by TED's batch page builder.", "", ...ok.map((p) => `- ${p.url} ${p.replaced ? "(replaces the existing page)" : "(new)"}`), "", ...out.notes.map((n) => `- ${n}`)].join("\n") });
  out.prUrl = ship.prUrl;
  const dep = await d.waitDeploy(ship.sha);
  if (dep.conclusion !== "success") throw new Error(`the site deploy ended "${dep.conclusion}" (${ship.prUrl})`);
  d.step(4, "done", `merged ${ship.prUrl}, deployed`);

  d.step(5, "running", "Checking the live site");
  const base = String(job.liveUrl || P.client || "").replace(/\/+$/, "");
  for (const p of ok) {
    const r = await d.fetchText(`${base}${p.url}?v=${Date.now()}`);
    const h1 = ((r.text || "").match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || "";
    out.live.push({ slug: p.slug, url: p.url, code: r.status, h1: h1.replace(/<[^>]+>/g, "").trim() });
  }
  for (const x of out.duplicates) {
    const r = await d.fetchText(`${base}${x.url}?v=${Date.now()}`);
    out.live.push({ slug: x.slug, url: x.url, code: r.status, draft: true });
  }
  const home = await d.fetchText(`${base}/?v=${Date.now()}`);
  const navLinks = (home.text || "").match(/href=["'][^"']+["']/g) || [];
  out.menuCheck = ok.map((p) => ({ url: p.url, inHeader: navLinks.filter((h) => h.includes(p.url)).length }));
  // Each written page, read from the live site: in the new design (shared header and footer), or not. A page
  // whose address shows another post (tedtest /sculptra-and-radiesse-test/ was a WordPress-only copy; the repo
  // page went to /sculptra-and-radiesse-test-2/, 2026-12-01) is not: the run fails instead of reporting "done".
  out.designs = {};
  const liveDesign = require("../theme-migration/liveDesign");
  const ref = liveDesign.refOf(home.text);
  const moved = [], notNew = [];
  for (const p of ok) {
    const r = out.live.find((x) => x.slug === p.slug && !x.draft);
    if (!r || r.code !== 200 || !ref) continue;
    const page = await d.fetchText(`${base}${p.url}?v=${Date.now()}`);
    const v = liveDesign.classify(page.text, ref, page.status);
    out.designs[p.slug] = v.design;
    if (v.design === "new") moved.push(p.slug);
    else { notNew.push({ url: p.url, why: v.why }); out.notes.push(`${p.url} does not show the new design: ${v.why}`); }
  }
  // A WordPress-only page the plugin could not claim (its post already belongs to another Git id) comes back as a
  // second post at "<slug>-2" while the old one stays: say so by name instead of only "old design".
  for (const p of plan.filter((x) => x.wp)) {
    const two = await wordpressOnly(d, base, `${p.wp.slug}-2`).catch(() => null);
    if (two && two.id !== p.wp.id && !p.wp.hadTwo) notNew.push({ url: p.url, why: `WordPress made a second page ${two.url} (post ${two.id}) instead of updating post ${p.wp.id}` });
  }
  // Each page's own writing time (pages are written in parallel; merge and deploy are shared by the batch).
  const pageSecs = Object.fromEntries(moved.map((s) => [s, bySlug[s] && bySlug[s].secs]).filter(([, v]) => Number.isFinite(v)));
  if (moved.length && d.recordShipped) await d.recordShipped(moved, pageSecs).catch((e) => log(`batch: could not record the moved pages: ${e.message}`));
  const bad = out.live.filter((x) => (x.draft ? x.code === 200 : x.code !== 200));
  const problems = [...bad.map((x) => `${x.url} answered ${x.code}${x.draft ? " (should be gone)" : ""}`),
    ...notNew.map((x) => `${x.url} does not show the new design (${x.why})`)];
  d.step(5, problems.length ? "error" : "done", problems.length ? problems.join("; ") : `${ok.length} page(s) live in the new design (200), ${out.duplicates.length} duplicate(s) gone`);
  if (problems.length) throw new Error(`Published, but the live site is not right: ${problems.join("; ")}`);
  return out;
}

/** The live page's design ({design, why}), read against the home page's shared header and footer; null when unknown. */
async function designOnLive(d, base, url) {
  if (!d.fetchText || !base) return null;
  const liveDesign = require("../theme-migration/liveDesign");
  const home = await d.fetchText(`${base}/?v=${Date.now()}`);
  const ref = liveDesign.refOf(home.text);
  if (!ref) return null;
  const page = await d.fetchText(`${base}${url}?v=${Date.now()}`);
  if (page.status !== 200) return { design: "missing", why: `the page answered ${page.status}` };
  return liveDesign.classify(page.text, ref, page.status);
}

/**
 * The WordPress post at this slug when the site has one (page, else portfolio item), from the public REST API:
 * {id, slug, kind, type, url, title, text}; null when there is none or the site cannot be asked.
 */
const WP_KINDS = [["pages", "pages", "page", (s) => `/${s}/`], ["astra-portfolio", "astra-portfolios", "astra-portfolio", (s) => `/portfolio/${s}/`]];
async function wordpressOnly(d, base, slug, only) {
  if (!d.fetchText || !base || !slug) return null;
  for (const [rest, kind, type, urlOf] of WP_KINDS) {
    if (only && kind !== only) continue;
    let r;
    try { r = await d.fetchText(`${base}/wp-json/wp/v2/${rest}?slug=${encodeURIComponent(slug)}&_fields=id,slug,title,content`); } catch (e) { continue; }
    if (!r || r.status !== 200) continue;
    let list; try { list = JSON.parse(r.text); } catch (e) { continue; }
    const hit = Array.isArray(list) && list.find((x) => x && x.slug === slug);
    if (!hit) continue;
    const plain = (h) => String(h || "").replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#0?38;/g, "&").replace(/&#8217;/g, "'").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
    return { id: hit.id, slug, kind, type, url: urlOf(slug), title: plain(hit.title && hit.title.rendered), text: plain(hit.content && hit.content.rendered) };
  }
  return null;
}

/** Where the live site sends this address (a same-site path like "/portfolio/x/"), or null when it answers itself. */
async function redirectOf(d, base, url) {
  if (!base) return null;
  try {
    const r = d.headRedirect ? await d.headRedirect(base + url) : await fetch(base + url, { redirect: "manual", headers: { "User-Agent": "Mozilla/5.0 G99Bot" }, signal: AbortSignal.timeout(20000) })
      .then((x) => ({ status: x.status, location: x.headers.get("location") }));
    if (!r || r.status < 300 || r.status >= 400 || !r.location) return null;
    const u = new URL(r.location, base + url);
    return u.host === new URL(base).host ? u.pathname : null;
  } catch (e) { return null; }
}

module.exports = { runBatch, pickTemplate, CORE, designOnLive, wordpressOnly, redirectOf };
