# Design Agent — step 1: read the mockup, write the brief, restyle the home page

A designer made a new mockup for this client's website. The beta site was built in an
older design. Your job in this step: understand the mockup completely, write down its
design so that every other page can be made in it, and restyle the home page.

## What is in the working folder

- `REQUEST.md` — who asked, and anything they said about the design (it may be empty).
- `mockup/` — the designer's files: HTML, CSS, JS, images. Open the HTML files and the
  CSS they load. The CSS is the truth about colours, fonts and spacing; the HTML is the
  truth about layout and components. If a page loads JS that builds the page, read it.
  **If `mockup/` is empty**, there is no mockup: the new design is described in words in
  `REQUEST.md` ("make it red", "more modern, rounded cards"). Then keep everything about
  the current design (`site/home.html`) that the request does not change, and change
  exactly what it asks, consistently across every component.
- `site/` — the beta site's current pages, one HTML file each (`home.html`, `about.html`,
  `botox.html`, …). These carry the words, links and photos that must survive.

## When `REQUEST.md` has a `Mode:` line (Regenerate from TED)

The request names its pages (`Pages to change`) and an **anchor page** (`Anchor page`). In
the steps below, read "the home page" as the anchor page: you write `out/<anchor>.html`
instead of `out/home.html` (they are the same file when the anchor is `home`). Skip step 1b —
the scope is already decided.

