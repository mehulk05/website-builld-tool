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
| icon + title + text tile | `icon-box`; but when the source draws its own icon, keep THAT icon, never a Font Awesome one in its place (outline icons became solid: Magnolia, Nov 2026): an `<img>` of the icon → an `image` widget (or `image-box`) with that upload; an inline `<svg>` → a small `html` widget holding the `<svg>` exactly as written (with its own stroke/fill colours made explicit from the CSS, e.g. `stroke="#B8945A"` for `currentColor`), and the title and text as `heading` / `text-editor` beside it |
| photo + title (+ text) card | `image-box`, or a container with `image` + `heading` + `text-editor` when the card has more parts |
| star rating + quote + name | `testimonial` (set `testimonial_job`, "" when there is none — unset shows "Designer") or container with `heading`/`text-editor`; stars as text ★★★★★ in a `text-editor`, never `star-rating` (its icon font may not load: empty boxes) |
| thin rule / accent line | `divider` |
| social links | `social-icons` |
| tab chips + panels (`role="tab"`, a selector that swaps a panel) | `nested-tabs` (see Interactive widgets) |
| FAQ, `<details>`, any open/close list | `nested-accordion` (see Interactive widgets) — style its titles exactly as the source draws the toggle: a small underlined "Read bio +" link stays a small underlined link (`title_*` typography and colour, no border, no background, no padding), never Elementor's default boxed bar |
| a slider / carousel (cards in a track with prev/next arrows or dots, `[class*=slide]`, `[class*=carousel]`) | `nested-carousel` (one child container per slide, `slides_to_show` as the source shows them, arrows and dots on when the source has them) — never a fixed row of all slides |
| `<video>` | `video` with `video_type: "hosted"` and `hosted_url: {"url": "<the src>", "id": ""}` |
| `<div class="g99-form-embed">` (the client's Growth99 form) | `html` with that div **exactly as it is** (script + iframe) |
| maps/iframes, animated tickers/marquees, anything with no native equivalent | `html` (last resort) |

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

- **Every heading ≥ 34px** gets `typography_font_size_tablet` and
  `typography_font_size_mobile` (phone ≤ 34px). A long single word at desktop
  size overflows a 375px screen and makes the whole page render cut off.
- Section padding gets `padding_mobile` (typically 56–72px top/bottom, 20px sides).
- Header on phones: stack (`flex_direction_mobile: "column"`), and set
  `sticky_on: ["desktop","tablet"]` if the header is sticky.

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

`document_settings.custom_css` is for what no control can express (font
imports, rounded image-box photos, ticker animation, a hover effect). Scope
every rule to an element: `.elementor-element-<id> ...`. Keep it short — if you
are writing layout in CSS, you should be using container settings instead.

## Self-audit — do this before you finish

Re-read `out/elementor.json` and check, fixing anything that fails:

1. Every source block has a top-level container, in order; no text was dropped or reworded.
2. No `_grid_row_span` / `_grid_column_span` anywhere.
3. Every child of a `flex_direction: "row"` container has `width`.
4. Every heading with font size ≥ 34px has `_tablet` and `_mobile` sizes.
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
