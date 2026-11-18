"use strict";
// Easy / Medium / Hard for a request on the Run Automation page, and the
// questions it leaves open - decided when the request is LISTED, so the team
// sees at a glance what to run and answers the questions ahead of the run
// (user, 18 Nov 2026: TED 96311 c.89566 turned out to be mostly a person's
// work only after Run was pressed).
//
// The checklist is lib/ted/understand.js's: every item "do", "question" or
// "person". Grouped:
//   runs - the tool does it ("do")
//   ask  - an answer settles it: a question, or a person item whose only gap
//          is something the team can hand over (needs, not blocked)
//   cant - everything else a person must do (copy, video, photo edits, files
//          the tool cannot open)
// Grade (agreed with the user, 18 Nov 2026; tightened after the queue audit the
// same day: Derm Institute with 9 runs of 18 and Solara with 7 of 18 were Easy,
// and a pasted flyer or a list of test pages was Hard):
//   none   - nothing to change: a reply or a thank-you ("Confirmed. Thanks!")
//   medium - only answers are missing (nothing runs yet, but nothing needs a
//            person): it is easy once the team answers
//   hard   - nothing runs and something needs a person, or more than a third
//            of the items can't be done
//   medium - half or more of the items need an answer or a person
//   easy   - the rest: 9 runs + 1 question is easy; 9 runs + 1 can't is easy,
//            with that one item shown for a person
//
// No I/O: server.js reads, this decides.

const crypto = require("crypto");

const GRADES = ["none", "easy", "medium", "hard"];

/** Which bucket one checklist item falls in. */
function bucketOf(it) {
  if (!it) return "cant";
  if (it.action === "do") return "runs";
  if (it.action === "question") return "ask";
  if (it.action === "person" && it.needs && !it.blocked) return "ask";
  return "cant";
}

/**
 * What the team must answer: every question, and every person item an answer
 * would settle (a photo, a link, the words). Blocked items stay a person's.
 * (Was server.js tedOpenQuestions - the preflight and the grader share it.)
 */
function openQuestions(checklist) {
  return ((checklist && checklist.items) || [])
    .filter((i) => bucketOf(i) === "ask")
    .slice(0, 30)
    .map((i, k) => ({
      n: k + 1,
      q: String(i.action === "question" ? (i.question || i.title) : (i.needs.what ? `${i.title}: please provide ${i.needs.what}` : i.reason || i.title)).slice(0, 400),
      needs: i.needs || { type: "text", what: "", options: [] },
      item: String(i.title || "").slice(0, 160),
      quote: String(i.quote || "").slice(0, 300),
      pages: (i.pages || []).slice(0, 4),
    }));
}

/**
 * @returns {{grade: "none"|"easy"|"medium"|"hard", counts: {runs, ask, cant}, items: {title, bucket, note}[], why: string}}
 */
function gradeChecklist(checklist) {
  const all = ((checklist && checklist.items) || []).filter(Boolean);
  const counts = { runs: 0, ask: 0, cant: 0 };
  const items = all.map((it) => {
    const bucket = bucketOf(it);
    counts[bucket]++;
    const note = bucket === "cant" ? (it.reason || "") : bucket === "ask" ? (it.question || (it.needs && it.needs.what) || it.reason || "") : "";
    return { title: String(it.title || it.quote || "").slice(0, 160), bucket, note: String(note).slice(0, 240) };
  }).slice(0, 40);
  const n = all.length;
  let grade, why;
  const open = counts.ask + counts.cant;
  if (!n) { grade = "none"; why = "nothing to change in it (a reply or a thank-you) - Ignore it if so"; }
  else if (!counts.runs && !counts.cant) { grade = "medium"; why = `waiting on ${counts.ask === 1 ? "1 answer" : `${counts.ask} answers`}, then the tool can do it`; }
  else if (!counts.runs) { grade = "hard"; why = counts.cant === n ? "nothing in it the tool can run" : `nothing runs; ${counts.cant} of ${n} items need a person`; }
  else if (counts.cant * 3 > n) { grade = "hard"; why = `${counts.cant} of ${n} items need a person`; }
  else if (open * 2 >= n) { grade = "medium"; why = counts.cant ? `${open} of ${n} items need an answer or a person` : `${counts.ask} of ${n} items need an answer first`; }
  else { grade = "easy"; why = counts.cant ? `the tool does ${counts.runs} of ${n}; ${counts.cant} for a person` : `the tool does ${counts.runs} of ${n}`; }
  return { grade, counts, items, why };
}

/** Changes when the request's words, its pictures or the saved answers change: then it is graded again. */
function requestHash(text, images, answers) {
  const h = crypto.createHash("sha1");
  h.update(String(text || ""));
  h.update("\u0000" + (Number(images) || 0));
  h.update("\u0000" + JSON.stringify((answers || []).map((a) => [a.q, a.a])));
  return h.digest("hex").slice(0, 16);
}

/** The block a request carries the team's answers in (the preflight's wording, unchanged). */
function answersPrompt(given, round = 1) {
  const qa = (given || []).map((x) => "- Question: " + x.q + "\n  Answer" + (x.type === "code" ? " (embed code - place it exactly as given)" : "") + ": " + x.a).join("\n");
  return `\n\nANSWERS FROM THE TEAM${round > 1 ? ` (round ${round})` : ""} to the questions asked about this request (they settle those questions; act on them):\n` + qa;
}

module.exports = { GRADES, bucketOf, openQuestions, gradeChecklist, requestHash, answersPrompt };
