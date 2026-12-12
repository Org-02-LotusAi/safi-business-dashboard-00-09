# Handover: Safi Business Dashboard (SOW 00-09)

Copyright 2026 Lotus AI Works LLC. Proprietary and confidential. No secret value is in this file or in the repository.

## What is handed over

| Item | Where |
|---|---|
| The running Service | `http://localhost:8180` (the web app is served at `/`, the API under `/v1`). Started by `npm run service`, or by the test runner and the proof runner for the time they run. |
| The Gateway stand-in (ours) | `http://localhost:8190`, started by `npm run gateway:standin`. See "Unfinished or known to be wrong". |
| The Lotus AI Works test dashboard | `http://localhost:8180/d/01a26ae8-dfbd-7000-809c-55eb96cf3830` (dashboard GUID `01a26ae8-e03a-7000-8722-61977a2665d1`), made through the conversation in step 2 of the last proof run (`evidence/proof-2026-12-12T15-38-18-605Z`) and listed under *My dashboards* for the tester. A new `npm run proof` resets the data and makes a new one with a new address (printed in its `proof-steps.md`, step 2). Its figures page is served at `http://localhost:8180/pages/<id>/` only to the signed-in owner. |
| Deployment | **Local only in this delivery.** Everything runs on one machine (Docker for ClickHouse and LiteLLM, the Supabase CLI stack, Node for the Service). It is not deployed in our own cloud. |
| The repository | The frozen version is the Git tag `handover-00-09`; it is on the commit that holds this file and the two evidence folders named below. It has the lockfiles, the sample script (`scripts/sample-events.ts`) and no secrets (A23 scans every tracked file and the Git history). |
| Saved output of every test, run live | `evidence/2026-12-12T15-28-05-124Z/`: the full live run (`npm run test:all`) at commit `0da545a`, one output file per suite and `summary.md` (A01 to A23 all PASS; the SOW has no A08 or A09). The last fix after it (`cf951e4`, a held password used as a Template key is no longer echoed in the error) was verified by the unit tests (112 pass) and the live A01/A06/A21 file (18 pass). |
| The recording of the proof | `evidence/proof-2026-12-12T15-00-12-798Z/proof-video.webm`: steps 1 to 9 all PASS, recorded at commit `02069f4` (step 4 drawn 33 s after the event), with `proof-steps.md` (each step: what was done, what was seen, PASS or FAIL), `step1-sample-table.txt`, `step8-refusal.txt` and screenshots. The proof was run again after the final review fixes (`evidence/proof-2026-12-12T15-38-18-605Z`, commit `0da545a`): steps 1 to 8 PASS (step 4 drawn 42 s after the event), then the run was stopped during step 9 because this machine ran out of memory, so that run has step logs and screenshots but no complete video. |
| One-page guide | `GUIDE.md` |
| AI work log | `AI_LOG.md` |
| Open source list | `README.md`, preamble |

The two evidence folders named above (the full live test run and the recorded proof) are committed in Git. `var/` and `test-results/` are working outputs and are not in Git.

## Sign-in for our tester

- Address: `http://localhost:8180` (use `localhost`, not `127.0.0.1`: the AI hands out dashboard addresses built from `SERVICE_PUBLIC_URL`, and the page cookie belongs to one host, so one address keeps one site and one sign-in)
- Email: `tester@lotus.test`
- Password: delivered to the buyer separately (out of band), together with the address. It is not in this file or in Git. For whoever runs the stack, it is `TESTER_PASSWORD` in the untracked `.env`: `npm run setup-env` writes it and `npm run seed-users` creates the sign-in in Supabase.
- A second sign-in (`SECOND_EMAIL` and `SECOND_PASSWORD` in `.env`) exists to show that one person cannot see another person's dashboards.

## How to run it

Needs Node 22 (use `fnm exec --using=22 ...` when plain `node` is another version), Docker running, a root `.env` with `ANTHROPIC_API_KEY` and `STANDARD_MODEL`, internet access, and Playwright's Chromium (`npx playwright install chromium`).

1. `npm install`, then `npm run pages:install` once (installs the page builder, about 5 minutes).
2. `npm run up` starts Supabase, completes `.env`, starts ClickHouse and LiteLLM, sets up the two business databases and their read-only users, and seeds the two test sign-ins.
3. To run it by hand: `npm run gateway:standin` and `npm run service` (two terminals), after `npm run -w packages/web build` once. With `SAFI_TEST_MODE=1` in the Service's environment the test-only operations (load sample events, refresh now) work; without it they are refused.
4. `npm run test:all` runs everything live and saves `evidence/<timestamp>/`. It builds the web app and starts and stops the Gateway stand-in and the Service itself. It takes about 40 minutes (two page builds of about 5 minutes each) and about 6 model calls. Stop a Service or stand-in you started by hand first: the runner uses the same ports.
5. `npm run proof` runs the proof on Lotus AI Works (steps 1 to 9 of the SOW) in one browser session with the video on. It first resets this project's state (Supabase database reset and re-seed, the stand-in's store, old built pages), then starts the stand-in and the Service itself. It takes 30 to 45 minutes (three page builds of about 5 minutes each).
6. `npm run test:unit` runs only the fast unit tests.

