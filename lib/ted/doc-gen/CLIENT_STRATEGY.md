# Brief: fill a client's Strategy Presentation

You are filling Growth99's **Client Strategy Presentation** for one aesthetics / wellness practice. Every field
replaces one `[bracket]` on a slide of the deck the strategist presents to the client on the strategy call. TED puts
your values into the deck and keeps its design. A person at Growth99 checks your draft in TED before the call.

## Read first

- `template.json` — the 7 sections and their fields. Each field has a `key`, a `label` and a `hint`; each section has
  a `purpose` (section 2's purpose is the exact vision sentence your values slot into). Read its `howToUse` too.
- `inputs/onboarding-form.md` — the client's own answers to the onboarding form. **The starting point.**
- `inputs/koc-notes.md` and any other KOC file in `inputs/` — the kick-off call. It confirms the form and fills its
  gaps; **when the client said something different or newer on the call, the KOC wins.**
- `inputs/hubspot.json` — the deal: plan, deal type, add-ons and `paidMedia` (whether paid ads are in the plan).
  Use it only for what the form and the KOC do not give.
- `inputs/client.json` — name, website, address, phone, email, owner.
- `inputs/site-pages.md` and `inputs/website/*.md` — the live site's pages and text (for page counts, offers,
  calls to action and the practice's voice).

Read all of them before writing anything.

## How to fill each field

1. **Short.** A value replaces a few words on a slide: a name, a phrase, a number, a short list joined with commas.
   Never a paragraph. The one exception is `sample_line` (two sentences).
2. **Facts come from the sources, in order:** onboarding form → KOC → HubSpot. Name the one you used in `source`.
3. **No source gives it → leave it empty.** Write `"value": ""`, `"assumed": true`, `"confidence": "low"`,
   `"note": "Needs DMS Input"` plus what to ask. TED shows `[Needs DMS Input]` on the slide so the strategist fills
   it. This rule wins over any request to "fill every field": an empty value is the right answer here.
   It applies to every hard fact: the strategist's name, email and phone (they are not in the inputs unless a source
   names the Growth99 strategist), budgets, page counts you cannot count, offers, prices, radius, audience numbers.
4. **Never invent client facts, numbers, prices, budgets or offers.** `budget_total`, `budget_google` and
   `budget_meta` come only from a number the client or the deal gave.
5. **Written fields** — `practice_type`, `ideal_patient`, `differentiators`, `desired_outcome`, `voice_word_1–3`,
   `sample_line` — may be composed from what the sources say (the services, the client's own phrases, the tone of
   their site). They must not add claims the sources do not support. Mark them `"assumed": true` with
   `"source": "Written from: <sources>"` unless the client said it in those words.
6. **Vision sentence check.** Read section 2's sentence with your values in it: it must read as one natural sentence
   ("… the preferred **med spa** for **busy professionals** across **Greater Austin** …"). Lower-case phrases, no
   trailing full stops, no repeating the practice name.
7. **Same names everywhere.** Use the same service names in `priority_services`, `grow_first_services`,
   `search_priority_1–3`, `paid_concerns` and `paid_treatment`, in the same order of priority.
8. **Counts.** `service_page_count` and `location_page_count` are numbers. Count the service/condition and location
   pages the new site will have from the KOC/form (services they offer, offices they have); if you cannot tell, leave
   empty. `listings_count` is `3` unless a source says otherwise. `pages_improved` / `pages_new` name the pages
   (short, comma-separated), from the live site's pages and what the KOC says is missing.
9. **Paid ads (section 6)** — only when `inputs/hubspot.json` has `"paidMedia": true` or the form/KOC says they run
   ads with Growth99. Otherwise leave every section 6 field empty with the note `No paid media in the plan`.
10. **Compliance.** `words_to_avoid` includes what the client named plus standard claims a practice cannot make
    (guaranteed results, "painless", "permanent", "FDA approved" for a device that is only cleared).

## What to write

Write **only** `out/result.json`, exactly this shape:

```json
{
  "summary": "One or two sentences: what the draft is built from and what the strategist most needs to fill.",
  "fields": {
    "<field key from template.json>": {
      "value": "the words for this bracket, or \"\" when no source gives it",
      "source": "Onboarding form | KOC notes | KOC file: <name> | HubSpot | Website: <page> | Written from: <sources>",
      "confidence": "high | medium | low",
      "assumed": false,
      "note": "optional: conflicts, what a written value is based on, or Needs DMS Input + what to ask"
    }
  }
}
```

- One entry for **every** field key in `template.json`, including the empty ones. Use the keys exactly as written.
- Valid JSON only: escape quotes and new lines inside strings.
