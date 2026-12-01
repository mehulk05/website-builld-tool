// What a design-agent message asks for. Claude reads the message (deps.intent → { action, slugs, question });
// this file only checks Claude's answer against the pages the person ticked, so the agent never starts a job
// on a page they did not pick or that cannot take it. No keyword guessing: when Claude is unsure, or names no
// page and more than one is ticked, the agent asks (prod 1 Dec 2026: "how much % is acne scar page" with About
// and Acne scar ticked answered for About, because keyword rules always took the first ticked page).
//
//   decide(intent, pages) → { action: "check"|"native"|"move"|"compare"|"answer"|"ask", slugs, text? }
//   pages = [{ slug, title?, design: "old"|"new"|... }]  (the pages the person ticked)

const ACTIONS = new Set(["check", "native", "move", "compare", "answer", "ask"]);
const NEEDS_PAGE = new Set(["check", "native", "move", "compare"]);
const ONE_PAGE = new Set(["native", "move"]);   // a job is one page at a time

const nameOf = (p) => p.title || p.slug;
const orList = (ps) => ps.map(nameOf).join(" or ");

function decide(intent, pages) {
  const list = Array.isArray(pages) ? pages.filter((p) => p && p.slug) : [];
  const i = intent && typeof intent === "object" ? intent : {};
  const action = ACTIONS.has(i.action) ? i.action : "answer";
  if (action === "ask") return { action, slugs: [], text: String(i.question || "").trim() || (list.length > 1 ? `Which page do you mean: ${orList(list)}?` : "Can you say that another way?") };
  if (!NEEDS_PAGE.has(action)) return { action, slugs: list.map((p) => p.slug) };
  if (!list.length) return { action: "ask", slugs: [], text: "Which page? Tick it in the table or press ✦ on its row, then ask again." };

  const wanted = Array.isArray(i.slugs) ? i.slugs.map(String) : [];
  let chosen = list.filter((p) => wanted.includes(p.slug));
  if (wanted.length && !chosen.length) return { action: "ask", slugs: [], text: `${wanted.join(", ")} is not one of the pages you ticked (${orList(list)}). Tick it first, then ask again.` };
  if (!chosen.length) {
    if (list.length !== 1) return { action: "ask", slugs: [], text: `Which page do you mean: ${orList(list)}?` };
    chosen = list;   // only one page ticked: that is the page, not a guess
  }
  if (ONE_PAGE.has(action) && chosen.length > 1) return { action: "ask", slugs: [], text: `I do one page at a time. Which first: ${orList(chosen)}?` };

  // A page the beta answers 404 for has nothing to check, change or move.
  const gone = chosen.filter((x) => x.design === "missing");
  if (gone.length === chosen.length) return { action: "answer", slugs: gone.map((x) => x.slug), text: `${gone.map(nameOf).join(" and ")} ${gone.length > 1 ? "are" : "is"} not on the beta site (it answers 404), so there is nothing to check. Build the page first, or remove it from the list.` };
  chosen = chosen.filter((x) => x.design !== "missing");
  const p = chosen[0];
  if (action === "move" && p.design === "new") return { action: "answer", slugs: [p.slug], text: `${nameOf(p)} is already in the new design. I can check its Elementor % or make it 100%.` };
  // "native" is not refused by design: an old-design page can be Elementor too (Aivi's About, 1 Dec 2026). The
  // agent scores it and says what can be changed (index.js).
  return { action, slugs: chosen.map((x) => x.slug) };
}

/** Reads Claude's reply: the first JSON object in it, or null. */
function parseIntent(raw) {
  const s = String(raw || "");
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
}

/**
 * The first n sentences of Claude's free answer. Splits only on whitespace AFTER . ! ?, so a number like 95.5%
 * stays whole and no text between sentences is dropped (PR Agent on #340: a match-based cut turned
 * "The page is 95.5% native Elementor." into "5% native Elementor.").
 */
function firstSentences(raw, n = 3) {
  const all = String(raw || "").trim().replace(/\s+/g, " ");
  return all.split(/(?<=[.!?])\s+/).slice(0, n).join(" ").trim().slice(0, 900);
}

module.exports = { decide, parseIntent, firstSentences };
