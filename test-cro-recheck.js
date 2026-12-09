// CRO fix recheck (lib/cro/recheck.js): the webhook's rules and a full run with the browser and Claude stubbed.
// No live Claude, no browser, no TED: capture(), judge() and post() are fixtures.

const assert = require("assert");
const R = require("./lib/cro/recheck");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

// A page the way inspector.snapshot() returns it, plus the rendered HTML.
function page(url, { title = "Contact", texts = [], status = 200, links = [], html = "" } = {}) {
  const el = (tag, text, extra = {}) => ({ tag, text, visible: true, fold: "", box: { x: 0, y: 0, w: 300, h: 20 }, ...extra });
  const elements = [el("h1", title), ...texts.map((x) => el("p", x)), ...links.map((l) => el("a", l.text, { href: l.href }))];
  const view = (width) => ({ title, width, elements, failed: [], console: [] });
  return {
    url, status, finalUrl: url + "?g99check=1",
    html: html || `<html><head><title>${title} - Miramae</title><meta name="description" content="Hours and map"></head><body><h1>${title}</h1>${texts.map((x) => `<p>${x}</p>`).join("")}</body></html>`,
    views: { desktop: view(1280), mobile: view(390) },
  };
}

const ITEMS = [
  { issue_key: "MIR-014", check_id: "grammar.spelling", page_path: "/contact-us", problem: "Contact page hours list spells Tuesday as “Tuseday”.",
    evidence: "Opening Hours list item text: “Tuseday: 10am - 6pm”" },
  { issue_key: "MIR-031", check_id: "content.placeholder", page_path: "/contact-us", problem: "Opening Hours renders literal &nbsp; entities." },
  { issue_key: "MIR-009", check_id: "seo.h1.missing", page_path: "/portfolio", problem: "The Portfolio page has no <h1>." },
  { issue_key: "MIR-040", check_id: "link.404", page_path: "/gone", problem: "The page links to a 404." },
  { issue_key: "JUS-001", check_id: "link.404", page_path: "*", problem: "Eleven pages link to 404 URLs." },
  { issue_key: "MIR-050", check_id: "other.clarity.not.installed", page_path: "/", problem: "Microsoft Clarity is not installed." },
];
const BODY = { scanId: 77, siteUrl: "https://miramaestudio.com/", items: ITEMS };

