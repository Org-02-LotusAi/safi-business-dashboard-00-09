// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Starts the Service. Run from the repo root (Node 22): npm run service
import { buildApp } from './app.ts';
import { supabaseAuthenticator } from './auth.ts';
import { getConfig, secret } from './config.ts';
import { HttpGatewayClient } from './gateway.ts';
import { SupabaseDashboardStore } from './store.ts';

getConfig(); // fail at start, naming the missing setting, rather than on the first request
const supabaseUrl = secret('SUPABASE_URL');
const anonKey = secret('SUPABASE_ANON_KEY');
const publicUrl = (process.env.SERVICE_PUBLIC_URL ?? 'http://127.0.0.1:8180').replace(/\/+$/, '');
const port = Number(process.env.SERVICE_PORT ?? '8180');

const { app } = buildApp({
  authenticate: supabaseAuthenticator(supabaseUrl, anonKey),
  gateway: new HttpGatewayClient(secret('GATEWAY_BASE_URL')),
  store: new SupabaseDashboardStore(supabaseUrl, anonKey),
  publicUrl,
});
await app.listen({ port, host: '127.0.0.1' });
