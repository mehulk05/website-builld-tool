// Does a TED request get read, understood and reported the way it should?
//
// The bug this answers: a TED task went to the model as its raw HTML — 409 KB
// for task 74386, five pasted screenshots inside it as base64 — was read once
// by the lightest model, and was then attempted whole, including the parts no
// tool can do (retouch a photo, write new copy, answer a question for the
// client). These tests hold the new pieces to what they promise, with no
// network, no TED and no model: the model is a stub that returns a fixed answer.

const assert = require("assert");
const { parseTedHtml } = require("./lib/ted/intake");
const INV = require("./lib/ted/inventory");
const U = require("./lib/ted/understand");
const R = require("./lib/ted/report");
const V = require("./lib/ted/visual");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PAGES = [
  { path: "/", title: "Home", type: "home", slug: "home" },
  { path: "/home-grimes/", title: "Home – GRIMES", type: "page", slug: "home-grimes" },
  { path: "/services/nad-therapy-in-grimes-ia/", title: "NAD+ Therapy in Grimes, IA", type: "service", slug: "nad-therapy-in-grimes-ia" },
  { path: "/services/nad-therapy-in-west-des-moines-ia/", title: "NAD+ Therapy in West Des Moines, IA", type: "service", slug: "nad-therapy-in-west-des-moines-ia" },
];

