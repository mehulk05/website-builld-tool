# TED beta revision model trial: DeepSeek V4.1 Flash

Checked on 2026-10-13 from `test/ted-deepseek-v4-flash`. This branch hardcodes a model trial for one TED client. Deploying this code makes Beauty Co (client `2264`) use `deepseek-v4.1-flash:cloud` for TED revision checklists and edits; no environment update is needed. Kimi remains the default for other clients, and the Gemini fallback is unchanged. Email, Studio, and other build flows keep their existing models. Revert the trial commit to restore Kimi for Beauty Co.

## Read-only checklist benchmark

Ran the repository's `test-bank/run.js understand` command on the same four labelled TED tasks with `deepseek-v4.1-flash:cloud` and the current `kimi-k3:cloud` baseline. One task (`ted-74386`) includes five screenshots. The benchmark reads cached TED requests, calls Ollama Cloud, and grades the resulting checklists. It does not edit or deploy a site.

| Measure | DeepSeek V4.1 Flash | Kimi K3 |
|---|---:|---:|
| Labelled changes found | 31/31 | 30/31 |
| Action choices correct among found changes | 31/31 | 30/30 |
| Page precision | 96% | 98% |
| Page recall | 89% | 88% |
| Unmatched extra checklist items | 3 | 5 |
| Total per-case model time | 72 s | 365 s |

DeepSeek selected 80 pages for the financing-section item in `ted-74386`, including 62 pages outside the labelled target set. Kimi also over-selected pages on that item, with 12 extra. Both models missed the two location home pages on several screenshot-related items. These are meaningful page-scope errors even though item detection and action choice scored well.

**Decision:** Keep this as a client-scoped trial. The checklist benchmark does not establish that DeepSeek writes better edits, and the overbroad page selection needs a safe end-to-end rehearsal before the model could be considered for general TED use.

Beauty Co (TED client `2264`) is the designated test client; its revision-cycle parent task is `62711` and its beta URL is `https://prodteam.gogroth.com/`. No TED subtask or website was changed by this benchmark.
