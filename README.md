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
| @playwright/test | 1.66.0 | Apache-2.0 | Browser tests of the web app (`tests/e2e`, dev) |

More components are added here as each task introduces them.

## Web app

`packages/web` (Vite, React 19): sign-in, My dashboards, `/d/<slug>` (the Evidence page in an iframe plus a chat bound to that dashboard). The Supabase address and public key come from `SUPABASE_URL` and `SUPABASE_ANON_KEY` in `.env` (only those two reach the browser).
`npm run -w packages/web build` writes `packages/web/dist` (the Service serves it); `npm run -w packages/web dev` serves it on 5173 and proxies `/v1` and `/pages` to the Service on 8180. The OpenUI prompt for the Service is written by `npm run -w packages/chat-ui-lib prompt`.
Browser tests: `npx playwright test` (Node 22; starts the Vite dev server; stack up). `RUN_PAGES=1` also runs A10 and A11, which read the Evidence page and need the Service serving pages. `BASE_URL=http://127.0.0.1:8180` tests the built app served by the Service.

## Running the Service

`npm run service` (Node 22, stack up, the Gateway or its stand-in up, `.env` present) listens on `SERVICE_PORT` (8180). The API is under `/v1` (`spec/safi-dashboard.openapi.yaml`).
This part provides `create_dashboard`, `get_dashboard`, `get_figures` and `load_sample_events` (test mode only, `SAFI_TEST_MODE=1`).
`get_figures` with no `from`/`to` returns the eight whole weeks before this week plus the current week (Monday to the next Monday, UTC).
Live tests: `npx vitest run tests/acceptance/a01-a06-a21-service.test.ts` (needs `npm run gateway:standin`).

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
