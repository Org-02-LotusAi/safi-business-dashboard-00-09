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
