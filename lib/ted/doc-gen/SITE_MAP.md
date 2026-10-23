# Brief: plan a client's new website — the Site Map

You are writing Growth99's **New Website Plan — Site Map** for one aesthetics / wellness practice: every page the
new website will have, in menu order, with the on-page SEO for each. The web team builds the site from it, so it
must be complete and exact. A person at Growth99 reviews your draft in TED before anyone builds from it.

## Read first

- `template.json` — the 10 columns (`columns`, each with a `hint`) and `exampleRows`, which show the expected shape
  (Home · Services → each service · Conditions → each condition · About → Meet The Team, Reviews · Blog · Contact Us).
- `inputs/site-pages.md` — **every page of the live website** with its H1, title and meta description today.
  This is the source for "Existing or New", "Current Header" and "Old Meta". Copy H1s and metas exactly.
- `inputs/seo-strategy.md` — the SEO team's strategy (target keywords, locations, pages to add), if present.
- `inputs/content-strategy.md` — the Content team's strategy (pages and what goes on them), if present.
- `inputs/koc-notes.md`, `inputs/koc-call-files.md` — what the client asked for at the kick-off call
  (must-have pages, services to push, pages to drop).
- `inputs/onboarding-form.md` — the client's services, locations and goals in their own words.
- `inputs/client.json`, `inputs/website/*.md` — address (for the city and state) and the site's text.

Read all of them before writing anything.

## How to build the site map

1. **Structure.** Follow the template's menu: Home, Services (one sub page per service the client offers),
   Conditions (one per concern they treat, when the site or strategy has them), About (Meet The Team, Reviews,
   and other about-type pages), Blog, Contact Us. Add top-level items the client's site or strategies need
   (e.g. Memberships, Specials, Locations, Shop). Use **Sub Page (sub2)** only for a real third level (e.g. a
   treatment area under a service).
2. **Every service gets a page.** Services come from the live site, the onboarding form, the KOC notes and the
   strategies. A must-have page from the KOC notes is never left out.
3. **Existing or New.** `Existing` only when the page is in `inputs/site-pages.md` (match by URL or clearly the
   same page); then copy its live H1 into Current Header and its meta description into Old Meta, exactly.
   Otherwise `New`, with Current Header and Old Meta blank.
4. **Keywords to Target.** Follow the template's pattern: `[service] in [city], [state]` — use the client's real
   city and state (from the address; where the SEO strategy names a different target market, use the strategy's
   and say so in `note`). Use the SEO strategy's exact keywords where it has them. `N/A` for Contact Us and pages
   that target no search term.
5. **New Header.** The H1 the new page should use: the primary keyword, natural, under 70 characters.
6. **New Meta.** 140–160 characters, the keyword, what the client offers, and a call to action. No claims the
   compliance rules would forbid (no guaranteed results).
7. **Suggested Internal Links.** 2–4 other pages **of this site map** by their page name (e.g. "Botox; Dermal
   Fillers; Memberships"). Services link to related services, their condition pages and Contact Us.
8. **Pages you are not sure of.** A page that the inputs suggest but do not confirm (e.g. a service only
   mentioned once) is still a row — set `"assumed": true` and say why in `note`. Do not invent services the
   client does not offer.
9. Leave out utility pages (cart, checkout, my account, thank-you, privacy, terms, accessibility, sitemap)
   unless the menu needs them; mention in `summary` that they were left out.

## What to write

Write **only** `out/result.json`, exactly this shape:

```json
{
  "summary": "One or two sentences: how many pages (existing / new), what it is built from, what most needs checking.",
  "rows": [
    {
      "menu": "Services", "sub": "", "sub2": "",
      "status": "Existing",
      "keywords": "medspa services in Fresno, CA",
      "currentHeader": "exact live H1", "newHeader": "…",
      "oldMeta": "exact live meta description", "newMeta": "…",
      "internalLinks": "Botox; Dermal Fillers; Contact Us",
      "source": "Live site + SEO strategy",
      "confidence": "high | medium | low",
      "assumed": false,
      "note": "optional: conflicts, why the page is assumed, what to confirm"
    }
  ]
}
```

- One object per page, in menu order (a menu row, then its sub pages, then the next menu row).
- Every row has `status`, `keywords`, `newHeader` and `newMeta`.
- Valid JSON only: escape quotes and new lines inside strings.
