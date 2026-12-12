# AI log

Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.

Each task appends a short dated entry: what was done, by which AI role, and decisions. No secrets.

## 2026-12-12 - Task 1 - Sonnet worker

Wrote the Service's OpenAPI 3.1 contract `spec/safi-dashboard.openapi.yaml` (decision D4) in the style of the supplied
`spec/instantiation.openapi.yaml`, the root `package.json` (npm workspaces, Node 22), `tsconfig.base.json`, a README skeleton with the
open source preamble table, and `scripts/validate-spec.mjs` (`npm run validate:spec`).
Decisions: added `get_page_ticket` as a helper operation (D6); `refresh_dashboard` and `load_sample_events` are documented as test-mode-only over HTTP;
`ask_dashboard` streams server-sent events described by an `AskEvent` schema; Problem types extended as D4 requires.
Ajv runs with `allowUnionTypes` because the supplied `event.schema.json` uses type unions.

## 2026-12-12 - Task 2 - Sonnet worker

Added the local infrastructure and both databases: `infra/docker-compose.yml` (ClickHouse 25.12.11 on 8124, LiteLLM v1.103.11 on 4001, no Langfuse),
`infra/litellm/config.yaml`, `supabase/` (project `safi-dashboard`, ports 55320-55329, D5 migration with RLS), `infra/clickhouse/bootstrap.ts` (D1/D2, idempotent),
`scripts/setup-env.ts`, `scripts/seed-users.ts`, `scripts/up.sh`, `.env.example`, `config/businesses.json` and both business descriptions,
and the live Vitest tests A17 (second part) and A18.
Decisions: the pinned Supabase CLI 3.6.0 reads `supabase/config.jsonc`, not `config.toml`, so the config is JSONC. ClickHouse passwords are sent to the server only as SHA-256 hashes.
Read users have `GRANT SELECT` on their own `events` table only plus a `readonly = 1` settings profile. Seeded users carry no roles (this SOW has none).

## 2026-12-12 - Task 3 - Sonnet worker

Built the dev-only Gateway stand-in `packages/gateway-standin` (Fastify 5.12.9, port 8190, `npm run gateway:standin`): the four operations of
`spec/instantiation.openapi.yaml` and nothing more. Bearer tokens are Supabase access tokens checked with `auth.getUser`; records live in `var/gateway/store.json`.
Decisions: the stand-in has its own RFC 8785, UUID v7 and secret-check code (the Service writes its own in Task 4); request shapes are transcribed into Ajv 2020 schemas;
a repeated Idempotency-Key (per owner and operation) is answered before the body is validated; Node's type stripping forbids TypeScript parameter properties, so none are used.
Tests: 28 unit tests plus a live test that signs in the two seeded users against Supabase.

## 2026-12-12 - Task 4 - Sonnet worker

Built the Service core in `packages/service/src`: `config.ts` (businesses.json + env, fails loudly, `SAFI_BUSINESSES_FILE` override for tests), `clickhouse.ts` (one read-only client per business, the events writer, the sample writer),
`counting.ts` (D3 query text fixed, every value a parameter; zero-fill by day or Monday-labelled week), `template.ts` (secret check, schema, repeated figure IDs, layout-names-nothing),
`events.ts` (D7: Ajv against `spec/event.schema.json`, then insert as `safi_dashboard_writer`), `sample.ts` + `scripts/sample-events.ts` (D10), and the service's own `canonical.ts`, `ids.ts`, `secrets.ts`.
Decisions: `sample_writer` gets TRUNCATE on the two business events tables (bootstrap extended) instead of putting admin credentials in the Service process; a test-mode guard stays in `loadSampleEvents`.
A22 creates a throwaway database and read-only user (`biz_empty_test`, `dash_empty_test`) from the test and points the Service at a temporary businesses file, then drops them; `config/businesses.json` is untouched.
Tests: 31 unit tests plus live tests for A11 (function level), A13, A14, A19, A22 and writeEvent.

## 2026-12-12 - Task 5 part A - Sonnet worker

