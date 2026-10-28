// The one layout every QA and pre-release report is drawn in (lib/report-layout.js),
// as approved on TED task 92828 (2026-10-28): a count line, numbered to-dos with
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

t("the count line comes from the report's own levels, with what passed", () => {
  assert.match(QA.html, /<strong>Must fix: 0 &nbsp;\|&nbsp; Should fix: 2 &nbsp;\|&nbsp; Needs verification: 0 &nbsp;\|&nbsp; Passed: 2<\/strong>/);
  assert.ok(!/Must fix before launch: nothing/.test(QA.html), "the sentence becomes the count line");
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
  assert.ok(QA.html.includes("<u>PASSED (2)</u></strong><br>&#10003; No text covers a face.<br>&#10003; No text under 12 px.</p>"));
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
  assert.match(r.html, /<strong>To fix: 1<\/strong>/);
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
