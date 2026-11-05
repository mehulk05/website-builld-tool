// The client's confirmed details (2026-11-05): written once in the "Obtain beta site
// release approval" task, read by pre-release's Business Details check
// (lib/confirmed-details.js) and by Onboarding QA (lib/qa/intake.js mergeClientInfo).
// Pure: no network.
// Run: node test-confirmed-details.js
const assert = require("assert");
const { compareConfirmed, confirmedLines, addressKey } = require("./lib/confirmed-details");
const { parseClientInfo, mergeClientInfo } = require("./lib/qa/intake");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};
// The identity check's values: Map key -> { shown } (phones by 10 digits, emails lowercase, addresses "number|zip").
const values = (phones = [], emails = [], addresses = []) => ({
  phones: new Map(phones.map((p) => [p.replace(/\D/g, "").slice(-10), { shown: p }])),
  emails: new Map(emails.map((e) => [e.toLowerCase(), { shown: e }])),
  addresses: new Map(addresses.map(([k, shown]) => [k, { shown }])),
});
const APPROVAL = `<p><strong>Business Name:</strong> Beauty Co</p><p>Contact Number: (984) 222-0026</p><p>Email Address: hello@btyco.com</p><p>Business Address: 1110 Mercantile Dr, Raleigh, NC 27609</p>`;

t("the release approval task's description is read like the QA task's: phone, email, address", () => {
  const info = parseClientInfo(APPROVAL);
  assert.deepStrictEqual(info.fields.phone, ["9842220026"]);
  assert.deepStrictEqual(info.fields.email, ["hello@btyco.com"]);
  assert.deepStrictEqual(info.fields.address, ["1110 Mercantile Dr, Raleigh, NC 27609"]);
});
t("release approval first, the QA task fills in what it does not say", () => {
  const approval = parseClientInfo(APPROVAL);
  const qa = parseClientInfo("<p>Contact Number: 919 555 0100</p><p>Booking Link: https://book.example.com/btyco</p>");
  const m = mergeClientInfo([{ from: "release approval", info: approval }, { from: "QA task", info: qa }]);
  assert.deepStrictEqual(m.fields.phone, ["9842220026"], "the release approval task wins");
  assert.deepStrictEqual(m.fields.booking, ["https://book.example.com/btyco"], "the QA task fills a gap");
  assert.strictEqual(m.from.phone, "release approval");
  assert.strictEqual(m.from.booking, "QA task");
  assert.ok(m.missing.includes("social") && !m.given.includes("social"));
  assert.strictEqual(m.labels.phone, "Contact Number");
});
t("no release approval task: the QA task's own description, as before", () => {
  const qa = parseClientInfo("<p>Email Address: info@x.com</p>");
  const m = mergeClientInfo([null, { from: "QA task", info: qa }]);
  assert.deepStrictEqual(m.fields.email, ["info@x.com"]);
  assert.deepStrictEqual(m.fields.phone, [], "an empty field keeps parseClientInfo's empty value");
});
t("everything matches: no findings, every row 'match'", () => {
  const r = compareConfirmed(values(["(984) 222-0026"], ["hello@btyco.com"], [["1110|27609", "1110 Mercantile Dr, Raleigh, NC 27609"]]), parseClientInfo(APPROVAL).fields);
  assert.deepStrictEqual(r.findings, []);
  assert.deepStrictEqual(r.rows.map((x) => [x.kind, x.status]), [["phones", "match"], ["emails", "match"], ["addresses", "match"]]);
});
t("a wrong phone used everywhere is caught (it used to pass: the site agreed with itself)", () => {
  const r = compareConfirmed(values(["(919) 555-0100"], ["hello@btyco.com"]), parseClientInfo(APPROVAL).fields);
  const texts = r.findings.map((f) => f.text);
  assert.ok(texts.includes("The confirmed phone number (984) 222-0026 is not on the site"), texts.join(" | "));
  assert.ok(texts.includes("(919) 555-0100 is on the site, but the confirmed phone number is (984) 222-0026"), texts.join(" | "));
  assert.ok(r.findings.every((f) => f.severity === "high" || f.kind === "addresses"));
});
t("a different email and an unconfirmed second address are listed", () => {
  const r = compareConfirmed(values(["(984) 222-0026"], ["info@btyco.com"], [["1110|27609", "1110 Mercantile Dr"], ["55|27601", "55 Main St, Raleigh, NC 27601"]]), parseClientInfo(APPROVAL).fields);
  const texts = r.findings.map((f) => f.text);
  assert.ok(texts.some((x) => /confirmed email hello@btyco.com is not on the site/.test(x)), texts.join(" | "));
  assert.ok(texts.some((x) => /"55 Main St, Raleigh, NC 27601" is on the site, but it is not a confirmed address/.test(x)), texts.join(" | "));
});
t("nothing written in the release approval task: Needs Verification, no findings", () => {
  const r = compareConfirmed(values(["(919) 555-0100"]), parseClientInfo("").fields);
  assert.deepStrictEqual(r.findings, []);
  assert.deepStrictEqual(r.rows.map((x) => x.status), ["unconfirmed", "unconfirmed", "unconfirmed"]);
  assert.ok(/Needs Verification/.test(confirmedLines(r.rows[0])[0]));
});
t("report lines say what was confirmed and what the site shows instead", () => {
  const r = compareConfirmed(values(["(919) 555-0100"]), parseClientInfo(APPROVAL).fields);
  const L = confirmedLines(r.rows[0]);
  assert.ok(/^Confirmed: \(984\) 222-0026 \(from the "Obtain beta site release approval" task\)$/.test(L[0]), L[0]);
  assert.ok(L.includes("Not on the site: (984) 222-0026"), L.join(" | "));
  assert.ok(L.includes("On the site but not confirmed: (919) 555-0100"), L.join(" | "));
});
t("addresses are matched by street number and ZIP, as the identity check keys them", () => {
  assert.deepStrictEqual(addressKey("1110 Mercantile Dr, Raleigh, NC 27609"), { num: "1110", zip: "27609" });
  assert.deepStrictEqual(addressKey("Suite 5, 1110 Mercantile Dr, Raleigh NC 27609-1234"), { num: "1110", zip: "27609" });
  assert.deepStrictEqual(addressKey("Raleigh, NC"), { num: "", zip: "" });
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
