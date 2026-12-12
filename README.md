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

More components are added here as each task introduces them.
