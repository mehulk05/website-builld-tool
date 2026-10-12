// KOC call notes for the beta site build (lib/ted/koc.js): the comments people wrote on the KOC task
// become plain text, then one guideline file the one-shot agent reads.
const assert = require("assert");
const K = require("./lib/ted/koc");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack.split("\n").slice(0, 3).join("\n       ")}`); fail++; }
};

t("notes become plain text, oldest first, with who and when", () => {
  const text = K.kocNotesText([
    { author: "Joanna San Miguel", at: "2026-10-07T12:10:00Z", html: "<p>Quiet luxury spa &amp; lots of white space.</p><ul><li>Gold + black</li><li>No pink</li></ul>" },
    { author: "Mehul", at: "2026-10-08T09:00:00Z", html: "<p>Book now &rarr; Vagaro<br>Must-have: HydraFacial</p>" },
  ]);
  assert.match(text, /^Joanna San Miguel, 2026-10-07:\nQuiet luxury spa & lots of white space\./);
  assert.match(text, /- Gold \+ black\n- No pink/);
  assert.match(text, /\n\nMehul, 2026-10-08:\nBook now/);
  assert.match(text, /Must-have: HydraFacial/);
  assert.doesNotMatch(text, /<[a-z]/);
});

t("empty or missing notes give nothing", () => {
  assert.strictEqual(K.kocNotesText([]), "");
  assert.strictEqual(K.kocNotesText(null), "");
  assert.strictEqual(K.kocNotesText([{ author: "A", html: "<p>&nbsp;</p>" }]), "");
});

t("the guideline section says what the notes are for and carries them whole", () => {
  const s = K.kocSection("Joanna, 2026-10-07:\nGold and black. Avoid pink.");
  assert.strictEqual(s.id, "koc-call-notes");
  assert.match(s.title, /KOC call notes/);
  assert.match(s.text, /design \(look and feel, colours, fonts/);
  assert.match(s.text, /client\.json wins/);
  assert.match(s.text, /Gold and black\. Avoid pink\.$/);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
