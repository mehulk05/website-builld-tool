// Every beta site runs WP Portfolio and Hello Elementor, and its service pages are Portfolio items, not Pages
// (Yashwant, 23 Nov 2026). lib/gitops/sitePrereqs.js + lib/gitops/servicePortfolio.js.
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const PRE = require("./lib/gitops/sitePrereqs");
const SP = require("./lib/gitops/servicePortfolio");

let pass = 0, fail = 0;
const asyncTests = [];
const t = (name, fn) => {
  if (fn.constructor.name === "AsyncFunction") { asyncTests.push([name, fn]); return; }
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};

const ext = (pluginStatus, themeRows) => ({
  plugins: [{ file: "elementor/elementor.php", slug: "elementor", status: "active" },
    ...(pluginStatus ? [{ file: "astra-portfolio/astra-portfolio.php", slug: "astra-portfolio", status: pluginStatus }] : [])],
  themes: themeRows,
});

t("both active: the build goes ahead", () => {
  const s = PRE.checkPrereqs(ext("active", [{ stylesheet: "hello-elementor", status: "active", parent: null }]));
  assert.deepStrictEqual(s, { portfolio: "active", hello: "active", permalinkManager: "missing" });
  assert.strictEqual(PRE.blockingReason(s), "");
});
t("installed but off: the build goes ahead (the push switches them on)", () => {
  const s = PRE.checkPrereqs(ext("inactive", [{ stylesheet: "hello-elementor", status: "inactive" }, { stylesheet: "twentytwentyfive", status: "active" }]));
  assert.deepStrictEqual(s, { portfolio: "inactive", hello: "inactive", permalinkManager: "missing" });
  assert.strictEqual(PRE.blockingReason(s), "");
});
t("a Hello child theme that is active counts as Hello", () => {
  const s = PRE.checkPrereqs(ext("active", [{ stylesheet: "hello-elementor", status: "inactive" }, { stylesheet: "hello-elementor-child", status: "active", parent: "hello-elementor" }]));
  assert.strictEqual(s.hello, "active");
});
t("not installed: the build stops and names what is missing", () => {
  const s = PRE.checkPrereqs(ext(null, [{ stylesheet: "twentytwentyfive", status: "active" }]));
  assert.deepStrictEqual(s, { portfolio: "missing", hello: "missing", permalinkManager: "missing" });
  const why = PRE.blockingReason(s);
  assert.ok(/WP Portfolio/.test(why) && /Hello Elementor/.test(why) && /nothing was built/.test(why), why);
});
t("extensions.json unreadable: never blocks", () => {
  const s = PRE.checkPrereqs(null);
  assert.deepStrictEqual(s, { portfolio: "unknown", hello: "unknown", permalinkManager: "unknown" });
  assert.strictEqual(PRE.blockingReason(s), "");
});

t("the activator goes into the site's g99-control (the only tracked mu-plugin), once, with a version bump", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "g99pre-"));
  const main = path.join(dir, "web/app/mu-plugins/g99-control/g99-control.php");
  fs.mkdirSync(path.dirname(main), { recursive: true });
  fs.writeFileSync(main, "<?php\n/**\n * Plugin Name: G99 Control\n * Version: 1.10.0\n */\ndefine('G99_CONTROL_VERSION', '1.10.0');\nBootstrap::init();\n");
  const r = PRE.ensureRequiredPlugins(dir);
  assert.deepStrictEqual({ patched: r.patched, rel: r.rel }, { patched: true, rel: "web/app/mu-plugins/g99-control" });
  const php = fs.readFileSync(main, "utf8");
  assert.ok(php.includes("activate_plugin($plugin") && php.includes("'astra-portfolio/astra-portfolio.php'"));
  assert.ok(php.indexOf(PRE.MARKER) < php.indexOf("Bootstrap::init();"), "hook before the plugin boots");
  assert.ok(php.includes("Version: 1.10.1") && php.includes("'G99_CONTROL_VERSION', '1.10.1'"));
  assert.ok(!/deactivate_plugins\(|switch_theme\(|Plugin_Upgrader|download_url\(/.test(php), "activates only");
  assert.strictEqual(PRE.ensureRequiredPlugins(dir).patched, false, "second run: no change");
  assert.strictEqual(fs.readFileSync(main, "utf8"), php);
  assert.strictEqual(PRE.ensureRequiredPlugins(fs.mkdtempSync(path.join(os.tmpdir(), "g99pre-"))).patched, false, "no g99-control: nothing written");
});
t("site.json: Hello active and Elementor on for Portfolio items; a Hello child is kept", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "g99pre-"));
  fs.mkdirSync(path.join(dir, "resources"));
  const f = path.join(dir, "resources", "site.json");
  fs.writeFileSync(f, JSON.stringify({ blogname: "X", active_theme: "twentytwentyfive", elementor_post_types: ["page", "post"] }));
  assert.strictEqual(PRE.ensureHelloTheme(dir), true);
  let s = JSON.parse(fs.readFileSync(f, "utf8"));
  assert.strictEqual(s.active_theme, "hello-elementor");
  assert.deepStrictEqual(s.elementor_post_types, ["page", "post", "astra-portfolio"]);
  assert.strictEqual(s.blogname, "X");
  assert.strictEqual(PRE.ensureHelloTheme(dir), false, "second run changes nothing");
  fs.writeFileSync(f, JSON.stringify({ active_theme: "hello-elementor-child", elementor_post_types: ["page", "post", "astra-portfolio"] }));
  assert.strictEqual(PRE.ensureHelloTheme(dir), false);
});

