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
| @clickhouse/client | 1.26.0 | Apache-2.0 | ClickHouse client for the bootstrap and tests |
| @supabase/supabase-js | 2.120.0 | MIT | Supabase client (seed-users, later the Service) |
| supabase (CLI) | 3.6.0 | MIT | Runs the local Supabase stack (dev) |
| vitest | 5.1.2 | MIT | Test runner (dev) |
| @types/node | 22.20.8 | MIT | Node type definitions (dev) |
| ClickHouse server (clickhouse/clickhouse-server) | 25.12.11 | Apache-2.0 | Event store (Docker image) |
| LiteLLM (ghcr.io/berriai/litellm) | v1.103.11 | MIT | Model gateway for the standard profile (Docker image) |
| Supabase local stack (images started by the CLI) | pinned by CLI 3.6.0 | Apache-2.0 (Postgres: PostgreSQL License) | Sign-in and the dashboard list (Docker images) |
| fastify | 5.12.9 | MIT | HTTP server of the dev-only Gateway stand-in (`packages/gateway-standin`) |

More components are added here as each task introduces them.
