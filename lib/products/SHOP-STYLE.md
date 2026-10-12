# Shop style — WooCommerce pages in the site's own design

The beta site below now has a WooCommerce store (products migrated from the client's old site). WooCommerce's
default look does not match the site: system font, its own title/price colours, grey or purple buttons with a
3px radius. Write the CSS that makes the store look like the rest of this site.

## What to style (WooCommerce pages only)

- Shop / category archive: product grid, product card title, price (regular, sale `del`/`ins`), sale badge
  (`span.onsale`), "Add to cart" / "Select options" buttons, result count, ordering select, pagination.
- Single product: title, price, short description, quantity input, add-to-cart button, variation selects,
  gallery spacing, tabs (description / additional information / reviews), related products, breadcrumbs,
  meta (SKU, categories).
- Cart and checkout basics: tables, totals, coupon field, inputs, the main buttons, notices
  (`.woocommerce-message`, `.woocommerce-info`, `.woocommerce-error`).

## Match the site

Read the design sources at the end: the header template, the front page, the theme kit and any custom CSS.
Take from them, not from taste:
- the heading font and the body font (family, weights), and the sizes the site uses for headings and body;
- the text, heading, accent and background colours;
- the primary button: background, text colour, font, letter-spacing/uppercase, padding, border and radius,
  and its hover state;
- input fields' border, radius and padding if the site has forms;
- the spacing rhythm (section/padding sizes).
If a font the site uses is a Google Font and the sources do not show it being loaded already, you may add one
`@import url("https://fonts.googleapis.com/css2?...")` at the top. No other `@import`.

Keep it calm and consistent: the product title in the heading font and colour, the price in the body text or
accent colour (not WooCommerce's olive), the sale badge in the accent colour, every button like the site's
primary button. Don't restyle layout WooCommerce already handles (grid columns, floats) beyond spacing.

## Hard rules (code enforces them — anything else is dropped)

- EVERY selector must start with one of: `body.woocommerce`, `body.woocommerce-page`, `.woocommerce `,
  `.woocommerce-page ` (e.g. `body.woocommerce-page .button`, `.woocommerce ul.products li.product .price`).
  A rule with even one selector outside these is removed whole. Nothing for the header, footer, `body`,
  `html`, `h1`, `a` or `:root` on their own — the rest of the site must not change.
- `@media` blocks are fine; the rules inside follow the same rule. No `@import` except Google Fonts.
- Use `!important` only where WooCommerce's own selector is more specific and would win otherwise.
- Plain CSS only: no `<style>` tags, no comments needed, no HTML.

## Answer

JSON: `css` — the stylesheet; `notes` — one or two sentences naming the fonts and colours you took and from where.