// A push as the build makes it: core pages + two services, all under resources/pages/, and the menu.
const pushFiles = () => {
  const files = new Map();
  for (const [slug, title] of [["home", "Home"], ["services", "Services"], ["about", "About"], ["contact", "Contact"], ["botox", "Botox"], ["acne-scars", "Acne Scars"]]) {
    files.set(`resources/pages/${slug}/resource.json`, JSON.stringify({ schema_version: 1, git_id: `page-${slug}-g99gen`, type: "page", slug, title, status: "publish", page_template: "elementor_canvas" }));
    files.set(`resources/pages/${slug}/elementor.json`, JSON.stringify({ elements: [{ settings: { link: { url: "/botox/" }, editor: '<a href="{{SITE_URL}}/acne-scars/#faq">x</a>' } }] }));
    files.set(`resources/pages/${slug}/seo.json`, "{}");
  }
  files.set("resources/menus.json", JSON.stringify({ menus: [{ items: [
    { title: "Home", type: "post_type", object: "page", object_git_id: "page-home-g99gen", object_slug: "home" },
    { title: "Botox", type: "post_type", object: "page", object_git_id: "page-botox-g99gen", object_slug: "botox" },
  ] }] }));
  return files;
};

t("service pages move to resources/astra-portfolios; general pages stay Pages", () => {
  const files = pushFiles();
  const r = SP.moveServicesToPortfolio(files, ["home", "services", "about", "contact", "botox", "acne-scars"]);
  assert.deepStrictEqual(r.moved, ["botox", "acne-scars"]);
  for (const s of ["home", "services", "about", "contact"]) assert.ok(files.has(`resources/pages/${s}/resource.json`), s);
  for (const s of ["botox", "acne-scars"]) {
    assert.ok(![...files.keys()].some((k) => k.startsWith(`resources/pages/${s}/`)), `${s} left in pages`);
    const res = JSON.parse(files.get(`resources/astra-portfolios/${s}/resource.json`));
    assert.strictEqual(res.type, "astra-portfolio");
    assert.strictEqual(res.git_id, `astra-portfolio-${s}-g99gen`);
    assert.strictEqual(res.page_template, "elementor_canvas");
    assert.ok(files.has(`resources/astra-portfolios/${s}/elementor.json`) && files.has(`resources/astra-portfolios/${s}/seo.json`));
    assert.deepStrictEqual(JSON.parse(files.get(`resources/astra-portfolios/${s}/portfolio-item.json`)).meta, { "astra-portfolio-type": "page" });
  }
});
t("menu items follow the service page to its Portfolio item", () => {
  const files = pushFiles();
  SP.moveServicesToPortfolio(files, ["botox", "acne-scars"]);
  const items = JSON.parse(files.get("resources/menus.json")).menus[0].items;
  assert.deepStrictEqual({ o: items[0].object, g: items[0].object_git_id }, { o: "page", g: "page-home-g99gen" });
  assert.deepStrictEqual({ o: items[1].object, g: items[1].object_git_id }, { o: "astra-portfolio", g: "astra-portfolio-botox-g99gen" });
});
t("a re-build reuses the existing item's git_id and address, and links go to that address", () => {
  const files = pushFiles();
  const existing = (s) => (s === "botox" ? { git_id: "astra-portfolio-botox-1", public_url: "{{SITE_URL}}/services/botox/" } : null);
  SP.moveServicesToPortfolio(files, ["botox", "acne-scars"], { existing });
  const res = JSON.parse(files.get("resources/astra-portfolios/botox/resource.json"));
  assert.strictEqual(res.git_id, "astra-portfolio-botox-1");
  const home = files.get("resources/pages/home/elementor.json");
  assert.ok(home.includes('"url":"{{SITE_URL}}/services/botox/"'), home);
  assert.ok(home.includes("{{SITE_URL}}/services/acne-scars/#faq"), "new item: link to its /services/ address");
});
t("Permalink Manager: new items get services/<slug>; an item's existing URI and other entries are kept", () => {
  const files = pushFiles();
  const permalinks = { uris: { "astra-portfolio-botox-1": "treatments/botox", "page-about-g99gen": "about-us" }, redirects: { x: ["old"] } };
  const existing = (s) => (s === "botox" ? { git_id: "astra-portfolio-botox-1" } : null);
  SP.moveServicesToPortfolio(files, ["botox", "acne-scars"], { existing, permalinks });
  const p = JSON.parse(files.get("resources/permalinks.json"));
  assert.deepStrictEqual(p.uris, { "astra-portfolio-botox-1": "treatments/botox", "page-about-g99gen": "about-us", "astra-portfolio-acne-scars-g99gen": "services/acne-scars" });
  assert.deepStrictEqual(p.redirects, { x: ["old"] });
  assert.strictEqual(JSON.parse(files.get("resources/astra-portfolios/acne-scars/resource.json")).public_url, "{{SITE_URL}}/services/acne-scars/");
  const f2 = pushFiles();
  SP.moveServicesToPortfolio(f2, ["botox"]);
  assert.deepStrictEqual(JSON.parse(f2.get("resources/permalinks.json")).uris, { "astra-portfolio-botox-g99gen": "services/botox" });
});
t("nothing asked, or only general pages: nothing changes", () => {
  const files = pushFiles(), before = JSON.stringify([...files]);
  assert.deepStrictEqual(SP.moveServicesToPortfolio(files, []).moved, []);
  assert.deepStrictEqual(SP.moveServicesToPortfolio(files, ["home", "contact", "not-in-push"]).moved, []);
  assert.strictEqual(JSON.stringify([...files]), before);
});