(async () => {
  console.log("\ncro recheck\n");

  // ---- auth ----------------------------------------------------------------------------------------------------
  await t("no secret configured refuses every caller", () => {
    assert.strictEqual(R.checkSecret({ "x-webhook-secret": "anything" }, "").code, 401);
  });
  await t("wrong secret is refused, right one passes (header or bearer)", () => {
    assert.strictEqual(R.checkSecret({ "x-webhook-secret": "nope" }, "s3cret").code, 401);
    assert.strictEqual(R.checkSecret({ "x-webhook-secret": "s3cret" }, "s3cret"), null);
    assert.strictEqual(R.checkSecret({ authorization: "Bearer s3cret" }, "s3cret"), null);
    assert.strictEqual(R.checkSecret({}, "s3cret").code, 401);
  });

  // ---- request -------------------------------------------------------------------------------------------------
  await t("a valid body parses; keys deduped; base without trailing slash", () => {
    const { request, error } = R.parseRequest({ ...BODY, items: [...ITEMS, ITEMS[0]] });
    assert.strictEqual(error, undefined);
    assert.strictEqual(request.scanId, 77);
    assert.strictEqual(request.siteUrl, "https://miramaestudio.com");
    assert.strictEqual(request.items.length, ITEMS.length);
    assert.strictEqual(request.betaUrl, null);
  });
  await t("bad bodies are refused with a reason", () => {
    assert.match(R.parseRequest({ ...BODY, scanId: "x" }).error, /scanId/);
    assert.match(R.parseRequest({ ...BODY, siteUrl: "ftp://x.com" }).error, /siteUrl/);
    assert.match(R.parseRequest({ ...BODY, siteUrl: "https://u:p@x.com" }).error, /siteUrl/);
    assert.match(R.parseRequest({ ...BODY, items: [] }).error, /items/);
    assert.match(R.parseRequest({ ...BODY, items: [{ ...ITEMS[0], issue_key: "x; drop" }] }).error, /issue_key/);
    assert.match(R.parseRequest({ ...BODY, items: [{ ...ITEMS[0], page_path: "contact" }] }).error, /page_path/);
    assert.match(R.parseRequest({ ...BODY, items: [{ ...ITEMS[0], problem: "" }] }).error, /problem/);
    const many = Array.from({ length: R.MAX_ITEMS + 1 }, (_, i) => ({ ...ITEMS[0], issue_key: "MIR-" + (i + 1) }));
    assert.match(R.parseRequest({ ...BODY, items: many }).error, /at most/);
  });
  await t("beta equal to live is dropped; a different beta is kept", () => {
    assert.strictEqual(R.parseRequest({ ...BODY, betaUrl: "https://miramaestudio.com" }).request.betaUrl, null);
    assert.strictEqual(R.parseRequest({ ...BODY, betaUrl: "https://beta.miramaestudio.com/" }).request.betaUrl, "https://beta.miramaestudio.com");
  });
  await t("page URLs never leave the site", () => {
    assert.strictEqual(R.pageUrl("https://a.com", "/contact-us"), "https://a.com/contact-us");
    assert.strictEqual(R.pageUrl("https://a.com", "/"), "https://a.com/");
    assert.strictEqual(new URL(R.pageUrl("https://a.com", "//evil.com/x")).host, "a.com");
  });
  await t("whole-site and Clarity issues cannot be rechecked on a page", () => {
    assert.match(R.uncheckable({ pagePath: "*", checkId: "link.404", problem: "x" }), /whole site/);
    assert.match(R.uncheckable({ pagePath: "/", checkId: "other.clarity.not.installed", problem: "x" }), /Clarity/);
    assert.strictEqual(R.uncheckable({ pagePath: "/", checkId: "seo.h1.missing", problem: "No h1" }), null);
  });
  await t("quoted texts are pulled from problem and evidence", () => {
    const q = R.quotesOf("spells Tuesday as “Tuseday”.", 'button text "Book Yourn BBL" is wrong', "it's fine");
    assert.deepStrictEqual(q, ["Tuseday", "Book Yourn BBL"]);
  });
  await t("head tags are read from the rendered HTML", () => {
    const h = R.headInfo('<head><title>Office Tour of Smiles &amp; Co</title><meta content="d1" name="description"><link rel="canonical" href="https://x.com/a/"></head><body><h1>a</h1><h1>b</h1></body>');
    assert.strictEqual(h.title, "Office Tour of Smiles & Co");
    assert.strictEqual(h.description, "d1");
    assert.strictEqual(h.canonical, "https://x.com/a/");
    assert.strictEqual(h.h1Count, 2);
  });

  // ---- a full run ----------------------------------------------------------------------------------------------
  const pages = {
    "https://miramaestudio.com/contact-us": page("https://miramaestudio.com/contact-us", { title: "Contact Us", texts: ["Monday: 10am - 6pm", "Tuseday: 10am - 6pm"] }),
    "https://miramaestudio.com/portfolio": page("https://miramaestudio.com/portfolio", { title: "Our Results" }),
    "https://miramaestudio.com/gone": { url: "https://miramaestudio.com/gone", status: 404, views: { desktop: { elements: [] } }, html: "" },
  };
  const prompts = [];
  const judge = async (parts, schema, opts) => {
    prompts.push({ text: parts[0].text, opts, schema });
    if (parts[0].text.includes("MIR-014")) {
      return { verdicts: [
        { issue_key: "MIR-014", verdict: "still_present", reason: "\"Tuseday: 10am - 6pm\" is still in the Opening Hours list." },
        // a verdict with no reason must not count
        { issue_key: "MIR-031", verdict: "fixed", reason: "  " },
      ] };
    }
    return { verdicts: [{ issue_key: "MIR-009", verdict: "fixed", reason: "The page now has one h1: \"Our Results\"." }] };
  };
  const progress = [];
  const { request } = R.parseRequest(BODY);
  const result = await R.runRecheck(request, { capture: async (u) => pages[u], judge, progress: async (p) => progress.push(p) });
  const by = Object.fromEntries(result.rechecked.map((r) => [r.issue_key, r]));

  await t("result has TED's shape: status done, mode-free, no new issues", () => {
    assert.strictEqual(result.status, "done");
    assert.deepStrictEqual(result.issues, []);
    assert.strictEqual(result.reporter, "buildtool");
    assert.strictEqual(result.rechecked.length, ITEMS.length);
  });
  await t("still there → still_present true, with Claude's reason", () => {
    assert.strictEqual(by["MIR-014"].verdict, "still_present");
    assert.strictEqual(by["MIR-014"].still_present, true);
    assert.match(by["MIR-014"].reason, /Tuseday/);
  });
  await t("fixed → still_present false (the only answer TED treats as fixed)", () => {
    assert.strictEqual(by["MIR-009"].verdict, "fixed");
    assert.strictEqual(by["MIR-009"].still_present, false);
  });
  await t("a verdict without a reason is unsure, never fixed", () => {
    assert.strictEqual(by["MIR-031"].verdict, "unsure");
    assert.strictEqual(by["MIR-031"].still_present, null);
  });
  await t("a page that answered 404 is couldn't-check, not fixed", () => {
    assert.strictEqual(by["MIR-040"].verdict, "unsure");
    assert.match(by["MIR-040"].reason, /HTTP 404/);
    assert.ok(result.pages.find((p) => p.url.endsWith("/gone")).error);
  });
  await t("whole-site and Clarity issues come back unsure without opening anything", () => {
    assert.strictEqual(by["JUS-001"].verdict, "unsure");
    assert.strictEqual(by["MIR-050"].verdict, "unsure");
    assert.ok(!result.pages.some((p) => p.url === "https://miramaestudio.com/"));
  });
  await t("only the issue pages are opened, each once", () => {
    assert.deepStrictEqual(result.pages.map((p) => p.url).sort(),
      ["https://miramaestudio.com/contact-us", "https://miramaestudio.com/gone", "https://miramaestudio.com/portfolio"]);
  });
  await t("Claude gets one call per page, in the background lane, with the quote counts", () => {
    assert.strictEqual(prompts.length, 3);
    assert.strictEqual(prompts.filter((p) => p.schema === R.GONE_SCHEMA).length, 1, "the 404 page gets the gone question");
    assert.ok(prompts.every((p) => p.opts.lane === "background"));
    const contact = prompts.find((p) => p.text.includes("MIR-014")).text;
    assert.match(contact, /"Tuseday": 1 \/ 1 \/ 1/);
    assert.ok(!contact.includes("MIR-009"), "an issue of another page leaked into this page's prompt");
    assert.ok(!contact.includes("JUS-001"), "a whole-site issue reached Claude");
  });
  await t("progress was reported page by page", () => {
    assert.ok(progress.some((p) => p.stage === "capture" && /contact-us/.test(p.currentPage)));
    assert.ok(progress.some((p) => p.stage === "judge"));
    assert.ok(progress.every((p) => p.stage.length <= 32));
  });
  await t("Claude failing makes the page's issues unsure", async () => {
    const r = await R.runRecheck(R.parseRequest({ ...BODY, items: [ITEMS[2]] }).request,
      { capture: async (u) => pages[u], judge: async () => { throw new Error("usage limit"); }, progress: async () => {} });
    assert.strictEqual(r.rechecked[0].verdict, "unsure");
    assert.match(r.rechecked[0].reason, /usage limit/);
  });
  await t("live and beta: fixed only when fixed on both", () => {
    assert.strictEqual(R.combine([{ label: "Live", verdict: "fixed", reason: "a" }, { label: "Beta", verdict: "fixed", reason: "b" }]).verdict, "fixed");
    assert.strictEqual(R.combine([{ label: "Live", verdict: "fixed", reason: "a" }, { label: "Beta", verdict: "still_present", reason: "b" }]).verdict, "still_present");
    assert.strictEqual(R.combine([{ label: "Live", verdict: "fixed", reason: "a" }, { label: "Beta", verdict: "unsure", reason: "b" }]).verdict, "unsure");
  });

  // ---- a page that is gone (404 / 410 / redirected away) -----------------------------------------------------------
  const GONE_ITEMS = [
    { issue_key: "JUS-027", check_id: "content.placeholder", page_path: "/checkout",
      problem: "A WooCommerce-style Checkout page is published and publicly reachable even though the site's main conversion path is appointment booking, which looks like leftover setup." },
    { issue_key: "JUS-040", check_id: "grammar.spelling", page_path: "/checkout", problem: "The checkout page spells “Payment” as “Payemnt”." },
    { issue_key: "JUS-041", check_id: "link.404", page_path: "/old-offer", problem: "The /old-offer page linked from the homepage returns 404, so visitors land on an error page." },
  ];
  const goneRun = async (capture, answers) => {
    const seen = [];
    const r = await R.runRecheck(R.parseRequest({ scanId: 5, siteUrl: "https://justglam.com", items: GONE_ITEMS }).request, {
      capture,
      judge: async (parts, schema, opts) => { seen.push({ text: parts[0].text, schema, opts }); return { verdicts: answers }; },
      progress: async () => {},
    });
    return { by: Object.fromEntries(r.rechecked.map((x) => [x.issue_key, x])), seen, result: r };
  };
  const notFound = async (u) => ({ url: u, status: 404, finalUrl: u, html: "<h1>Page not found</h1>", views: { desktop: { elements: [] }, mobile: { elements: [] } } });
  const CLAUDE = [
    { issue_key: "JUS-027", kind: "should_not_exist", reason: "The problem is that the checkout page is reachable." },
    { issue_key: "JUS-040", kind: "content", reason: "The problem is a spelling mistake on the page." },
    { issue_key: "JUS-041", kind: "page_broken", reason: "The problem is that the page itself returns 404." },
  ];

  await t("404: a page that should not exist or be reachable is fixed", async () => {
    const { by } = await goneRun(notFound, CLAUDE);
    assert.strictEqual(by["JUS-027"].verdict, "fixed");
    assert.strictEqual(by["JUS-027"].still_present, false);
    assert.strictEqual(by["JUS-027"].reason, "Page now returns 404, so it is no longer reachable.");
  });
  await t("404: an issue about content on the page is couldn't check", async () => {
    const { by } = await goneRun(notFound, CLAUDE);
    assert.strictEqual(by["JUS-040"].verdict, "unsure");
    assert.strictEqual(by["JUS-040"].still_present, null);
    assert.match(by["JUS-040"].reason, /HTTP 404/);
  });
  await t("404: an issue that the page itself returns 404 is still there while it still does", async () => {
    const { by } = await goneRun(notFound, CLAUDE);
    assert.strictEqual(by["JUS-041"].verdict, "still_present");
    assert.strictEqual(by["JUS-041"].still_present, true);
    assert.match(by["JUS-041"].reason, /still returns 404/);
  });
  await t("guard: a 404 never fixes a content issue, even when Claude calls it should_not_exist", async () => {
    const { by } = await goneRun(notFound, CLAUDE.map((c) => ({ ...c, kind: "should_not_exist" })));
    assert.strictEqual(by["JUS-027"].verdict, "fixed");
    assert.strictEqual(by["JUS-040"].verdict, "unsure");
    assert.strictEqual(by["JUS-041"].verdict, "unsure");
  });
  await t("410 counts like 404; no answer from Claude is couldn't check", async () => {
    const gone410 = async (u) => ({ ...(await notFound(u)), status: 410 });
    const { by } = await goneRun(gone410, [CLAUDE[0]]);
    assert.strictEqual(by["JUS-027"].reason, "Page now returns 410, so it is no longer reachable.");
    assert.strictEqual(by["JUS-041"].verdict, "unsure");
  });
  await t("Claude gets the status in the gone question, with the issues of that page only", async () => {
    const { seen } = await goneRun(notFound, CLAUDE);
    const checkout = seen.find((s) => s.text.includes("/checkout"));
    assert.strictEqual(checkout.schema, R.GONE_SCHEMA);
    assert.strictEqual(checkout.opts.system, R.GONE_SYSTEM);
    assert.match(checkout.text, /HTTP 404/);
    assert.ok(checkout.text.includes("JUS-027") && checkout.text.includes("JUS-040") && !checkout.text.includes("JUS-041"));
  });
  await t("Claude failing on a gone page is couldn't check", async () => {
    const r = await R.runRecheck(R.parseRequest({ scanId: 5, siteUrl: "https://justglam.com", items: [GONE_ITEMS[0]] }).request,
      { capture: notFound, judge: async () => { throw new Error("usage limit"); }, progress: async () => {} });
    assert.strictEqual(r.rechecked[0].verdict, "unsure");
    assert.match(r.rechecked[0].reason, /usage limit/);
  });
  await t("a redirect away counts as gone; a trailing slash or the check query does not", async () => {
    const home = page("https://justglam.com/", { title: "Just Glam" });
    const redirected = async (u) => ({ ...home, url: u, status: 200, finalUrl: "https://justglam.com/?g99check=1" });
    const { by } = await goneRun(redirected, CLAUDE);
    assert.strictEqual(by["JUS-027"].verdict, "fixed");
    assert.strictEqual(by["JUS-027"].reason, "Page now redirects to https://justglam.com/, so it is no longer reachable.");
    assert.strictEqual(by["JUS-041"].verdict, "unsure", "a broken page that now redirects is not proven either way");
    assert.strictEqual(R.goneOf({ status: 200, finalUrl: "https://www.justglam.com/checkout/?g99check=1" }, "https://justglam.com/checkout"), null);
    assert.strictEqual(R.goneOf({ status: 200, finalUrl: "https://justglam.com/checkout" }, "https://justglam.com/checkout"), null);
    assert.deepStrictEqual(R.goneOf({ status: 404 }, "https://justglam.com/checkout").status, 404);
  });
  await t("the guard reads the issue's own words", () => {
    assert.ok(R.reachabilityIssue({ problem: "A Home Test page is publicly reachable at /home-test/ (duplicate of the homepage)." }));
    assert.ok(R.reachabilityIssue({ problem: "An orphan page is indexed by Google." }));
    assert.ok(!R.reachabilityIssue({ problem: "Opening Hours list spells Tuesday as “Tuseday”." }));
    assert.ok(!R.reachabilityIssue({ problem: "The page is indexed but has no meta description." }));
  });

  // ---- queue ---------------------------------------------------------------------------------------------------
  await t("queue: one at a time, a scan already queued is not taken twice, results posted to TED", async () => {
    const posts = [];
    let running = 0, maxRunning = 0;
    const q = R.createQueue({
      run: async (req) => { running++; maxRunning = Math.max(maxRunning, running); await new Promise((r) => setTimeout(r, 30)); running--;
        return { status: "done", rechecked: [{ issue_key: "A-1", verdict: "fixed" }], issues: [] }; },
      post: async (path, body) => { posts.push({ path, body }); },
      heartbeatMs: 1000,
    });
    assert.strictEqual(q.add({ scanId: 1, siteUrl: "https://a.com", items: [] }), true);
    assert.strictEqual(q.add({ scanId: 1, siteUrl: "https://a.com", items: [] }), false);
    assert.strictEqual(q.add({ scanId: 2, siteUrl: "https://b.com", items: [] }), true);
    await new Promise((r) => setTimeout(r, 150));
    assert.strictEqual(maxRunning, 1);
    assert.deepStrictEqual(posts.filter((p) => p.path.endsWith("/result")).map((p) => p.path), ["/api/cro-scans/1/result", "/api/cro-scans/2/result"]);
    assert.ok(posts.some((p) => p.path === "/api/cro-scans/2/progress" && p.body.stage === "queued"));
  });
  await t("queue: a crash posts a failed result instead of going silent", async () => {
    const posts = [];
    const q = R.createQueue({ run: async () => { throw new Error("browser gone"); }, post: async (path, body) => { posts.push({ path, body }); }, heartbeatMs: 1000 });
    q.add({ scanId: 9, siteUrl: "https://a.com", items: [] });
    await new Promise((r) => setTimeout(r, 50));
    const res = posts.find((p) => p.path === "/api/cro-scans/9/result");
    assert.strictEqual(res.body.status, "failed");
    assert.match(res.body.error, /browser gone/);
  });
  await t("queue: a result TED cannot take right now (restart / deploy) is posted again, not lost", async () => {
    const tries = [];
    const q = R.createQueue({
      run: async () => ({ status: "done", rechecked: [{ issue_key: "A-1", verdict: "fixed" }], issues: [] }),
      post: async (path, body) => {
        if (!path.endsWith("/result")) return;
        tries.push(body.status);
        if (tries.length < 3) throw new Error(tries.length === 1 ? "fetch failed" : "HTTP 502: bad gateway");
      },
      heartbeatMs: 1000, resultRetryMs: [5, 5, 5],
    });
    q.add({ scanId: 11, siteUrl: "https://a.com", items: [] });
    await new Promise((r) => setTimeout(r, 80));
    assert.deepStrictEqual(tries, ["done", "done", "done"]);
  });
  await t("queue: a 4xx answer to the result is not retried", async () => {
    const results = [];
    const q = R.createQueue({
      run: async () => ({ status: "done", rechecked: [], issues: [] }),
      post: async (path, body) => { if (path.endsWith("/result")) { results.push(body.status); throw new Error("HTTP 400: status is required"); } },
      heartbeatMs: 1000, resultRetryMs: [5, 5, 5],
    });
    q.add({ scanId: 12, siteUrl: "https://a.com", items: [] });
    await new Promise((r) => setTimeout(r, 80));
    // the done result once, then the one "failed" fallback (also refused, also not retried)
    assert.deepStrictEqual(results, ["done", "failed"]);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
