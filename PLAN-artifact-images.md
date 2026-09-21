# Plan: a designer's own images actually show up  (started 2026-09-21)

Goal: an uploaded artifact's images render in the preview AND on the live beta
site — done = the Renovo zip ships with all 38 of its images visible, with no
manual step by anyone.

## What went wrong, measured

The Renovo export is a self-extracting bundle: its images live as base64 inside
the script, so the page is self-contained and the preview worked. Flattening it
(so the Elementor converter could read it at all) moved those images out into
`assets/unpacked-*.jpg` — and nothing in this tool can serve an artifact's own
files:

| | preview | live (Elementor) |
|---|---|---|
| bundled original | ✅ images inside the bundle | ❌ only the "R / Unpacking…" stub |
| flattened | ❌ `/preview/artifact/16/assets/x.jpg` → **200 `text/html`, 96,182 bytes** (index.html) | ❌ relative path → **404** |

Two separate causes, both proven:

- **Preview** resolves any non-slug path to the home page, so a browser asking
  for a JPEG is handed HTML.
- **Live** can only show an image at an absolute URL. `compile.js`'s own header:
  the reconciler resolves `media:<ref>` in structured fields only, so a raw
  `<img src>` inside an `html` widget is never rewritten — *"Images therefore
  reference their absolute source URL — a hotlink"*.

## The option that does NOT exist

`img-map.json` is not a WordPress-media upload. It maps `assets/img/<hash>.ext`
back to **the original remote URL the image was downloaded from** — "point at
the source image again". That works for scraped/designgen sites. A designer's
images have no source URL; they only exist inside the zip. Recommending it was
my mistake, corrected once the code was read.

Inlining as `data:` URIs was measured and rejected: the home page alone would be
**8.3 MB** (25 images, 6.0 MB raw → 8.2 MB base64).

## The approach

Serve the artifact's assets from the build tool, which is already a public HTTPS
host — `/preview/...` answers **200 with no admin key** (the gate only covers
`/api/*`). That produces exactly the absolute hotlink `compile.js` documents and
that designgen already depends on, keeps pages light, and needs no plugin work.

## Plan

| # | Task | Files / area | Status | Notes |
|---|------|--------------|--------|-------|
| 1 | Public asset route `/artifact-assets/<id>/<path>` | server.js | ⏳ pending | serves from the artifact's unpack dir, path-containment checked, real content types, cacheable |
| 2 | Preview points at it | server.js (artifact preview) | ⏳ pending | rewrite relative `src`/`srcset`/`url()` to the route, so the preview stops handing HTML to an `<img>` |
| 3 | Ship rewrites to the ABSOLUTE url | server.js (`runEnhancementJob` stage step) | ⏳ pending | `G99_TOOL_PUBLIC_URL` + route, applied before staging into `GEN/site`, so compileGitops emits a hotlink |
| 4 | Tests | test-artifact.js | ⏳ pending | containment (`../`), content type, and that a relative ref becomes absolute at ship time |
| 5 | Live proof | — | ⏳ pending | the real Renovo zip: 38 images visible in preview and on the beta site |

## Known trade-off, stated rather than discovered later

This makes `buildtool.gogroth.com` the image host for a client's beta site. If
it is down, or the artifact's unpack dir is cleaned up, those images break. That
is a real dependency and it should be written down, not assumed away.

It is still better than what ships today: designgen pages already hotlink the
REFERENCE site (23 images from `nashvillewellnessiv.com` on the live nuvo beta),
which is someone else's host and someone else's content. At least this one is
ours.

The durable answer is uploading to the client's own WordPress media library.
That is a new path through the g99-control plugin — the same plugin whose
snippet activation currently answers "Access denied" — so it is deliberately not
in this plan.

## Not in this plan

Rendering bundled exports (the "R / Unpacking…" fix) stays its own piece of
work. This plan assumes a flat artifact and makes its images work; that one
makes a bundled artifact flat in the first place.