t("Permalink Manager not active: /services/ only through a 301, so links use the real address (visitwellness, 24 Nov)", () => {
  for (const pm of ["missing", "inactive", "unknown"]) {
    const d = SP.decidePortfolio({ active: true, base: "portfolio", sitePlugin: "1.12.6" }, "active", "1.12.6", pm);
    assert.strictEqual(d.move, true);
    assert.strictEqual(d.linkBase, "portfolio", pm);
    assert.ok(/Permalink Manager/.test(d.warning), d.warning);
  }
  assert.strictEqual(SP.decidePortfolio({ active: true, base: "services", sitePlugin: "1.10.5" }, "active", "1.12.6", "missing").linkBase, "services", "items already served at /services/");
});
t("checkPrereqs reads Permalink Manager (free or Pro)", () => {
  const e = ext("active", [{ stylesheet: "hello-elementor", status: "active" }]);
  e.plugins.push({ file: "permalink-manager/permalink-manager.php", slug: "permalink-manager", status: "inactive" });
  assert.strictEqual(PRE.checkPrereqs(e).permalinkManager, "inactive");
  e.plugins[e.plugins.length - 1] = { file: "permalink-manager-pro/permalink-manager.php", status: "active" };
  assert.strictEqual(PRE.checkPrereqs(e).permalinkManager, "active");
});