## Unfinished or known to be wrong

Every test of the SOW, A01 to A23, passes live (A08 and A09 do not exist in the SOW). These are the limits and known faults.

What the SOW's final set-up will change:
- **The Gateway is our own stand-in.** `packages/gateway-standin` implements `spec/instantiation.openapi.yaml` for development and testing only: one JSON file store (`var/gateway/store.json`), Supabase tokens for sign-in, GUIDs and receipts as the spec says. The colleague's real Gateway plugs in through `GATEWAY_BASE_URL`; the Service depends on nothing of the stand-in beyond that spec. The Service has not been run against the real Gateway.
- **Local-only deployment.** It is not deployed in our own cloud. The addresses above work on the machine that runs it. The Service can be exposed to other machines by setting `SERVICE_HOST` (and `SERVICE_PUBLIC_URL` to the address people will use), but it was only ever run on this one machine.
- **The real Gateway must accept the same Supabase access tokens the Service forwards.** The Service signs people in against its own Supabase and passes each person's token on to the Gateway. `GATEWAY_BASE_URL` is the part before `/v1` (for the stand-in, `http://localhost:8190`).
- **Viewers need internet.** Each dashboard page's browser downloads DuckDB's parquet extension from `extensions.duckdb.org`; with no internet the figures do not show.

Limits of the design:
- **Any signed-in person can create a dashboard for any configured business.** The SOW defines no link between a person and a business. Tenancy is per dashboard owner: you see only your own dashboards, whichever business they are for.
- **Practical minimum `refresh_seconds` is about 20 to 25 s.** The Service aims for data no staler than `refresh_seconds` minus 10 s, and a refresh cycle that runs Evidence's source step takes about 7 s. Only 60 and 120 were tested.

What the tester will notice:
- **The first page build takes about 5 minutes** per dashboard (Evidence builds once, one build at a time). Until then the dashboard shows "This dashboard is being prepared" and reloads itself. A second dashboard opened straight after waits in the queue behind the first.
- **The web app's JavaScript bundle is 2.9 MB** (no code splitting). The layout was not checked on a phone.
- **Old dashboards are all refreshed every cycle**, so many test dashboards slow the machine. The test run and the proof reset the database before they start to avoid this.
- **Answer numbers are enforced by the prompt, not checked by the Service.** The AI is told to use only numbers from `get_figures`. A15 checks that the chart's numbers equal the figures, but the Service does not verify any answer, so a model could still err.
- **The setup chat's protection against repeats is per process.** The map that stops a repeated "create the dashboard" in one conversation from making two dashboards is kept in the Service's memory; restarting the Service forgets it.
- **Test mode is a switch of the Service process (`SAFI_TEST_MODE=1`).** The proof and the tests depend on it (sample events, refresh now, the sample writer). Never use it with real data: loading the sample events truncates the business events tables.
- Questions that are not counts (money, averages, rates) are refused by design (out of scope in the SOW).

Smaller known faults (none makes a test fail):
- A page ticket can be replayed during its 2 minutes of life.
- The stand-in answers a repeated Idempotency-Key with the stored record even if the body differs, and a damaged `store.json` stops it from starting.
- A figure whose label matches no week is shown as zero, and a `where` value of an empty string matches a missing key.
- If the Gateway accepts a dashboard and the save then fails, the `dashboard.created` event is not recovered; a refusal event is not written when the Template cannot be read.
- A dashboard slug that equals another request's idempotency key gives a 502 instead of a clean error.
- Killing the test runner by hand leaves the Evidence build processes running (the proof runner stops its processes as a tree).
- A16's browser wording check is loose (any plain refusal that names revenue passes), and the A15 test adds a few events each run.
- `refresh_dashboard` over HTTP and `load_sample_events` exist only in test mode, as the contract says.
- The snapshot migration (`20261212010000_dashboards_template_snapshot.sql`) needs an empty `dashboards` table: applied to an existing Supabase that already has dashboards it fails (local: `supabase db reset`). Dashboard rows can only be inserted by the Service (migration `20261212020000_dashboards_server_insert.sql`).
- The dashboard view in the web app polls `get_dashboard` and ignores failures; it simply shows the last good answer.
- No real Evidence build was tested with a hostile Template title.
- A `get_figures` week that starts mid-week (a `from` that is not a Monday) is labelled by its Monday and counts only the days inside the range, so it is partial.

## Secret check

The final scan is A23 (tracked files, Git history, built pages, logs, the stand-in's store, `evidence/`, the web bundle). The proof runner also scans each proof folder. Both report counts and paths only, never a value.
