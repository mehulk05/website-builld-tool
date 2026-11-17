# Site header and footer (this conversion only — it overrides RULES.md on these two)

This site's header and footer become Elementor Pro Theme Builder templates, and its menu a WordPress
menu. Every page you convert marks them, so the build can move them into the site's templates:

- The **first** top-level container is the page's header: `"_title": "Site header"`. In one row
  (`flex_direction: "row"` on every device, no wrap): the logo (image widget, or the brand text as a
  heading), a `nav-menu` widget with `"menu": "9001"` (the site's WordPress menu, built from this
  header's links — do not rebuild the links as text or icon-list), and the CTA `button`. Leave out the
  header's own mobile menu and its open/close buttons: the build adds the mobile menu.
  `{"widgetType": "nav-menu", "settings": {"menu": "9001", "layout": "horizontal", "pointer": "none",
  "dropdown": "tablet", "toggle": "burger", "menu_typography_*": … (the Nav Menu's font keys start with menu_: plain typography_* is ignored), "color_menu_item": "#hex"}}`
- The **last** top-level container is the footer: `"_title": "Site footer"`. Its copyright line is one
  `text-editor` with the text exactly as the source has it ("© 2026 …"): the build makes the year dynamic.
- A top bar above the header belongs inside the "Site header" container.
- A header the source lays OVER the hero (`position: absolute` / `fixed` with a transparent background, the hero starting at
  the top of the page) stays transparent and over the hero: `position: "absolute"` (Advanced → Position), `z_index` above
  the hero, no background colour; a background only from the scroll state the source gives it. Never turn it into a solid
  bar that pushes the hero down (White Orchid, Nov 2026).

Self-audit, in addition to RULES.md: the first top-level container's `_title` is "Site header" and holds
the `nav-menu` widget with `"menu": "9001"`; the last one's is "Site footer".
