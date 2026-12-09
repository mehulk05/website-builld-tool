"use strict";
// Twin Cities Periodontics re-ship, 9 Dec 2026 (restyle-ship-1796797371127): what the beta showed after it.
const assert = require("assert");

const tests = [];
const t = (name, fn) => tests.push([name, fn]);

t("an old service Page whose folder is gone and still answers 200 is reported; a redirect or 404 is not", async () => {
  const SP = require("./lib/gitops/servicePortfolio");
  const status = { "gum-disease-treatment": 200, "dental-implants": 301, "bone-grafting": 404 };
  const seen = [];
  const fetchFn = async (u, init) => { seen.push([u, init.method, init.redirect]); return { status: status[u.split("/").slice(-2)[0]] }; };
  const live = await SP.oldPagesStillLive(Object.keys(status), "https://tcp.gogroth.com/", fetchFn);
  assert.deepStrictEqual(live, ["gum-disease-treatment"]);
  assert.deepStrictEqual(seen[0], ["https://tcp.gogroth.com/gum-disease-treatment/", "HEAD", "manual"]);
  assert.ok(/\/gum-disease-treatment\/.*Draft in wp-admin/.test(SP.describeLeftLive(live)));
  assert.deepStrictEqual(await SP.oldPagesStillLive(["x"], "", fetchFn), []);
});

t("a page the repo had and removed (trashed in wp-admin) is found from the branch's history", async () => {
  const SL = require("./lib/gitops/site-links");
  const seen = [];
  const fetchImpl = async (u, init) => { seen.push([u, init.headers.Authorization]); return { ok: true, json: async () => (/referring-doctors|referral-forms/.test(decodeURIComponent(u)) ? [{ sha: "a" }] : []) }; };
  assert.deepStrictEqual(await SL.removedPages("G99agency/tcp", "beta", ["referring-doctors", "brand-new", "referral-forms"], { token: "tk", fetchImpl }), ["referral-forms", "referring-doctors"]);
  assert.ok(seen.every(([u, a]) => u.includes("sha=beta") && a === "Bearer tk"), JSON.stringify(seen));
  assert.deepStrictEqual(await SL.removedPages("G99agency/tcp", "beta", ["x"], { fetchImpl: async () => { throw new Error("offline"); } }), []);
});

t("no placeholder page for a page removed on purpose; a page never made still gets one", async () => {
  const fs = require("fs"), os = require("os"), path = require("path");
  const SS = require("./lib/gitops/siteStandard");
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "ph-removed-"));
  const menus = { menus: [{ slug: "main", items: [
    { source_id: 1, parent_source_id: 0, title: "Referring Doctors", url: "{{SITE_URL}}/referring-doctors/", type: "custom" },
    { source_id: 2, parent_source_id: 0, title: "Financing", url: "{{SITE_URL}}/financing/", type: "custom" }] }] };
  const files = new Map([["resources/menus.json", JSON.stringify(menus)]]);
  const made = SS.placeholderPages(files, repo, { businessName: "TCP", removed: ["referring-doctors"] });
  assert.deepStrictEqual(made, ["financing"]);
  assert.ok(!files.has("resources/pages/referring-doctors/resource.json"));
  fs.rmSync(repo, { recursive: true, force: true });
});

t("'Our Doctors' links to the home page's doctors section, not the live site's 'Referring Doctors'", async () => {
  const fs = require("fs"), os = require("os"), path = require("path");
  const RP = require("./lib/gitops/restylePrep");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anchors-"));
  const nav = '<header><nav><ul><li><a href="about.html">About Us</a></li><li><a href="doctors.html">Our Doctors</a></li><li><a href="refer.html">Referring Doctors</a></li></ul></nav></header>';
  fs.writeFileSync(path.join(dir, "index.html"), `<html><body>${nav}<main><section id="doctors"><h2>Our doctors</h2></section></main></body></html>`);
  fs.writeFileSync(path.join(dir, "about.html"), `<html><body>${nav}<main><h1>About</h1></main></body></html>`);
  RP.prepareRestylePages(dir, [{ slug: "home", file: "index.html" }, { slug: "about", file: "about.html" }], {
    renames: { about: { slug: "about-us" } }, liveLinks: [{ label: "Referring Doctors", path: "/referring-doctors/" }] });
  const about = fs.readFileSync(path.join(dir, "about.html"), "utf8");
  assert.ok(about.includes('href="/#doctors">Our Doctors'), about.match(/<nav>.*<\/nav>/s)[0]);
  assert.ok(about.includes('href="/referring-doctors/">Referring Doctors'), "a link that says Referring Doctors still goes there");
  fs.rmSync(dir, { recursive: true, force: true });
});

t("a menu link to a Portfolio item points at the item itself, not the address an earlier build expected", async () => {
  const fs = require("fs"), os = require("os"), path = require("path");
  const SL = require("./lib/gitops/site-links");
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "bind-"));
  const put = (rel, o) => { const f = path.join(repo, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o)); };
  put("resources/astra-portfolios/dental-implants/resource.json", { slug: "dental-implants", title: "Dental Implants", type: "astra-portfolio",
    git_id: "astra-portfolio-dental-implants-g99gen", status: "publish", public_url: "{{SITE_URL}}/portfolio/dental-implants/" });
  const files = new Map([["resources/menus.json", JSON.stringify({ menus: [{ slug: "main", items: [
    { source_id: 1, parent_source_id: 0, title: "Dental Implants", url: "{{SITE_URL}}/dental-implants/", type: "custom", object: "custom" }] }] })]]);
  SL.fixLinks(files, repo, {});
  const it = JSON.parse(files.get("resources/menus.json")).menus[0].items[0];
  assert.deepStrictEqual([it.type, it.object, it.object_git_id, it.object_slug], ["post_type", "astra-portfolio", "astra-portfolio-dental-implants-g99gen", "dental-implants"]);
  fs.rmSync(repo, { recursive: true, force: true });
});

(async () => {
  let pass = 0, fail = 0;
  for (const [name, fn] of tests) {
    try { await fn(); pass++; console.log("  ok   " + name); }
    catch (e) { fail++; console.log("  FAIL " + name + "\n       " + String(e.stack || e).split("\n").slice(0, 4).join("\n       ")); }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
