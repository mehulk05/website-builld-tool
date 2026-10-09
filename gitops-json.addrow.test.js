"use strict";
// node --test gitops-json.addrow.test.js
const test = require("node:test");
const assert = require("node:assert");
const { collectDoc, renderDoc, applyDoc } = require("./gitops-json");

function faqPage() {
  return {
    elements: [{
      id: "sec1", elType: "container", elements: [{
        id: "acc1", elType: "widget", widgetType: "nested-accordion",
        settings: {
          items: [
            { _id: "r0", item_title: "What is laser hair removal?", content: "A treatment that uses laser light." },
            { _id: "r1", item_title: "Does it hurt?", content: "A quick snap, like a rubber band." },
          ],
        },
      }],
    }],
  };
}

test("a new FAQ row is appended, copying the last row, with the new question and answer", () => {
  const doc = faqPage();
  const view = renderDoc("resources/pages/laser/elementor.json::doc", collectDoc(doc));
  assert.match(view, /acc1 items\.1\.item_title/);
  const edited = view.replace(/(<!--\/G99 acc1-->)(?![\s\S]*<!--\/G99 acc1-->)/,
    "$1\n<!--G99 acc1 items.2.item_title-->How many sessions will I need?<!--/G99 acc1-->\n<!--G99 acc1 items.2.content-->Most patients need 6 to 8 sessions.<!--/G99 acc1-->");
  const report = applyDoc(doc, edited);
  const items = doc.elements[0].elements[0].settings.items;
  assert.strictEqual(items.length, 3);
  assert.strictEqual(items[2].item_title, "How many sessions will I need?");
  assert.strictEqual(items[2].content, "Most patients need 6 to 8 sessions.");
  assert.notStrictEqual(items[2]._id, "r1", "the copied row gets its own id");
  assert.strictEqual(items[1].item_title, "Does it hurt?", "existing rows are untouched");
  assert.deepStrictEqual(report.unknown, []);
});

test("an unknown key on an EXISTING row is still refused", () => {
  const doc = faqPage();
  const report = applyDoc(doc, "<!--G99 acc1 items.0.secret_setting-->x<!--/G99 acc1-->");
  assert.deepStrictEqual(report.unknown, ["acc1 items.0.secret_setting"]);
  assert.strictEqual(doc.elements[0].elements[0].settings.items[0].secret_setting, undefined);
});

test("a row number that skips ahead is refused", () => {
  const doc = faqPage();
  const report = applyDoc(doc, "<!--G99 acc1 items.5.item_title-->Too far<!--/G99 acc1-->");
  assert.deepStrictEqual(report.unknown, ["acc1 items.5.item_title"]);
  assert.strictEqual(doc.elements[0].elements[0].settings.items.length, 2);
});
