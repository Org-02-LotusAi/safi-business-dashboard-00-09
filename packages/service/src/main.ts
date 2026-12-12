// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Starts the Service. Run from the repo root (Node 22): npm run service
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.ts';
import { supabaseAuthenticator } from './auth.ts';
import { getConfig, secret } from './config.ts';
import { HttpGatewayClient } from './gateway.ts';
import { PageService, type Log } from './pages.ts';
import { ServiceRoleStore, SupabaseDashboardStore } from './store.ts';

getConfig(); // fail at start, naming the missing setting, rather than on the first request
const supabaseUrl = secret('SUPABASE_URL');
const anonKey = secret('SUPABASE_ANON_KEY');
const pageTicketSecret = secret('PAGE_TICKET_SECRET');
const publicUrl = (process.env.SERVICE_PUBLIC_URL ?? 'http://127.0.0.1:8180').replace(/\/+$/, '');
const port = Number(process.env.SERVICE_PORT ?? '8180');
const host = process.env.SERVICE_HOST ?? '127.0.0.1';

let app: FastifyInstance | undefined;
const log: Log = {
  info: (o, m) => app?.log.info(o, m),
  warn: (o, m) => app?.log.warn(o, m),
  error: (o, m) => app?.log.error(o, m),
};
// The service-role key is used server side only: by the refresh timer (every dashboard row, dashboard_refresh writes) and to insert
// a dashboard row after create_dashboard's own checks.
const pages = new PageService({ store: new ServiceRoleStore(supabaseUrl, secret('SUPABASE_SERVICE_ROLE_KEY')), log });

app = buildApp({
  authenticate: supabaseAuthenticator(supabaseUrl, anonKey),
  gateway: new HttpGatewayClient(secret('GATEWAY_BASE_URL')),
  store: new SupabaseDashboardStore(supabaseUrl, anonKey, secret('SUPABASE_SERVICE_ROLE_KEY')),
  publicUrl,
  pages,
  pageTicketSecret,
}).app;
app.addHook('onClose', async () => pages.stop());
await app.listen({ port, host });
await pages.start();

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.once(sig, () => {
    void app!.close().finally(() => process.exit(0));
  });
}
