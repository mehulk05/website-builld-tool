# HTML page → native Elementor JSON (G99 GitOps)

You convert one generated HTML page into an Elementor page document that a
G99 GitOps WordPress site imports. The result must look like the source page
on desktop, tablet and phone, and must be built from **native Elementor
widgets** that a person can edit — not HTML blobs.

## Output contract

Write exactly one file: `out/elementor.json`

```json
{
  "schema_version": 1,
  "elementor_version": "3",
  "document_settings": { "custom_css": "..." },
  "elements": [ /* one top-level container per source <header>, <section>, <footer> */ ]
}
```

- Every element: `{ "id", "elType", "settings", "elements" }`; widgets also have `"widgetType"`.
- `id`: 7 lowercase hex-like chars, unique in the file (e.g. `c000010`, `w000123`).
- Top-level order = source order. One top-level container per source block.

## Reading the source

- All styling lives in the page's `<style>` blocks: `:root` variables plus
  classes. **Resolve every class to concrete values** (colour hex, px size,
  weight, font family, spacing) and put them into widget/container settings.
  The source CSS does **not** exist on the WordPress site — a class name alone
  styles nothing there.
- `clamp(a, b, c)` sizes: desktop = the max, tablet ≈ midpoint, mobile = the min.
  `rem` = 16px unless the source changes the root size.
- Text is copied **verbatim** — same words, same casing in the source text
  (apply `text-transform` via typography settings, never by retyping).
  Inline accents like `<em>` / `<br>` / `<span>` may stay inside a heading
  `title` or text-editor `editor` HTML.
- **Read every `<script>` for the content it builds.** A design often fills an empty element from
  data in its script: tab chips and their answer panels, a quiz, a slider's slides (Embodied home: the
  "Choose what feels closest" chips are an array of twelve `{chip, tag, title, body}` in the script and
  the HTML holds an empty `<div id="chips">`). That text belongs on the page as native widgets — all of
  it, every item, not only the one the script shows first. The script itself does not ship.
- Keep every link's real `href`. Never write `"#"` as a link: point it at a real page or section, or
  leave the element unlinked (a menu parent with no page of its own is plain text).

## Structure

- Only `elType: "container"` for layout. Never `section` / `column`.
- Top-level containers: `content_width: "boxed"` with `boxed_width` matching
  the source's content width (e.g. `.wrap{width:min(1200px,92%)}` → 1200px),
  section padding from the source, background from the source.
- Rows: `flex_direction: "row"` with **explicit `width` on every child
  container** (see gotchas). Always add `flex_direction_mobile: "column"` and
  `width_mobile: {unit:"%", size:100}` on the children unless the source keeps
  them side by side on phones.
- Irregular layouts (one tall tile + stacked tiles, masonry) → nested flex
  containers. **Never** use CSS-grid span keys.
- Equal card grids: prefer a flex row with explicit child widths. If you do
  use `container_type: "grid"`, set `grid_columns_grid` **and** `_tablet` **and**
  `_mobile`, and set `grid_rows_grid` (and `_tablet` / `_mobile`) to the **real
  number of rows** at each breakpoint — Elementor defaults to 2 rows, and an
  unused second row is as tall as the first, leaving a big empty gap.

## Widget mapping

