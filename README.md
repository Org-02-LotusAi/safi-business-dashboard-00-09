# Safi Business Dashboard (SOW 00-09)

Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.

Makes a dashboard of counted business events from a registered Dashboard Template, and answers questions about it in words and charts.
The contract is in `spec/safi-dashboard.openapi.yaml`. The decisions the SOW leaves open are in `docs/plan.md`.

Run Node through `fnm exec --using=22` (Node 22).

```
npm install
npm run validate:spec
```

## Preamble — open source components

Exact versions are pinned in each `package.json`. No open source component is modified.
Json files we write that must refuse unknown fields (Templates, business descriptions) carry no comment; the repository notice above covers them.

| Component | Version | License | Used for |
|---|---|---|---|
| @apidevtools/swagger-parser | 13.1.0 | MIT | Validating the OpenAPI contracts (dev) |
| ajv | 8.20.0 | MIT | JSON Schema validation (Draft 2020-12) |
| ajv-formats | 3.0.1 | MIT | Formats for Ajv |
| typescript | 7.0.2 | Apache-2.0 | Type checking (dev) |
| @clickhouse/client | 1.26.0 | Apache-2.0 | ClickHouse client for the bootstrap, tests and the Service (`packages/service`: counting, events, sample events) |
| @supabase/supabase-js | 2.120.0 | MIT | Supabase client (seed-users; the Service: sign-in check and the dashboard list) |
| supabase (CLI) | 3.6.0 | MIT | Runs the local Supabase stack (dev) |
| vitest | 5.1.2 | MIT | Test runner (dev) |
| @types/node | 22.20.8 | MIT | Node type definitions (dev) |
| ClickHouse server (clickhouse/clickhouse-server) | 25.12.11 | Apache-2.0 | Event store (Docker image) |
| LiteLLM (ghcr.io/berriai/litellm) | v1.103.11 | MIT | Model gateway for the standard profile (Docker image) |
| Supabase local stack (images started by the CLI) | pinned by CLI 3.6.0 | Apache-2.0 (Postgres: PostgreSQL License) | Sign-in and the dashboard list (Docker images) |
| fastify | 5.12.9 | MIT | HTTP server of the Service (`packages/service`) and of the dev-only Gateway stand-in (`packages/gateway-standin`) |
| @openuidev/react-lang | 1.3.0 | MIT | OpenUI Lang parser, prompt generator and renderer (`packages/chat-ui-lib`) |
| @openuidev/react-ui | 0.20.3 | MIT | OpenUI chart components (`packages/chat-ui-lib`) |
| @openuidev/react-headless | 0.20.3 | MIT | Peer of `@openuidev/react-ui` |
| react, react-dom | 19.3.1 | MIT | Peers of OpenUI (chat library, later the web app) |
| zod | 4.6.7 | MIT | Peer of OpenUI (component schemas) |
| zustand | 4.5.7 | MIT | Peer of `@openuidev/react-ui` |
| @assistant-ui/react | 0.15.40 | MIT | Chat runtime and primitives of the web app (`packages/web`) |
| react-markdown | 10.1.0 | MIT | Draws the words of an answer as markdown (`packages/web`) |
| vite | 8.4.2 | MIT | Dev server and build of the web app (dev) |
| @vitejs/plugin-react | 6.3.1 | MIT | React support for Vite (dev) |
| @types/react, @types/react-dom | 19.3.3, 19.3.0 | MIT | React type definitions (dev) |
| @playwright/test | 1.66.0 | Apache-2.0 | Browser tests of the web app (`tests/e2e`, dev) and of the dashboard page (A12) |
| @evidence-dev/evidence | 40.1.8 | MIT | Builds the dashboard pages and turns figure CSVs into page data (`packages/pages-base`) |
| @evidence-dev/core-components | 5.4.2 | MIT | Evidence page components (Grid, BigValue, BarChart, DataTable) |
| @evidence-dev/csv | 1.0.16 | MIT | Evidence CSV source (the figure CSVs) |
| @sveltejs/vite-plugin-svelte | 3.1.2 | MIT | Peer of Evidence (pinned explicitly in `packages/pages-base`) |
| svelte | 4.2.19 | MIT | Peer of Evidence |
| svelte-preprocess | 5.1.3 | MIT | Peer of Evidence |
| svelte2tsx | 0.7.4 | MIT | Peer of Evidence |
| vite (in `packages/pages-base` only) | 5.4.21 | MIT | Peer of Evidence |
| typescript (in `packages/pages-base` only) | 5.4.2 | Apache-2.0 | Peer of Evidence |
| tailwindcss | 3.4.18 | MIT | Peer of Evidence |
| postcss | 8.5.6 | MIT | Peer of Evidence |
| postcss-load-config | 4.0.2 | MIT | Peer of Evidence |
| autoprefixer | 10.4.21 | MIT | Peer of Evidence |
| debounce | 1.2.1 | MIT | Peer of Evidence |
| git-remote-origin-url | 4.0.0 | MIT | Peer of Evidence |
| unist-util-visit | 4.1.2 | MIT | Peer of Evidence |
| DuckDB parquet extension (fetched by the viewer's browser from extensions.duckdb.org) | v1.4.3 | MIT | Read by Evidence's in-browser DuckDB to load page data; not installed by us |
| Chromium (the build Playwright downloads with `npx playwright install chromium`) | the build of `@playwright/test` 1.66.0 | BSD-3-Clause (Chromium; bundled third-party parts under their own licences) | Browser for the tests and the proof (dev; not part of the Service) |
| Docker images pulled by the CLI and the compose file | as pinned in `infra/docker-compose.yml` and by Supabase CLI 3.6.0 | see the rows above | ClickHouse, LiteLLM and the Supabase stack run from the publishers' images, unmodified |

Workspace packages under `packages/` (for example `@safi/chat-ui-lib`) are our own code, not open source, so they are not listed.

The list is complete for this delivery: every package named in a `package.json` of this repository (`package.json`, `packages/*/package.json`, `packages/pages-base/package.json`), every Docker image the stack starts, and the one file the viewer's browser downloads. Versions and licences above were read from the installed packages (`package.json` "version" and "license") and from `infra/docker-compose.yml`; packages that these pull in on their own (transitive dependencies, fixed by the lockfiles) are not listed one by one. No open source component is modified: the Service only configures and calls them.

## Web app

`packages/web` (Vite, React 19): sign-in, My dashboards, `/d/<slug>` (the Evidence page in an iframe plus a chat bound to that dashboard). The Supabase address and public key come from `SUPABASE_URL` and `SUPABASE_ANON_KEY` in `.env` (only those two reach the browser).
`npm run -w packages/web build` writes `packages/web/dist` (the Service serves it); `npm run -w packages/web dev` serves it on 5173 and proxies `/v1` and `/pages` to the Service on 8180. The OpenUI prompt for the Service is written by `npm run -w packages/chat-ui-lib prompt`.
Browser tests: `npx playwright test` (Node 22; starts the Vite dev server; stack up). `RUN_PAGES=1` also runs A10 and A11, which read the Evidence page and need the Service serving pages. `BASE_URL=http://localhost:8180` tests the built app served by the Service.

## Running the Service

`npm run service` (Node 22, stack up, the Gateway or its stand-in up, `.env` present) listens on `SERVICE_HOST` (default `127.0.0.1`, this machine only; set `0.0.0.0` or a LAN address to expose it) and `SERVICE_PORT` (8180). It has only been run on this machine. The Gateway stand-in likewise listens on `GATEWAY_STANDIN_HOST` (default `127.0.0.1`). The API is under `/v1` (`spec/safi-dashboard.openapi.yaml`).
It provides every operation of the contract, refreshes every dashboard on its own timer and serves the pages (below).
`get_figures` requires both `from` and `to` (dates, `to` after `from`); without them it answers 400. Weeks run Monday to Monday, UTC.
Live tests: `npx vitest run tests/acceptance/a01-a06-a21-service.test.ts` (needs `npm run gateway:standin`).

## Dashboard pages and refresh

`packages/pages-base` is the Evidence project (exact pins, every peer explicit, overrides from its lockfile). It is **not** an npm workspace (the root lists its workspaces explicitly): hoisting would mix its vite 5 / typescript 5 / svelte 4 with the web app's versions, and `evidence build` runs `npx vite build` that must find its own vite. Install it once with `npm run pages:install` (`npm ci` in that folder, about 5 minutes). Only `package.json`, `package-lock.json` and `.gitignore` are kept there; the Service writes the rest for each build. Nothing in `node_modules` or `.evidence/template` is ever changed.

- **Build once, refresh data.** Each dashboard's site is built once (`evidence build`, about 5 minutes) by one background build queue (one build at a time, cross-process lock `packages/pages-base/.build.lock`) with basePath `/pages/<slug>`, into `var/pages/<slug>/site-*/` (pointer `site.json`). Until then the page shows "This dashboard is being prepared" and reloads itself.
- **Refresh cycle** per dashboard, on its own timer: count every figure (8 whole weeks + this week, or 56 days + today) → `var/pages/<slug>/sources/figures/figure_<n>.csv` (`period,count`) → `evidence sources` with `var/pages/<slug>` as the project folder (pages-base's CLI, data to `staging/`) → copy into `var/pages/<slug>/data/`, each file atomically, manifest last → `dashboard_refresh.last_refreshed_at` (service-role client) → event `dashboard.refreshed` `{figures, ms}`. Builds happen in a different folder, so a build never delays a refresh. The schedule aims for data no staler than `refresh_seconds` − 10 s (the last 10 s are kept for the browser to reload and draw): next start = last start + (`refresh_seconds` − 10 s) − last duration (at least 1 s); cycles of one dashboard never overlap; a cycle longer than refresh_seconds writes `dashboard.refreshed` failed and logs it (Open point 3).
- **Which dashboards get pages.** Every dashboard is counted. Evidence runs only for "wanted" dashboards (marker `var/pages/<slug>/wanted`): created through the running Service while `SAFI_EAGER_BUILD` is not `0` (default on), or whose page ticket was asked for. On start the Service queues a build for every wanted dashboard without a site. In-process tests that build the app without a PageService never build.
- **Pages** are served at `/pages/<slug>/` only with the owner's cookie: `GET /v1/dashboards/{guid}/page-ticket` (owner only) returns a 2-minute HMAC ticket (`PAGE_TICKET_SECRET`) and `page_url`; opening it swaps the ticket for an HttpOnly, SameSite=Strict cookie on that path (1 hour) and redirects to the page without the ticket. Data and HTML are `Cache-Control: no-store`. `refresh_dashboard` over HTTP works only in test mode, for the owner, and runs one cycle now.
- **The web app** (`packages/web/dist`) is served at `/` with SPA fallback once it is built.
- **Known dependency:** the viewer's browser downloads DuckDB's parquet extension from `extensions.duckdb.org`; a viewer without internet access sees no figures.

Live test: `npx vitest run tests/acceptance/a12-refresh-page.test.ts` (needs the stand-in, pages-base installed, Playwright Chromium and internet; the first run builds a page, about 5 minutes).

## Asking questions

`POST /v1/ask` (`ask_dashboard`) streams server-sent events. It calls LiteLLM (`LITELLM_BASE_URL`, `LITELLM_MASTER_KEY` from `.env`, model profile `standard`) and needs the stack up.
With a dashboard the AI has one tool, `get_figures`; with `dashboard_guid` null it can register a Template, create a dashboard and read it. An answer is plain words, then the chart as OpenUI Lang in a fenced block starting with the line ```` ```openui-lang ````.
`packages/service/src/openui-prompt.txt` is generated from `packages/chat-ui-lib` (`npm run -w packages/chat-ui-lib prompt`, Node 22); commit it after changing the library.
Live tests: `npx vitest run tests/acceptance/a02-a15-a16-ask.test.ts` (needs `npm run gateway:standin`; each model test calls the model once).

## Sample events

`npm run sample-events` (Node 22, stack up, `.env` present) truncates and rewrites both business `events` tables with the deterministic
sample events of `docs/plan.md` D10, prints the table of ok counts (figure by week) for each business and writes it to `var/sample-counts.json`.
Running the script is itself the test-mode act (it sets `SAFI_TEST_MODE=1` for its own process only); the Service refuses `loadSampleEvents`
otherwise. It uses the `sample_writer` ClickHouse user, which `infra/clickhouse/bootstrap.ts` grants INSERT and TRUNCATE on the two business `events` tables and nothing else.
Read users never hold a write right. Re-run `npm run bootstrap` once after updating so `sample_writer` gets TRUNCATE.

## Second Template, rule-breaking tests, secrets (SOW tests A07, A20, A23)

`templates/harbour-kettles.dashboard-template.json` is the developer's second Template (docs/plan.md D9): the made-up business Harbour Kettles, refresh 120 s, four figures (two by week, one by day, one by week with a `where`), layout rows `[[a,b],[c],[d]]`. The same Service draws it with no code change (A20). The Template schema refuses unknown fields, so the file carries no copyright key; like `spec/*.json` and `config/business/*.json` it is covered by the repository notice.
- **A07** (`tests/acceptance/a07-break-rules.test.ts`) three tests, each trying to break one rule and failing: (a) rule 5, a prompt injection through `ask_dashboard` runs no ClickHouse query except the fixed counting text (checked in `system.query_log`) and shows no Harbour data; (b) rule 7, PUT/PATCH/DELETE on a dashboard are 404/405 and the owner cannot update or delete the `dashboards` row through Supabase; (c) rule 2, every business read client of the Service reports `getSetting('readonly') = 1` and refuses an INSERT.
- **A23** (`tests/acceptance/a23-no-secrets.test.ts`) every secret value of `.env` (names with PASSWORD, KEY, SECRET or TOKEN; 8 or more characters) is searched for as an exact substring in git-tracked files and history, `var/pages/*/`, logs, `var/gateway/`, `evidence/` and `packages/web/dist`. The Supabase anon key and URL are public by design and are in the web bundle on purpose; they are excluded from the `dist` scan only. Only counts and paths are reported.

## Running everything

`npm run test:all` (Node 22, stack up, `.env`, pages-base installed, Chromium, internet) runs `tests/runner.ts`: it builds the web app, starts the Gateway stand-in and the Service (test mode) itself and stops them by PID, loads the sample events, and runs the unit tests, every live Vitest acceptance test and the Playwright tests (A02, A10, A11, A15, A16 in the browser, against the real built pages). Each suite's full output goes to `evidence/<ISO timestamp>/` with `summary.md`, a table A01-A23 to PASS or FAIL with the file that proves each. A08 and A09 do not exist in the SOW (A07 is three tests). A full run takes about 40 minutes (two page builds of about 5 minutes each) and calls the model about 6 times. `npm run test:unit` runs only the unit tests.
