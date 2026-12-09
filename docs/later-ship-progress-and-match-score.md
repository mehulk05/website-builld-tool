# Later: ship progress steps and one Match score

Decided 9 Dec 2026 to do these later. Nothing here is built yet.

## 1. Show the ship's progress in more steps

**Today:** a restyle ship (`runRestyleShip` in server.js) has one step, "Push, merge, deploy". Everything runs
inside it and its one line of detail keeps being replaced. The page reads "0 of 1" for the whole run, and nobody
can tell whether Home is converted yet.

**Plan:** the backend work stays the same; it only reports which step it is on.

| # | Step | What the page shows |
|---|---|---|
| 1 | Prepare pages | Menu, page copy, site facts |
| 2 | Upload images | "42 images uploaded" |
| 3 | Convert pages | One line per page: Home ✓ 100% native (12 min) · About ⏳ converting · Contact waiting |
| 4 | Site setup | Kit, header/footer, templates, services to Portfolio |
| 5 | Push | PR opened (link) |
| 6 | Deploy | Merged, WordPress deploying |
| 7 | Check pages | The Match score below |
| 8 | Done | Build quality report |

Also show the time each finished step took, plus "about X min left" from the pages still to convert
(about 12 min per page; pages convert one at a time because the ECS task has 3 GB).

## 2. One Match score instead of three checks

**Today:** after the deploy, three separate checks open each live page in a browser:

- Readable: contrast of the h1 and first paragraph only. A page that fails is re-shipped as HTML widgets
  (a second push and deploy), which undoes the native build.
- Matches preview (`rendered-parity.js`): a warning when sections are lost or much shorter.
- Matches design (`design-match.js`): a list of differences with no score.

**Goal:** each page matches the approved design at 90–95% and uses native widgets as much as possible.
Small differences are fine.

**Plan:**

| Now | Suggested |
|---|---|
| 3 browser passes per page | 1 pass per page (desktop + phone), every check at once |
| Readable looks at the h1 and one paragraph | All text, buttons and text over photos |
| A list of differences | One % per page; goal 90–95% |
| Words and elements only | Adds screenshot comparison, section by section, that ignores small shifts |
| Unreadable page goes back to HTML widgets | Report only, naming the section and the fix; the page stays native |
| Some problems found only after the deploy | What can be checked from the document (background kept, images, native %) is checked before the push, so nothing is re-deployed |

What the run page shows for each page:

| Page | Design match | Native widgets | Readable | Phone |
|---|---|---|---|---|
| Home | 93% ✓ | 100% | ✓ | ✓ |
| About | 86% ⚠ "Team section missing photo" | 97% | ✓ | ✓ |

The checks take only a few minutes today; the gain is a clear score people can trust, not speed.
