// Does the city come out of the form's "location" answer, or does a street?
//
// Every input below is a real answer taken from job_runs — all fifteen distinct
// ones on record — plus the shapes that broke. Splitting on the first comma put
// "523 Hilltop Plaza" where a city belonged, and it reached the page keyword,
// the H1 and the meta title.

const assert = require("assert");
const { splitLocation } = require("./lib/sitegen/location");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};
const eq = (input, city, state) => {
  const got = splitLocation(input);
  assert.deepStrictEqual(got, { city, state },
    `${JSON.stringify(input)} -> ${JSON.stringify(got)}`);
};

console.log("\nthe plain answers, which already worked");

t("City, ST", () => {
  eq("Sycamore, IL", "Sycamore", "IL");
  eq("Bronx, NY", "Bronx", "NY");
  eq("Lehi, UT", "Lehi", "UT");
  eq("Nashville, TN", "Nashville", "TN");
  eq("Peoria, AZ", "Peoria", "AZ");
  eq("Scottsdale, AZ", "Scottsdale", "AZ");
  eq("Verona, WI", "Verona", "WI");
  eq("Mountain Home, ID", "Mountain Home", "ID");
});

t("City, StateName keeps the spelling the form used", () => {
  eq("Carmel, Indiana", "Carmel", "Indiana");
  eq("Zionsville, Indiana", "Zionsville", "Indiana");
  eq("Lafayette, Colorado", "Lafayette", "Colorado");
  eq("Stonewall, Louisiana", "Stonewall", "Louisiana");
});

console.log("\nthe postal addresses, which did not");

t("a street and a suite no longer become the city", () => {
  // The one that reached a client's home page.
  eq("523 Hilltop Plaza, suite 4 Virginia Beach, VA", "Virginia Beach", "VA");
});

t("a floor and a trailing ZIP are dropped too", () => {
  eq("2102B Gallows Road, second floor Vienna, VA 22182", "Vienna", "VA");
});

t("a street with no city gives no city, not the street", () => {
  eq("7010 Little River Turnpike suite 440", "", "");
});

console.log("\nthe edges");

t("nothing in, nothing out", () => {
  eq("", "", "");
  eq(null, "", "");
  eq(undefined, "", "");
  eq("   ", "", "");
});

t("a bare town with no state is still a town", () => {
  eq("Sycamore", "Sycamore", "");
});

t("an unknown last word is not a state", () => {
  // "Ontario" is a real place but not a US state we map, so nothing is invented.
  eq("Toronto, Ontario", "", "");
});

t("other unit designators", () => {
  eq("12 Main St, unit B Peoria, AZ", "Peoria", "AZ");
  eq("900 Oak Ave, ste. 12 Verona, WI", "Verona", "WI");
});

t("extra whitespace and trailing punctuation", () => {
  eq("  Sycamore ,  IL  ", "Sycamore", "IL");
  eq("Sycamore, IL.", "Sycamore", "IL");
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