Built the Service HTTP (Fastify 5.12.9, port 8180, `npm run service`) in `packages/service/src`: `app.ts` (`buildApp(deps)`, error handler, auth, test-mode route), `dashboards.ts` (create_dashboard, get_dashboard, get_figures),
`gateway.ts` (client for the four Gateway operations, always the caller token), `store.ts` (Supabase `dashboards` through a caller-scoped client so RLS decides), `templates.ts` (Template read via Gateway, re-checked, cached by GUID), `auth.ts`, `problem.ts`.
Decisions: a repeat Idempotency-Key returns 200 and the stored row and writes no second event; refusals after the Template is read also write `dashboard.created` refused {figures, reason}; an unknown business is 400 invalid-request;
`get_figures` defaults from/to to eight whole weeks plus the current week; logs keep only method, path, id and status and redact secret-looking keys.
Tests: 12 live tests (A01, A03, A04, A05, A06, A21, A17 part 1) against the stand-in Gateway, Supabase and ClickHouse, plus 5 unit tests. Part B (refresh, pages, page-ticket, static) is not done.

## 2026-12-12 - Task 5 part A fix round 1 - Sonnet worker

Review fixes: get_figures from/to required; unknown business is 404; Template cache removed, create_dashboard always reads the Template with the caller token and stores a snapshot (`template`, `template_sha256`) in the dashboards row (new migration 20261212010000); get_dashboard/get_figures read the row only; repeat key answers from the stored row; recovery test (Gateway ok, insert failed, retry); A06 never prints the password; logFailure logs name/code only; Gateway 409/422 map to a titled 502.
Local DB: `supabase db reset` then `npm run seed-users`. Tests: 78/78 for packages/service + tests/acceptance, 110/110 full suite.

## 2026-12-12 - Task 6 ask_dashboard - Sonnet worker