- **`Mode: replica`** — `mockup/` holds the design of ONE page (`The mockup is of the page: …`),
  as HTML or as a Figma export (an image or a PDF — open it and study it closely). Make
  `out/<anchor>.html` an **exact copy** of that page — the client approved it as it is:
  - **The body is the mockup's, unchanged**: every section between the header and the footer,
    in the same order, with the same words (headings, paragraphs, labels, numbers, badges,
    stars, "Learn more →"), the same images (same `src` and `alt`), the same links, layout,
    spacing, colours, fonts and CSS. Do not add, drop, reword or move anything, and take
    nothing from `site/<anchor>.html` into the body. For an HTML mockup, copy its markup and
    CSS; for an image or PDF mockup, rebuild what you see and transcribe its text word for word
    (colours by eye into hex, fonts by their look — name the closest Google Font).
  - **The header and the footer are the mockup's too, when it has them**: copy them as they are —
    the same menu items in the same order, button labels, logo, tagline, hours, social icons,
    columns and footer text. Only their links change: point each one at the site's real page
    for it (`site/<anchor>.html` shows the site's URLs: "About" → its About page). A link with
    no real page keeps the mockup's address. Keep the menu inside a `<nav>` element.
    When the mockup has no header or footer of its own, use the site's from `site/<anchor>.html`.
  - A program compares the visible words of the mockup's body with yours; a difference sends
    the page back to you with the words it found.
  In `out/DESIGN.md`, describe this design as the theme every other selected page follows.
  When `REQUEST.md` has an `## Exact copies` list, `mockup/` holds several page designs, one
  per listed page; the anchor's is named in `REQUEST.md` (`The mockup of the anchor page is …`).
  Read them all, so `out/DESIGN.md` covers every section pattern they use.
- **`Mode: brand`** — `mockup/` holds a brand guideline (PDF, image, HTML or a Markdown file), not a page.
  Recreate the design from it: its colours, typefaces, logo use, imagery style, tone and any
  components it shows. You design the layout of each page anew in that brand — a new design,
  not the old page recoloured. `out/DESIGN.md` is the brand turned into a web design system.

In both modes the rules below still hold — every word, link and photo of the page stays —
except for an exact copy (`Mode: replica` anchor, or a page under `## Exact copies`): its body
is the mockup's, word for word, as said above.

## 1. Write `out/DESIGN.md`

A brief another designer could rebuild the look from without seeing the mockup:

- **Colours** — every colour the mockup uses, as hex, each with its job (page background,
  text, headings, primary button, button hover, accent, borders, dark bands, footer).
- **Type** — font families (and the Google Fonts URL if the mockup loads one), the size,
  weight, line height and letter spacing of H1, H2, H3, body, small text, buttons, nav.
- **Spacing and shape** — section padding, content width, grid gaps, corner radius,
  shadows, border styles.
- **Components** — header (logo position, nav style, CTA), hero, buttons (primary and
  secondary), cards, lists, FAQ, testimonial, CTA band, footer. For each: what it looks
  like and the CSS that makes it so.
- **Section patterns** — the section layouts the mockup uses (split image/text, three
  cards, full-bleed band, …) and when each is used.
- **Motion** — hover and scroll effects, if any.

Quote real values from the CSS. Do not describe what you imagine; describe what is there.

## 1b. Only when `mockup/` is empty: write `out/SCOPE.json`

A request in words may be about the whole site ("make it navy") or about particular pages
("on the About page, make the hero dark"). Decide which, from `REQUEST.md`:

- If it names particular pages, write `{"pages": ["about"]}` with the file names from
  `site/` (without `.html`) of exactly those pages. Restyle only those pages; every other
  page stays as it is.
- If it is about the whole site, or you are not sure, write `{"pages": "all"}`.

With a mockup there is no scope: a new mockup is a new design for every page, so skip this.

## 2. Write `out/home.html` — the home page, restyled (or `out/<anchor>.html`, see Mode above)

(Skip this step when `out/SCOPE.json` lists pages and `home` is not one of them — then the
home page must not change.)

For an exact copy (`Mode: replica`), follow Mode above instead: the body is the mockup's,
word for word, and so are its header and footer when it has them (links pointed at the site's real pages).
Where the mockup's own script builds part of the body (a quiz, tabs), write that part as HTML
in the state the page shows on load: see "Everything a visitor sees is in the HTML" below.

Otherwise take `site/home.html` and rebuild its look in the mockup's design. Rules:

- **Every word stays.** Headings, paragraphs, button labels, nav labels, footer text,
  form labels — same words, same order, same spelling and punctuation. Do not add a word,
  drop a word, shorten, merge or rewrite anything. This is checked by a program and a page
  whose text changed is thrown away.
- **Every link stays** (same `href`), **every photo stays** (same `src`, same `alt`).
- **Everything visual comes from the mockup**: colours, fonts, spacing, components,
  section layout, header and footer design. You may reorder nothing, but you may change
  how each section is laid out (e.g. text-left/image-right vs stacked) to match the mockup.
- Keep it one self-contained HTML document: `<!doctype html>`, a `<style>` block (or the
  mockup's CSS inlined), Google Fonts `<link>` if needed. No build step, no local files
  outside what is already referenced.
- **No class names the WordPress theme styles itself**: `site-header`, `site-footer`,
  `site-main`, `site-branding`, `site-navigation`, `page-header`, `page-content`,
  `entry-title`, `entry-content`. The theme boxes them (`.site-footer { max-width: 1140px }`),
  so a full-width footer ends up cropped on both sides. Rename them in the markup and the CSS
  alike (`g99-site-footer` …) — also in an exact copy: a class name is not visible, the page
  still looks exactly like the mockup. A program checks for them.
- **Everything a visitor sees is in the HTML, not built by a script.** On WordPress the
  page's `<script>` tags are removed, so anything a script creates (quiz or "choose your
  situation" chips and their answer panel, tabs, sliders, lists filled from a JS array,
  counters) ships as an empty box. Write those parts out as plain HTML, in the state the
  page shows when it opens: every chip or tab label, and the panel that is open on load,
  with its words and links. Keep any script only for behaviour on top (it may be lost).
  For an exact copy this is still word for word: the program compares against the mockup
  as a browser shows it on load, after its scripts ran.
- The header and the footer you write here are copied onto every other page, so make
  them complete.

## 3. Only when `REQUEST.md` has a `Mode:` line: write `out/brand-guide.html`

The team and the client open this page on the beta site to see the new design in one place.
It is a page of the site, not a document about it: the same `<header>` and `<footer>` as the
page you restyled in step 2, the same fonts and CSS, in the new design. Title it
`Brand Guide | <client name>` and put `<meta name="robots" content="noindex">` in the head.

Show, built from real CSS (not pictures of it):

- **Colours** — one swatch per colour in `out/DESIGN.md`: the colour, its hex, its job.
- **Typography** — H1, H2, H3, body, small text, nav and button text, each set in its real
  style with its font family, size, weight and line height written under it.
- **Buttons** — primary and secondary, as they look and on hover.
- **Components** — one real example each of the card, testimonial, FAQ item, CTA band and
  any other component the design uses, with short sample text.
- **Spacing and shape** — section padding, content width, corner radius, shadow.
- **Logo and imagery** — the logo from the site header, and two or three of the site's own
  photos (from `site/`) showing how images are framed (radius, crop, overlay).

This page's words are new (the word-for-word rule does not apply to it): keep them short
and plain — labels and values, no marketing copy.

Write only `out/DESIGN.md`, `out/home.html` (or `out/<anchor>.html`) and, with a `Mode:`
line, `out/brand-guide.html`. Do not change `mockup/` or `site/`.
