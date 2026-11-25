"use strict";
// node --test lib/ted/doc-gen/doc-gen.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { createDocGen, missingKeys } = require(".");

const template = {
  type: "brand-guide", title: "Client Brand Guidelines",
  sections: [
    { n: 1, title: "Business Snapshot", purpose: "Facts", fields: [
      { key: "s1_brand_dba_name", label: "Brand / DBA name", hint: "Exact spelling" },
      { key: "s1_phone_number_s", label: "Phone number(s)", hint: "Main line" }] },
    { n: 13, title: "Sign-off", purpose: "Approval", fields: [{ key: "s13_completed_by_name", label: "Completed by", hint: "", manual: true }] },
  ],
};

const work = {
  docId: 7, type: "brand-guide", version: 1, template,
  client: { id: 2341, name: "Skinsculpt Aesthetics", website: "https://skinsculpt.example" },
  form: { parts: [{ part: 1, partTitle: "Basics", responses: [{ question: "Business name", answer: "Skinsculpt Aesthetics", section: false }] }] },
  koc: { notes: [{ author: "Linda", at: "2026-10-16", html: "<p>Clean clinical luxury.</p>" }], files: [] },
};

function fakes() {
  const reports = [];
  const calls = [];
  const d = {
    tedFetchJson: async (p, init) => {
      if (p.endsWith("/work")) return work;
      reports.push(JSON.parse(init.body));
      return { ok: true };
    },
    tedFetchRaw: async () => ({ status: 404, body: Buffer.from("") }),
    fetchLiveHtml: async (url) => url.endsWith("/about-us")
      ? { status: 200, html: "<h1>About</h1><p>Founded by Dr. Lee</p>" }
      : { status: 200, html: '<a href="/about-us">About</a><a href="/blog/x">Blog</a><p>Welcome to Skinsculpt</p>' },
    pageText: (h) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    // Turn 1 leaves the phone out; the repair turn fills it as an assumed value.
    claude: async (parts, opts) => {
      calls.push(parts[0].text);
      const dir = opts.addDir;
      const out = path.join(dir, "out", "result.json");
      if (calls.length === 1) {
        assert.ok(fs.existsSync(path.join(dir, "BRIEF.md")));
        assert.match(fs.readFileSync(path.join(dir, "inputs", "onboarding-form.md"), "utf8"), /Business name\*\*: Skinsculpt/);
        assert.match(fs.readFileSync(path.join(dir, "inputs", "koc-notes.md"), "utf8"), /Clean clinical luxury/);
        assert.equal(fs.readdirSync(path.join(dir, "inputs", "website")).length, 2);
        fs.writeFileSync(out, JSON.stringify({ summary: "From form and KOC", fields: {
          s1_brand_dba_name: { value: "Skinsculpt Aesthetics", source: "Onboarding form", confidence: "high", assumed: false } } }));
      } else {
        assert.match(fs.readFileSync(path.join(dir, "out", "MISSING.md"), "utf8"), /s1_phone_number_s/);
        fs.writeFileSync(out, JSON.stringify({ fields: {
          s1_phone_number_s: { value: "Confirm the main phone number with the client", source: "Best guess", confidence: "low", assumed: true } } }));
      }
      return "written";
    },
  };
  return { d, reports, calls };
}

test("fills the template, repairs empty fields and reports done to TED", async () => {
  const { d, reports, calls } = fakes();
  const g = createDocGen(d);
  assert.deepEqual(g.accept({ docId: 7 }), { jobId: "docgen-7" });
  assert.equal(g.accept({ docId: 7 }).already, true);
  while (g.running().length) await new Promise((r) => setTimeout(r, 10));

  assert.equal(calls.length, 2);
  const done = reports.at(-1);
  assert.equal(done.status, "done");
  assert.equal(done.fields.s1_brand_dba_name.value, "Skinsculpt Aesthetics");
  assert.equal(done.fields.s1_phone_number_s.assumed, true);
  assert.ok(!("s13_completed_by_name" in done.fields));
  assert.ok(reports.slice(0, -1).every((r) => r.status === "generating"));
});

test("a run that cannot read its work fails in TED instead of hanging", async () => {
  const reports = [];
  const g = createDocGen({
    tedFetchJson: async (p, init) => { if (p.endsWith("/work")) throw new Error("HTTP 409: approved"); reports.push(JSON.parse(init.body)); return {}; },
    tedFetchRaw: async () => ({ status: 404 }), fetchLiveHtml: async () => ({}), pageText: (h) => h, claude: async () => "",
  });
  g.accept({ docId: 9 });
  while (g.running().length) await new Promise((r) => setTimeout(r, 10));
  assert.equal(reports.at(-1).status, "failed");
  assert.match(reports.at(-1).error, /409/);
});

