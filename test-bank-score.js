// The test bank's own checks: the scorer matches and grades the way the report
// claims, and every case file is well-formed. Offline; no model is called.
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const SCORE = require("./test-bank/lib/score");
const { CAPABILITIES } = require("./test-bank/lib/capabilities");
const { withToday, loadCases } = require("./test-bank/run");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  ok  " + name); } catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); }
}

const kase = {
  id: "k",
  items: [
    { id: "menu", quote: "In the header, please change the menu \"Concerns\" to \"Focus Areas\"", capability: "menu", expect: { action: "do", pages: ["header"] } },
    { id: "brian", quote: "Under Brian, it should say \"Clinical Director\"", capability: "text", expect: { action: "do", pages: ["/meet-the-providers/"] } },
    { id: "blur", quote: "have the image cropped or blurred and have the nurse removed", capability: "image-edit", expect: { action: "person" } },
    { id: "move", quote: "move the Benefits section under the How It Works section", capability: "setting", expect: { action: "do", pages: ["/a/"] } },
  ],
};

t("matches items by their words, one to one", () => {
  const got = [
    { quote: "change the menu \"Concerns\" to \"Focus Areas\"", title: "Rename Concerns menu", action: "do", pages: ["header"] },
    { quote: "Under Brian, it should say \" Clinical Director\" .", title: "Brian's title", action: "do", pages: ["/meet-the-providers/", "/"] },
    { quote: "Video in the herospace is delayed", title: "Hero video", action: "person", pages: [] },
  ];
  const r = SCORE.gradeCase(withToday(kase), { items: got });
  assert.strictEqual(r.found, 2);
  assert.deepStrictEqual(r.missed.map((m) => m.id).sort(), ["blur", "move"]);
  assert.strictEqual(r.extra.length, 1);
  const brian = r.items.find((i) => i.id === "brian");
  assert.strictEqual(brian.pages.recall, 1);
  assert.strictEqual(brian.pages.precision, 0.5);
});

t("a change the tool cannot make yet may go to a person", () => {
  const r = SCORE.gradeCase(withToday(kase), { items: [{ quote: "move the Benefits section under the How It Works section", action: "person", pages: [] }] });
  assert.ok(r.items[0].action.ok);
});

t("a person-only item marked 'do' is wrong", () => {
  const r = SCORE.gradeCase(withToday(kase), { items: [{ quote: "have the image cropped or blurred and have the nurse removed", action: "do", pages: ["/x/"] }] });
  assert.strictEqual(r.items[0].action.ok, false);
});

t("with screenshots, a screenshot item loses its question leeway", () => {
  const k = { id: "s", items: [{ id: "x", quote: "Please remove the section below", capability: "section", needsImage: true, expect: { action: "do" }, acceptActions: ["do", "question"] }] };
  const q = [{ quote: "Please remove the section below", action: "question", pages: [] }];
  assert.ok(SCORE.gradeCase(withToday(k, false), { items: q }).items[0].action.ok);
  assert.strictEqual(SCORE.gradeCase(withToday(k, true), { items: q }).items[0].action.ok, false);
});

t("pages compare by path, with or without the domain", () => {
  const p = SCORE.pageScore(["/services/a/"], ["https://x.gogroth.com/services/a", "header"]);
  assert.strictEqual(p.recall, 1);
  assert.strictEqual(p.precision, 0.5);
});

t("every case file is well-formed", () => {
  const sites = new Set(fs.readdirSync(path.join(__dirname, "test-bank", "sites")).map((f) => f.replace(/\.json$/, "")));
  const cases = loadCases();
  const ids = new Set();
  for (const c of cases) {
    assert.ok(!ids.has(c.id), `duplicate case id ${c.id}`); ids.add(c.id);
    assert.ok(sites.has(c.site), `${c.id}: no site snapshot "${c.site}"`);
    assert.ok(c.request || c.source.kind === "ted", `${c.id}: no request text`);
    assert.ok(c.items.length, `${c.id}: no items`);
    const site = JSON.parse(fs.readFileSync(path.join(__dirname, "test-bank", "sites", c.site + ".json"), "utf8"));
    const known = new Set(site.pages.map((p) => p.path).concat(["header", "footer"]));
    const itemIds = new Set();
    for (const it of c.items) {
      assert.ok(!itemIds.has(it.id), `${c.id}: duplicate item ${it.id}`); itemIds.add(it.id);
      assert.ok(CAPABILITIES[it.capability], `${c.id}/${it.id}: unknown capability ${it.capability}`);
      assert.ok(["do", "person", "question"].includes(it.expect.action), `${c.id}/${it.id}: bad action`);
      for (const p of it.expect.pages || []) assert.ok(known.has(p), `${c.id}/${it.id}: page ${p} is not on ${c.site}`);
    }
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