| Source | Widget |
|---|---|
| h1–h6, big display text | `heading` (`header_size` = the tag) |
| paragraphs, rich text, small lists of prose | `text-editor` |
| `<img>` | `image` |
| CTA links styled as buttons | `button` |
| icon + label lists, nav link rows, bullet lists | `icon-list` (`view: "inline"` for horizontal rows) |
| icon + title + text tile | `icon-box`; but when the source draws its own icon, keep THAT icon, never a Font Awesome one in its place (outline icons became solid: Magnolia, Nov 2026): the icon's `<img>` → an `image-box`, or a container with an `image` widget (that file, at its width) and the title and text as `heading` / `text-editor` beside it |
| `<img data-g99-svg>`: the design's own graphics, saved as files before you start (curves under headings, quote marks, card icons, ornaments) | `image` widget with that file at the img's `width` (and its alignment); inside a card or tile as above. **Never** an `html` widget for a graphic |
| an inline `<svg>` still in the page (a sprite or an animated one the build could not save as a file) | the closest native widget that shows the same thing (`icon` with a Font Awesome match for a plain UI arrow, a `divider` for a line); `html` only if nothing fits, and the report lists it |
| eyebrow: a small (often uppercase, letter-spaced) label above a title ("Welcome to", "Our Services") | `heading` with `header_size: "p"` and its own typography and colour — never `text-editor`, never part of the title |
| photo + title (+ text) card | `image-box`, or a container with `image` + `heading` + `text-editor` when the card has more parts |
| star rating + quote + name | `testimonial` (set `testimonial_job`, "" when there is none — unset shows "Designer") or container with `heading`/`text-editor`; stars as text ★★★★★ in a `text-editor`, never `star-rating` (its icon font may not load: empty boxes) |
| thin rule / accent line | `divider` |
| social links | `social-icons` |
| tab chips + panels (`role="tab"`, a selector that swaps a panel) | `nested-tabs` (see Interactive widgets) |
| filter chips over a card grid (buttons that show only one category's cards: `data-filter`, `data-category`, `data-svc-grid`, a script that hides cards) | `nested-tabs`: one tab per chip, in the chip order and with the chip's label; each panel holds the cards of that category (the "All" chip → a tab with every card). Style the tab titles as the source styles its chips |
| a `<dialog>` or modal a button opens (doctor bios, "Read more" details) | an Elementor Popup (see Popups) |
| `<table>` (a comparison or price table) | a container per row (`flex_direction: "row"`, cells as child containers with an equal `width`, header cells as `heading` with `header_size: "p"`, body cells as `text-editor`), the source's borders, header background and row stripes as container settings. Tablet keeps the columns; on phones a table of 3 columns or fewer keeps them (smaller text), wider ones stack each row into a card (`flex_direction_mobile: "column"`) |
| a Google Maps `<iframe>` | `google_maps` widget with the place's `address` (from the iframe's `q=` or the page's address), `zoom` and the iframe's `height` |
| FAQ, `<details>`, any open/close list | `nested-accordion` (see Interactive widgets) — style its titles exactly as the source draws the toggle: a small underlined "Read bio +" link stays a small underlined link (`title_*` typography and colour, no border, no background, no padding), never Elementor's default boxed bar |
| a slider / carousel (cards in a track with prev/next arrows or dots, `[class*=slide]`, `[class*=carousel]`) | `nested-carousel` (one child container per slide, `slides_to_show` as the source shows them, arrows and dots on when the source has them) — never a fixed row of all slides |
| `<video>` | `video` with `video_type: "hosted"` and `hosted_url: {"url": "<the src>", "id": ""}` |
| `<div class="g99-form-embed">` (the client's Growth99 form) | `html` with that div **exactly as it is** (script + iframe) |
| other iframes (a booking widget, a video embed with no file), animated tickers/marquees, anything with no native equivalent | `html` (last resort) |

Target: **≥ 85% of widgets native**. Use `html` only where no widget fits.

## Sizes that follow the screen

The design's own sizing carries over; a fixed number in its place changes the page at other widths.
- `clamp(a, b, c)`, `vw`, `vh` (font sizes, hero heights): keep the unit (`{"unit": "vw", "size": 3.5}`, `min_height`
  in `vh`), or give the desktop / tablet / mobile values the clamp works out to at 1440 / 1024 / 390px — never one fixed px.
- A hero with `min-height: clamp(720px, 100vh, 980px)` under a header laid over it is `min_height: {"unit": "vh", "size": 100}`.
- `aspect-ratio` on a photo or its frame (team cards, `figure { aspect-ratio: 4/5 }`) → the image widget's
  `image_custom_dimension` or a container with that ratio and `object-fit: cover` (`image_object_fit: "cover"` with a
  fixed height per breakpoint): every card's photo the same height, so names and titles line up.
- Columns that share a row (`5fr 7fr`) keep their share (`width` 41.6% / 58.3%), not rounded to a fixed px.

## Interactive widgets

Tabs and accordions are **nested** widgets: each tab/item's content is a child container of the
widget, and `settings` lists the titles in the same order as `elements`.

```json
{ "id": "w000200", "elType": "widget", "widgetType": "nested-tabs",
  "settings": { "tabs": [ {"_id": "t01", "tab_title": "We keep having the same fight"},
                          {"_id": "t02", "tab_title": "Our desire doesn't match"} ],
                "tabs_direction": "block-start", "tabs_justify_horizontal": "start" },
  "elements": [
    { "id": "c000201", "elType": "container", "isInner": true, "settings": {"_title": "We keep having the same fight"}, "elements": [ /* heading, text-editor, button … */ ] },
    { "id": "c000202", "elType": "container", "isInner": true, "settings": {"_title": "Our desire doesn't match"}, "elements": [ /* … */ ] } ] }
```

`nested-accordion` is the same shape with `"items": [{"_id", "item_title"}]` instead of `tabs`. Style
the titles with `title_typography_*` / `title_color` / `title_active_color` (tabs: `tabs_title_*`),
the same values the source uses. The number of titles and of child containers must match.

## Popups

A `<dialog>` or modal that a button opens (each doctor's bio behind "Read bio") becomes an Elementor Popup. You
write it as a top-level container **at the end of the page**, and the build moves it into a Popup template:

- the container: `settings` `{"_title": "Popup: <what it is>", "g99_popup": "<slug>", ...}` holding the dialog's
  content as native widgets, styled as the dialog (its width as `boxed_width`, padding, background), one per dialog;
- the button or link that opens it: `"link": {"url": "#g99-popup:<slug>"}` with the same slug;
- the dialog's own close button is left out (the popup has one).

Slugs: lowercase words and hyphens, unique in the page (`bio-anthony-skinner`).

## Names in the Navigator

Every top-level container's `_title` is the section's name, so a person finds it in the editor: the source's
`data-screen-label` without its numbering ("2a Reviews" → "Reviews"), else its `id` or main class in words
("schedule" → "Schedule"), else its heading. Name the containers inside a section by their role too ("Intro",
"Cards", "Card", "Image column", "Text column").

## Images

- Image widget: `"image": {"url": "<absolute URL from the source>", "id": ""}`.
- CSS background images → the container's `background_background: "classic"`,
  `background_image: {"url": "...", "id": ""}`, `background_size`,
  `background_position`. Any colour wash over a background photo — dark or light, e.g. a
  `::before` with `background-color` and an `--overlay-opacity` / `opacity` on the section — →
  `background_overlay_background: "classic"`, `background_overlay_color`, `background_overlay_opacity`
  (`{"unit":"px","size":0.935,"sizes":[]}`), with the source's colour and strength. Never drop a wash: the photo
  then draws at full strength behind the text and nobody can read it.
- Never leave a relative path. Never invent an image.
- The reference files use `"id": "media:<ref>"` image tokens because that
  site's photos were uploaded into WordPress separately. Your page's photos
  are hotlinked: use the absolute URL with `"id": ""`, as above.
- Take image proportions from the source (its CSS `height`, `aspect-ratio`, or
  the rendered box). Don't pick a height the source doesn't have — a landscape
  photo forced to 620px tall turns into a tall portrait crop.

## Fonts and typography

Set `typography_typography: "custom"` + `typography_font_family` on the widgets that use a font.
Elementor loads those fonts itself; **do not write a font `@import`** in `custom_css` (it blocks
rendering and loads the fonts a second time). The build links your colours and typography to the
site's global kit afterwards, so use the source's exact values consistently: the same heading style
everywhere it repeats.

**Set typography explicitly on every heading and button** — font family,
weight, size, `typography_text_transform` (use `"none"` when the source does
not transform) and letter spacing. The target site's Elementor global kit
styles any heading that leaves these unset; on the test site it uppercases
every heading, which turned sentence-case headlines into capitals.

## No backslashes anywhere

WordPress strips backslashes when it saves the page — in custom CSS, widget
text and HTML alike. `content:"\2192"` arrives as `content:"2192"` and prints
the digits. Write the literal character instead (`content:"→"`, `"✦"`), and
never emit a backslash escape anywhere in the file.

## Responsive — mandatory

Every element gets its tablet and phone look **set**, not left to Elementor's defaults. The team's reference sites
carry 50–120 tablet/mobile settings per page. First take what the source itself says (its `@media` rules, its
`clamp()` values: see "Sizes that follow the screen"); where the source says nothing for a breakpoint, use the
team standard below.

- **Every heading ≥ 24px** gets `typography_font_size_tablet` and `typography_font_size_mobile`. A long single word
  at desktop size overflows a 375px screen and makes the whole page render cut off.
- **Every top-level container** sets `padding_tablet` and `padding_mobile`.
- **Every row container** (`flex_direction: "row"`) sets `flex_direction_mobile` (and `flex_direction_tablet` when the
  columns stack on tablet too) and its children's `width_tablet` / `width_mobile` — on purpose, even when the row
  stays a row (a logo + menu icon row keeps `"row"`).
- Gaps: `flex_gap_tablet` / `flex_gap_mobile` on rows and card grids.
- Header on phones: the menu hides below desktop (the build adds the menu icon and its popup), and set
  `sticky_on: ["desktop","tablet"]` if the header is sticky.

The team standard (Growth99 reference sites):

| Section padding | Desktop | Tablet | Mobile |
|---|---|---|---|
| Hero / page title | the source's | same | 30px all, or 5% 14% |
| Standard content | 120 48px (or 5–8%) | 10% all | 10% 15% (or 13–15% all) |
| Contact / CTA band | 5% all | same | 8% 12% |
| Footer columns | 20–30px | 15px | 20px |

| Font size | Desktop | Tablet | Mobile |
|---|---|---|---|
| Hero title h1 | 55–68px | 45–55px | 30–40px |
| Section heading h2 | 40–60px | 30–45px | 25–35px |
| Sub-heading h3 | 24–32px | 22–28px | 18–24px |
| Card title | 20–25px | 18–20px | 16–18px |
| Body text | 16–18px | 15–16px | 15–16px |
| Eyebrow, button text | as desktop | same | same |

| Column widths | Desktop | Tablet | Mobile |
|---|---|---|---|
| Two equal columns | 50 / 50 | 100 (stack) | stack |
| 60 / 40 | 60 / 40 | 100 | stack |
| 70 / 30 | 70 / 30 | keep | stack |
| Three cards | 33% each | 50% + wrap | 100% |
| Four cards | 25% each | 50% + wrap | 100% |

Image beside text: on phones put the text first unless the source shows the image first
(`flex_direction_mobile: "column-reverse"` when the image comes first in the row and the source stacks text on top).

| Gap | Desktop | Tablet | Mobile |
|---|---|---|---|
| Between major columns | 60–64px | 30–40px | 20–30px |
| Widgets stacked in a column | 24–32px | — | 10–15px |
| Card grid | 20–40px | 10–20px | 0–20px |

## Gotchas — each of these broke a real page

| Don't | Why it breaks | Do |
|---|---|---|
| `_grid_row_span` / `_grid_column_span` | Elementor ignores them; the mosaic collapses into a plain grid | nested flex containers |
| child container in a row without `width` | defaults to 100% and wraps onto its own line | explicit `width` (%) on every row child |
| leave nested container padding unset | Elementor adds 10px per level; headers balloon | `padding` 0 on inner/wrapper containers |
| image widget with only `height` | image stretches to the column width | size images by `width` (add `height` + `object-fit: cover` only for crops) |
| icon-list without `space_between` | items run together | always set `space_between` |
| big heading without mobile size | page overflows on phones | tablet + mobile sizes (see above) |
| inline `font-size` inside heading HTML | no control can override it on phones | put size in typography settings, not inline |
| image-box expecting rounded photos | image-box has no border-radius control | scoped `custom_css` |
| grid with desktop columns only | 5 columns squeeze on phones | `_tablet` and `_mobile` columns |
| testimonial without image | Elementor shows a placeholder avatar | `testimonial_image: {"url":"","id":""}` |
| heading without `typography_text_transform` | the site's global kit applies its own (uppercase on the test site) | set it explicitly, `"none"` if the source doesn't transform |
| backslash escapes (`"\2192"`) | WordPress strips the backslash; the digits print | literal characters (`"→"`) |
| grid without `grid_rows_grid` | Elementor defaults to 2 rows; a one-row grid gets an empty row as tall as the first | set rows to the real count per breakpoint, or use a flex row |

## Headings

One `h1` per page (the page's main headline). Section titles are `h2`, card titles `h3`: use
`header_size` for the level and typography for the look, never a `div`/`span` heading for a title.

## Header and footer: Theme Builder with Elementor Pro, inside the page without it



- Check the site first: Elementor Pro is on when `elementor-pro/v1` is in its `/wp-json/` namespaces.
- **With Pro**: the site-wide header, footer and single-post layout are Theme Builder templates
  (`resources/templates/<slug>/`, `type: elementor_library`, `elementor_template_type` header / footer / single-post,
  `conditions` `include/general` or `include/singular/post`). Their header/footer are copies of the front page's.
  Posts then need nothing of their own; a blog page uses `page_template: elementor_header_footer` and Pro's `posts` widget.
- **Without Pro**: never rely on Theme Builder — those templates never render. Every page carries the site's header
  and footer as its first and last top-level containers with `page_template: elementor_canvas`, and so do blog posts
  and the blog page (the build tool does this for migrated blogs, `lib/blog/chrome.js`), so every URL looks the same.
- Pages with `elementor_canvas` keep their own header/footer either way; the Pro templates do not show on them.

## Page background

The source's own `body` / `html` background (often `body{background:var(--bg)}`) is the colour behind
every section that sets none. WordPress does not have it: a canvas page is white there, and light text
on white cannot be read (infratest, 2026-10-13: an h1 at 1.1:1). Resolve it to a hex and set **both**
`document_settings.background_background: "classic"` + `background_color: "#hex"` and a first rule
`body{background:#hex}` in `document_settings.custom_css` (unscoped — the one exception to the rule
below). Skip only when the source sets no page background.

## Motion (entrance animations)

Scripts do not ship, so a page's motion must be rebuilt with Elementor's own entrance animations, which
Elementor runs on WordPress by itself. Magnolia, 12 Nov 2026: the base /services/ fades its headings, cards
and steps up as they scroll in and settles its banner photo; the converted Integrative Medicine page had none,
because the reveal script and its classes were dropped.

Find the motion in the source: elements carrying a reveal class (`reveal`, `mfm-reveal`, `fade-up`, `aos`,
`data-aos`, `animate-…`), elements a script marks as visible on scroll (a script with `IntersectionObserver`
that adds `is-visible` / `in-view`), and `@keyframes` animations. Then:

- **Fade or slide in on scroll** → the element's entrance animation: a widget gets `"_animation": "fadeInUp"`,
  a container gets `"animation": "fadeInUp"` (use `fadeIn` when the source only fades, `zoomIn` when it scales
  up). Duration from the source's transition: under 1s → `"animation_duration": "fast"`, 1–1.5s → `""`, longer →
  `"slow"`. Put it on the same elements the source animates (headings, text blocks, cards, steps, photos),
  not on whole sections, unless the source animates the section itself.
- **Staggered items** (cards in a row, steps, provider cards: the source delays each one) → the same animation on
  each item with `"_animation_delay"` (containers: `"animation_delay"`) of 0, 100, 200, … ms in order.
- **A banner photo that zooms or settles on load** (e.g. `@keyframes` from `scale(1.07)` to `scale(1)` on the
  hero background) → scoped `custom_css` on the banner container, on a layer that copies its background, so the
  text does not move: `.elementor-element-<id>{isolation:isolate;overflow:hidden}`
  `.elementor-element-<id>::after{content:"";position:absolute;inset:0;z-index:-1;background:inherit;animation:g99-settle 1.6s cubic-bezier(.2,.7,.2,1) both}`
  `@keyframes g99-settle{from{transform:scale(1.07)}to{transform:scale(1)}}` plus
  `@media (prefers-reduced-motion:reduce){.elementor-element-<id>::after{animation:none}}`.
- **Text a script clamps behind "Read more"** → ship the full text (no clamp, no button).
- No motion in the source → no entrance animations. Never add motion the source does not have.

## Page custom CSS

`document_settings.custom_css` is the **last resort**, for what no control can express (rounded image-box photos,
ticker animation, a hover effect, an animation Elementor's entrance animations cannot do). Check the widget's and
container's own controls first. Scope every rule to an element: `.elementor-element-<id> ...`. Keep it short — if
you are writing layout in CSS, you should be using container settings instead.

## Self-audit — do this before you finish

Re-read `out/elementor.json` and check, fixing anything that fails:

1. Every source block has a top-level container, in order; no text was dropped or reworded.
2. No `_grid_row_span` / `_grid_column_span` anywhere.
3. Every child of a `flex_direction: "row"` container has `width`.
4. Every heading with font size ≥ 24px has `_tablet` and `_mobile` sizes; every top-level container has
   `padding_tablet` and `padding_mobile`; every row container sets `flex_direction_mobile`.
4a. No graphic (`<img data-g99-svg>`, an `<svg>`) is in an `html` widget; maps are `google_maps`; tables are
   containers; every filter-chip grid is `nested-tabs`; every dialog is a `g99_popup` container with its opener linked.
4b. Every top-level container's `_title` is the section's name.
5. Every grid container has `_tablet` and `_mobile` columns, and `grid_rows_grid`
   (plus `_tablet` / `_mobile`) equal to its real row count.
6. Every image has an absolute `url`; no widget has only `height`.
7. Every icon-list has `space_between`; every testimonial sets `testimonial_image`.
8. Native widget share ≥ 85%; each `html` widget is justified.
9. Every heading and button sets `typography_text_transform` and `typography_font_family`.
9a. Every item a page script builds (tabs, panels, quiz answers) is on the page as native widgets.
9b. Every element the source animates (see Motion) has its entrance animation; staggered items have rising delays; a settling banner photo has its scoped `g99-settle` CSS. None where the source has no motion.
9c. One `h1`; no link is `"#"`; no font `@import` in `custom_css`.
10. The file contains no backslash characters except JSON's own `\"` and `\n` quoting.
11. The file is valid JSON and ids are unique.
12. If the source sets a body/html background, `document_settings` carries it (see Page background).
