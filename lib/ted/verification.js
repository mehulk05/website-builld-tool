"use strict";

// A diff miss is inconclusive while the deployed page can still be checked.
function initialResult(verdict) {
  if (verdict.done === true) return { status: "done", how: "diff", note: "" };
  if (verdict.how === "no lines changed") return { status: "not_done", how: "diff", note: "Nothing was changed for this item" };
  return { status: "unsure", how: "diff", note: "The change could not be confirmed in the diff; checking the live page" };
}

// Whether the work check's verdict becomes the item's result. An item with no
// result yet takes it. So does one the retry went back for: its first pass
// failed ("could not change …"), the retry's write carries no item number, and
// the diff after the retry is the evidence. Before, that first failure stuck and
// a change made and deployed read "not done" (TED 91736, Solara, 9 Nov).
function takesVerdict(item, verdict) {
  if (!item) return false;
  if (!item.result) return true;
  return !!item.retried && verdict && verdict.done === true && item.result.status === "not_done";
}

function reconcile(check, items) {
  if (!check || !Array.isArray(check.results)) return check;
  const byIndex = new Map((items || []).filter((it) => it.verificationIndex != null)
    .map((it) => [it.verificationIndex, it]));
  for (const verdict of check.results) {
    const result = byIndex.get(verdict.n)?.result;
    if (!result) continue;
    verdict.done = ["done", "already"].includes(result.status) ? true
      : result.status === "not_done" ? false : null;
    if (result.how) verdict.how = result.how;
    if (result.note) verdict.evidence = result.note;
  }
  check.done = check.results.filter((r) => r.done === true).length;
  check.missed = check.results.filter((r) => r.done === false).length;
  return check;
}

module.exports = { initialResult, takesVerdict, reconcile };
