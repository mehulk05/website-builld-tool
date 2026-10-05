// Whether a beta-site build may start from the client's existing site (lib/live-site-gate.js):
// missing or unreadable pauses the build for TED instead of building from a stand-in.
const assert = require("assert");
const { checkLiveSite, checkReference, isPrivateAddress, isLiveSiteReason, siteUrl, visibleWords, liveSiteText } = require("./lib/live-site-gate");

let pass = 0, fail = 0;
const pending = [];
const t = (name, fn) => pending.push((async () => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
})());

const page = (words, via = "browser") => ({ html: `<html><head><style>p{color:red}</style><script>var x = 1;</script></head><body><p>${Array.from({ length: words }, (_, i) => "word" + i).join(" ")}</p></body></html>`, via });

t("no existing website: paused as missing, nothing fetched", async () => {
  let called = false;
  const r = await checkLiveSite("  ", { fetchHtml: async () => { called = true; return page(100); } });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, "existing_site_missing");
  assert.strictEqual(called, false);
});

t("Sweetgrass: every reader fails -> unreadable, with the URL tried and the first line of the error", async () => {
  const err = new Error("reference site could not be read — direct fetch: fetch failed; browserless: not configured (BROWSERLESS_TOKEN); local browser: page.goto: net::ERR_SSL_VERSION_OR_CIPHER_MISMATCH at https://sweetgrassandsoul.ca/\nCall log:\n  - navigating");
  const r = await checkLiveSite("sweetgrassandsoul.ca", { fetchHtml: async () => { throw err; } });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, "existing_site_unreadable");
  assert.strictEqual(r.siteTried, "https://sweetgrassandsoul.ca");
  assert.ok(r.error.includes("ERR_SSL_VERSION_OR_CIPHER_MISMATCH"));
  assert.ok(!r.error.includes("Call log"), "only the first line goes to TED");
});

t("a rendered page with real text: ok", async () => {
  const r = await checkLiveSite("https://acme.com", { fetchHtml: async () => page(150) });
  assert.deepStrictEqual(r, { ok: true, url: "https://acme.com" });
});

t("a rendered page with no text at all: unreadable", async () => {
  const r = await checkLiveSite("https://acme.com", { fetchHtml: async () => page(0, "browserless") });
  assert.strictEqual(r.reason, "existing_site_unreadable");
  assert.strictEqual(r.error, "it has no text at all");
});

t("a raw (unrendered) fetch with little text is NOT paused: a JavaScript site reads fine in a browser", async () => {
  const r = await checkLiveSite("https://spa.example", { fetchHtml: async () => page(2, "fetch") });
  assert.strictEqual(r.ok, true);
});

t("script and style text never counts as page text", () => {
  assert.strictEqual(visibleWords("<script>alpha beta gamma</script><style>.a{b:c}</style><p>one two</p>"), 2);
});

t("reasons and helpers", () => {
  assert.ok(isLiveSiteReason("existing_site_missing"));
  assert.ok(isLiveSiteReason("existing_site_unreadable"));
  assert.ok(!isLiveSiteReason("missing_target"));
  assert.strictEqual(siteUrl("x.com"), "https://x.com");
  assert.strictEqual(siteUrl("http://x.com"), "http://x.com");
  assert.strictEqual(siteUrl(""), "");
  assert.ok(liveSiteText("existing_site_unreadable", "https://x.com").includes("could not be read"));
  assert.strictEqual(liveSiteText("existing_site_missing"), "no existing website was given");
});

t("a site that never answers counts as unreadable after the timeout, not a hung build", async () => {
  const r = await checkLiveSite("https://slow.example", { fetchHtml: () => new Promise(() => {}), timeoutMs: 50 });
  assert.strictEqual(r.reason, "existing_site_unreadable");
  assert.ok(/did not answer/.test(r.error));
});

const publicLookup = async () => [{ address: "93.184.216.34" }];
t("reference: a public site that reads is accepted", async () => {
  const r = await checkReference("www.ruma.com", { fetchHtml: async () => page(80), lookup: publicLookup });
  assert.deepStrictEqual(r, { ok: true, url: "https://www.ruma.com" });
});
t("reference: credentials, local names and private resolutions are refused before any fetch", async () => {
  let fetched = 0;
  const fetchHtml = async () => { fetched++; return page(80); };
  for (const [url, lookup] of [
    ["https://user:pw@ruma.com", publicLookup],
    ["http://localhost:8080", publicLookup],
    ["http://admin.localhost", publicLookup],
    ["https://intranet.internal", publicLookup],
    ["https://127.0.0.1.nip.io", async () => [{ address: "127.0.0.1" }]],
    ["https://cgnat.example", async () => [{ address: "100.64.1.2" }]],
    ["https://meta.example", async () => [{ address: "169.254.169.254" }]],
    ["https://v6.example", async () => [{ address: "::ffff:10.0.0.1" }]],
    ["https://nowhere.invalid", async () => { throw new Error("ENOTFOUND"); }],
  ]) {
    const r = await checkReference(url, { fetchHtml, lookup });
    assert.strictEqual(r.ok, false, url);
  }
  assert.strictEqual(fetched, 0);
});
t("reference: a public site that cannot be read is refused, with why", async () => {
  const r = await checkReference("https://broken.example", { fetchHtml: async () => { throw new Error("ECONNRESET"); }, lookup: publicLookup });
  assert.strictEqual(r.ok, false);
  assert.ok(r.error.includes("ECONNRESET"));
});
t("private address ranges", () => {
  for (const ip of ["10.1.2.3", "172.20.0.1", "192.168.0.9", "127.0.0.1", "169.254.169.254", "100.100.0.1", "198.18.0.5", "0.0.0.0", "::1", "fd00::1", "fe80::1"]) {
    assert.ok(isPrivateAddress(ip), ip);
  }
  for (const ip of ["93.184.216.34", "8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700::1111"]) assert.ok(!isPrivateAddress(ip), ip);
});

Promise.all(pending).then(() => {
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
