// The one layout every QA and pre-release report is drawn in (lib/report-layout.js),
// as approved on TED task 92828 (2026-10-28; tables 2026-11-27): a count table, numbered to-dos with
// label / value rows and their screenshot, plain blocks for what needs nothing,
// passed checks as ticked lines.
const assert = require("assert");
const L = require("./lib/report-layout.js");

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); console.log(`  ok   ${name}`); pass++; } catch (e) { console.log(`  FAIL ${name}\n       ${e.message.slice(0, 600)}`); fail++; } };

const QA = L.render({
  title: "Readability & Visibility - ...: Needs attention",
  intro: ["7 pages checked.", "Must fix before launch: nothing. Should fix: 2 items. Needs verification: nothing."],
  blocks: [
    { head: true, name: "SHOULD FIX (2)", lines: [] },
    { name: "Text is hard to read", lines: ["Home - https://x.com/", "About - https://x.com/about/", "Seen at: computers and phones", "Element: the \"VISIT\" heading", "Screenshot: V1", "Action: Change the colour."] },
    { name: "Head cut off", lines: ["Home - https://x.com/", "Action: Move the focus point."] },
    { name: "Passed (2)", lines: ["No text covers a face.", "No text under 12 px."] },
  ],
  stamp: "Run 2026-10-28 - x",
  shots: [{ id: "V1", buf: Buffer.from("jpeg"), name: "V1-desktop.jpg" }],
});