test("seo strategy: uses its own brief, skips the strategist's manual fields and reports done", async () => {
  const seo = {
    type: "seo-strategy", title: "SEO Strategy & Implementation Plan",
    sections: [
      { n: 1, title: "Strategy Objectives", purpose: "Goals", fields: [
        { key: "s1_revenue_priority_service_order", label: "Revenue-priority service order", hint: "Highest first" }] },
      { n: 2, title: "Key Performance Indicators", purpose: "Baseline", fields: [
        { key: "s2_kpi_baseline", label: "KPI baseline", hint: "GA4 / GSC", manual: true }] },
    ],
  };
  const reports = [];
  let brief = "";
  const g = createDocGen({
    tedFetchJson: async (p, init) => {
      if (p.endsWith("/work")) return { ...work, docId: 8, type: "seo-strategy", template: seo };
      reports.push(JSON.parse(init.body));
      return { ok: true };
    },
    tedFetchRaw: async () => ({ status: 404, body: Buffer.from("") }),
    fetchLiveHtml: async () => ({ status: 200, html: "<p>Welcome</p>" }),
    pageText: (h) => h.replace(/<[^>]+>/g, " ").trim(),
    claude: async (parts, opts) => {
      brief = fs.readFileSync(path.join(opts.addDir, "BRIEF.md"), "utf8");
      fs.writeFileSync(path.join(opts.addDir, "out", "result.json"), JSON.stringify({ summary: "From KOC", fields: {
        s1_revenue_priority_service_order: { value: "1. Weight loss; 2. Fillers", source: "KOC notes", confidence: "high", assumed: false } } }));
      return "written";
    },
  });
  g.accept({ docId: 8 });
  while (g.running().length) await new Promise((r) => setTimeout(r, 10));
  assert.match(brief, /SEO Strategy & Implementation Plan/);
  const done = reports.at(-1);
  assert.equal(done.status, "done");
  assert.equal(done.fields.s1_revenue_priority_service_order.value, "1. Weight loss; 2. Fillers");
  assert.ok(!("s2_kpi_baseline" in done.fields));
});

test("manual fields never count as missing; bad ids are refused", () => {
  assert.deepEqual(missingKeys(template, { fields: { s1_brand_dba_name: { value: "x" } } }), ["s1_phone_number_s"]);
  assert.throws(() => createDocGen({}).accept({ docId: "abc" }), /docId is required/);
});

test("site map: inventories the live sitemap, repairs rows with empty required cells, reports rows", async () => {
  const smTemplate = { type: "site-map", layout: "table", columns: [{ key: "menu" }, { key: "status" }, { key: "keywords" }, { key: "newHeader" }, { key: "newMeta" }], sections: [] };
  const reports = [];
  const calls = [];
  const html = {
    "https://skin.example/wp-sitemap.xml": '<sitemapindex><sitemap><loc>https://skin.example/wp-sitemap-posts-page-1.xml</loc></sitemap><sitemap><loc>https://skin.example/wp-sitemap-posts-post-1.xml</loc></sitemap></sitemapindex>',
    "https://skin.example/wp-sitemap-posts-page-1.xml": "<urlset><url><loc>https://skin.example/</loc></url><url><loc>https://skin.example/botox/</loc></url></urlset>",
    "https://skin.example/wp-sitemap-posts-post-1.xml": "<urlset><url><loc>https://skin.example/blog/a/</loc></url><url><loc>https://skin.example/blog/b/</loc></url></urlset>",
    "https://skin.example/": '<title>Home</title><meta name="description" content="Fresno medspa"><h1>Welcome to Skin</h1>',
    "https://skin.example/botox/": "<title>Botox</title><h1>Botox in Fresno</h1>",
  };
  const g = createDocGen({
    tedFetchJson: async (p, init) => {
      if (p.endsWith("/work")) return { docId: 8, type: "site-map", template: smTemplate, client: { id: 1, website: "https://skin.example" }, form: {}, koc: {} };
      reports.push(JSON.parse(init.body));
      return {};
    },
    tedFetchRaw: async () => ({ status: 404 }),
    fetchLiveHtml: async (u) => (html[u.split("?")[0]] ? { status: 200, html: html[u.split("?")[0]] } : { status: 404 }),
    pageText: (h) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    claude: async (parts, opts) => {
      calls.push(1);
      const dir = opts.addDir;
      const inv = fs.readFileSync(path.join(dir, "inputs", "site-pages.md"), "utf8");
      assert.match(inv, /\| https:\/\/skin\.example\/ \| Welcome to Skin \| Home \| Fresno medspa \|/);
      assert.match(inv, /Botox in Fresno/);
      assert.match(inv, /Blog posts: 2/);
      const row = { menu: "Home", status: "Existing", keywords: "medspa in Fresno, CA", newHeader: "Medspa in Fresno", newMeta: "…" };
      const rows = calls.length === 1 ? [row, { menu: "Botox", status: "Existing", keywords: "Botox in Fresno, CA" }]
        : [row, { menu: "Botox", status: "Existing", keywords: "Botox in Fresno, CA", newHeader: "Botox in Fresno, CA", newMeta: "Book Botox…" }];
      if (calls.length === 2) assert.match(fs.readFileSync(path.join(dir, "out", "MISSING.md"), "utf8"), /row 2 \(Botox\): newHeader, newMeta/);
      fs.writeFileSync(path.join(dir, "out", "result.json"), JSON.stringify({ summary: "2 pages", rows }));
      return "written";
    },
  });
  g.accept({ docId: 8 });
  while (g.running().length) await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls.length, 2);
  const done = reports.at(-1);
  assert.equal(done.status, "done");
  assert.equal(done.rows.length, 2);
  assert.equal(done.rows[1].newHeader, "Botox in Fresno, CA");
  assert.ok(!("fields" in done));
  assert.match(reports.find((r) => /inventoried/.test(r.progress || "")).progress, /2 live page\(s\) inventoried/);
});

