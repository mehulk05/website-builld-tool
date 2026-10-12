"use strict";
// The client's KOC call (TED's koc.call task) for the beta site build: server.js kocGate holds a build
// until TED says the call is done, then hands the notes people wrote on the task to the build as one
// guideline file (lib/oneshot/run.js). Pure helpers, no network.

/** The KOC notes comments as plain text, oldest first, each with who wrote it and when. */
function kocNotesText(notes) {
  const strip = (h) => String(h || "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h[1-6])>/gi, "\n").replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return (notes || []).map((n) => {
    const text = strip(n && n.html);
    return text ? `${(n && n.author) || "Someone"}${n && n.at ? ", " + String(n.at).slice(0, 10) : ""}:\n${text}` : "";
  }).filter(Boolean).join("\n\n");
}

/** The KOC call notes as a guideline section: design (look, colours, fonts, sites they like), pages, what to avoid. */
function kocSection(notes) {
  return {
    id: "koc-call-notes", title: "KOC call notes — the client's own words", source: "the kick-off call (TED)",
    text: ["Notes from the kick-off call with the client. Follow them for the design (look and feel, colours, fonts,",
      "sites they like), the pages they asked for and what to avoid. Where they disagree with client.json on a fact",
      "(address, phone, services), client.json wins; on look and feel, these notes win.", "", String(notes || "").trim()].join("\n"),
  };
}

module.exports = { kocNotesText, kocSection };