t("the counts are a small table from the report's own levels, with what passed; 'Needs verification: 0' is left out", () => {
  assert.ok(QA.html.includes("<table><tr><th>&#10060; Must fix</th><th>&#9888;&#65039; Should fix</th><th>&#9745;&#65039; Passed</th></tr><tr><td>0</td><td>2</td><td>2</td></tr></table>"), QA.html);
  assert.ok(QA.text.includes("Must fix: 0  |  Should fix: 2  |  Passed: 2"), QA.text);
  assert.ok(!/Must fix before launch: nothing/.test(QA.html), "the sentence becomes the counts");
});
t("the title is the check's short name: the subtask already carries the long one", () => {
  assert.ok(QA.html.startsWith("<p><strong>Readability &amp; Visibility: &#10060; Needs attention</strong><br>7 pages checked.</p>"), QA.html.slice(0, 120));
  assert.strictEqual(L.shortTitle("WooCommerce - Store, Tax, Shipping & Payments Check: Passed"), "WooCommerce Store: Passed");
  assert.strictEqual(L.shortTitle("WooCommerce - Order Emails Check: Passed"), "WooCommerce Order Emails: Passed");
  assert.strictEqual(L.shortTitle("Favicon - Site Icon & Search Results Check: Fixed"), "Favicon: Fixed");
  assert.strictEqual(L.shortTitle("Pre-release checks: Beauty Co"), "Pre-release checks: Beauty Co");
});
t("a list is a real table: a header row, pages linked by their name, one Fix line under it", () => {
  const r = L.render({ title: "Image Optimization - Size Check: Needs attention", blocks: [
    { name: "Images to fix (2)", issue: true, fix: "Compress each under 150 KB.",
      table: { head: ["Image", "Problem", "Page"], rows: [["a.webp", "253 KB", { text: "Home", url: "https://x.com/", after: "+2 pages" }], ["b.jpg", "", [{ text: "About", url: "https://x.com/about/" }, "Footer (every page)"]]] } },
  ], stamp: "Run 13 Oct 2026, 07:34 UTC" });
  assert.ok(r.html.includes('<ol start="1"><li><strong>Images to fix (2)</strong></li></ol><table><tr><th>Image</th><th>Problem</th><th>Page</th></tr>'), r.html);
  assert.ok(r.html.includes('<tr><td>a.webp</td><td>253 KB</td><td><a href="https://x.com/">Home</a> +2 pages</td></tr>'), "a page is its name, linked");
  assert.ok(r.html.includes('<tr><td>b.jpg</td><td>-</td><td><a href="https://x.com/about/">About</a><br>Footer (every page)</td></tr>'), "an empty cell is a dash; a list is one per line");
  assert.ok(r.html.includes("</table><p><strong>Fix:</strong> Compress each under 150 KB.</p>"));
  assert.ok(r.html.endsWith("<p><br>Run 13 Oct 2026, 07:34 UTC</p>"), "a gap above the run stamp");
  assert.ok(r.text.includes("Image | Problem | Page\na.webp | 253 KB | Home (https://x.com/) +2 pages\nb.jpg | - | About (https://x.com/about/), Footer (every page)\nFix: Compress each under 150 KB."), r.text);
});
t("a section heading after a numbered point opens the next point (TED folds anything after a point into it)", () => {
  const r = L.render({ title: "T", blocks: [
    { head: true, name: "MUST FIX BEFORE LAUNCH (1)" },
    { name: "A", issue: true, fix: "Do a." },
    { head: true, name: "SHOULD FIX (1)" },
    { name: "B", issue: true, fix: "Do b." },
  ] });
  assert.ok(r.html.includes("<p><br>&#10060; <strong><u>MUST FIX BEFORE LAUNCH (1)</u></strong></p><ol start=\"1\">"), "the first heading stands on its own");
  assert.ok(r.html.includes('<ol start="2"><li>&#9888;&#65039; <strong><u>SHOULD FIX (1)</u></strong><br><strong>B</strong></li></ol>'), r.html);
  assert.ok(!r.html.includes("<p><br><strong><u>SHOULD FIX"), "not left at the end of point 1");
});
t("a check that passed has no count table", () => {
  const r = L.render({ title: "Favicon - Site Icon Check: Passed", intro: ["3 pages."], blocks: [{ name: "Site Icon", lines: ["Correct."] }] });
  assert.ok(!r.html.includes("<th>To fix</th>") && !r.text.includes("To fix: 0"), r.html);
});
t("each to-do is numbered (TED's Done tick), its details are rows, its screenshot follows", () => {
  assert.ok(QA.html.includes('<ol start="1"><li><strong>Text is hard to read</strong></li></ol>'));
  assert.ok(QA.html.includes('<ol start="2"><li><strong>Head cut off</strong></li></ol>'));
  assert.ok(QA.html.includes('<tr><td width=\"110\" nowrap><strong>Where</strong></td><td><a href="https://x.com/">Home</a> &middot; <a href="https://x.com/about/">About</a></td></tr>'), QA.html);
  assert.ok(QA.html.includes("<td width=\"110\" nowrap><strong>Seen on</strong></td><td>computers and phones</td>"), "Seen at -> Seen on");
  assert.ok(QA.html.includes("<td width=\"110\" nowrap><strong>Fix</strong></td><td>Change the colour.</td>"), "Action -> Fix");
  assert.ok(QA.html.indexOf('data-filename="V1-desktop.jpg"') > QA.html.indexOf("Change the colour."), "screenshot under its item");
});
t("passed checks are ticked lines, not numbered points", () => {
  assert.ok(QA.html.includes("&#9745;&#65039; <strong><u>PASSED (2)</u></strong><br>&#9745;&#65039; No text covers a face.<br>&#9745;&#65039; No text under 12 px.</p>"));
  assert.ok(!/<ol[^>]*><li><strong>No text covers/.test(QA.html));
});
t("the text copy keeps the report's own lines", () => {
  assert.ok(QA.text.includes("1. Text is hard to read\nHome - https://x.com/\nAbout - https://x.com/about/\nSeen at: computers and phones"), QA.text);
  assert.ok(QA.text.includes("Passed (2)\nNo text covers a face."));
});
t("without sections: to-dos first under TO FIX, what needs nothing under NO ACTION NEEDED", () => {
  const r = L.render({ title: "T", blocks: [
    { name: "Phone", lines: ["(984) 222-0026 - the only number.", "Action: None."] },
    { name: "Email", lines: ["Most used: a@x.com", "Different: b@x.com - 1 page:", "  Home - https://x.com/", "Action: Confirm which email is right."] },
  ] });
  assert.ok(r.html.indexOf("TO FIX (1)") < r.html.indexOf("NO ACTION NEEDED (1)"));
  assert.ok(r.html.includes('<ol start="1"><li><strong>Email</strong></li></ol>'));
  assert.ok(r.html.includes("<p><strong>Phone</strong></p>"), "Action: None is not a to-do");
  assert.ok(r.html.includes("<table><tr><th>&#10060; To fix</th></tr><tr><td>1</td></tr></table>"), r.html);
  assert.ok(r.html.includes("<td width=\"110\" nowrap><strong>Different</strong></td><td>b@x.com - 1 page:<br>"), "an indented line stays with the row above");
});
t("tuples, an explicit to-do flag, and a label that collects the lines under it", () => {
  const r = L.render({ title: "T", blocks: [
    { name: "Fillers", issue: true, lines: [["Main Page", "https://x.com/fillers/", true], ["Location 2 (Dallas)", "Not Found", false]] },
    { name: "Botox", issue: false, lines: ["Dev Site:", "Location 1 - https://x.com/a/", "Location 2 - https://x.com/b/"] },
  ] });
  assert.ok(r.html.includes('<td width=\"110\" nowrap><strong>Main Page</strong></td><td><a href="https://x.com/fillers/">https://x.com/fillers/</a></td>'));
  assert.ok(r.html.includes('<td width=\"110\" nowrap><strong>Dev Site</strong></td><td><a href="https://x.com/a/">Location 1</a><br><a href="https://x.com/b/">Location 2</a></td>'));
  assert.ok(r.text.includes("Main Page: https://x.com/fillers/\nLocation 2 (Dallas): Not Found"));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
