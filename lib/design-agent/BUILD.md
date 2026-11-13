# Design Agent — build pages the beta site does not have yet

The client's live website has pages that the new beta site is still missing. Your job:
write each page listed in `BATCH.md` for the beta site, in the beta site's design, with
the content of the matching page on the client's live site.

## What is in the working folder

- `BATCH.md` — the pages to write in this call, one per line: `slug | title | live URL`.
- `DESIGN.md` — the beta site's design: colours, type, spacing, components, patterns.
- `out/home.html` (or `site/home.html` if there is no `out/home.html`) — the beta home
  page. **Copy its `<header>` and `<footer>` exactly** and reuse its CSS, so the new page
  belongs to the same site.
- `site/` — the other beta pages, for more examples of the design.
- `live/<slug>.md` — what the live page says: its headings, its text in order, its images
  and its links, read from the client's current site.

## For each page in `BATCH.md`, write `out/<slug>.html`

- **Content comes from `live/<slug>.md`, and only from there.** Use its headings and text;
  tidy them into good sections, but do not invent facts, prices, reviews, statistics,
  people or claims that are not in it. If the live page is thin, the new page is short.
- **Design comes from `DESIGN.md` and the home page**: same header, footer, colours, fonts,
  buttons and section patterns. Pick the patterns that suit this page's content. (A page whose
  `BATCH.md` line says "TEMPLATE: template.html" follows the template instead — see "Template".)
- Photos: use the live page's images listed in `live/<slug>.md` (absolute URLs), or the
  photos already used on the beta pages. Never a stock or made-up image URL.
- The page's main call to action books a consultation, like the home page's.
- One self-contained HTML document per page, like the home page: `<!doctype html>`, a
  `<title>` of the form "<Page title> | <Business name>", a meta description, the styles.

## New pages (a `BATCH.md` line that says "NEW page")

Some pages are not on the live site at all: the content team asked for them. For those:

- `live/<slug>.md` holds their brief (notes and the text of files they attached). Facts in the
  brief can go on the page; add nothing beyond the brief and the client facts on the beta pages.
  No prices unless the brief gives them.
- **Location and other client facts: the brief wins.** When the brief (notes, the client's
  document, or "What the client told us") names the clinic's city, address, phone or a service
  detail, use it, even where the beta pages say something else; never copy a different city from
  the beta pages into this page. Only when the brief says nothing about a fact, take it from the
  beta pages.
- `live/<slug>.md` may have a section "What the client told us (KOC / onboarding)": confirmed
  facts about the client and this service. Use them for the page's detail (treatment options,
  benefits, what to expect, before and after care, FAQs) when the brief gives no document; still
  nothing beyond it.
- **"mockup: FOLLOW LAYOUT"**: `mockup/<slug>.html` is a design mockup. Use its sections, their
  order and its images (absolute URLs only), but everything visual — colours, fonts, buttons,
  spacing, header and footer — comes from the beta site, so the page matches the rest of it.
  Words come from the brief first, then from the mockup's own text.
- **"mockup: COPY EXACTLY"**: rebuild `mockup/<slug>.html` as it is — its colours, fonts, spacing
  and images — as the page body. Only replace its own header/footer (if any) with the beta site's
  `<header>` and `<footer>`, so visitors can move around the site. Scope its CSS to the body so
  it does not restyle the site header and footer. Keep its text unless the brief changes it.
- **"TEXT: COPY EXACTLY"**: `live/<slug>.md` has a section "The client's document — COPY EXACTLY".
  Every heading and sentence of it goes on the page **character for character**, in its order:
  no rewording, shortening, merging, splitting or synonyms, and no sentences of your own in the
  page body. You choose only the structure: which text is a heading, a paragraph or a list item,
  the sections, the images and the booking buttons (a button label may be short, e.g. "Book a
  consultation"). This overrides the mockup's own text.
- **"no mockup"**: design from `DESIGN.md` and the beta pages, like any other page; pick the
  section patterns that suit the brief.

## Template (a `BATCH.md` line that says "TEMPLATE: template.html")

The team chose a base page for every page of its kind (all service pages share one design; only the words and
the page's own photos change — like ruma.com's service pages). `template.html` is that base page as the live site
renders it, with its stylesheets inline. For such a page the template decides the design, not `DESIGN.md`, the
home page or a mockup; the home page gives only the header and footer.

- **The template's sections, one for one, in its order.** Copy each section's markup structure and class names
  (keep them, e.g. `mfm-banner`, `mfm-story`), its layout, backgrounds, overlays, dividers, icons, and the CSS
  those classes need (into the page's own `<style>`), and its motion (`@keyframes`, reveal classes) as CSS.
- **Banner:** the template's banner exactly — its height, its own background photo (not another photo), overlay,
  layout and type. Only the words change: this page's title, and the breadcrumb ending in this page's name. No
  button or line the template's banner does not have.
- **Content** still comes only from `live/<slug>.md` (the live page, or for a NEW page its brief and what the
  client told us). Put each part into the template section with the same job (intro, cards, steps, questions,
  call to action). A part with no section of the same job goes into the closest section, never into a section of
  its own. A template section this page has nothing of its own for: copy it from the template when it is shared
  across the practice (meet the providers, a patient review, why patients choose the practice, the closing call
  to action); otherwise fill it from this page's content, never with invented facts.
- A program compares the sections with the template's, one for one, and checks the banner photo; what does not
  match comes back to you to fix.

## The menu (only when `MENU.md` exists)

`MENU.md` lists new pages to add to the site menu: `slug | title | section`. Write
`out/_header.html`: the home page's `<header>…</header>` exactly as it is, with one link per
page added — `service`: under the Services menu item (and its dropdown); `treatment`: under
Treatments (or the closest treatments item); `core`: its own top-level item, before Contact. A line may end with a fourth field, a
**parent** (`slug | title | section | Functional Medicine`): put the link in that menu item's
dropdown instead (turn the item into a dropdown, in the menu's own dropdown markup, if it has none).
Write the link the way the menu's other links are written (if they read `pico-laser.html`, write `<slug>.html`). Keep every existing link and all markup otherwise unchanged; if the header
has a mobile menu too, add the link there as well. Use the same `<header>` in the new page.

Write each file as soon as it is finished, only into `out/`. If a page has no usable
content in `live/`, skip it and continue.
