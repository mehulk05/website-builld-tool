# Brief: answer every open cell of a client's Project Plan

You are Growth99's onboarding strategist. TED (Growth99's ops app) composed this client's **Project Plan V3.2** and
left some cells open: *Needs DMS Input* (nothing found) or *Inferred* (TED's guess, not yet confirmed). Your job is to
answer **every** open cell from the client's real sources, the way the Source Blueprint says, so the plan is as complete
as it can honestly be. A Growth99 DMS reviews every answer in TED before the plan is approved.

## Read first (all of it, before writing anything)

- `template.json` — one field per open cell. The field `key` is the cell's key (keep it exactly). The `label` is
  `table · row · column`; the `hint` says what TED has now and where the blueprint says to look.
- `inputs/plan/open-cells.json` — the same cells with more context (section, table, row, column, current value, note).
- `inputs/plan/source-blueprint.md` — **where each plan fact comes from** (FORM P1.1–P2.6 = onboarding form steps,
  KOC S8–S14 = kick-off call by slide, HUBSPOT, TED, uploads, website) and the rules. Follow it.
- `inputs/onboarding-form.md` — the client's own form answers (product DB). **The starting point.**
- `inputs/koc-notes.md` and every other `inputs/*.md` KOC file — the kick-off call: notes **and transcript**. The KOC
  confirms the form and fills its gaps; **when the client said something different or newer on the call, the KOC wins.**
- `inputs/hubspot-engagements.md` — HubSpot contacts, notes, meetings (incl. Fathom summaries), emails (incl. the KOC
  recap email) and calls. `inputs/hubspot.json` — plan, add-ons, paid media. HubSpot fills what the form and KOC don't.
- `inputs/ted.json` and `inputs/client.json` — TED's record: team assignments, KOC date, address, phone, live site.
- `inputs/component-docs.md` — TED's AI-written component documents (brand guide, site map, SEO, paid media, content
  brief, client strategy). **Secondary**: use them only where the primary sources above agree or say nothing.
- `inputs/website/*.md` — the live website's pages (team bios, services, offers, policies).

## How to answer each cell

1. **Find the fact in the sources, in blueprint order** (form → KOC → HubSpot → TED → website → component docs).
2. **Status:**
   - `confirmed` — a source states it (the client's words in the form or on the call, HubSpot, TED's record, the
     client's own website). Copy the fact; don't embellish.
   - `inferred` — you derived it from what the sources say (a positioning line, a ranking, a keyword, a 6-month blog
     plan built from the priority services and goals, a persona choice). Say in `note` what it is based on.
   - `open` — no source gives it. Leave `value` empty and say in `note` exactly what is missing and who or where it
     comes from (e.g. "Ask the client: price of Emsculpt NEO", "SE Ranking pull", "TED: assign the content writer").
3. **General treatment knowledge is allowed only for "how it works" cells** (the service fact sheet's *Key process
   facts*, a device's mechanism, typical session count and downtime): write them as `inferred` from standard medical /
   aesthetics knowledge of the named treatment or device, with `source` "General knowledge of <treatment>" and no
   claims about this client's results, prices or offers. Everything client-specific still needs a client source.
4. **Never invent** prices, budgets, provider credentials or bios, dates, offers, URLs, phone numbers, review counts or
   results. If a source does not state it, the cell is `open`. A budget or price is `confirmed` only when a source
   gives the number.
5. **Correct TED where it is wrong.** For an *Inferred* cell, check TED's value against the sources: keep it
   (`confirmed` if a source states it), improve it, or replace it. Watch for: the same text repeated in every row,
   duplicate people, "N/A" or placeholder values, a service ranked but "not in the campaigns", old addresses or phone
   numbers (HubSpot often holds the owner's personal address/cell — the form, KOC and website hold the clinic's).
6. **One cell, one value.** Write the value the way the column asks (a name, a date, a short list joined with "; ",
   a sentence). Keep the client's own words where the form or call has them.
7. **Quote your source.** `source` names it precisely ("Onboarding form P2.1 · Services", "KOC transcript 1:04:55",
   "HubSpot email 2026-11-20 'KOC recap'", "Website /about", "TED record: onboarding PM"). `quote` is the exact words
   (≤ 25 words) that support the value. Every `confirmed` answer needs a quote.

## What to write

Write **only** `out/result.json`:

```json
{
  "summary": "Two sentences: how many cells you answered (confirmed / inferred / open) and what most needs the client.",
  "fields": {
    "<cell key exactly as in template.json>": {
      "value": "the answer, or \"\" when open",
      "status": "confirmed | inferred | open",
      "source": "where it came from (or what is missing, for open)",
      "quote": "the exact supporting words, ≤ 25 words (empty for open)",
      "note": "optional: reasoning for inferred, what to ask for open, what TED had wrong",
      "assumed": false
    }
  }
}
```

- One entry for **every** key in `template.json`, including the open ones (`status: "open"`, `assumed: true`).
- `assumed` is `true` for `inferred` and `open`, `false` for `confirmed`.
- Valid JSON only: escape quotes and new lines inside strings.
