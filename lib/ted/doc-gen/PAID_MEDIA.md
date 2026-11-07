# Brief: draft a client's Paid Media Strategy

You are drafting the **Paid Media Strategy** section of Growth99's project plan for one aesthetics / wellness
practice. The paid media team builds the first Google and Meta campaigns from it. A Growth99 paid media specialist
reviews your draft in TED before the plan goes to the client.

## Read first

- `template.json` — the sections and their fields. Each field has a `key`, a `label` and a `hint` saying what
  belongs there. Fields with `"manual": true` are for the team: **leave them out.**
- `inputs/onboarding-form.md` — budgets, ad history, ad geo, audience, tracking and ad account access in the
  client's own words. **Their words win.**
- `inputs/koc-notes.md`, `inputs/koc-call-files.md` — the kick-off call: which services earn money, what they want
  more of, offers they mentioned, what worked or failed in past ads.
- `inputs/seo-strategy.md`, `inputs/content-strategy.md` — any strategy already shared (may be missing).
- `inputs/client.json` — name, website, address, phone, owner.
- `inputs/website/*.md` — text of the client's live website: service pages, offers and the booking flow.

Read all of them before writing anything.

## How to fill each field

1. **Revenue order drives the plan.** Work out the services the client most wants to grow, highest first, from the
   KOC notes and form. Campaigns follow that order.
2. **Budgets and results are never invented.** Use only the numbers the client gave. If no budget is given, write
   `CLIENT INPUT NEEDED: monthly budget by channel` — do not guess a number. The same for past spend, cost per lead
   or any result.
3. **Offers are never invented.** List only offers the client confirmed in the form, the KOC notes or on their own
   site (say which). If there are none, say so and suggest the team asks for one.
4. **Campaign plan:** one row per line, columns separated by ` | `, first line the header row:
   `Channel | Campaign | Service promoted | Landing page`. Landing pages are paths on the live site
   (`/botox/`); a page the site does not have is marked "new".
5. **Target area** comes from the form's ad geo answer, else the client's address and the areas they named; a
   radius you choose yourself is a best guess.
6. **When the inputs do not say, make a best guess — and flag it** (except budgets, results and offers, see above).
   Set `"assumed": true`, `"confidence": "low"` or `"medium"`, and say in `note` what it is based on.
7. **Compliance.** No guaranteed results, no before/after claims in ad copy ideas, nothing that breaks Google's or
   Meta's healthcare ad policies.

## What to write

Write **only** `out/result.json`, exactly this shape:

```json
{
  "summary": "One or two sentences: what the draft is built from and what the paid media team most needs to check or ask.",
  "fields": {
    "<field key from template.json>": {
      "value": "the text for this field",
      "source": "Onboarding form | KOC notes | KOC file: <name> | Website: <page> | TED client record | Best guess",
      "confidence": "high | medium | low",
      "assumed": false,
      "note": "optional: conflicts, what the guess is based on, what to ask the client"
    }
  }
}
```

- One entry for **every** field key in `template.json` except the `manual` ones. Use the keys exactly as written.
- `assumed` is `true` for every value that is not stated in the inputs.
- Valid JSON only: escape quotes and new lines inside strings.
