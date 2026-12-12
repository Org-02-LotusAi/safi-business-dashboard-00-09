// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// DEV ONLY stand-in Gateway. Run from the repo root: npm run gateway:standin
import { resolve } from 'node:path';
import { supabaseAuthenticator } from './auth.ts';
import { buildApp } from './app.ts';

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`gateway-standin: ${name} is not set (add it to the root .env)`);
  return v;
}

const port = Number(new URL(process.env.GATEWAY_BASE_URL ?? 'http://127.0.0.1:8190').port || 8190);
const host = process.env.GATEWAY_STANDIN_HOST ?? '127.0.0.1';
const dataFile = resolve(process.env.GATEWAY_DATA_FILE ?? 'var/gateway/store.json');
const { app } = buildApp({ authenticate: supabaseAuthenticator(need('SUPABASE_URL'), need('SUPABASE_ANON_KEY')), dataFile });
await app.listen({ port, host });
console.log(`gateway-standin (dev only, not the real Gateway) listening on http://${host}:${port}`);
