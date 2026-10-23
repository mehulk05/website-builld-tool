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

test("manual fields never count as missing; bad ids are refused", () => {
  assert.deepEqual(missingKeys(template, { fields: { s1_brand_dba_name: { value: "x" } } }), ["s1_phone_number_s"]);
  assert.throws(() => createDocGen({}).accept({ docId: "abc" }), /docId is required/);
});