// Fallback (Mehul, 23 Nov 2026): never move service pages to a post type the site does not have.
t("fallback: Portfolio not active on the site → pages stay Pages, with a warning", () => {
  const d = SP.decidePortfolio({ active: false, base: null, sitePlugin: "1.12.6" }, "active", "1.12.6");
  assert.strictEqual(d.move, false);
  assert.ok(/kept as Pages/.test(d.warning) && /not active/.test(d.warning), d.warning);
});
t("fallback: site unreachable → trust extensions.json only when it says active", () => {
  assert.strictEqual(SP.decidePortfolio({ active: null }, "active", "1.12.6").move, true);
  assert.strictEqual(SP.decidePortfolio({ active: null }, "inactive", "1.12.6").move, false);
  assert.strictEqual(SP.decidePortfolio({ active: null }, "unknown", "1.12.6").move, false);
  assert.ok(/not installed/.test(SP.decidePortfolio({ active: null }, "missing", "1").warning));
});
t("site plugin up to date → /services/ links, no warning", () => {
  assert.deepStrictEqual(SP.decidePortfolio({ active: true, base: "portfolio", sitePlugin: "1.12.6" }, "active", "1.12.6", "active"), { move: true, linkBase: "services", warning: "" });
  assert.strictEqual(SP.decidePortfolio({ active: true, base: "portfolio", sitePlugin: "1.13.0" }, "active", "1.12.6", "active").linkBase, "services");
});
t("site plugin behind the repo (mcptest3: 1.10.0 vs 1.12.6) → links to the item's real base, with a warning", () => {
  const d = SP.decidePortfolio({ active: true, base: "portfolio", sitePlugin: "1.10.0" }, "active", "1.12.6", "active");
  assert.strictEqual(d.move, true);
  assert.strictEqual(d.linkBase, "portfolio");
  assert.ok(/1\.10\.0/.test(d.warning) && /permalinks/.test(d.warning), d.warning);
  assert.strictEqual(SP.decidePortfolio({ active: true, base: "", sitePlugin: "1.10.0" }, "active", "1.12.6").linkBase, "", "items at /<slug>/ (mcptest1)");
  assert.strictEqual(SP.decidePortfolio({ active: true, base: null, sitePlugin: null }, "active", "1.12.6").linkBase, "portfolio", "unknown → WP Portfolio default");
  assert.deepStrictEqual(SP.decidePortfolio({ active: true, base: "services", sitePlugin: "1.10.5" }, "active", "1.12.6"), { move: true, linkBase: "services", warning: "" }, "Moon: items already at /services/");
});
t("linkBase decides the address written into links and public_url", () => {
  const files = pushFiles();
  SP.moveServicesToPortfolio(files, ["botox", "acne-scars"], { linkBase: "portfolio" });
  assert.strictEqual(JSON.parse(files.get("resources/astra-portfolios/acne-scars/resource.json")).public_url, "{{SITE_URL}}/portfolio/acne-scars/");
  assert.ok(files.get("resources/pages/home/elementor.json").includes('"url":"{{SITE_URL}}/portfolio/botox/"'));
  assert.deepStrictEqual(JSON.parse(files.get("resources/permalinks.json")).uris["astra-portfolio-botox-g99gen"], "services/botox", "permalinks.json still written for when the site updates");
  const f2 = pushFiles();
  SP.moveServicesToPortfolio(f2, ["botox"], { linkBase: "" });
  assert.ok(f2.get("resources/pages/home/elementor.json").includes('"url":"{{SITE_URL}}/botox/"'));
});
t("probePortfolio reads the type, the base and the site's plugin version", async () => {
  const fake = (map) => async (u) => { const k = Object.keys(map).find((p) => u.includes(p)); if (!k) throw new Error("down"); const v = map[k]; return { status: v.status || 200, json: async () => v.body }; };
  const p = await SP.probePortfolio("https://x.test/", fake({
    "/types/astra-portfolio": { status: 200 }, "/astra-portfolio?": { body: [{ link: "https://x.test/portfolio/a/" }] }, "deployment-status": { body: { plugin_version: "1.10.0" } } }));
  assert.deepStrictEqual(p, { active: true, base: "portfolio", sitePlugin: "1.10.0" });
  const q = await SP.probePortfolio("https://x.test", fake({ "/types/astra-portfolio": { status: 404 } }));
  assert.deepStrictEqual(q, { active: false, base: null, sitePlugin: null });
});

(async () => {
  for (const [name, fn] of asyncTests) { try { await fn(); console.log(`  ok   ${name}`); pass++; } catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; } }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
