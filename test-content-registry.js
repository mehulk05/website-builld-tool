// The page content registry (lib/content/registry.js) against a real Postgres: what a job's stored
// pages become, how approvals follow the words, and what TED is told. Needs BUILDTOOL_DATABASE_URL;
// works on its own throwaway client and removes it at the end.
const assert = require("assert");
const DB = require("./lib/history/db");
const { extractSections, pageText, missingOnLive } = require("./lib/content/registry");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};
const page = (h1, paras, extra = "") => `<!doctype html><html><head><title>${h1} | NUVO</title></head><body>
<header><nav><a href="/">Home</a><a href="/about/">About</a></nav></header>
<main><h1>${h1}</h1>${paras.map((p) => `<p>${p}</p>`).join("")}<h2>What to expect</h2><p>Your first visit starts with a consultation about your goals.</p>${extra}</main>
<footer><p>NUVO Aesthetics Clinic, Lehi, Utah</p></footer></body></html>`;

(async () => {
  if (!DB.enabled() || !(await DB.migrate())) { console.log("BUILDTOOL_DATABASE_URL not reachable — skipped"); process.exit(1); }
  const R = DB.registry;
  const events = [];
  R.setOnEvent((e) => { events.push(e); });
  const BETA = "https://registry-test.local";
  const key = DB.clientKey(BETA);
  const { q } = DB._internals;
  const drop = async () => {
    await q("DELETE FROM pages WHERE generation_id IN (SELECT g.id FROM generations g JOIN clients c ON c.id = g.client_id WHERE c.client_key = $1)", [key]);
    await q("DELETE FROM generations WHERE client_id IN (SELECT id FROM clients WHERE client_key = $1)", [key]);
    await q("DELETE FROM clients WHERE client_key = $1", [key]);
  };
  await drop();
  const clientId = await DB.upsertClient({ betaSiteUrl: BETA, existingSite: "", onboarding: {} });
  await R.linkTedClient(key, 99001);
  const gen = async (engine, pages) => {
    const g = await DB.startGeneration({ clientId, engine, jobDraftId: `${engine}-job` });
    for (const [slug, html] of Object.entries(pages)) await DB.savePage(g.id, slug, html);
    await DB.finishGeneration(g.id, { status: "done", brand: {} });
    return g;
  };
  const pageId = async (slug) => (await q("SELECT p.id FROM content_pages p WHERE p.client_id = $1 AND p.slug = $2", [clientId, slug])).rows[0].id;

  const LASERS = page("Lasers in Lehi", ["Laser hair removal, done in a series of visits.", "Most people need six sessions.",
    "Sessions take ten to forty minutes.", "Shave the area the day before."]);

  console.log("sections");
  await t("header, nav and footer are not content; ids hang off their heading", async () => {
    const s = extractSections(page("Botox in Lehi", ["Botox softens lines while keeping your expression."]));
    assert.deepStrictEqual(s.map((x) => x.kind), ["TITLE", "H1", "BODY", "H2", "BODY"]);
    assert.strictEqual(s[2].section_id, "h1-01-botox-in-lehi-p1");
    assert.ok(!s.some((x) => /NUVO Aesthetics Clinic, Lehi/.test(x.text)), "footer left out");
  });

  console.log("\nrecording what jobs store");
  await t("a build's pages are added, and TED is told once for the whole job", async () => {
    events.length = 0;
    await gen("agent", { home: page("Med spa in Lehi", ["Physician-led care."]), botox: page("Botox in Lehi", ["Botox softens lines."]) });
    const added = events.filter((e) => e.event === "pages.added");
    assert.strictEqual(added.length, 1, JSON.stringify(events));
    assert.deepStrictEqual(added[0].pages.map((p) => p.slug).sort(), ["botox", "home"]);
    assert.strictEqual(added[0].tedClientId, 99001);
    assert.deepStrictEqual(added[0].pages.find((p) => p.slug === "home").group_key, "core");
  });
  await t("a restyle that keeps every word adds no version and tells TED nothing", async () => {
    events.length = 0;
    const before = (await R.pageRow(await pageId("home"))).current_version;
    await gen("restyle", { home: page("Med spa in Lehi", ["Physician-led care."]).replace("<main>", "<main class='new-look'>") });
    assert.strictEqual((await R.pageRow(await pageId("home"))).current_version, before);
    assert.strictEqual(events.length, 0, JSON.stringify(events));
  });

  console.log("\napproval");
  await t("approving one section leaves the page pending; approving all approves the page", async () => {
    const id = await pageId("botox");
    const row = await R.pageRow(id);
    const secs = await R.currentSections(id);
    let p = await R.approve({ pageId: id, version: row.current_version, sectionIds: [secs[1].section_id], byEmail: "content@g99.com" });
    assert.strictEqual(p.status, "pending_review");
    assert.strictEqual(p.sections_approved, 1);
    p = await R.approve({ pageId: id, version: row.current_version, byEmail: "content@g99.com" });
    assert.strictEqual(p.status, "approved");
    assert.strictEqual(p.sections_approved, p.sections_total);
    assert.strictEqual(p.approved_by_email, "content@g99.com");
  });
  await t("approving a version that is no longer current is refused (409)", async () => {
    const id = await pageId("home");
    await assert.rejects(R.approve({ pageId: id, version: 999, byEmail: "x" }), (e) => e.status === 409);
  });
  await t("an approved page is locked; a page with some approved sections is only partly locked", async () => {
    const locked = await R.lockedSlugs(key, null);
    assert.deepStrictEqual(locked.find((l) => l.slug === "botox"), { slug: "botox", whole: true });
    assert.ok(!locked.find((l) => l.slug === "home"));
  });
  await t("a new version keeps approval on unchanged sections and sends changed ones back", async () => {
    events.length = 0;
    await gen("agent", { botox: page("Botox in Lehi", ["Botox and Dysport soften lines in about 15 minutes."]) });
    const id = await pageId("botox");
    const row = await R.pageRow(id);
    const secs = await R.currentSections(id);
    assert.strictEqual(row.status, "pending_review");
    assert.ok(secs.find((s) => s.kind === "H1").approved, "unchanged H1 stays approved");
    assert.ok(!secs.find((s) => /15 minutes/.test(s.text)).approved, "changed paragraph back to review");
    assert.strictEqual(events.filter((e) => e.event === "pages.changed").length, 1);
  });
  await t("after approvals are written, the same words again are still no new version", async () => {
    // Approving rewrites section rows, so an unordered read returns them out of page order;
    // comparing that with the extracted order made a phantom version on every sync.
    const html = LASERS;
    await gen("agent", { lasers: html });
    const id = await pageId("lasers");
    const row = await R.pageRow(id);
    const secs = await R.currentSections(id);
    for (const s of [secs[4], secs[2], secs[6]]) {
      await R.approve({ pageId: id, version: row.current_version, sectionIds: [s.section_id], byEmail: "a@g99.com" });
    }
    await R.unapprove({ pageId: id, sectionIds: [secs[2].section_id] });
    await gen("restyle", { lasers: html });
    assert.strictEqual((await R.pageRow(id)).current_version, row.current_version);
  });
  await t("unapprove returns the page to review", async () => {
    const id = await pageId("botox");
    await R.approve({ pageId: id, version: (await R.pageRow(id)).current_version, byEmail: "a@g99.com" });
    const p = await R.unapprove({ pageId: id });
    assert.strictEqual(p.status, "pending_review");
    assert.strictEqual(p.sections_approved, 0);
  });
  await t("approved content is handed out page by page, in order, for rebuilds", async () => {
    const id = await pageId("home");
    await R.approve({ pageId: id, version: (await R.pageRow(id)).current_version, byEmail: "a@g99.com" });
    const ap = await R.approvedContent(key);
    const home = ap.find((p) => p.slug === "home");
    assert.ok(home.whole);
    assert.deepStrictEqual(home.sections.map((s) => s.kind), ["TITLE", "H1", "BODY", "H2", "BODY"]);
  });

  console.log("\nthe Content Agent's approved plan");
  await t("a plan's before → after becomes the next version; untouched approvals stay, the edited text goes back", async () => {
    const id = await pageId("lasers");
    await R.approve({ pageId: id, version: (await R.pageRow(id)).current_version, byEmail: "a@g99.com" });
    const v = (await R.pageRow(id)).current_version;
    events.length = 0;
    const r = await R.applyChanges({ clientKey: key, slug: "lasers", source: "content_agent:#9", batch: "t-plan", changes: [
      { page: "/lasers", action: "replace", before: "Most people need six sessions.", after: "Most people need six to eight sessions." },
      { page: "/lasers", action: "replace", before: "Text that is not on the page.", after: "x" }] });
    await R.flush("t-plan");
    assert.strictEqual(r.kind, "changed");
    assert.strictEqual(r.unplaced.length, 1, "the made-up change is reported, not guessed");
    const row = await R.pageRow(id);
    assert.strictEqual(row.current_version, v + 1);
    assert.strictEqual(row.status, "pending_review");
    const secs = await R.currentSections(id);
    assert.ok(secs.find((s) => s.text === "Most people need six to eight sessions." && !s.approved));
    assert.strictEqual(secs.filter((s) => s.approved).length, secs.length - 1);
    assert.deepStrictEqual(events.map((e) => [e.event, e.source, e.pages.map((p) => p.slug).join()]), [["pages.changed", "content_agent:#9", "lasers"]]);
    const vers = await q("SELECT version, source FROM content_page_versions WHERE page_id = $1 ORDER BY version", [id]);
    assert.strictEqual(vers.rows[0].source, "agent:agent-job", "the build that made v1 is on record");
    assert.deepStrictEqual(vers.rows[vers.rows.length - 1], { version: (await R.pageRow(id)).current_version, source: "content_agent:#9" });
  });
  await t("after an edit the page is recorded as the beta site shows it, not as the old draft plus the change (Elevate /aesthetics)", async () => {
    // The registry holds a draft the site never showed ("in Zionsville" inside sentences); the edit
    // changed the site's own "Zionsville, Indiana". Replaying the swap on the draft kept Zionsville.
    await gen("editorial", { aesthetics: page("Aesthetics in Zionsville", ["Aesthetics in Zionsville at Elevate treats your skin.", "Meet the care team in Zionsville."]) });
    const id = await pageId("aesthetics");
    const v = (await R.pageRow(id)).current_version;
    const live = page("Advanced Aesthetics", ["Aesthetics that start from the inside.", "Carmel, Indiana"]);
    const row = await R.recordLive({ clientKey: key, slug: "aesthetics", html: live, source: "content_agent:#65", batch: "t-live" });
    await R.flush("t-live");
    assert.strictEqual(row.kind, "changed");
    assert.strictEqual((await R.pageRow(id)).current_version, v + 1);
    const text = (await R.currentSections(id)).map((s) => s.text).join(" | ");
    assert.ok(!/zionsville/i.test(text), text);
    assert.ok(/Advanced Aesthetics/.test(text) && /Carmel, Indiana/.test(text), text);
    const vers = await q("SELECT source FROM content_page_versions WHERE page_id = $1 ORDER BY version DESC LIMIT 1", [id]);
    assert.strictEqual(vers.rows[0].source, "content_agent:#65");
    assert.strictEqual(await R.recordLive({ clientKey: key, slug: "no-such-page", html: live, source: "x" }), null, "an unknown page is left alone");
    await q("DELETE FROM content_pages WHERE id = $1", [id]);   // the reconcile checks below know their own pages only
  });
  await t("an empty after removes the text; a plan that changes nothing adds no version", async () => {
    const id = await pageId("lasers");
    const v = (await R.pageRow(id)).current_version;
    const n = (await R.currentSections(id)).length;
    await R.applyChanges({ clientKey: key, slug: "lasers", source: "s", changes: [{ before: "Shave the area the day before.", after: "" }] });
    assert.strictEqual((await R.currentSections(id)).length, n - 1);
    const same = await R.applyChanges({ clientKey: key, slug: "lasers", source: "s", changes: [{ before: "Not here at all.", after: "y" }] });
    assert.strictEqual(same.kind, "unchanged");
    assert.strictEqual((await R.pageRow(id)).current_version, v + 1);
  });

  await t("a quoted paragraph longer than what the registry holds (a sentence added later) still lands", async () => {
    const id = await pageId("lasers");
    const v = (await R.pageRow(id)).current_version;
    const r = await R.applyChanges({ clientKey: key, slug: "lasers", source: "content_agent:#14", changes: [
      { before: "Most people need six to eight sessions. Results show after the third visit.", after: "Most people need eight sessions, about a month apart." }] });
    assert.strictEqual(r.kind, "changed");
    assert.strictEqual(r.unplaced.length, 0);
    assert.strictEqual((await R.pageRow(id)).current_version, v + 1);
    const secs = await R.currentSections(id);
    assert.ok(secs.find((s) => s.text === "Most people need eight sessions, about a month apart."));
    assert.ok(!secs.find((s) => s.text.startsWith("Most people need six")));
    // Back to the fixture's words, so the live-site checks below still compare like with like.
    await R.applyChanges({ clientKey: key, slug: "lasers", source: "s", changes: [
      { before: "Most people need eight sessions, about a month apart.", after: "Most people need six to eight sessions." }] });
  });

  await t("a change quoted as table HTML the registry never held is added under its heading, not dropped", async () => {
    const id = await pageId("lasers");
    const v = (await R.pageRow(id)).current_version;
    const heads = (await R.currentSections(id)).filter((s) => s.kind === "H2").map((s) => s.text);
    const r = await R.applyChanges({ clientKey: key, slug: "lasers", source: "content_agent:#15", changes: [
      { section: `Price table under '${heads[0]}'`, before: "<td>Laser hair removal</td><td>Six sessions</td></tr>", after: "<td>Laser hair removal</td><td>Six sessions</td><td>From $99</td></tr>" }], onSite: (text) => text.includes("From $99") });
    assert.strictEqual(r.kind, "changed");
    assert.strictEqual(r.added, 1);
    const secs = await R.currentSections(id);
    const row = secs.findIndex((s) => s.text === "Laser hair removal · Six sessions · From $99");
    assert.ok(row > 0, "the row is in the new version as text, cells joined");
    const h = secs.findIndex((s) => s.text === heads[0]);
    assert.ok(row > h && !secs.slice(h + 1, row).some((s) => s.kind === "H2"), "it sits under the heading the plan named");
    assert.strictEqual((await R.pageRow(id)).current_version, v + 1);
    // Leave the page as the live-site checks below expect it.
    await R.applyChanges({ clientKey: key, slug: "lasers", source: "s", changes: [{ before: "Laser hair removal · Six sessions · From $99", after: "" }] });
  });
  await t("table rows are page text: one part per row, cells joined", async () => {
    const secs = extractSections("<html><body><h2>Compare treatments</h2><table><tr><th>Treatment</th><th>Price</th></tr><tr><td>HydraFacial</td><td>From $149</td></tr></table></body></html>");
    assert.deepStrictEqual(secs.map((s) => s.text), ["Compare treatments", "Treatment · Price", "HydraFacial · From $149"]);
  });

  console.log("\nthe live beta site");
  await t("a rewritten paragraph on the live page is missing; extra theme text is not a change", async () => {
    const rec = extractSections(page("Botox in Lehi", ["Botox and Dysport soften lines in about 15 minutes."]));
    const sameWithMenus = extractSections(page("Botox in Lehi", ["Botox and Dysport soften lines in about 15 minutes."], "<ul><li>Specials</li><li>Monthly offers for members</li></ul>"));
    assert.strictEqual(missingOnLive(rec, sameWithMenus).length, 0);
    const edited = extractSections(page("Botox in Lehi", ["Ask us about our seasonal gift cards and holiday offers."]));
    assert.deepStrictEqual(missingOnLive(rec, edited).map((s) => s.kind), ["BODY"]);
  });
  await t("rows a page builder shows as <div>/<span> widgets are on the page, not missing", async () => {
    // tedtest's About page: the stored table became Elementor heading widgets on WordPress.
    const rec = extractSections("<html><body><h2>What treatments does NUVO offer in Lehi?</h2><table><tr><td>Botox and Dysport in Lehi</td><td>Fine lines and wrinkles</td></tr><tr><td>HydraFacial in Lehi</td><td>Cleansing and hydration</td></tr></table></body></html>");
    const widget = (name, what) => `<div class="e-con"><div class="elementor-widget-heading"><div class="elementor-heading-title"><a href="/x/">${name}</a></div></div>`
      + `<div class="elementor-widget-heading"><span class="elementor-heading-title">${what}</span></div></div>`;
    const live = `<html><body><header><nav><a href="/">Home</a></nav></header><h2>What treatments does NUVO offer in Lehi?</h2>`
      + widget("Botox and Dysport in Lehi", "Fine lines and wrinkles") + widget("HydraFacial in Lehi", "Cleansing and hydration") + "</body></html>";
    assert.strictEqual(missingOnLive(rec, extractSections(live)).length, 2, "the old live side missed the widgets");
    assert.strictEqual(missingOnLive(rec, pageText(live)).length, 0);
    // A row really changed on the live page is still caught.
    const changed = live.replace("Cleansing and hydration", "Ask about our monthly membership");
    assert.deepStrictEqual(missingOnLive(rec, pageText(changed)).map((s) => s.text), ["HydraFacial in Lehi · Cleansing and hydration"]);
  });
  await t("reconcile: a 404 is removed, an edited page is flagged, a matching page is left alone", async () => {
    events.length = 0;
    const live = {
      "https://registry-test.local/": { status: 200, html: page("Med spa in Lehi", ["Physician-led care."]) },
      "https://registry-test.local/botox/": { status: 200, html: page("Botox in Lehi", ["Ask us about our seasonal gift cards and holiday offers."]) },
      "https://registry-test.local/lasers/": { status: 200, html: LASERS },
    };
    const out = await R.reconcile(key, async (u) => live[u] || { status: 404 });
    assert.deepStrictEqual(out.same.map((x) => x.slug).sort(), ["home", "lasers"]);
    assert.deepStrictEqual(out.outside.map((x) => x.slug), ["botox"]);
    assert.strictEqual((await R.pageRow(await pageId("botox"))).status, "outside_edit");
    assert.deepStrictEqual(events.map((e) => e.event).sort(), ["pages.outside_edit"]);
    events.length = 0;
    const again = await R.reconcile(key, async (u) => live[u] || { status: 404 });
    assert.deepStrictEqual(again.outside.map((x) => x.slug), ["botox"], "still reported");
    assert.strictEqual(events.length, 0, "but not announced twice: " + JSON.stringify(events));
    const restored = { ...live, "https://registry-test.local/botox/": { status: 200, html: page("Botox in Lehi", ["Botox and Dysport soften lines in about 15 minutes."]) } };
    await R.reconcile(key, async (u) => restored[u] || { status: 404 });
    assert.strictEqual((await R.pageRow(await pageId("botox"))).status, "pending_review", "edit undone → flag cleared");
    const gone = await R.reconcile(key, async (u) => (u.endsWith("/botox/") ? { status: 404 } : live[u]));
    assert.deepStrictEqual(gone.removed.map((x) => x.slug), ["botox"]);
    assert.strictEqual((await R.pageRow(await pageId("botox"))).status, "removed");
  });
  await t("a page never seen on the beta site (a preview not shipped yet) is not removed when it 404s", async () => {
    await gen("build-pages", { "new-offer": page("Spring offer", ["Twenty percent off peels in April."]) });
    events.length = 0;
    const out = await R.reconcile(key, async (u) => (u.endsWith("/new-offer/") || u.endsWith("/botox/") ? { status: 404 } : { status: 200, html: LASERS }));
    assert.deepStrictEqual(out.notLive.map((x) => x.slug), ["new-offer"]);
    assert.strictEqual((await R.pageRow(await pageId("new-offer"))).status, "pending_review");
    assert.ok(!events.some((e) => e.event === "pages.removed" && e.pages.some((p) => p.slug === "new-offer")));
  });
  await t("backfill adds only pages the registry lacks; it never puts an older stored page over a newer version", async () => {
    const id = await pageId("lasers");
    const v = (await R.pageRow(id)).current_version;
    const added = await R.backfill(key);
    assert.ok(!added.some((r) => r.slug === "lasers"), JSON.stringify(added));
    assert.strictEqual((await R.pageRow(id)).current_version, v);
  });
  await t("a removed page that is back on the beta site comes back on the next check", async () => {
    const id = await pageId("botox");
    assert.strictEqual((await R.pageRow(id)).status, "removed");
    const html = page("Botox in Lehi", ["Botox and Dysport soften lines in about 15 minutes."]);
    await R.reconcile(key, async (u) => (u.endsWith("/new-offer/") ? { status: 404 } : { status: 200, html: u.endsWith("/botox/") ? html : LASERS }));
    assert.strictEqual((await R.pageRow(id)).status, "pending_review");
    await R.reconcile(key, async (u) => (u.endsWith("/botox/") ? { status: 404 } : { status: 404 }));
  });
  await t("a removed page that a later job writes again comes back", async () => {
    await gen("agent", { botox: page("Botox in Lehi", ["Botox and Dysport soften lines in about 15 minutes."]) });
    assert.notStrictEqual((await R.pageRow(await pageId("botox"))).status, "removed");
  });

  await drop();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
