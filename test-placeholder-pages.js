// An empty placeholder page ("We're preparing this page") is never a built page.
// Magnolia Family Medicine, 12 Nov 2026: /in-house-labs/, /ultrasound/ and 6 more were stubs on the beta site
// while the live site had them with real content. The scan said "Built", the theme migration re-skinned the
// stubs and the builders skipped them as "already on the beta site". These cases are those pages.

const assert = require("assert");
const P = require("./lib/placeholder");
const { scanSite } = require("./lib/coverage/scan");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

// The stub as the beta site renders it: full header and footer, a title banner, one line of body text.
const chrome = (body) => `<!doctype html><html><head><title>In - Magnolia</title></head><body>`
  + `<header><nav>${"Home Services X-Rays Ultrasound In-House Labs DOT Physicals Concierge Medicine Contact ".repeat(4)}</nav></header>`
  + `<main>${body}</main><footer>${"Magnolia Family Medicine Stonewall LA call us today hours address ".repeat(4)}</footer></body></html>`;
const STUB = chrome(`<h1>In</h1><p>We&#8217;re preparing this page. In the meantime, contact Magnolia Family Medicine below and we'll be glad to help.</p>`);
const REAL = chrome(`<h1>In-House Labs</h1><p>${"A blood test could reveal or rule out serious medical issues, and our in-house lab services in Stonewall give results fast. ".repeat(5)}</p>`);

(async () => {
  console.log("\nspotting the stub");
  await t("the stub is a placeholder, with the apostrophe as an entity, curly or straight", () => {
    assert.ok(P.isPlaceholderHtml(STUB));
    assert.ok(P.isPlaceholderHtml("We’re preparing this page"));
    assert.ok(P.isPlaceholderHtml("We're preparing this page"));
  });
  await t("a real page is not", () => assert.ok(!P.isPlaceholderHtml(REAL)));
  await t("the header and footer do not count as content: the stub's body is a line", () => {
    assert.ok(P.bodyWords(STUB) < P.MIN_BODY_WORDS, `stub body ${P.bodyWords(STUB)} words`);
    assert.ok(P.bodyWords(REAL) >= P.MIN_BODY_WORDS, `real body ${P.bodyWords(REAL)} words`);
  });
  await t("a built page that is still the stub, or has an empty body, is refused", () => {
    assert.match(P.emptyPageProblem(STUB), /placeholder/);
    assert.match(P.emptyPageProblem(chrome("<h1>In-House Labs</h1><p>Coming soon.</p>")), /nearly empty/);
    assert.strictEqual(P.emptyPageProblem(REAL), "");
  });

  console.log("\nthe scan");
  const BETA = [
    { link: "https://beta.test/", title: { rendered: "Home" }, status: "publish" },
    { link: "https://beta.test/in-house-labs/", title: { rendered: "In" }, status: "publish" },
    { link: "https://beta.test/x-rays/", title: { rendered: "X-Rays" }, status: "publish" },
  ];
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/wp-json/wp/v2/pages")) return { ok: true, text: async () => (u.includes("page=1") ? JSON.stringify(BETA) : "[]") };
    if (u === "https://beta.test/in-house-labs/") return { ok: true, text: async () => STUB };
    if (u === "https://beta.test/x-rays/") return { ok: true, text: async () => REAL.replace(/In-House Labs/g, "X-Rays") };
    return { ok: true, text: async () => `<title>${u.split("/").filter(Boolean).pop() || "home"}</title>` };
  };
  const crawl = async () => ({ origin: "https://live.test", discoveredVia: "sitemap",
    pages: [{ path: "/", source: "page" }, { path: "/in-house-labs", source: "page" }, { path: "/x-rays", source: "page" }] });
  const row = (path, o) => ({ path, title: path, kind: "page", category: "Treatments", group: "", status: "missing", betaPath: "", note: "", ...o });
  let sent = "";
  // Claude sees the stub's banner heading and calls it built, as it did on Magnolia.
  const { result, totals } = await scanSite({ liveUrl: "https://live.test", betaUrl: "https://beta.test/", crawl,
    callJSON: async (parts) => { sent = parts[0].text; return { pages: [
      row("/", { category: "Core", status: "built", betaPath: "/" }),
      row("/in-house-labs", { status: "built", betaPath: "/in-house-labs/" }),
      row("/x-rays", { status: "built", betaPath: "/x-rays/" }),
    ], betaOnly: [], notes: [] }; } });
  const by = (p) => result.rows.find((r) => r.path === p);

  await t("a live page whose beta page is only the stub is not built: it is missing and marked empty", () => {
    const r = by("/in-house-labs");
    assert.strictEqual(r.status, "missing");
    assert.strictEqual(r.placeholder, true);
    assert.strictEqual(r.placeholderPath, "/in-house-labs/");
    assert.strictEqual(r.betaPath, "");
    assert.match(r.note, /Page is empty/);
  });
  await t("a real beta page stays built", () => {
    assert.strictEqual(by("/x-rays").status, "built");
    assert.ok(!by("/x-rays").placeholder);
  });
  await t("the coverage counts the stub as not started", () => {
    assert.strictEqual(totals.real.built, 2);
    assert.strictEqual(totals.real.missing, 1);
  });
  await t("the stub is not listed as a beta-only page", () => {
    assert.ok(!(result.betaOnly || []).some((b) => b.path === "/in-house-labs/"));
  });
  await t("the notes name the empty pages", () => {
    assert.ok((result.notes || []).some((n) => /empty on the beta site/.test(n) && n.includes("/in-house-labs")));
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
