// Native widgets over code (Twin Cities Periodontics review, Dec 2026): dialogs become Elementor Popups, graphics /
// tables / maps in html widgets are reported, and sections get tablet/phone padding.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const SS = require("./lib/gitops/siteStandard");
const { lintDoc, htmlNotAllowed } = require("./lib/gitops/elementor-agent/lint");
const { autofixDoc } = require("./lib/gitops/elementor-agent/autofix");

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); console.log(`  ok   ${name}`); pass++; } catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; } };
const w = (id, widgetType, settings) => ({ id, elType: "widget", widgetType, settings, elements: [] });
const box = (id, settings, elements) => ({ id, elType: "container", settings, elements });

const aboutDoc = () => ({ elements: [
  box("c1", { _title: "Team" }, [w("h1", "heading", { title: "Anthony Skinner" }), w("b1", "button", { text: "Read bio", link: { url: "#g99-popup:bio-anthony-skinner" } }),
    w("b2", "button", { text: "Read bio", link: { url: "#g99-popup:bio-missing" } })]),
  box("p1", { _title: "Popup: Anthony Skinner bio", g99_popup: "bio-anthony-skinner", boxed_width: { unit: "px", size: 680 } }, [w("t1", "text-editor", { editor: "<p>Dr. Skinner…</p>" })]),
] });

t("a dialog container becomes a popup template; its button opens it; the page keeps only the team section", () => {
  const files = new Map([["resources/pages/about/elementor.json", JSON.stringify(aboutDoc())]]);
  const r = SS.dialogPopups(files, null);
  const page = JSON.parse(files.get("resources/pages/about/elementor.json"));
  assert.deepStrictEqual(page.elements.map((e) => e.id), ["c1"]);
  const res = JSON.parse(files.get("resources/templates/g99-popup-about-bio-anthony-skinner/resource.json"));
  assert.strictEqual(res.elementor_template_type, "popup");
  assert.deepStrictEqual([res.git_id, res.g99_popup_page], ["template-g99-popup-about--bio-anthony-skinner", "about"]);
  assert.ok(res.wp_post_id >= 991010, String(res.wp_post_id));
  const tpl = JSON.parse(files.get("resources/templates/g99-popup-about-bio-anthony-skinner/elementor.json"));
  assert.strictEqual(tpl.document_settings.width.size, 680);
  assert.ok(!("g99_popup" in tpl.elements[0].settings));
  const b1 = page.elements[0].elements[1].settings;
  assert.ok(/name="popup"/.test(b1.__dynamic__.link) && b1.__dynamic__.link.includes(encodeURIComponent(`"popup":"${res.wp_post_id}"`)), b1.__dynamic__.link);
  assert.ok(b1.link.url.startsWith("#elementor-action"));
  assert.strictEqual(page.elements[0].elements[2].settings.link.url, "", "a link to a popup the page does not have is taken off");
  assert.ok(r.notes[0].includes("1 dialog(s) as Elementor Popups") && r.warnings.some((x) => /bio-missing/.test(x)), JSON.stringify(r));
});

t("a page's own popup survives a ship of that page only (shipScope), another page's does not", () => {
  const files = new Map([["resources/pages/about/elementor.json", "{}"], ["resources/templates/g99-popup-about--bio-a/resource.json", "{}"],
    ["resources/templates/g99-popup-contact--map/resource.json", "{}"], ["resources/templates/g99-header/elementor.json", "{}"]]);
  SS.shipScope(files, new Map(), { pages: [{ slug: "about" }] }, null);
  assert.ok(files.has("resources/templates/g99-popup-about--bio-a/resource.json"));
  assert.ok(!files.has("resources/templates/g99-popup-contact--map/resource.json"));
  assert.ok(!files.has("resources/templates/g99-header/elementor.json"));
});

t("a popup under the new name (as WordPress names it) belongs to its page too", () => {
  const files = new Map([["resources/pages/about-us/elementor.json", "{}"],
    ["resources/templates/g99-popup-about-us-bio-a/resource.json", JSON.stringify({ g99_popup_page: "about-us" })],
    ["resources/templates/g99-popup-contact-map/resource.json", JSON.stringify({ g99_popup_page: "contact" })]]);
  SS.shipScope(files, new Map(), { pages: [{ slug: "about", wpSlug: "about-us" }] }, null);
  assert.ok(files.has("resources/templates/g99-popup-about-us-bio-a/resource.json"));
  assert.ok(!files.has("resources/templates/g99-popup-contact-map/resource.json"));
});

