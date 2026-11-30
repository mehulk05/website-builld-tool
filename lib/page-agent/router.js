// Which action a design-agent message asks for. Fixed rules, so every case can be tested and the
// agent never starts a job the person did not ask for; free questions go to Claude as "answer".
//
//   route(text, pages) → { action: "check"|"native"|"move"|"compare"|"answer"|"pick", slug, reason }
//   pages = [{ slug, design: "old"|"new" }]  (the pages the person picked; first one is the target)

const RX = {
  move: /\b(move|migrat\w*|new design|redesign this|convert (it|this|the page)? ?to (the )?new)\b/i,
  // Only asking for the change starts a job: "which widgets are not native" is a question (check).
  native: /(\b100\s*%|\bmake (it|this|the page|this page)? ?(fully |all |100% )?(native|elementor)\b|\bconvert\b.*\belementor\b|\bfix (the )?(html|elementor)\b)/i,
  check: /\b(elementor\s*(%|percent|score)?|how (good|native)|quality|score|percent|%|html widgets?|not native)\b/i,
  compare: /\b(compare|match(es)? (the )?(approved )?design|vs (the )?design|design match)\b/i,
};

function route(text, pages) {
  const t = String(text || "").trim();
  const list = Array.isArray(pages) ? pages : [];
  if (!list.length) return { action: "pick", slug: null, reason: "no page picked" };
  const pick = (want) => list.find((p) => p.design === want);
  // Order matters: "make it 100% elementor" mentions elementor (check) but asks for the change (native).
  if (RX.move.test(t)) {
    const old = pick("old");
    return old ? { action: "move", slug: old.slug, reason: "move an old page" } : { action: "answer", slug: list[0].slug, reason: "already in the new design" };
  }
  if (RX.native.test(t)) {
    const neu = pick("new");
    return neu ? { action: "native", slug: neu.slug, reason: "make a new-design page native" } : { action: "answer", slug: list[0].slug, reason: "old pages must move first" };
  }
  if (RX.compare.test(t)) return { action: "compare", slug: (pick("new") || list[0]).slug, reason: "compare with the approved design" };
  // "Why is the FAQ not native?" wants an explanation (Claude, with the page's score as facts), not the card again.
  if (/^\s*(why|explain|what does|what do|how come)\b/i.test(t)) return { action: "answer", slug: list[0].slug, reason: "free question" };
  if (RX.check.test(t)) return { action: "check", slug: list[0].slug, reason: "Elementor score" };
  return { action: "answer", slug: list[0].slug, reason: "free question" };
}

module.exports = { route };