(async () => {
  console.log("\nreading a TED description");

  const html = `<p><span data-member-id="15" class="comment-mention" contenteditable="false">﻿<span>@Apurva Ghute</span>﻿</span> </p>`
    + `<p><span style="color: rgb(41,53,60)">Change &quot;Biote&quot; to &quot;Supplement Store&quot;</span></p>`
    + `<ul><li>Replace the store link with <a href="http://www.designsforhealth.com/u/optimize">this one</a></li></ul>`
    + `<p>Remove the section below:</p><p><img src="data:image/png;base64,${PNG}"></p>`
    + `<p>And this one:</p><img src="https://example.com/shot.png">`;
  const r = parseTedHtml(html);

  await t("screenshots become numbered markers where they were pasted", () => {
    assert.match(r.text, /Remove the section below:\n+\[Screenshot 1\]/);
    assert.match(r.text, /And this one:\n+\[Screenshot 2\]/);
  });
  await t("a pasted screenshot is kept as a real image, not text", () => {
    assert.strictEqual(r.images.length, 1);
    assert.strictEqual(r.images[0].mime, "image/png");
    assert.ok(r.images[0].buf.length > 0);
    assert.ok(!r.text.includes("base64"), "no base64 left in the text");
  });
  await t("an image pasted by URL is kept to be fetched", () => assert.deepStrictEqual(r.imageUrls, [{ n: 2, url: "https://example.com/shot.png" }]));
  await t("a screenshot TED stores by path is fetched from TED (Gig Harbor 95343: all 10 were dropped)", () => {
    const g = parseTedHtml(`<p>replace first photo</p><p><img src="/api/public/comment-media/7b77d678-1113-4cfe-b32f-f31a00bc66bc"> </p>`
      + `<p>remove this</p><img src="//cdn.example.com/x.png"><img src="relative.png">`);
    assert.deepStrictEqual(g.imageUrls, [
      { n: 1, url: "https://ted.growth99.com/api/public/comment-media/7b77d678-1113-4cfe-b32f-f31a00bc66bc" },
      { n: 2, url: "https://cdn.example.com/x.png" },
    ]);
    assert.match(g.text, /replace first photo\n+\[Screenshot 1\]/);
    const other = parseTedHtml(`<img src="/api/public/comment-media/abc">`, { base: "https://ted.example.test/" });
    assert.strictEqual(other.imageUrls[0].url, "https://ted.example.test/api/public/comment-media/abc");
  });
  await t("a link keeps its destination, not just its words", () => {
    assert.match(r.text, /this one \(http:\/\/www\.designsforhealth\.com\/u\/optimize\)/);
    assert.ok(r.links.includes("http://www.designsforhealth.com/u/optimize"));
  });
  await t("markup, styles and entities are gone; the words stay", () => {
    assert.match(r.text, /Change "Biote" to "Supplement Store"/);
    assert.ok(!/<|style=|&quot;|﻿/.test(r.text));
  });
  await t("a mention reads as the name", () => assert.match(r.text, /^@Apurva Ghute/));

  console.log("\nthe page list");

  await t("the live site's pages are listed from WordPress, paged", async () => {
    const calls = [];
    const fake = async (url) => {
      calls.push(url);
      if (url.includes("/pages?") && url.includes("page=1")) return { ok: true, json: async () => [{ slug: "home", link: "https://x.test/", title: { rendered: "Home" } }] };
      if (url.includes("astra-portfolio") && url.includes("page=1")) return { ok: true, json: async () => [{ slug: "nad", link: "https://x.test/services/nad/", title: { rendered: "NAD&#043; Therapy" } }] };
      return { ok: false, json: async () => [] };
    };
    const pages = await INV.fromLiveSite("https://x.test", fake);
    assert.deepStrictEqual(pages.map((p) => [p.path, p.type]), [["/", "home"], ["/services/nad/", "service"]]);
    assert.strictEqual(pages[1].title, "NAD+ Therapy");
  });
  await t("a site that does not answer gives an empty list, not an error", async () => {
    assert.deepStrictEqual(await INV.fromLiveSite("https://x.test", async () => { throw new Error("down"); }), []);
    assert.deepStrictEqual(await INV.fromLiveSite("not a url"), []);
  });
  await t("the list the model reads is grouped, home first", () => {
    const txt = INV.inventoryText(PAGES);
    assert.ok(txt.indexOf("HOME PAGE") < txt.indexOf("PAGES (1)") && txt.indexOf("PAGES (1)") < txt.indexOf("SERVICE"));
  });

  console.log("\nunderstanding: the model's answer made safe to act on");

  const answer = {
    summary: "Homepage and NAD+ page changes",
    items: [
      { quote: "change Biote to Supplement Store", title: "Rename Biote menu item", kind: "menu", action: "do", pages: ["header"], replaces: "Biote", literal: "Supplement Store", instruction: "In the header SHOP menu rename Biote." },
      { quote: "remove the section below", title: "Remove section on NAD+ pages", kind: "section", action: "do", pages: ["https://site.test/services/nad-therapy-in-grimes-ia", "nad-therapy-in-west-des-moines-ia", "/services/made-up/"], screenshots: [5], instruction: "Remove the section shown." },
      { quote: "remove the nurse with AI", title: "Remove nurse from photo", kind: "image-edit", action: "do", pages: ["/"], instruction: "edit photo" },
      { quote: "rewrite the hormone copy", title: "Reword hormone section", kind: "content-writing", action: "person", owner: "content", reason: "No wording given." },
      { quote: "fix the thing", title: "Unclear", kind: "text", action: "do", pages: ["/nowhere/"] },
      { quote: "clarify ozone", title: "Ozone question", kind: "question", action: "question", question: "What did Daniel mean?" },
      { quote: "x", title: "y", kind: "weird-kind", action: "maybe", pages: ["/"] },
    ],
    notes: ["A Loom video was linked; it was not watched."],
  };
  const cl = U.normalize(answer, PAGES);

  await t("pages are matched however the model wrote them", () => {
    assert.deepStrictEqual(cl.items[1].pages, ["/services/nad-therapy-in-grimes-ia/", "/services/nad-therapy-in-west-des-moines-ia/"]);
    assert.deepStrictEqual(cl.items[1].unknownPages, ["/services/made-up/"]);
    assert.deepStrictEqual(cl.items[0].pages, ["header"]);
  });
  await t("a photo edit is never 'do', whatever the model says", () => {
    assert.strictEqual(cl.items[2].action, "person");
    assert.strictEqual(cl.items[2].owner, "design");
  });
  await t("new copy goes to the content team", () => assert.strictEqual(cl.items[3].owner, "content"));
  await t("a 'do' with no real page becomes a question naming the page it could not find", () => {
    assert.strictEqual(cl.items[4].action, "question");
    assert.match(cl.items[4].question, /\/nowhere\//);
  });
  await t("unknown kinds and actions fall back safely", () => {
    assert.strictEqual(cl.items[6].kind, "other");
    assert.strictEqual(cl.items[6].action, "question");
  });
  await t("exact wording is kept exactly", () => {
    assert.strictEqual(cl.items[0].replaces, "Biote");
    assert.strictEqual(cl.items[0].literal, "Supplement Store");
  });
  await t("notes survive", () => assert.deepStrictEqual(cl.notes, ["A Loom video was linked; it was not watched."]));
  await t("a menu item keeps its name, the item it sits under and what to do (Gig Harbor 95343)", async () => {
    const out = await U.understand({ text: "remove BBL Moxi from the injectables menu", images: [], pages: PAGES, inventory: "" },
      async () => JSON.stringify({ items: [{ quote: "remove BBL Moxi from the injectables menu", title: "Remove BBL Moxi from Injectables menu", kind: "menu", action: "do", pages: ["header"],
        menu: { op: "Remove", label: "BBL Moxi", under: "Injectables", menu: "", to: "" } }] }));
    assert.deepStrictEqual(out.items[0].menu, { op: "remove", label: "BBL Moxi", under: "Injectables", menu: "", to: "" });
  });
  await t("the reader is told: screenshot then text = new text there; old-then-new only with no screenshot between; a highlighted screenshot", async () => {
    let p = "";
    await U.understand({ text: "x", images: [], pages: PAGES, inventory: "" }, async (parts) => { p = parts[0].text; return JSON.stringify({ items: [] }); });
    assert.match(p, /a SCREENSHOT followed by text means that text is the NEW text/);
    assert.match(p, /NO screenshot between them are old/);
    assert.match(p, /ALL of the marked text/);
    assert.match(p, /"under": the menu item it sits under/);
  });

  await t("the model gets the text AND every screenshot as an image", async () => {
    let seen = null;
    await U.understand({ title: "T", text: "change [Screenshot 1]", images: [{ mime: "image/png", buf: Buffer.from(PNG, "base64") }], pages: PAGES, inventory: INV.inventoryText(PAGES) },
      async (parts) => { seen = parts; return JSON.stringify({ items: [] }); });
    assert.strictEqual(seen.filter((p) => p.inlineData).length, 1);
    assert.match(seen[0].text, /\[Screenshot 1\]/);
    assert.match(seen[0].text, /\/services\/nad-therapy-in-grimes-ia\//, "the page list is in the prompt");
  });
  await t("an answer that is not JSON is asked for once more, then refused", async () => {
    let n = 0;
    const out = await U.understand({ text: "x", images: [], pages: PAGES, inventory: "" }, async () => (++n === 1 ? "thinking..." : "```json\n{\"items\":[]}\n```"));
    assert.strictEqual(n, 2);
    assert.deepStrictEqual(out.items, []);
    await assert.rejects(U.understand({ text: "x", images: [], pages: PAGES, inventory: "" }, async () => "no"), /did not return a checklist/);
  });

  console.log("\nthe TED comments");

  const mention = { id: "15", name: "Apurva Ghute", email: "apurva.ghute@growth99.net" };
  const creator = { id: "2", name: "Yashwant Dharmdas", email: "yashwant.dharmdas@growth99.com" };
  const chip = (m) => `<span data-member-id="${m.id}" data-email="${m.email}" class="comment-mention" contenteditable="false"><span>@${m.name}</span></span>`;

  await t("picked up: one line with the job link, then the wait and the estimate - nothing else (user, 28 Oct)", () => {
    const x = R.pickedUpComment({ jobUrl: "https://tool/job?id=edit-1", eta: "10 to 25 mins" });
    assert.strictEqual(x, '<p>Hi, your request has been picked up by Growth99 Studio. Watch the progress here: <a href="https://tool/job?id=edit-1">Open job</a></p>'
      + "<p>The results will be posted here soon. No action needed from you.</p><p>Estimated time: 10 to 25 mins, depending on the number of changes and the queue. Please check back after some time.</p>");
    assert.doesNotMatch(R.pickedUpComment({ jobUrl: "u", eta: "" }), /Estimated/);
  });

  const done = JSON.parse(JSON.stringify(cl));
  done.items[0].result = { status: "done", how: "screenshot" };
  done.items[1].result = { status: "not_done", note: "the section is still there" };
  const outcome = R.outcomeComment(done, { creator, assignee: mention, prUrl: "https://github.com/a/b/pull/9", undoUrl: "https://tool/undo?t=abc" });

  await t("the result greets the task's creator, tagged exactly as TED's editor does", () => {
    assert.ok(outcome.startsWith(`<p>Hey ${chip(creator)}, your requested changes have been completed.</p>`), outcome);
  });
  await t("the result counts: requested, completed, needs clarification, out of my capability", () => {
    // 2 to do (1 done, 1 not), 2 for a person, 3 questions.
    assert.match(outcome, /<p>Requested changes: 7<br>Completed: 1<br>Needs clarification: 3<br>Out of my capability: 3<\/p>/);
  });
  await t("completed items are listed, one short line each", () => {
    assert.match(outcome, /<strong>Completed<\/strong><\/p><ul><li>Rename Biote menu item[^<]*<\/li><\/ul>/);
    assert.doesNotMatch(outcome, /checked on the live page/);
  });
  await t("questions tag the creator; what the tool cannot do (and why) tags the assignee", () => {
    assert.ok(outcome.includes(`<strong>Needs clarification</strong> ${chip(creator)}`));
    assert.ok(outcome.includes(`<strong>Out of my capability</strong> ${chip(mention)}`));
    assert.match(outcome, /Out of my capability.*the section is still there/);
    assert.match(outcome, /Out of my capability.*\(Content team\)/);
  });
  await t("the undo link stays; no pull request, no job id, no automation mark", () => {
    assert.match(outcome, /<a href="https:\/\/tool\/undo\?t=abc">Undo here<\/a> - reverses everything this run changed\./);
    assert.ok(!outcome.includes(">https://tool/undo"), "the address itself is not shown as the link text");
    assert.doesNotMatch(outcome, /Pull request|github\.com|Studio job|automated/);
  });
  await t("lines with nothing in them are left out", () => {
    const one = { items: [{ n: 1, action: "do", title: "Bold the title", pages: ["/"], result: { status: "done" } }] };
    const x = R.outcomeComment(one, { creator });
    assert.match(x, /<p>Requested changes: 1<br>Completed: 1<\/p>/);
    assert.doesNotMatch(x, /Needs clarification|Out of my capability|Undo/);
  });
  await t("the result escapes what the sender wrote", () => {
    const x = R.outcomeComment({ items: [{ n: 1, action: "do", title: "<script>x</script>", pages: ["/"], result: { status: "done" } }] }, {});
    assert.ok(!x.includes("<script>") && x.includes("&lt;script&gt;"));
  });
  await t("a run that stopped says so, and claims nothing done", () => {
    const x = R.outcomeComment(cl, { error: "CI failed" });
    assert.match(x, /your requested changes could not be completed/);
    assert.match(x, /The run stopped: CI failed/);
    assert.match(x, /Completed: 0/);
  });
  await t("a failed commit does not report a locally checked edit as done", () => {
    const one = { items: [{ n: 1, action: "do", title: "Remove placeholder", pages: ["/"], result: { status: "done", how: "diff" } }] };
    const x = R.outcomeComment(one, { error: "commit failed" });
    assert.match(x, /Completed: 0/);
    assert.match(x, /Out of my capability.*before it went live/);
  });
  await t("a request with only questions still gets an answer: nothing completed, the questions to the creator", () => {
    const q = { items: [{ n: 1, action: "question", title: "Which page?", question: "Which page should the new banner go on?" }] };
    const x = R.outcomeComment(q, { creator, assignee: mention });
    assert.match(x, /could not be completed/);
    assert.match(x, /Requested changes: 1<br>Completed: 0<br>Needs clarification: 1/);
    assert.match(x, /Which page should the new banner go on\?/);
  });
  await t("with no one found to tag, the name is still written", () => assert.strictEqual(R.mentionHtml({ name: "Sam" }), "@Sam"));
  await t("unasked changes on the page are listed to check, not counted", () => {
    const one = JSON.parse(JSON.stringify(cl));
    one.items = [one.items[0]];
    one.items[0].result = { status: "done", how: "browser", note: "checked in the browser" };
    const x = R.outcomeComment(one, { creator, collateral: [{ url: "https://x.test/", what: "text no longer shows", text: "Serving Artesia since 2015", viewports: ["desktop", "mobile"] }] });
    assert.match(x, /Requested changes: 1<br>Completed: 1<\/p>/);
    assert.match(x, /Please check<\/strong>.*Changed on the page without being asked - text no longer shows: .*Serving Artesia since 2015/);
  });
  await t("wording already on the page counts as completed, marked 'already in place' (TED 86119)", () => {
    const one = JSON.parse(JSON.stringify(cl));
    one.items = [one.items[0]];
    one.items[0].result = { status: "already", note: "already on / - nothing needed changing" };
    const x = R.outcomeComment(one, { creator, assignee: mention });
    assert.match(x, /have been completed/);
    assert.match(x, /Completed: 1/);
    assert.match(x, /\(already in place\)/);
    assert.ok(!/Out of my capability|Needs clarification/.test(x), x);
  });
  await t("a change the page could not confirm goes under clarification, with what was seen", () => {
    const one = { items: [{ n: 1, action: "do", title: "Hero text", pages: ["/"], result: { status: "unsure", note: "made, but not seen on the phone" } }] };
    assert.match(R.outcomeComment(one, { creator }), /Needs clarification.*Hero text - made, but not seen on the phone/);
  });

  console.log("\nscreens: which device a change is for, and what a screenshot shows");
  await t("the sender's words set the device; a phone number does not", () => {
    assert.deepStrictEqual(U.devicesFromWords("Make the heading smaller on mobile"), ["mobile"]);
    assert.deepStrictEqual(U.devicesFromWords("In the phone view the button overlaps"), ["mobile"]);
    assert.deepStrictEqual(U.devicesFromWords("Hide this on iPad"), ["tablet"]);
    assert.deepStrictEqual(U.devicesFromWords("Keep desktop view as it is, only mobile"), ["mobile"]);
    assert.deepStrictEqual(U.devicesFromWords("Update the mobile number in the footer"), []);
    assert.deepStrictEqual(U.devicesFromWords("Change the hero text"), []);
  });
  await t("a screenshot's shape says phone, tablet or desktop; a crop says nothing", () => {
    assert.strictEqual(U.screenshotDevice({ w: 1170, h: 2532 }), "mobile");
    assert.strictEqual(U.screenshotDevice({ w: 390, h: 844 }), "mobile");
    assert.strictEqual(U.screenshotDevice({ w: 1536, h: 2048 }), "tablet");
    assert.strictEqual(U.screenshotDevice({ w: 1920, h: 1080 }), "desktop");
    assert.strictEqual(U.screenshotDevice({ w: 800, h: 600 }), null);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR42mP8z8DwnwEJMDIwMDAwAAAP9gH/3oZ0EgAAAABJRU5ErkJggg==", "base64");
    assert.deepStrictEqual(U.imageSize(png), { w: 2, h: 2 });
  });
  await t("items carry devices (where to change) and seenOn (what the screenshot shows); the prompt names the sizes", () => {
    const n = U.normalize({ items: [
      { quote: "Make the heading smaller on mobile", title: "Smaller heading", kind: "style", action: "do", pages: ["/"], screenshots: [1] },
      { quote: "Change the hero text", title: "Hero text", kind: "text", action: "do", pages: ["/"], screenshots: [1] },
      { quote: "x", title: "All three", kind: "text", action: "do", pages: ["/"], devices: ["desktop", "tablet", "phone"] },
    ] }, [{ path: "/", slug: "" }], 1, [{ n: 1, device: "mobile" }]);
    assert.deepStrictEqual(n.items.map((i) => [i.devices, i.seenOn]), [[["mobile"], ["mobile"]], [[], ["mobile"]], [[], []]]);
    const p = U.buildPrompt({ title: "t", text: "x", imageCount: 1, inventory: "/", shots: [{ n: 1, w: 1170, h: 2532, device: "mobile" }] });
    assert.match(p, /Screenshot 1: 1170x2532 - looks like a phone screen/);
    assert.match(p, /"devices" — the screen sizes the change is FOR/);
  });

  console.log("\nthe page check");

  const items = [{ n: 1, title: "A", quote: "a", instruction: "a" }, { n: 2, title: "B", quote: "b", instruction: "b" }];
  await t("each item gets the model's verdict for its page", async () => {
    const v = await V.judge([{ url: "u1", items, slices: [Buffer.from("x")] }],
      async () => JSON.stringify({ results: [{ n: 1, status: "done", note: "see it" }, { n: 2, status: "not_done", note: "old text" }] }), U.parseJsonLoose);
    assert.strictEqual(v.get(1).status, "done");
    assert.strictEqual(v.get(2).status, "not_done");
    assert.match(v.get(2).note, /^u1: old text/);
  });
  await t("an item on two pages is only as done as its worst page", async () => {
    let call = 0;
    const v = await V.judge([{ url: "u1", items: [items[0]], slices: [Buffer.from("x")] }, { url: "u2", items: [items[0]], slices: [Buffer.from("x")] }],
      async () => JSON.stringify({ results: [{ n: 1, status: ++call === 1 ? "done" : "not_done", note: "n" }] }), U.parseJsonLoose);
    assert.strictEqual(v.get(1).status, "not_done");
  });
  await t("a page that could not be opened is 'unsure', never 'done'", async () => {
    const v = await V.judge([{ url: "u1", items, slices: [] }], async () => { throw new Error("should not be called"); }, U.parseJsonLoose);
    assert.strictEqual(v.get(1).status, "unsure");
  });
  await t("a model that answers nothing leaves the items 'unsure'", async () => {
    const v = await V.judge([{ url: "u1", items, slices: [Buffer.from("x")] }], async () => "garbage", U.parseJsonLoose);
    assert.strictEqual(v.get(1).status, "unsure");
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
