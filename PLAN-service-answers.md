# Plan: clean up the service answers in the build tool

Status (9 Dec 2026): all 7 steps built and tested on branch `feat/service-answers`, not committed yet.
Code: `cleanServiceAnswers` and `selectServices` in server.js, `serviceAnswersCard` in public/job.js.
Tests: test-service-list.js (34 checks). On the 41 real clients: 152 answers matched, 45 noted, 4 newer services get a page.

## Why

The onboarding form asks three service questions. Clients answer them loosely, and the form will not
change, so the build tool has to handle it.

| Question (old form / new form) | Answer key | What clients write |
|---|---|---|
| Services offered / Services offered (names) | `services_offered` | Their real list of services. This is clean. |
| Services driving revenue / What is your practice known for? | `revenue_services` / `known_for` | 81% real services. The rest are group names ("Injectables"), other names for a listed service, or "Not sure". |
| Services to grow / Which services do you want to grow first? | `growth_services` | 71% real services. The rest are goals ("AI Search Optimization"), group names, "Not sure", or packages. |

Today the tool makes a service page for every answer in all three questions, so a goal or "Not sure"
can become a page. Twin Cities got an "AI Search Optimization" page this way.

Full review of 41 clients: [Services to grow review sheet](https://docs.google.com/spreadsheets/d/1_CLbp5Q6OMKmDeGBSeptUutq2XoBCNR8Vvufe89XlI0/edit)

## The 4 rules

1. **Only "Services you offer" makes service pages.**
2. **The revenue and grow answers only decide which services come first**, and which ones the home page features.
3. **An answer that isn't in their service list makes no page.** It is noted in the build report for a person to check.
4. **Read the new-form answers we skip today:** "What is your practice known for?" and "A newer service you're launching".

## Where it lives today

| Code | What it does |
|---|---|
| `selectServices` in [server.js:19531](server.js:19531) | Puts revenue, then grow, then the service list in one list, and makes a page for each |
| `plausibleServiceName` in [server.js:19589](server.js:19589) | Skips long text and some marketing words. It misses "Optimization" and "Not sure". |
| `withServiceList` in [server.js:19603](server.js:19603) | Already keeps revenue and grow answers only if they are in the list, but only on the "build missing services" path |
| `mapG99Answers` in [server.js:11200](server.js:11200) | Maps form keys. `known_for`, `services_detail` and `new_service_launch` pass through, but nothing reads them. |
| Home page and prompts ([server.js:14737](server.js:14737), [server.js:14764](server.js:14764), [server.js:20011](server.js:20011), `lib/content/facts.js`, `lib/sitegen/guidelines.js`) | Read `revenue_services` as the featured services |
| `sameThing` and `distinctServices` in [lib/site-plan.js](lib/site-plan.js) | Existing loose name matching we can reuse |
| "Build missing services" endpoint, [server.js:36154](server.js:36154) | Returns `rejected` to TED |

## Steps

Each step is small and has its own tests. Steps 1 to 3 are the core: they stop every wrong page we found.

### Step 1: one clean-up pass when a build starts (rules 1, 2, 3, 4a)

A new function, `cleanServiceAnswers(A)`, runs once on the answers before anything uses them.

- **Revenue answer:** use `revenue_services`. If it's empty, use `known_for` (new form).
- **"Not sure":** dropped from both questions.
- **Each revenue or grow answer:**
  - In the service list: kept, using the name from the list.
  - Not in the list: removed and added to `A.service_flags` as `{ answer, question, reason }`.
- **Result:** `revenue_services` and `growth_services` only ever hold names from the service list. The home page, prompts and brand kit then only feature real services, with no change to those files.

### Step 2: pages come from the service list only (rules 1, 2)

`selectServices` builds pages from `services_offered` only. The order is matched revenue services,
then matched grow services, then the rest of the list. `plausibleServiceName` stays as a check on the
list itself, and also skips "Not sure".

Fallback: if a client has no service list at all (old saved builds), the tool still builds from the
revenue and grow answers as today, after the goal check, and flags it.

### Step 3: tests from real clients

Add cases to [test-service-list.js](test-service-list.js) from the sheet:

| Client | Expect |
|---|---|
| Twin Cities | No "AI Search Optimization" page. Dental Implants first. |
| AIVI | No goal pages |
| Skyn Elegant | No "Not sure" page |
| Erase Haus (new form) | The "known for" services come first |
| Contour | "Sciton BBL" is flagged, with no extra page |

Run the existing service tests ([test-service-list.js](test-service-list.js), [test-live-services.js](test-live-services.js)) to check nothing else moves.

### Step 4: looser matching (better order, fewer flags)

Match answers to the list while ignoring case, "&" vs "and", punctuation, and a trailing "(...)".
Reuse `sameThing` from `lib/site-plan.js`. Also ignore the ®, ™ and © signs: "Sculptra®" matches "Sculptra".

### Step 5: group names on the new form

The new form stores each service with a category (`services_detail`, for example `{name: "Botox & Neurotoxins", category: "Injectables"}`).
A group name like "Injectables" is matched to the services in that category, which move to the top.
The old form has no categories, so there it stays flagged.

### Step 6: show the flags

`A.service_flags` is saved on the build and shown:
- in the build's job page as "Answers we did not use", and
- next to `rejected` in the "build missing services" reply to TED.

### Step 7: "A newer service you're launching" (rule 4b)

Decided 9 Dec 2026: a newer service gets its own page, but only if it is an actual service.

| Answer | Result |
|---|---|
| A real service name, not on their list | Its own page, placed after the revenue and grow services |
| Already on their list | No second page. Its page is already built. |
| "Possibly ...", "maybe", "coming soon" | Note only, because it isn't certain |
| Vague ("a new laser", "new treatment") | Note only |
| Goal, sentence or "Not sure" | Note only (same checks as `plausibleServiceName`) |

The 4 real answers from the review:

| Client | Answer | Result |
|---|---|---|
| Skyn Elegant | Peptides, Possibly HRT, Possibly PRP | Peptides gets a page. HRT and PRP are notes. |
| Family Dentistry of Frisco | teeth whitening | Gets a page |
| Nuvo | Concussion treatment for athletes, Stem Cell joint injections | Both get a page |
| NuGenesis | BBL, sculptra, Weight Loss | Only those not already on their list get a page |

## Risks and how we handle them

| Risk | Handling |
|---|---|
| An old build picked a page name from the revenue answer ("Xerf"), and now the list name wins ("Xerf-Structural Skin Tightening"), so "build missing services" could see it as missing | That endpoint already flags a missing service that looks like a built page (`probablyBuiltAs`). We test this case in step 3. |
| A client with no service list loses their pages | The fallback in step 2 |
| Already-built sites | Not touched. This only changes new builds and "build missing services". |

## Order of work

| Step | Rule | Size |
|---|---|---|
| 1. Clean-up pass (done) | 1, 2, 3, 4a | Small |
| 2. Pages from the list only (done) | 1, 2 | Small |
| 3. Tests from real clients (done) | All | Small |
| 4. Looser matching (done) | 2, 3 | Small |
| 5. Group names (new form) (done) | 2, 3 | Medium |
| 6. Show the flags (done) | 3 | Medium |
| 7. Newer service gets a page, actual services only (done) | 4b | Small |

All on one branch, one commit per step. Commit, push and ship only when told.
