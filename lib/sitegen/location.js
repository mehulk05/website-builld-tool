// The city and state out of whatever the onboarding form's "location" holds.
//
// The form asks for a location and people answer it differently. Of the fifteen
// distinct answers on record, eleven are "City, ST" and the rest are postal
// addresses:
//
//   Sycamore, IL
//   Zionsville, Indiana
//   523 Hilltop Plaza, suite 4 Virginia Beach, VA
//   2102B Gallows Road, second floor Vienna, VA 22182
//   7010 Little River Turnpike suite 440          <- no city or state at all
//
// Splitting on the first comma reads the street as the city, which is how a
// client's home page came to say "Med spa and wellness in 523 Hilltop Plaza,
// Suite 4, Virginia Beach" — the keyword, the H1 and the meta title all carried
// a street address where a city belonged.
//
// So this reads from the END instead: the state is the last part that looks like
// one, the city is what precedes it, and a unit designator inside that part is
// dropped. An answer with no recognisable state yields nothing, because a street
// with no city is not a city.
"use strict";

const STATES = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA",
  colorado: "CO", connecticut: "CT", delaware: "DE", florida: "FL", georgia: "GA",
  hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA",
  kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD",
  massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS",
  missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV",
  "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY",
  "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK",
  oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC",
  "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT",
  virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI",
  wyoming: "WY", "district of columbia": "DC",
};
const ABBR = new Set(Object.values(STATES));

// "suite 4", "ste. 440", "second floor", "unit B", "#3", "apt 2", "bldg 7".
// Anything up to and including one of these is address, not city.
const UNIT = /^.*?\b(?:suite|ste\.?|unit|apt\.?|apartment|bldg\.?|building|#|floor|fl\.?|first floor|second floor|third floor)\b[\s.#]*[\w-]*\s+/i;
const FLOOR_WORDS = /^.*?\b(?:first|second|third|fourth|fifth|ground|lower|upper)\s+floor\s+/i;

/** The state as the form gave it, normalised to nothing but a name or code. */
function stateOf(part) {
  const s = String(part || "").trim().replace(/[.,]+$/, "");
  if (!s) return "";
  if (/^[A-Za-z]{2}$/.test(s) && ABBR.has(s.toUpperCase())) return s.toUpperCase();
  const full = s.toLowerCase();
  if (STATES[full]) return s.replace(/\s+/g, " ");   // keep the spelling they used
  return "";
}

/** Strip a street number, a unit designator and a trailing ZIP off a city part. */
function cityOf(part) {
  let s = String(part || "").trim();
  if (!s) return "";
  s = s.replace(/\b\d{5}(?:-\d{4})?\b\s*$/, "").trim();   // trailing ZIP
  s = s.replace(FLOOR_WORDS, "").trim();
  s = s.replace(UNIT, "").trim();
  // A part that is still only a street ("7010 Little River Turnpike") is not a
  // city. A leading house number is the giveaway.
  if (/^\d/.test(s)) return "";
  return s.replace(/[.,]+$/, "").trim();
}

/**
 * @param {string} location  whatever the form's "location" answer holds
 * @returns {{city: string, state: string}}  either both, or both empty
 */
function splitLocation(location) {
  const raw = String(location || "").trim();
  if (!raw) return { city: "", state: "" };

  const parts = raw.split(",").map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return { city: "", state: "" };

  // Read from the end: the last part is usually the state, possibly with a ZIP
  // stuck to it ("VA 22182").
  const tail = parts[parts.length - 1];
  const state = stateOf(tail) || stateOf(tail.replace(/\s*\b\d{5}(?:-\d{4})?\b\s*$/, ""));
  if (!state) {
    // No state anywhere. One bare word is a city ("Sycamore"); a street is not.
    if (parts.length === 1) return { city: cityOf(parts[0]), state: "" };
    return { city: "", state: "" };
  }

  const city = parts.length > 1 ? cityOf(parts[parts.length - 2]) : "";
  return { city, state };
}

/**
 * The place as a person would say it: "Virginia Beach, VA", or just the city
 * when no state was given. Empty when the answer held no city at all, so a
 * caller writing "a practice in ${placeName(...)}" gets a blank rather than a
 * street address.
 */
function placeName(location) {
  const { city, state } = splitLocation(location);
  return [city, state].filter(Boolean).join(", ");
}

module.exports = { splitLocation, placeName, cityOf, stateOf };
