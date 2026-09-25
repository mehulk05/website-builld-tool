# Revision test bank

Real change requests — Basecamp OL3 "Client feedback" / "Changes" rounds and TED
tasks — labelled by hand, so a change to the understanding step (prompt, model,
page list) can be measured instead of guessed.

Each labelled item says what a careful engineer would take from the request:

- **who acts** — `do` (the tool), `person` (content, design, client, or an engineer by hand), `question` (needs an answer first)
- **pages** — the exact paths that must be edited (for "only keep X on pages A, B", the *other* pages)
- **capability** — the kind of change (`text`, `menu`, `style`, `section`, `link`, `image-upload`, …), see `lib/capabilities.js`
- **needsImage** — only a screenshot says what is meant

## Commands

```
node test-bank/run.js list          # cases and item counts
node test-bank/run.js coverage      # share of real work the tool can do today (no model)
node test-bank/run.js fetch         # cache TED cases' text + screenshots (TED_API_TOKEN)
node test-bank/run.js understand [--case a,b] [--model kimi-k3:cloud] [--parallel 3]   # OLLAMA_API_KEY
node test-bank/run.js grade test-bank/results/<run>                                    # re-grade, no model calls
node test-bank-score.js             # scorer + case-file checks (offline, part of the test suite)
```

Keys come from the environment or `ENV_FILE` (default `./.env`). A full run is
about 20 minutes with Kimi K3. Each run writes `results/<time>-<model>/`:
every raw answer, `grades.json`, and `report.md` (misses, wrong who-acts, wrong pages).

## How it grades

The model's checklist is matched to the labels by shared words, one to one.
Then: **found** (recall), **right who-acts**, **page precision / recall**, and
**extra** items that match nothing. Scores are split by text-only items and
items that need a screenshot. Basecamp cases carry no screenshots, so a screenshot item
there may also be answered with a question; TED cases carry them, and then the
real answer is required. A change the tool cannot make *yet* (capability status
`no`) may also be handed to a person.

## Adding a case

1. Copy a file in `cases/`. Paste the requester's words into `request.text` with
   `[Screenshot N]` where images were, and without the team's "done/pending" replies.
2. One item per distinct change; quote the requester's words.
3. Page paths must exist in `sites/<site>.json` (`node test-bank-score.js` checks).
   New site: snapshot its pages with `lib/ted/inventory.fromLiveSite`.
4. When a capability ships, update its status in `lib/capabilities.js`.

`raw/` keeps the cleaned Basecamp threads the cases were cut from.
