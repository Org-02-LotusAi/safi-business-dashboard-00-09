# Gateway stand-in (dev and test only)

Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.

**This is not the Gateway.** It is a small stand-in so the Service can be built and tested before the real Gateway is plugged in.
It implements `spec/instantiation.openapi.yaml` and nothing more: `register_template`, `get_template`, `register_instance`, `get_instance`.
Never deploy it.

- Sign-in: the bearer token is a Supabase access token, checked with `auth.getUser` (`SUPABASE_URL`, `SUPABASE_ANON_KEY`). The owner is the token's user id.
- Templates are readable by any signed-in caller. Instances are readable by their owner only; anyone else gets 404.
- Records are stored in `var/gateway/store.json` (gitignored; override with `GATEWAY_DATA_FILE`) and never changed.
- Every refusal is a `Problem` (`application/problem+json`).

Run (Node 22, from the repo root, with the Supabase stack up): `npm run gateway:standin`. It listens on the port of `GATEWAY_BASE_URL` (default `http://127.0.0.1:8190`).

## Pointing the Service at the real Gateway

The Service only talks to the Gateway through `GATEWAY_BASE_URL`, forwarding the caller's own bearer token, using `spec/instantiation.openapi.yaml` exactly.
To use the real Gateway, set `GATEWAY_BASE_URL` in `.env` to its address (the part before `/v1`) and stop the stand-in. Nothing else changes.
The real Gateway must accept the same sign-in tokens, or the Service's tokens must be exchanged for ones it accepts.

## Tests

`npx vitest run packages/gateway-standin` runs the unit tests (in process, fake sign-in) and a live test that signs in the seeded users
against the local Supabase and calls the stand-in with the real tokens.
