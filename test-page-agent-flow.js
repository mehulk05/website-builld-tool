// lib/page-agent/index.js — the whole agent with fake GitHub/WordPress/Claude (AC5–AC11).
"use strict";
const assert = require("assert");
const { createPageAgent } = require("./lib/page-agent");

let n = 0, failed = 0;
const t = async (name, fn) => { try { await fn(); n++; console.log("ok   " + name); } catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e.stack || e.message).split("\n").slice(0, 3).join("\n     ")); } };
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const w = (type, settings, id) => ({ id, elType: "widget", widgetType: type, settings });
const botox = () => ({ document_settings: {}, elements: [{ id: "c", elType: "container", settings: {}, elements: [
  w("heading", { title: "Treatment areas" }, "h"), w("html", { html: "<ul><li>Forehead</li><li>Frown lines</li></ul>" }, "list"),
  w("html", { html: '<div class="g99-form-embed"></div>' }, "form"), w("text-editor", { editor: "<p>" + "Results last months. ".repeat(10) + "</p>" }, "t")] }] });

function setup(over = {}) {
  const events = [], prs = [], merged = [], closed = [];
  let saved = [];
  const files = { "botox-dysport": botox(), stub: { elements: [{ id: "s", elType: "widget", widgetType: "text-editor", settings: { editor: "<p>Stub</p>" } }] } };
  const deps = {
    readPageDoc: async (repo, slug) => (files[slug] ? JSON.parse(JSON.stringify(files[slug])) : null),
    writePR: async (repo, f, title) => { prs.push({ repo, f, title }); return { prUrl: "https://github.com/x/pull/7", number: 7, branch: "b" }; },
    mergePR: async (repo, num) => { merged.push(num); files["botox-dysport"] = JSON.parse(prs[prs.length - 1].f[0].content); return { sha: "abc" }; },
    closePR: async (repo, num) => closed.push(num),
    awaitDeploy: async () => ({ ok: true }),
    convertPage: async ({ html }) => ({ doc: { elements: [{ id: "n", elType: "container", settings: {}, elements: [
      w("icon-list", { icon_list: [...html.matchAll(/<li>(.*?)<\/li>/g)].map((m) => ({ text: m[1] })) }, "il")] }] } }),
    answer: async (q) => "Claude says: " + q,
    // Stand-in for Claude reading the message (wire.js intent): fixed answers for the test messages.
    intent: async (text, pages) => {
      const s = pages.map((p) => p.slug);
      if (/^why/i.test(text)) return { action: "answer", slugs: [] };
      if (/move/i.test(text)) return { action: "move", slugs: s };
      if (/make it|100%$/i.test(text)) return { action: "native", slugs: s };
      return { action: "check", slugs: s };
    },
    migrate: async ({ slug }) => ({ id: 41 }),
    migration: async () => ({ status: "running", pages: [{ slug: "chemical-peels", status: "shipped" }] }),
    post: async (url, ev) => events.push(ev),
    clientKeyOf: (r) => r,
    store: { load: () => [], save: (j) => { saved = j; } },
    pollMs: 5,
    ...over,
  };
  const agent = createPageAgent(deps);
  const ctx = (text, pages) => ({ requestId: "r1", tedClientId: 2365, repo: "G99agency/tedtest.gogroth.com", betaUrl: "https://tedtest.gogroth.com", callbackUrl: "http://ted/api/page-agent/events", by: "anurag@x", text, pages });
  return { agent, events, prs, merged, closed, ctx, saved: () => saved, files };
}
const NEW = [{ slug: "botox-dysport", design: "new" }], OLD = [{ slug: "chemical-peels", design: "old" }];
const msgs = (ev) => ev.filter((e) => e.type === "message");
const lastJob = (ev) => ev.filter((e) => e.type === "job").pop().job;

