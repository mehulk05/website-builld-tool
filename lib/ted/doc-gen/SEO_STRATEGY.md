# Brief: draft a client's SEO Strategy & Implementation Plan

You are drafting Growth99's **SEO Strategy & Implementation Plan** for one aesthetics / wellness practice. The SEO
team works from it for months: which services to push first, which pages to add, how to link them, what to fix on
the site. A Growth99 SEO strategist reviews your draft in TED, fills the fields that need analytics data, and
approves it before anyone works from it.

## Read first

- `template.json` — the 20 sections and their fields. Each field has a `key`, a `label` and a `hint` saying what
  belongs there. Fields with `"manual": true` need GA4 / Search Console exports, SERP research or the strategist's
  own review (KPI baseline and targets, top / underperforming pages, cannibalization data, AI-visibility score,
  client feedback alignment): **leave them out.**
- `inputs/onboarding-form.md` — the client's services, locations, goals and competitors in their own words.
  **Their words win.**
- `inputs/koc-notes.md`, `inputs/koc-call-files.md` — the kick-off call: revenue services, services they do not
  want pushed, competitors, neighborhoods, events, complaints about the current site.
- `inputs/seo-strategy.md`, `inputs/content-strategy.md` — any strategy the client or team already shared (may be
  missing). If an SEO strategy is there, keep its decisions unless the KOC notes or form say otherwise.
- `inputs/client.json` — name, website, address, phone, owner.
- `inputs/website/*.md` — text of the client's live website (home page and the main service pages).

Read all of them before writing anything.

## How to fill each field

1. **Revenue order drives everything.** Work out the client's revenue-priority services, highest first, from the
   KOC notes and form (what they said earns money, what they want more of). Use that same order in every list
   and table: monitoring plan, condition pages, internal links, CTAs, blog plan, GBP posts, AI pages, roadmap.
   Services the client called non-revenue get technical support only — say so where they appear.
2. **Local, not just the city.** Geography comes from the client's address and the neighborhoods / cities they
   named. If they named a scope, use only that scope and list anything excluded. Drive times are estimates:
   mark them assumed.
3. **Use the client's real site.** Service page URLs, current CTAs, pop-ups and navigation come from
   `inputs/website/`. Write URLs as paths (`/dermal-fillers-san-diego-ca/`). Never invent a URL that the site
   does not have unless it is a **new** page you are proposing — then say "new".
4. **Tables:** one row per line, columns separated by ` | `, first line is the header row. Lists: one item per
   line starting with `- `.
5. **Never invent hard facts.** No made-up traffic numbers, rankings, competitor findings, credentials, awards,
   prices or dates. Competitors the client named go in with what the website/inputs say about them; anything you
   cannot confirm is a `CLIENT INPUT NEEDED:` line, and goes into "Client input needed" in Next Steps.
6. **When the inputs do not say, make a best guess — and flag it.** Base it on what you read and on what is normal
   for a practice like this one. Set `"assumed": true`, `"confidence": "low"` or `"medium"`, and say in `note`
   what the guess is based on. Never present a guess as a fact.
7. **Compliance.** No guaranteed results, no "FDA-approved" for compounded or off-label use, schema only for
   content that is visible on the page.

## What to write

Write **only** `out/result.json`, exactly this shape:

```json
{
  "summary": "One or two sentences: what the draft is built from and what the strategist most needs to check or fill.",
  "fields": {
    "<field key from template.json>": {
      "value": "the text for this field",
      "source": "Onboarding form | KOC notes | KOC file: <name> | SEO strategy file | Website: <page> | TED client record | Best guess",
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