Added `packages/chat-ui-lib` (OpenUI library: Card, CardHeader, BarChart, LineChart, Series taken from react-ui's chat library; prompt script writes `packages/service/src/openui-prompt.txt`) and `packages/service/src/ask.ts`, `ask-text.ts`, `llm.ts` (`POST /v1/ask`, SSE, LiteLLM streaming with a tool loop of at most 6 model calls, the last with tools off).
Decisions: tools call the Service's own routes with the caller's token (app.inject) so they share every check; the AI marks "not on this dashboard" with `[not-on-dashboard]`, stripped from the stream and turned into `question.refused`; `question.answered` carries `figures_used` as a count of distinct figures fetched (event data holds scalars only);
the chart fence is `openui-lang` (own format, because lang-core inline mode tells the AI to draw nothing when asked a question); no `temperature` is sent (the model refuses temperature 0); setup-conversation Idempotency-Keys are kept per process by (person, first message, Template, business).
Tests: 6 unit tests plus live A02 (API level), A15, A16 and pre-stream refusals (4 live tests, 1 model call each).

## 2026-12-12 - Task 6 fix round 1 - Sonnet worker

Review fixes in ask_dashboard: the tool loop is strictly bounded (after the last step, tool_choice none, a model that still returns tool calls gets none run; the stream ends with an `error` event "The AI did not finish its answer." and no question event is written);
`[not-on-dashboard]` is honoured only at the very start of the whole answer (leading whitespace allowed, any chunk split), anywhere else it is ordinary text left as-is; the held-back start is flushed at the end of every model step.
A15 now writes known current-week events first (Visits 5, Enquiries 3 via the sample writer) and checks the chart's this-week and last-week values for those two figures against get_figures (non-zero).
Tests: packages/service 47 passed; live a02-a15-a16-ask 4 passed (one model run).

## 2026-12-12 - Task 7 web front end - Sonnet worker

Added `packages/web` (Vite 8.4.2, React 19.3.1, @assistant-ui/react 0.15.40 LocalRuntime): Supabase email+password sign-in, My dashboards (Supabase `dashboards` select, RLS-scoped), `/d/<slug>` view (Evidence page in an iframe opened from `page_url` of the page-ticket, chat bound to the dashboard, `get_dashboard` polled every 5 s and the iframe reloaded when `last_refreshed_at` changes), setup chat on the home page with a .json attachment adapter that inlines the file text into the user message.
Decisions: a `ChatModelAdapter` streams `POST /v1/ask` and shows tool progress as a status line from message metadata (no tool-call parts, so the runtime never waits for a tool result); answers are split with `splitAnswer` and the block is drawn with `Renderer`; routing is a 20-line History API helper (no router library); only `SUPABASE_URL`/`SUPABASE_ANON_KEY` are mapped into the bundle by `vite.config.ts` (no new VITE_ names in .env); the OpenUI prompt for the Service is already written by `packages/chat-ui-lib` (Task 6), not by the web build.
Tests: Playwright (`playwright.config.ts`, `tests/e2e`): sign-in, wrong password, mocked streamed answer with an OpenUI chart, attached .json inlined, error event shown, a live ask (RUN_LIVE=1); A10/A11 in `tests/e2e/a10-a11.spec.ts` run only with RUN_PAGES=1.

## 2026-12-12 - Task 7 fix round 1 - Sonnet worker

DashboardView now fetches a new page ticket on every iframe (re)load (a reload happens whenever `last_refreshed_at` changes) and also reloads with a new ticket every 50 minutes, before the page cookie can expire; the old frame stays until the new ticket arrives.
ask-adapter reads CRLF framing and a last frame without a blank line, and a bad JSON frame becomes a readable chat error.
A10 takes figure order from spec/lotus-dashboard.dashboard-template.json and looks up each title inside its `data-figure-index` container; A11 matches the 8 weeks by label (ISO, `12 Oct 2026`/`12 Oct 26`, `Oct 12, 2026` normalised to YYYY-MM-DD, anything else fails loudly) inside the figure's container.
Tests: web.spec.ts 8 passed, 1 skipped (live); new tests cover ticket refresh, CRLF/unterminated frame, malformed frame. A10/A11 not run (RUN_PAGES). var/ is gitignored; the screenshot is already written to var/.

## 2026-12-12 - Task 5 part B (refresh, pages, page tickets) - Opus worker

Added the refresh timer and Evidence pages: `packages/pages-base` (Evidence 40.1.8 with every peer pinned, not a workspace, `npm run pages:install`), `PageService` (one build queue, build once per dashboard into `var/pages/<slug>/site-*`; each refresh counts, writes `figure_<n>.csv`, runs `evidence sources` in the dashboard's own folder and syncs parquet into `var/pages/<slug>/data/` manifest last), `refresh_dashboard` (HTTP in test mode, owner only), `get_page_ticket` (HMAC ticket swapped for an HttpOnly path cookie), `/pages/<slug>/` serving, and `packages/web/dist` at `/` with SPA fallback.
Decisions: build-once + data refresh supersedes D6's rebuild per refresh (pages read data through a hidden input that exists only after mount, so queries run in the browser on current files); builder (pages-base) and sourcer (each dashboard folder) are separate folders so a build never blocks a refresh; Evidence runs only for wanted dashboards (created through the Service with SAFI_EAGER_BUILD not 0, or whose ticket was asked for); Evidence gets an allow-listed environment (no secrets) and its telemetry is off (`evidence.settings.json`); next start = last start + refresh − last duration; overrun writes `dashboard.refreshed` failed.
Tests: packages/service/test/pages.test.ts (timing, page markdown for rows [[a,b],[c],[d]], tickets, CSV, sync, cycle, routes); live A12 tests/acceptance/a12-refresh-page.test.ts.

## 2026-12-12 - Task 5 part B fix round 1 - Sonnet worker

Schedule now targets staleness refresh_seconds − RENDER_MARGIN_S (10 s, at least 1 s) so the drawn figure is within refresh_seconds. `withFileLock` writes a token, pid and process start time, creates the lock by hard link, and takes a stale lock over by renaming it away first (one winner; pid reuse counts as dead). A cycle that overran is now failed in the store, the event and refresh_dashboard (500 internal); a throwing cycle gives 502 upstream-failed. The ticket redirect is rebuilt from validated, encoded segments. Concurrent refresh requests share one waiting cycle. Comments corrected (syncData is not atomic as a whole; Tracked.row is an immutable snapshot).
Tests: 77/77 in packages/service, tsc clean, live A12 passed with the drawn-value assertion.

## 2026-12-12 - Task 8 (second Template, A07, A20, A23, UI flow, runner) - Opus worker

Added `templates/harbour-kettles.dashboard-template.json` (D9) and A20 (register through the Gateway, create through the running Service, built page read in Chromium: rows [[a,b],[c],[d]], Harbour numbers equal the sample table; the by-day figure is compared page-row by page-row with get_figures because Evidence's DataTable shows 10 rows a page). A07 (a) rule 5 prompt injection checked in system.query_log against the one fixed counting text, (b) rule 7 PUT/PATCH/DELETE and Supabase update/delete as owner, (c) rule 2 getSetting('readonly') = 1 on every read client. A23 secret scan with a planted-secret positive control, git history included. Playwright A02/A15/A16 UI specs; A10/A11 selectors fixed to the real Evidence DOM (DataTable rows have no tbody, two tables per figure). `tests/runner.ts` (`npm run test:all`) runs the lot and saves evidence/<timestamp>/ with an A01-A23 table.
Decisions: A08 and A09 are not in the SOW and show as n/a; the Service is started by the runner after the in-process live tests so two processes never refresh the same Lotus page; A23 runs last so it scans everything the run wrote.

## 2026-12-12 - Task 8 fix rounds (live full run, review) - Sonnet and Opus workers

A first full run failed in the browser step; the cause was read from the saved output. Fixes: A10 and A11 repeat a read that lands in a page reload (the web app reloads the page after each refresh); A16 query window in microseconds so the previous test's reads are not counted; a dashboard's address `/d/<key>` is its slug, so the web app opens the address it was given; A15 accepts weeks as chart categories or as series names and compares every drawn number with `get_figures`; the runner starts the Service with `SAFI_EAGER_BUILD=0` so A10 is not queued behind pages of earlier dashboards.
Review of the whole Task 8: the history scan no longer puts a secret on git's command line (so an error message cannot leak it), a server that fails to start is stopped, A07 owner checks and the Harbour leak check were tightened, A23 fails on skipped short secrets.
Result: one full live run with A01 to A23 all PASS (that folder was later replaced by the final run below).

## 2026-12-12 - Task 9 (proof, docs, handover) - Sonnet worker

Wrote the proof as one Playwright test, `tests/proof.spec.ts` (config `playwright.proof.config.ts`, runner `tests/proof-runner.ts`, `npm run proof`): SOW proof steps 1 to 9 in one browser session with the video on, each step logged with what was done, what was seen and PASS or FAIL in `evidence/proof-<timestamp>/proof-steps.md` and `.json`. The runner first resets only this project's state (Supabase `db reset` and re-seed of the test users, the Gateway stand-in's `var/gateway` store, `var/pages`), then starts the stand-in and the Service (test mode, eager builds off), runs the proof, stops both by PID with their child processes, copies the video, and scans the proof folder for secret values.
Decisions: the proof gives the conversation `spec/lotus-dashboard.dashboard-template.json` (the SOW's file; there is no copy under `templates/`) and `templates/harbour-kettles.dashboard-template.json` for step 9; step 7 attaches the same Lotus Template and asks for the business harbour-kettles, and the Service's `business` parameter does the rest; step 8 runs the query as `dash_lotus_ai_works` with the password read from `.env` inside the test and never shown (the refusal text is scrubbed of any secret value before it is saved or drawn in the video); step 4 passes if the figure rises by one within 60 s (the SOW's "within a minute").
Wrote `GUIDE.md` (one page), `HANDOVER.md` (addresses, tester sign-in by variable name only, how to run, where the evidence and the recording are, the list of unfinished or known-wrong items), and completed the README preamble (every package, image and downloaded file, versions and licences read from the installed packages). Not run here: the full proof (the controller runs it); the Supabase reset and re-seed were run once to check the command.

## 2026-12-12 - Proof step 4 held to the SOW's one minute

Step 4 of the proof now passes only if the figure rises by one within 60 s, the SOW's "within a minute" (commit 841928b; before it allowed 75 s). The page data is refreshed with a 10 s margin before `refresh_seconds`, and A12 measured about 43 to 50 s, so the one minute holds.

## 2026-12-12 - Proof runs, final whole-branch review and freeze - Opus review, Sonnet workers

Recorded proof `evidence/proof-2026-12-12T15-00-12-798Z`: steps 1 to 9 all PASS (step 4 drawn 33 s after the event). One earlier proof run was stopped by the machine running out of memory during the first page build, and was discarded.
Final whole-branch review (Opus) found no broken behaviour but gaps a buyer would hit: the Service host was fixed to 127.0.0.1 (now `SERVICE_HOST`, and `GATEWAY_STANDIN_HOST` for the stand-in); a Template holding a ClickHouse password under an ordinary key or in a title was not refused (the Service now refuses any value or key containing a password it holds, without ever echoing it); a signed-in user could insert a dashboards row straight through Supabase (a new migration removes that grant; `create_dashboard` inserts with the service role and the verified caller as owner; test added); Supabase failure codes now reach the logs; the contract declares every response the code can return; HANDOVER and README corrected and the known limits added (any signed-in person may pick any configured business; practical minimum `refresh_seconds`; the real Gateway must accept the same sign-in tokens).
Final full live run `evidence/2026-12-12T15-28-05-124Z` at `0da545a`: A01 to A23 all PASS. A re-review of that fix found a held password used as a Template key echoed in the error path; fixed in `cf951e4` and checked by the unit tests and the live A01/A06/A21 file. The proof was run again at `0da545a`: steps 1 to 8 PASS, then stopped in step 9 by the out-of-memory guard (kept as `evidence/proof-2026-12-12T15-38-18-605Z`, logs and screenshots only).
