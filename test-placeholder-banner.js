// node test-placeholder-banner.js — a placeholder page an earlier ship made gets the page-title banner later.
// 2026-11-06: Drip Docx had 13 placeholders without it, so 13 of 24 pages showed no title (audit #8).
const fs = require("fs"), os = require("os"), path = require("path");
const { placeholderPages } = require("./lib/gitops/siteStandard");

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log("FAIL", name); } };
const repo = fs.mkdtempSync(path.join(os.tmpdir(), "ph-banner-"));
const put = (rel, o) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), JSON.stringify(o)); };
put("resources/templates/g99-page-title/resource.json", { slug: "g99-page-title", wp_post_id: 991000 });
put("resources/pages/faq/resource.json", { slug: "faq", g99_placeholder: true });
put("resources/pages/faq/elementor.json", { document_settings: {}, elements: [{ id: "c", elType: "container", elements: [] }] });
put("resources/pages/about/resource.json", { slug: "about" });
put("resources/pages/about/elementor.json", { document_settings: {}, elements: [{ id: "a", elType: "container", elements: [] }] });

const files = new Map();
const made = placeholderPages(files, repo, { businessName: "Test" });
const faq = files.has("resources/pages/faq/elementor.json") && JSON.parse(files.get("resources/pages/faq/elementor.json"));
ok("old placeholder is updated", made.includes("faq") && !!faq);
ok("banner is the first section", faq && JSON.stringify(faq.elements[0]).includes('"template_id":"991000"'));
ok("its own content is kept", faq && faq.elements[1].id === "c");
ok("theme title is hidden", faq && faq.document_settings.hide_title === "yes");
ok("a real page is left alone", !files.has("resources/pages/about/elementor.json"));

// Running again over the updated page adds nothing (one banner, not two).
const again = new Map([["resources/pages/faq/elementor.json", files.get("resources/pages/faq/elementor.json")]]);
placeholderPages(again, repo, {});
const n = (again.get("resources/pages/faq/elementor.json").match(/"template_id": ?"991000"/g) || []).length;
ok("second run does not add a second banner", n === 1);

fs.rmSync(repo, { recursive: true, force: true });
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
