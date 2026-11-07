# Design Agent — the client's service page template

Every service page of this site will use ONE layout. You design it once, here, as an HTML
template; a program then fills it with each service page's own content. Only the content and
the photos change from one service page to the next.

## What is in the working folder

- `SERVICES.md` — the service pages that will use the template, one per line.
- `DESIGN.md` — the new design: colours, type, spacing, components, section patterns.
- `out/home.html` — the home page already in the new design. When `REQUEST.md` names an
  `Anchor page`, read `out/<anchor>.html` instead.
- `site/<page>.html` — each service page as it is now. Read at least three of the pages in
  `SERVICES.md` to see what a service page holds (a hero, text sections, lists, photos, FAQs,
  a closing call to book).

## Write `out/service-template.html`

One self-contained HTML document, like `out/home.html`:

- **Header and footer**: copied exactly from `out/home.html` (and whatever follows its last
  `</footer>`, such as a sticky call bar), with the shared CSS. Do not change them. They are
  only for viewing the template: each service page keeps the header and footer of the first
  service page in `SERVICES.md` as already restyled (`out/<that page>.html`), and takes
  only the template's `<main>` and its CSS.
- **All CSS for the blocks goes in a `<style>` in `<head>`**, so it travels with `<main>`.
- **`<main>`** holds one example of each block below, nothing else. Each block is an element
  with `data-g99-block="<name>"`; inside it, empty elements marked `data-g99-slot="<name>"`
  are where the program puts the page's content.

| Block | Required | Slots, in this order | Used for |
|---|---|---|---|
| `hero` | yes | `heading` (an `<h1>`), `content`, `image` | the first section of every service page |
| `section` | yes | `heading` (an `<h2>`), `content` | a text section |
| `section-image` | yes | `heading`, `content`, `image` | a section that has a photo |
| `faq` | yes | `heading`, `content`, then one `data-g99-item` element holding `question` and `answer` slots | the FAQ section |
| `cta` | yes | `heading`, `content`, optional `image` | the closing "book" section |

- An `image` slot is an `<img data-g99-slot="image" src="" alt="">` (or an element wrapping
  one `<img>`).
- The `content` slot receives plain HTML in the page's order: `<h2>`–`<h4>` sub-headings,
  `<p>`, `<ul>`/`<ol>` with `<li>`, `<img>`, `<details class="g99-faq"><summary>…</summary><div>…</div></details>`,
  and buttons grouped as `<div class="g99-buttons"><a class="g99-btn" href="…">…</a></div>`.
  **Style all of these in your CSS** under `[data-g99-slot="content"]`, in the new design,
  so any page's content looks finished. Lists of 6+ items and sub-headings followed by short
  paragraphs (steps, benefits) must still look designed, e.g. as a grid.
- Alternate light and tinted backgrounds between sections with CSS (`:nth-of-type`), not
  with extra blocks.

## The one hard rule: the template has no words of its own

The template's `<main>` must contain **no visible text at all** outside the slots: no
eyebrow labels ("Our treatments"), no button text, no "FAQ" title, no placeholder copy. Every
word on a service page comes from that page. A program removes the slot contents and counts
the words left in `<main>`; if there is one, the template is thrown away. Decorative icons
are fine as CSS or `aria-hidden` SVG; never as text characters.

- No `<script>` that builds content (WordPress removes scripts).
- No class names the WordPress theme styles itself (`site-header`, `site-footer`,
  `site-main`, `site-branding`, `site-navigation`, `page-header`, `page-content`,
  `entry-title`, `entry-content`); use the anchor's renamed ones.

Write only `out/service-template.html`. Do not write or change any page in `out/`.
