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

  const p = chosen[0];
  if (action === "move" && p.design !== "old") return { action: "answer", slugs: [p.slug], text: `${nameOf(p)} is already in the new design. I can check its Elementor % or make it 100%.` };
  if (action === "native" && p.design !== "new") return { action: "answer", slugs: [p.slug], text: `${nameOf(p)} is still in the old design, so it isn't built in Elementor yet. Move it to the new design first; that builds it in native Elementor.` };
  return { action, slugs: chosen.map((x) => x.slug) };
}

/** Reads Claude's reply: the first JSON object in it, or null. */
function parseIntent(raw) {
  const s = String(raw || "");
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
}

module.exports = { decide, parseIntent };
