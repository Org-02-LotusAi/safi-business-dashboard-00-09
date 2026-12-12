#!/usr/bin/env bash
# Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
# Brings the local infrastructure up in order: Supabase, .env completion, ClickHouse + LiteLLM, ClickHouse bootstrap, test users.
# Idempotent. Needs Docker running and a root .env with ANTHROPIC_API_KEY and STANDARD_MODEL.
set -euo pipefail
cd "$(dirname "$0")/.."

# Node 22 is required; use fnm when it is installed (plain node may be a newer version).
if command -v fnm >/dev/null 2>&1; then NODE=(fnm exec --using=22 node); else NODE=(node); fi
SUPABASE=("${NODE[@]}" node_modules/supabase/dist/supabase.js)

echo "== Supabase"
"${SUPABASE[@]}" start
echo "== .env"
"${NODE[@]}" scripts/setup-env.ts
echo "== ClickHouse and LiteLLM"
docker compose --env-file .env -f infra/docker-compose.yml up -d --wait
echo "== ClickHouse bootstrap"
"${NODE[@]}" --env-file=.env infra/clickhouse/bootstrap.ts
echo "== Test users"
"${NODE[@]}" --env-file=.env scripts/seed-users.ts
echo "Stack is up."
