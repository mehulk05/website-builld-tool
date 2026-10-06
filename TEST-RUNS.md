# Running a test job on the build tool

Since 2026-10-05 the build tool refuses to put a real client's work on a site that is not theirs:
a build with no repo or beta URL **pauses** (it never falls back to `prodteam.gogroth.com`), and an
edit / pre-release / restore / enrich / seo run for a real TED client **stops** if its repo is a team
site (`prodteam*`). Jobs are grouped on the Clients screen by **TED client**. Test runs therefore need
to say what they are. Pick the row that matches what you want to test.

| You want to… | Do this | What happens |
|---|---|---|
| Rehearse a build without touching any site | Send the build with `"testRun": true` in the payload | Everything runs, nothing is pushed or merged. Not reported to G99/TED. |
| Build onto a test site for real | Use the TED test client **1534 (NUVO… v2 clone, tedtest)** — send `hubspotCompanyId: 56046624929`, or put `"betaSiteRepo": "G99agency/tedtest.gogroth.com"` and `"betaSiteUrl": "https://tedtest.gogroth.com"` in the payload | Built and deployed to tedtest.gogroth.com; filed under TED client 1534 on the Clients screen. |
| Edit / pre-release on the team site | Use a TED **test** client (`Is_Test` = yes, e.g. Beauty Co 2264), or add `"allowTeamRepo": true` to the payload, or run it from the build tool without a TED client | Allowed. A real client pointing at prodteam is refused with "Set <client>'s own GitHub repository in TED". |
| Try code locally | Run the local launcher with `SKIP_PUSH=on` (and `RESTART_RETRY=off`, `ADMIN_PASSWORD=""`) against a local database | Nothing leaves the laptop. |
| Make a new test client | Create it in TED with **Is_Test = yes** and give it its own repo (`G99agency/<name>.gogroth.com`) | TED allows a team repo only for test clients; a repo can belong to one client only. |

## Example — a build onto tedtest

```bash
curl -X POST https://buildtool.gogroth.com/api/webhook/onboarding-submitted \
  -H "Content-Type: application/json" -H "x-webhook-secret: $WEBHOOK_SECRET" \
  -d '{"draftId":"test-<yourname>-<n>","businessName":"NUVO Aesthetics Clinic",
       "betaSiteRepo":"G99agency/tedtest.gogroth.com","betaSiteUrl":"https://tedtest.gogroth.com",
       "existingWebsite":"https://ruma.com","answers":[...]}'
```

Add `"testRun": true` to the same body for a rehearsal that pushes nothing.

## Things that will stop a test

- No repo and no beta URL anywhere → the build **pauses** (Clients screen + TED Beta site task).
- Only a repo → the beta URL is taken as `<repo name>.gogroth.com` if that site answers as WordPress.
- A repo another TED client already owns → TED refuses to save it (409).