test("a Blog Topics table requires its own columns, not the Site Map's", () => {
  const blog = { type: "blog-topics", layout: "table", columns: [{ key: "topic" }, { key: "keyword" }, { key: "angle" }, { key: "supports" }] };
  assert.deepStrictEqual(missingKeys(blog, { rows: [{ topic: "How long does Botox last?", keyword: "how long does botox last", angle: "a", supports: "Botox" }] }), []);
  assert.deepStrictEqual(missingKeys(blog, { rows: [{ topic: "Filler aftercare", keyword: "", angle: "a", supports: "Fillers" }] }), ["row 1 (Filler aftercare): keyword"]);
});

test("every project plan section TED sends has a brief", () => {
  for (const f of ["BRAND_GUIDE.md", "SITE_MAP.md", "SEO_STRATEGY.md", "PAID_MEDIA.md", "CONTENT_BRIEF.md", "BLOG_TOPICS.md", "CLIENT_STRATEGY.md"]) {
    assert.ok(fs.existsSync(path.join(__dirname, f)), f);
  }
});

test("client strategy: a field left empty and flagged assumed is an answer, not a gap", () => {
  const t = { type: "client-strategy", sections: [{ fields: [{ key: "budget_total" }, { key: "practice_name" }, { key: "city" }] }] };
  const r = { fields: { budget_total: { value: "", assumed: true, note: "Needs DMS Input" }, practice_name: { value: "Vitality" }, city: { value: "" } } };
  assert.deepEqual(missingKeys(t, r), ["city"]);
  // Other documents still repair an empty field even when it is flagged assumed.
  assert.deepEqual(missingKeys({ ...t, type: "brand-guide" }, r), ["budget_total", "city"]);
});

test("client strategy brief names every field of TED's template", () => {
  const brief = fs.readFileSync(path.join(__dirname, "CLIENT_STRATEGY.md"), "utf8");
  for (const k of ["budget_total", "budget_google", "budget_meta", "sample_line", "voice_word_1", "service_page_count", "listings_count"]) {
    assert.ok(brief.includes(k), k);
  }
});

test("project plan fill: an open answer is not a gap, a missing key is", () => {
  const t = { type: "project-plan-fill", sections: [{ fields: [{ key: "4:services:1:6" }, { key: "5:providers:zoe:1" }, { key: "9:blog:1:1" }] }] };
  const r = { fields: { "4:services:1:6": { value: "", status: "open", note: "no price in any source" }, "5:providers:zoe:1": { value: "ENT", status: "confirmed" } } };
  assert.deepEqual(missingKeys(t, r), ["9:blog:1:1"]);
});

test("project plan fill has its brief, and the brief forbids invented prices and asks for quotes", () => {
  const brief = fs.readFileSync(path.join(__dirname, "PROJECT_PLAN_FILL.md"), "utf8");
  assert.match(brief, /Never invent/);
  assert.match(brief, /quote/);
  assert.match(brief, /KOC wins/);
});
