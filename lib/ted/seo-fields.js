"use strict";
/**
 * A page's SEO title or meta description, with the words given, written in code.
 *
 * "About Us page: set the SEO title to …" (TED 94710, Beauty Co, 3 Nov) ended as
 * "could not work out which part of the page to change": the page had no
 * seo.json (a page gets one only once it has SEO data), so there was no file to
 * offer the planner. Nothing here needs a model: the field is named in the
 * request and the words are in it. The file is created when it is missing, in the
 * shape lib/gitops/compile.js writes.
 *
 * Alt text is not handled here: it is a picture's, and goes through ::images.
 *
 * applyTedItems(root, items, pageDirsOf) -> { swaps, handled }
 */
const fs = require("fs");
const path = require("path");
const GJ = require("../../gitops-json");

// Which Rank Math field an item names; null when it is not one of the two (alt text, robots…).
function fieldOf(item) {
  const t = `${item.title || ""} ${item.quote || ""} ${item.instruction || ""}`;
  if (/\balt(?:ernative)?[\s-]*text\b|\balt\s+tag\b/i.test(t)) return null;
  if (/\bmeta[\s-]*description\b|\bseo\s+description\b|\bdescription\b[^.]{0,30}\b(?:google|search)/i.test(t)) return "rank_math_description";
  if (/\b(?:seo|meta|page|browser|tab)[\s-]*title\b|\btitle\s+tag\b/i.test(t)) return "rank_math_title";
  return null;
}

const LIMIT = { rank_math_title: 70, rank_math_description: 160 };

function applyTedItems(root, items, pageDirsOf) {
  const swaps = [], handled = new Set();
  (items || []).forEach((item, i) => {
    const n = i + 1;
    if (!item || item.kind !== "seo" || item.action !== "do") return;
    const words = String(item.literal || "").trim();
    const field = fieldOf(item);
    if (!field || !words) return;                           // left for the planner
    const dirs = pageDirsOf(item);
    if (!dirs.length) return;
    const files = [];
    for (const dir of dirs) {
      const rel = `${dir}/seo.json`;
      const abs = path.join(root, rel);
      let doc = { schema_version: 1, provider: "rank_math", fields: {} };
      if (fs.existsSync(abs)) { try { doc = JSON.parse(fs.readFileSync(abs, "utf8")); } catch (_) { continue; } }
      doc.fields = doc.fields && typeof doc.fields === "object" ? doc.fields : {};
      if (doc.fields[field] === words) continue;
      doc.fields[field] = words;
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      GJ.writeJson(abs, doc);
      files.push({ rel: `${rel}${GJ.SEP}seo`, count: 1 });
    }
    handled.add(n);
    if (!files.length) { item.result = { status: "already", note: `the ${field === "rank_math_title" ? "SEO title" : "meta description"} already reads "${words.slice(0, 80)}"` }; return; }
    if (words.length > LIMIT[field]) item.flag = `${field === "rank_math_title" ? "the SEO title" : "the meta description"} is ${words.length} characters; Google shows about ${LIMIT[field]} - please confirm it is right`;
    swaps.push({ n, what: item.title, replaces: "", literal: words, files });
  });
  return { swaps, handled };
}

module.exports = { applyTedItems, fieldOf };
