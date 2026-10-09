# Add service pages to a site you already built

You built this site earlier in this folder: `{{WORK}}/build/build.cjs` turns `{{WORK}}/build/content/*.json`
into `{{WORK}}/out/html/<slug>.html` and `{{WORK}}/out/pages/<slug>/` (Elementor + resource + seo). The site
is live. Now add these service pages, with the same layout as the service pages already there:

{{NEW_PAGES}}

Their content is already written, in the shape of `{{EXAMPLE}}.json`: `{{WORK}}/build/content/<slug>.json`.
Do not rewrite it, except to fix what the check reports — and to make it follow the content rules below.

Content rules (same as the first build):

{{CONTENT_RULES}}

When you touch a page that is approved (above), its approved text stays word for word: only its menu links may change.

1. {{MENU_RULE}}
   Each new page gets `resource.json` (SEO title "<Business> | <Service> in <City>") and `seo.json`.
2. Rebuild: `"{{NODE}}" {{WORK}}/build/build.cjs`.
3. Run `"{{NODE}}" {{WORK}}/check.cjs` and fix every problem in the script or the content, rebuild, re-check.
   Done when it prints `all checks pass`. All RULES.md and PROMPT.txt rules still apply.
4. In `{{WORK}}/build/menu.json`, set `"built": true` on the items of the new pages.
5. Stamp the steps with `"{{NODE}}" {{WORK}}/stamp.cjs "<step>"`: `add pages`, `check+fix`.

Reply in under 80 words: pages added, check result.
