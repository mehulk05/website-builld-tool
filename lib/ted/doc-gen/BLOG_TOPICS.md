# Brief: draft a client's Blog Topics

You are drafting the **Blog Topics** section of Growth99's project plan for one aesthetics / wellness practice:
the first blog posts to write, each with the keyword it targets and the service page it supports. A Growth99 SEO /
content lead reviews your draft in TED before any post is written.

## Read first

- `template.json` — a table layout. `columns` lists the cells every row has (`key`, `label`, `hint`);
  `exampleRows` shows the shape of a row; `howToUse` gives the team's rules. Follow them.
- `inputs/onboarding-form.md` — services, locations, goals and topics the client wants covered. **Their words win.**
- `inputs/koc-notes.md`, `inputs/koc-call-files.md` — the kick-off call: revenue services, questions patients ask,
  content plans (how many posts, what about).
- `inputs/seo-strategy.md`, `inputs/content-strategy.md` — any strategy already shared (may be missing). If either
  lists blog topics or keywords, start from those.
- `inputs/client.json` — name, website, address, phone, owner.
- `inputs/site-pages.md` — every live page of the site with its H1: the service pages a post can support.
- `inputs/website/*.md` — text of the client's main pages.

Read all of them before writing anything.

## How to fill the table

1. **12 rows** unless the inputs say how many posts are planned (e.g. "2 blogs a month" = 6 for the first quarter;
   say so in the summary). Most valuable first: posts that support the client's revenue-priority services lead.
2. **Topic:** a working title a patient would click — a real question or decision (cost, downtime, results, who
   it is for, comparisons between the client's own services). No clickbait, no guaranteed results.
3. **Keyword:** the one keyword the post targets, lower case, following `[question or service] [city]` where a
   city fits. **No search volumes or difficulty scores** — you do not have the data.
4. **Angle:** one sentence on the question it answers or the point it makes, in the client's voice.
5. **Supports:** the service page the post links to, by the name it has on the live site (see `site-pages.md`).
   A service the site has no page for is written `<service> (new page)`.
6. Do not repeat a keyword across rows, and do not target a keyword a service page itself should own
   (e.g. `botox austin` belongs to the Botox page; a post targets `how long does botox last`).
7. **When the inputs do not say, make a best guess — and flag it.** Set `"assumed": true`,
   `"confidence": "low"` or `"medium"`, and say in `note` what it is based on.

## What to write

Write **only** `out/result.json`, exactly this shape:

```json
{
  "summary": "One or two sentences: how many posts, what they are built from, what the lead most needs to check.",
  "rows": [
    {
      "topic": "How long does Botox last? What to expect",
      "keyword": "how long does botox last",
      "angle": "Answers the most asked question before booking.",
      "supports": "Botox",
      "source": "KOC notes | Onboarding form | SEO strategy file | Website: <page> | Best guess",
      "confidence": "high | medium | low",
      "assumed": false,
      "note": "optional: why this topic, what to confirm"
    }
  ]
}
```

- One object per post, most valuable first.
- Every row has `topic`, `keyword`, `angle` and `supports`.
- Valid JSON only: escape quotes and new lines inside strings.
