# Plan: a designer's own images actually show up  (started 2026-09-21)

Goal: an uploaded artifact's images render on the live beta site AND appear in
the client's Elementor media library — done = the Renovo zip ships with all its
images visible, served from the client's own domain, with no manual step.

## The mechanism, proven on the live beta site

Three deploys against `nuvoaestheticsclinic.gogroth.com` settled it. Validation
runs BEFORE anything is written ("nothing was applied"), which is what made
testing on a live site safe.

| # | question | answer |
|---|---|---|
| 1 | Does committing to `resources/media` alone put an image in WordPress? | **No.** 29 pairs in the repo, 4 in the library — only the referenced ones |
| 2 | Does `media:<ref>` work inside a raw `<img src>`? | **No.** Deploy went green and the page shipped `src="media:…"` verbatim to the browser |
| 3 | Does a STRUCTURED ref ingest it? | **Yes.** An image widget with `image.id = media:<ref>` → media id 137 |
| 4 | Can any raw HTML then use the URL? | **Yes.** `{{SITE_URL}}/wp-content/uploads/2026/09/<file>.webp` substitutes inside a raw html widget; fetched 200 · image/webp |

So the shape is:

```
resources/media/<ref>.webp          the bytes
resources/media/<ref>.json          {ref, file, alt, caption}
one structured anchor               image widget, image.id = "media:<ref>"   → ingests it
every other use                     {{SITE_URL}}/wp-content/uploads/<yyyy>/<mm>/<ref>.webp
```

**One pass is enough.** Both widgets went in the same commit and both worked, so
media, anchor and page URLs can ship together — no deploy-then-read round trip.

### A plugin bug found on the way

The first attempt failed validation with

```
references media:…-in-lehi-ut\  but resources/media/…-in-lehi-ut\.json does not exist
```

A page's HTML is stored as a JSON string, so a double-quoted attribute is written
`src=\"…\"` and the ref extractor takes the escape character with it. Single
quotes need no escaping and validation passed. Worth reporting to the plugin
owner even though we no longer put refs in raw HTML.

## What this replaces

The `/artifact-assets/` route (commit 27f8499, unpushed) hosted the images from
the build tool. That was wrong and Mehul said so: the shipped pages point at
`buildtool.gogroth.com/artifact-assets/18/...`, which cannot work — the route is
unpushed, and dev answers 410 for the artifact because the unpack directory does
not survive a container restart. The route stays, but only as the local preview's
way of serving assets; nothing shipped will point at it.

## Plan

| # | Task | Files / area | Status | Notes |
|---|------|--------------|--------|-------|
| 1 | Prove the mechanism live | — | ✅ done | the four answers above, media id 137 |
| 2 | `lib/artifact/media.js` | new | ⏳ pending | artifact images → WebP (sharp, budgeted) → `<ref>.webp` + sidecar; ref named subject-business-location like the existing ones |
| 3 | Rewrite pages to the uploads URL | server.js (`runEnhancementJob` stage step) | ⏳ pending | replaces the buildtool absolute URL written today |
| 4 | Ship media + anchor into the repo | server.js (`/api/push-wordpress`, after compileGitops) | ⏳ pending | the `files` Map takes Buffers, so WebP goes straight in. Anchor decision belongs here because this is where the clone is visible |
| 5 | Anchor placement | same | ⏳ pending | use `resources/pages/optimization-test` when the clone has it, else create a hidden `g99-media` page — Mehul's call, see the risk below |
| 6 | Tests | test-artifact.js | ⏳ pending | ref naming, sidecar shape, the uploads URL, and that no shipped page keeps a relative or buildtool src |
| 7 | Live proof | — | ⏳ pending | the Renovo artifact end to end: images in the library, page served from the client's domain |

## Risk on row 5, recorded rather than argued

`optimization-test` belongs to something else. If it is ever regenerated our
anchors go with it, the media is de-referenced, and every artifact page pointing
at the uploads URL breaks at once. Always creating our own page avoids that and
removes the branch. Mehul chose prefer-existing because another repo may not have
the page; the choice is isolated in one function so it is a one-line change.

## Still not in this plan

Rendering bundled exports (the "R / Unpacking…" fix). A flat artifact is assumed.