(async () => {
  await t("check → a message with the score card (AC6)", async () => {
    const s = setup(); await s.agent.message(s.ctx("What is the Elementor % on this page?", NEW));
    const m = msgs(s.events)[0];
    assert.strictEqual(m.card.kind, "check"); assert.strictEqual(m.card.html, 1); assert.strictEqual(m.card.allowed, 1);
    assert.ok(/native Elementor/.test(m.text)); assert.strictEqual(m.requestId, "r1");
  });
  await t("a stub page is called a placeholder, not 100%", async () => {
    const s = setup(); await s.agent.message(s.ctx("elementor %", [{ slug: "stub", design: "new" }]));
    assert.ok(/placeholder/.test(msgs(s.events)[0].text));
  });
  await t("native: job events step through to review with a PR and before/after; the beta is untouched until Ship (AC7, AC8)", async () => {
    const s = setup(); await s.agent.message(s.ctx("Make it 100% elementor", NEW)); await tick(50);
    const jobEvents = s.events.filter((e) => e.type === "job").map((e) => e.job);
    assert.ok(jobEvents.length >= 4, "several live updates"); assert.deepStrictEqual([...new Set(jobEvents.map((j) => j.step))].slice(0, 3), [0, 1, 2]);
    const j = lastJob(s.events);
    assert.strictEqual(j.status, "review"); assert.strictEqual(j.before, 67); assert.strictEqual(j.after, 100); assert.strictEqual(j.prUrl, "https://github.com/x/pull/7");
    assert.strictEqual(s.merged.length, 0, "nothing merged before Ship");
    assert.ok(/67% → 100%/.test(s.prs[0].title), s.prs[0].title);
    const r = await s.agent.ship(j.id);
    assert.strictEqual(r.job.status, "shipped"); assert.deepStrictEqual(s.merged, [7]); assert.strictEqual(r.job.after, 100);
    assert.ok(/on the beta site at 100%/.test(msgs(s.events).pop().text));
  });
  await t("discard closes the PR and nothing merges", async () => {
    const s = setup(); await s.agent.message(s.ctx("make it 100%", NEW)); await tick(50);
    const r = await s.agent.discard(lastJob(s.events).id);
    assert.strictEqual(r.job.status, "discarded"); assert.deepStrictEqual(s.closed, [7]); assert.strictEqual(s.merged.length, 0);
  });
  await t("one job per page: a second request while one is in review is refused (AC10)", async () => {
    const s = setup(); await s.agent.message(s.ctx("make it 100%", NEW)); await tick(50);
    await s.agent.message(s.ctx("make it 100% elementor again", NEW));
    assert.ok(/already has a job/.test(msgs(s.events).pop().text)); assert.strictEqual(s.prs.length, 1);
    assert.strictEqual((await s.agent.ship("pa-99")).status, 404);
    assert.strictEqual((await s.agent.ship(lastJob(s.events).id)).job.status, "shipped");
    assert.strictEqual((await s.agent.ship(lastJob(s.events).id)).status, 409, "cannot ship twice");
  });
  await t("old page: move asks first, then startMove runs the same migration and follows it to shipped (AC9)", async () => {
    let started = null;
    const s = setup({ migrate: async (o) => { started = o; return { id: 41 }; } });
    await s.agent.message(s.ctx("Move Chemical peels to the new design", OLD));
    assert.strictEqual(msgs(s.events)[0].card.kind, "ask-move"); assert.strictEqual(started, null, "nothing starts before the answer");
    await s.agent.startMove(s.ctx("", OLD), { slug: "chemical-peels", reference: { urls: [] }, contentMode: "skip" });
    await tick(60);
    assert.strictEqual(started.slug, "chemical-peels"); assert.strictEqual(started.contentMode, "skip");
    assert.strictEqual(lastJob(s.events).status, "shipped"); assert.strictEqual(lastJob(s.events).migrationId, 41);
  });
  await t("a move the migration keeps old reports a short reason, not its whole gate list", async () => {
    const reason = "kept the old design: the page does not follow its template yet:\n" + "- missing words in section 2\n".repeat(17);
    const s = setup({ migration: async () => ({ status: "done", pages: [{ slug: "chemical-peels", status: "kept_old", reason }] }) });
    await s.agent.startMove(s.ctx("", OLD), { slug: "chemical-peels" }); await tick(60);
    const j = lastJob(s.events), m = msgs(s.events).pop().text;
    assert.strictEqual(j.status, "failed"); assert.ok(!j.error.includes("\n") && j.error.length < 260, j.error);
    assert.ok(/17 problems found/.test(j.error), j.error); assert.ok(/did not finish: kept the old design/.test(m), m);
  });
  await t("a move while another migration runs says so, no silent second job", async () => {
    const s = setup({ migrate: async () => ({ id: 3, existing: true }) });
    await s.agent.startMove(s.ctx("", OLD), { slug: "chemical-peels" });
    assert.ok(/already running/.test(msgs(s.events).pop().text)); assert.strictEqual(lastJob(s.events).status, "failed");
  });
  await t("make-native on a page with no repo file and no live page says so; free questions go to Claude (AC5)", async () => {
    const s = setup(); await s.agent.message(s.ctx("make it 100% elementor", OLD));
    assert.ok(/could not open/.test(msgs(s.events)[0].text), msgs(s.events)[0].text); assert.strictEqual(s.prs.length, 0);
    await s.agent.message(s.ctx("Why is the banner dark?", NEW));
    assert.strictEqual(msgs(s.events)[1].text, "Claude says: Why is the banner dark?");
  });
  await t("a failing conversion reports clearly and opens no PR", async () => {
    const s = setup({ convertPage: async () => { throw new Error("claude down"); } });
    await s.agent.message(s.ctx("make it 100%", NEW)); await tick(50);
    assert.strictEqual(lastJob(s.events).status, "failed"); assert.strictEqual(s.prs.length, 0); assert.ok(/nothing changed/i.test(msgs(s.events).pop().text));
  });
  await t("TED unreachable never crashes a job (events just fail)", async () => {
    const s = setup({ post: async () => { throw new Error("ECONNREFUSED"); } });
    await s.agent.message(s.ctx("make it 100%", NEW)); await tick(50);
    assert.strictEqual(s.agent.jobs()[0].status, "review");
  });
  await t("jobs are saved and restored", async () => {
    const s = setup(); await s.agent.message(s.ctx("make it 100%", NEW)); await tick(50);
    assert.strictEqual(s.saved()[0].status, "review");
  });
  await t("live progress: status events come before the reply", async () => {
    const s = setup(); await s.agent.message(s.ctx("elementor %", NEW));
    const types = s.events.map((e) => e.type + (e.text && e.type === "status" ? ":" + e.text : ""));
    assert.deepStrictEqual(types.slice(0, 3), ["status:Reading your message", "status:Checking botox-dysport on the beta site", "message"]);
  });
  await t("Claude not answering the routing step → says so, starts nothing, no guess", async () => {
    const s = setup({ intent: async () => { throw new Error("timeout"); } });
    await s.agent.message(s.ctx("make it 100%", NEW)); await tick(30);
    assert.ok(/couldn't read that message/.test(msgs(s.events).pop().text)); assert.strictEqual(s.prs.length, 0);
  });
  await t("check on two ticked pages, the named one only", async () => {
    const s = setup({ intent: async () => ({ action: "check", slugs: ["stub"] }) });
    await s.agent.message(s.ctx("how much is the stub page", [...NEW, { slug: "stub", design: "new" }]));
    assert.strictEqual(msgs(s.events).length, 1); assert.ok(/^stub is a placeholder/.test(msgs(s.events)[0].text));
  });
  // Pages built outside TED: no elementor.json in the repo, scored from the live beta page (prod Aivi, 1 Dec 2026).
  const liveHtml = (widgets) => '<html><body><div data-elementor-type="wp-page">' + widgets + '<p>' + "Real words on this page. ".repeat(20) + '</p></div></body></html>';
  const NATIVE_W = '<div data-widget_type="heading.default" data-id="a"><h2>Acne scar</h2></div>'.repeat(5);
  const HTML_W = '<div data-widget_type="html.default" data-id="h"><div class="elementor-widget-container"><table><tr><td>x</td></tr></table></div></div>';
  const live = (html) => ({ readLiveHtml: async () => html });
  await t("check on a page with no repo file scores the live page (source live), not 'could not read'", async () => {
    const s = setup({ ...live(liveHtml(NATIVE_W + HTML_W)), intent: async () => ({ action: "check", slugs: ["acne-scar-subcision"] }) });
    await s.agent.message({ ...s.ctx("how much is acne scar", [{ slug: "acne-scar-subcision", title: "Acne scar subcision", design: "old" }]) });
    const m = msgs(s.events)[0];
    assert.ok(m.text.startsWith("Acne scar subcision is 83% native Elementor (read from the live page)"), m.text);
    assert.strictEqual(m.card.source, "live"); assert.strictEqual(m.card.html, 1);
  });
  await t("make-native on a live-only page with HTML blocks explains (no PR possible), lists the blocks", async () => {
    const s = setup({ ...live(liveHtml(NATIVE_W + HTML_W)), intent: async () => ({ action: "native", slugs: ["acne-scar-subcision"] }) });
    await s.agent.message(s.ctx("make acne scar 100%", [{ slug: "acne-scar-subcision", title: "Acne scar subcision", design: "old" }])); await tick(30);
    const m = msgs(s.events)[0];
    assert.ok(/built outside TED/.test(m.text) && /WordPress editor/.test(m.text), m.text); assert.strictEqual(m.card.kind, "check"); assert.strictEqual(s.prs.length, 0);
  });
  await t("make-native on a live-only page already 100% says nothing to change (About on prod)", async () => {
    const s = setup({ ...live(liveHtml(NATIVE_W)), intent: async () => ({ action: "native", slugs: ["about"] }) });
    await s.agent.message(s.ctx("make the about page 100% elementor", [{ slug: "about", title: "About Us", design: "old" }])); await tick(30);
    assert.ok(/^About Us is already 100% native Elementor/.test(msgs(s.events)[0].text), msgs(s.events)[0].text); assert.strictEqual(s.prs.length, 0);
  });
  await t("a placeholder page is called a placeholder, from the live page too", async () => {
    const s = setup({ readLiveHtml: async () => '<div data-elementor-type="wp-page"><div class="g99-placeholder" data-widget_type="text-editor.default">Soon</div></div>', intent: async () => ({ action: "check", slugs: ["concerns"] }) });
    await s.agent.message(s.ctx("check concerns", [{ slug: "concerns", title: "Concerns", design: "old" }]));
    assert.ok(/placeholder page with no content/.test(msgs(s.events)[0].text));
  });
  await t("a page edited outside TED is scored from the live page even when the repo has a (stale) file", async () => {
    let read = 0;
    const s = setup({ ...live(liveHtml(NATIVE_W)), readPageDoc: async () => { read++; return botox(); }, intent: async () => ({ action: "check", slugs: ["about"] }) });
    await s.agent.message(s.ctx("check about", [{ slug: "about", title: "About Us", design: "new", outside: true }]));
    const m = msgs(s.events)[0];
    assert.strictEqual(m.card.source, "live"); assert.strictEqual(read, 0, "the repo copy is not read"); assert.ok(/About Us is 100%/.test(m.text), m.text);
  });
  await t("progress line names pages by their title", async () => {
    const s = setup({ ...live(liveHtml(NATIVE_W)), intent: async () => ({ action: "check", slugs: ["about"] }) });
    await s.agent.message(s.ctx("check about", [{ slug: "about", title: "About Us", design: "old" }]));
    assert.ok(s.events.some((e) => e.type === "status" && e.text === "Checking About Us on the beta site"));
  });
  console.log(`${n} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
})();
