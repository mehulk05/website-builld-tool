// node lib/sitegen/live-site.test.js — house layouts for a client with no website (2026-12-04)
"use strict";
const assert = require("assert");
const L = require("./live-site");

assert.strictEqual(L.houseKind({ name: "NuGenesis Medical Spa", services: ["Botox", "HydraFacial"] }), "medspa");
assert.strictEqual(L.houseKind({ name: "Bright Smiles", services: ["Teeth whitening", "General dentistry"] }), "dental");
assert.strictEqual(L.houseKind({ name: "Mora", services: ["Haircut", "Blowout"] }), "salon");
// A med spa that also does hair is still a med spa.
assert.strictEqual(L.houseKind({ name: "Glow", services: ["Botox", "Blowout"] }), "medspa");
assert.strictEqual(L.houseKind({ name: "Warrior", about: "regenerative medicine and pain care" }), "wellness");
assert.strictEqual(L.houseKind({}), "medspa");

// Every list ends with the whole med spa list, without repeats, and the order depends on the name.
const a = L.houseLayoutReferences({ name: "NuGenesis Medical Spa" });
const b = L.houseLayoutReferences({ name: "Aivi Aesthetics" });
assert.strictEqual(new Set(a).size, a.length);
assert.deepStrictEqual([...a].sort(), [...L.HOUSE_LAYOUTS.medspa].sort());
assert.notStrictEqual(a[0], b[0]);
assert.deepStrictEqual(L.houseLayoutReferences({ name: "NuGenesis Medical Spa" }), a);
const d = L.houseLayoutReferences({ name: "Kids Dental", services: ["dentistry"] });
assert.ok(L.HOUSE_LAYOUTS.dental.includes(d[0]) && d.length === 10);

assert.ok(L.isHouseLayout("https://www.refinekcaesthetics.com/about/"));
assert.ok(!L.isHouseLayout("https://ruma.com"));
assert.ok(!L.isHouseLayout(""));
assert.match(L.HOUSE_BRIEF, /HOUSE PATTERN/);
console.log("live-site ok");
