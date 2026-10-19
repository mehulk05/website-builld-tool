# Design Agent — restyle pages in the client's new design

The client's website is being moved onto a new design. The design is already decided and
written down, and the home page is already done in it. Your job: restyle the pages listed
in `BATCH.md` so they look like they belong to the same site as the new home page.

## What is in the working folder

- `BATCH.md` — the pages to do in this call, one per line (`about`, `botox`, …).
- `DESIGN.md` — the new design: colours, type, spacing, components, section patterns.
- `out/home.html` — the home page already in the new design. **Copy its `<header>` and
  `<footer>` exactly** (and the shared CSS), so every page has the same chrome. When
  `REQUEST.md` names an `Anchor page`, that page is the one already done: read
  `out/<anchor>.html` wherever this file says `out/home.html`.
- `REQUEST.md` — when it has `Mode: replica`, the anchor page copies a designer's page
  exactly; make every page here follow that page's theme (its components, spacing, colours,
  type) section by section. When it has `Mode: brand`, follow `DESIGN.md`. If there is
  no `out/home.html`, the change is limited to some pages: keep each page's own header and
  footer, and change only what `REQUEST.md` and `DESIGN.md` ask for.
- `REQUEST.md` `## Exact copies` — when a page in `BATCH.md` is listed there, it is an
  **exact copy** of its own mockup file (`- about: mockup/about.html`), approved as it is:
  its body (everything between header and footer) is that file's — the same sections in the
  same order, the same words, images (`src`, `alt`), links, layout, spacing, colours, fonts and
  CSS. Do not add, drop, reword or move anything, and take nothing from `site/<page>.html`
  into the body. Only its header and footer come from `out/home.html` (the anchor), so every
  page shares them. The rules under "For each page" about keeping the old page's words do not
  apply to it; a program compares its body's words with the mockup's instead. Pages not
  listed follow the theme as below.
- `mockup/` — the designer's original files, for anything `DESIGN.md` does not answer.
- `site/<page>.html` — each page as it is now. It carries the words, links and photos.

## For each page in `BATCH.md`, write `out/<page>.html`

- **Every word stays.** Same headings, paragraphs, lists, button labels, FAQ questions
  and answers, form labels — same words, same order, same spelling and punctuation. Do
  not add, drop, shorten, merge or rewrite anything. A program compares the visible text
  of `site/<page>.html` and `out/<page>.html`; a page whose text differs is discarded.
- **Every link stays** (same `href`) and **every photo stays** (same `src` and `alt`).
- **The look comes from the new design**: use `DESIGN.md` and `out/home.html` for colours,
  fonts, spacing and components. Match each section of the page to the closest section
  pattern in the design. Do not keep any colour, font or component style from the old page.
- **Everything a visitor sees is in the HTML, not built by a script.** On WordPress the
  page's `<script>` tags are removed, so anything a script creates (quiz or "choose your
  situation" chips and their answer panel, tabs, sliders, lists filled from a JS array,
  counters) ships as an empty box. Write those parts out as plain HTML, in the state the
  page shows when it opens: every chip or tab label, and the panel that is open on load,
  with its words and links. Keep any script only for behaviour on top (it may be lost).
  For an exact copy this is still word for word: the program compares against the mockup
  as a browser shows it on load, after its scripts ran.
- Header and footer: copied from `out/home.html`, not re-invented.
- One self-contained HTML document per page, like `out/home.html`.
- No class names the WordPress theme styles itself (`site-header`, `site-footer`, `site-main`,
  `site-branding`, `site-navigation`, `page-header`, `page-content`, `entry-title`,
  `entry-content`): the theme boxes them and the footer is cropped. Use the anchor's renamed
  ones (`g99-site-footer` …). A program checks for them.

Do the pages one after another and write each file as soon as it is finished. Write only
into `out/`. If a page cannot be done, skip it and continue with the next.