// Twin Cities Periodontics, 9 Dec 2026: the ship wrote g99-popup-about-us--bio-x, WordPress named the post
// g99-popup-about-us-bio-x, the admin sync exported it there, and the next deploy made six "-2" copies.
t("a re-ship updates the site's popup: WordPress's folder name, the site's git_id and post ID, the old folder removed", () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "pop-"));
  const put = (rel, o) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), JSON.stringify(o)); };
  put("resources/templates/g99-popup-about--bio-anthony-skinner/resource.json", { git_id: "template-g99-popup-about--bio-anthony-skinner", wp_post_id: 991234 });
  put("resources/templates/g99-popup-about-bio-anthony-skinner/resource.json", { git_id: "template-g99-popup-about-bio-anthony-skinner-r2", wp_post_id: 991999 });
  const files = new Map([["resources/pages/about/elementor.json", JSON.stringify(aboutDoc())]]);
  const r = SS.dialogPopups(files, repo);
  const res = JSON.parse(files.get("resources/templates/g99-popup-about-bio-anthony-skinner/resource.json"));
  assert.deepStrictEqual([res.git_id, res.wp_post_id], ["template-g99-popup-about--bio-anthony-skinner", 991234], "the post the site has, by its git_id");
  assert.deepStrictEqual(r.removeDirs, ["resources/templates/g99-popup-about--bio-anthony-skinner"]);
  assert.ok(![...files.keys()].some((k) => k.includes("--bio")));
  fs.rmSync(repo, { recursive: true, force: true });
});

t("html widgets: a graphic, a table and a Google map are reported; forms and other embeds are fine", () => {
  assert.ok(/graphic/.test(htmlNotAllowed('<div class="curve"><svg viewBox="0 0 55 16"><path/></svg></div>')));
  assert.ok(/graphic/.test(htmlNotAllowed('<img src="https://x/a.svg">')));
  assert.ok(/table/.test(htmlNotAllowed("<table><tr><td>Scaling</td></tr></table>")));
  assert.ok(/google_maps/.test(htmlNotAllowed('<iframe src="https://www.google.com/maps/embed?pb=x"></iframe>')));
  assert.strictEqual(htmlNotAllowed('<div class="g99-form-embed"><script src="https://growth99.com/assets/js/x.js"></script></div>'), "");
  assert.strictEqual(htmlNotAllowed('<iframe src="https://booking.example.com/widget"></iframe>'), "");
  const r = lintDoc({ elements: [box("c1", {}, [w("h1", "html", { html: "<svg viewBox='0 0 1 1'></svg>" })])] });
  assert.deepStrictEqual(r.problems, [], "reported, never a gate");
  assert.strictEqual(r.htmlDisallowed.length, 1);
});

t("responsive coverage is counted: sections without phone padding, rows without a phone direction", () => {
  const doc = { elements: [
    box("s1", { padding_mobile: {} }, [box("r1", { flex_direction: "row", flex_direction_mobile: "column" }, [box("a", { width: {} }, []), box("b", { width: {} }, [])])]),
    box("s2", {}, [box("r2", { flex_direction: "row" }, [box("c", { width: {} }, []), box("d", { width: {} }, [])])]),
  ] };
  const r = lintDoc(doc).responsive;
  assert.deepStrictEqual([r.sections, r.sectionsNoMobile, r.rows, r.rowsNoMobile], [2, 1, 2, 1]);
});

t("a section with desktop padding only gets tablet and phone padding scaled from it; one that sets them keeps them", () => {
  const pad = (t, r) => ({ unit: "px", top: String(t), right: String(r), bottom: String(t), left: String(r), isLinked: false });
  const doc = { elements: [box("s0000001", { padding: pad(120, 48) }, []), box("s0000002", { padding: pad(100, 40), padding_mobile: pad(10, 10) }, []), box("s0000003", { padding: pad(0, 0) }, [])] };
  autofixDoc(doc);
  const [a, b, c] = doc.elements.map((e) => e.settings);
  assert.deepStrictEqual([a.padding_tablet.top, a.padding_tablet.left, a.padding_mobile.top, a.padding_mobile.left], ["90", "32", "60", "20"]);
  assert.strictEqual(b.padding_mobile.top, "10", "the agent's own value stays");
  assert.ok(!("padding_mobile" in c) && !("padding_tablet" in c), "no padding, nothing to scale");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
