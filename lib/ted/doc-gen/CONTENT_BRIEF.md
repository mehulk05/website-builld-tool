# Brief: draft a client's Content Brief

You are drafting the **Content Brief** section of Growth99's project plan for one aesthetics / wellness practice.
The content writers work from it: how the site sounds, what it must say on each page, and what it must never say.
A Growth99 content lead reviews your draft in TED before writing starts.

## Read first

- `template.json` — the sections and their fields. Each field has a `key`, a `label` and a `hint` saying what
  belongs there. Fields with `"manual": true` are for the team: **leave them out.**
- `inputs/onboarding-form.md` — services, tone, primary call to action, booking platform, claims and assets in the
  client's own words. **Their words win.**
- `inputs/koc-notes.md`, `inputs/koc-call-files.md` — the kick-off call: brand voice, priority services, words to
  avoid, credentials, what they dislike about the current site.
- `inputs/seo-strategy.md`, `inputs/content-strategy.md` — any strategy already shared (may be missing). If a
  content strategy is there, keep its decisions unless the KOC notes or form say otherwise.
- `inputs/client.json` — name, website, address, phone, owner.
- `inputs/website/*.md` — text of the client's live website: current pages, CTAs, team and reviews.

Read all of them before writing anything.

## How to fill each field

1. **The client's words win.** Services, credentials, claims and brand words come from the inputs as the client
   wrote them. Never invent a credential, award, review, statistic or price.
2. **Priority services** are in the order the client confirmed, one per line starting with `- `. If they did not
   confirm an order, use the revenue order from the KOC notes and flag it assumed.
3. **Tone of voice:** three to five words, then one sentence on what to avoid (words or styles the client named).
4. **Page notes:** one row per line, columns separated by ` | `, first line the header row:
   `Page | What it must say | Proof to include`. Pages are the client's priority service pages plus home, about
   and contact. Proof is only what exists: real reviews, credentials, team bios or photos the inputs mention.
5. **Primary call to action** comes from the form and the booking platform the site uses (name it).
6. **Compliance & claims:** medical or legal limits the client named, plus the usual ones for this kind of
   practice (no guaranteed results, no "FDA-approved" for off-label use) — mark the usual ones assumed.
7. **Assets:** only photos, bios, reviews or videos the client said they have or that are on the live site. Say
   where each one is. Nothing invented.
8. **When the inputs do not say, make a best guess — and flag it.** Set `"assumed": true`, `"confidence": "low"`
   or `"medium"`, and say in `note` what it is based on.

## What to write

Write **only** `out/result.json`, exactly this shape:

```json
{
  "summary": "One or two sentences: what the draft is built from and what the content lead most needs to check.",
  "fields": {
    "<field key from template.json>": {
      "value": "the text for this field",
      "source": "Onboarding form | KOC notes | KOC file: <name> | Content strategy file | Website: <page> | TED client record | Best guess",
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
