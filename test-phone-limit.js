// B5 (2026-10-02): every page of the 1534 build shipped the phone number 3-7 times — the self-audit
// counted it and nothing repaired it. limitRepeatedPhone trims it in code. Cases are from those pages.
const assert = require("assert");
const { limitRepeatedPhone, repeatedCopy } = require("./lib/sitegen/compose.js");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const P = "(801) 514-7650";
const client = { phone: P };
const page = (main) => `<header><a href="tel:8015147650" class="btn">${P}</a></header><main>${main}</main><footer><p>NUVO · ${P}</p></footer>`;

t("a page over the limit comes back within two, header and footer untouched", () => {
  const html = page(`<p>Book online or call ${P} today.</p><a href="tel:+18015147650">Call ${P}</a><p>Questions? Phone us at 801-514-7650.</p><a href="tel:8015147650">${P}</a>`);
  assert.ok(repeatedCopy(html, client).length, "flagged before");
  const r = limitRepeatedPhone(html, P);
  assert.strictEqual(repeatedCopy(r.html, client).length, 0);
  assert.ok(r.html.startsWith(`<header><a href="tel:8015147650" class="btn">${P}</a></header>`));
  assert.ok(r.html.endsWith(`<footer><p>NUVO · ${P}</p></footer>`));
});
t("a tel: link keeps its link and reads Call us — never 'Call Call us'", () => {
  const r = limitRepeatedPhone(page(`<a href="tel:+18015147650">Call ${P}</a><a href="tel:1">Call us at ${P}</a>`), P);
  assert.ok(r.html.includes(`<a href="tel:+18015147650">Call us</a>`) && r.html.includes(`<a href="tel:1">Call us</a>`), r.html);
});
t("'by calling (801) 514-7650' becomes 'by calling us'", () => {
  const r = limitRepeatedPhone(page(`<p>You can start with a consultation by calling ${P}.</p>`), P);
  assert.ok(r.html.includes("by calling us."), r.html);
});
t("with header and footer clean, the last body mentions keep the number", () => {
  const html = `<header>NUVO</header><main><p>Call ${P} now.</p><p>Or call ${P}.</p><section class="cta"><a href="tel:8015147650">${P}</a></section></main><footer>Lehi</footer>`;
  const r = limitRepeatedPhone(html, P);
  assert.strictEqual(r.removed, 1);
  assert.ok(r.html.includes(`<p>Call us now.</p>`) && r.html.includes(`<a href="tel:8015147650">${P}</a>`), r.html);
});
t("other wording is left alone", () => {
  const html = page(`<p>Our number, ${P}, is open weekdays.</p>`);
  assert.strictEqual(limitRepeatedPhone(html, P).html, html);
});
t("no phone on file: nothing changes", () => {
  const html = page(`<p>Call ${P}.</p>`);
  assert.strictEqual(limitRepeatedPhone(html, "").html, html);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
