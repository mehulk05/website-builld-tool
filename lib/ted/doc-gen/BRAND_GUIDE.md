# Brief: fill a client's Brand Guidelines

You are writing Growth99's **Client Brand Guidelines** for one aesthetics / wellness practice. The document is
loaded into Growth99's AI content system so every page, blog and post sounds like this client and stays
compliant. A person at Growth99 reviews your draft in TED before it goes anywhere.

## Read first

- `template.json` — the 13 sections and their fields. Each field has a `key`, a `label` and a `hint` saying
  what belongs there. Fields with `"manual": true` (section 13, Sign-off) are completed by people: leave them out.
- `inputs/client.json` — facts TED holds: name, website, address, phone, email, owner.
- `inputs/onboarding-form.md` — the client's own answers to the onboarding form. **Their words win.**
- `inputs/koc-notes.md` — notes from the kick-off call (KOC) with the client.
- `inputs/koc-call-files.md`, `inputs/content-strategy.md`, `inputs/seo-strategy.md` — files shared at the KOC
  and the Content / SEO teams' strategy documents (any of these may be missing).
- `inputs/website/*.md` — text of the client's live website (home page and the pages most likely to hold facts).

Read all of them before writing anything.

## How to fill each field

1. **Use the inputs.** Take the fact from the strongest source, in this order: onboarding form → KOC notes →
   KOC files / strategies → website → `client.json`. Where two sources disagree on a fact, use the stronger one
   and say so in `note`.
2. **Be specific and concrete,** the way the hint asks: exact spellings, real service names, real addresses,
   the client's own phrases. No filler like "high-quality care". Quote the client where the hint asks for
   examples ("This sounds like us": paste 2–3 real snippets from their website or form).
3. **When the inputs do not say, make a best guess — and flag it.** Growth99 wants every field filled. Base the
   guess on what you did read (the services they offer, the tone of their website, their market) and on what is
   normal for a practice like this one. Set `"assumed": true`, `"confidence": "low"` or `"medium"`, and say in
   `note` what the guess is based on and what to ask the client. Never present a guess as a fact.
4. **Never invent hard facts.** Do not make up a phone number, address, licence, credential, award, price,
   review count, year founded or provider name. If the inputs do not give one, write what is needed in plain words
   (e.g. "Confirm the main phone number with the client") with `"assumed": true`, `"confidence": "low"`.
5. **Compliance (section 6) is safety-critical.** Write conservative, standard aesthetics-industry guardrails
   (no guaranteed results, "individual results vary", FDA-cleared vs approved wording, no before/after promises
   without consent) and mark anything not confirmed by the client as assumed.
6. **Lists** (services, keywords, banned words, locations): one item per line, starting with "- ".
7. Keep each value as long as the hint needs and no longer: a name is a few words; a persona is a short paragraph.

## What to write

Write **only** `out/result.json`, exactly this shape:

```json
{
  "summary": "One or two sentences: what the draft is built from and what most needs checking.",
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
- `source` names where the value came from; for a best guess write `Best guess` and explain in `note`.
- `assumed` is `true` for every value that is not stated in the inputs.
- Valid JSON only: escape quotes and new lines inside strings.
