// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// ClickHouse clients. One READ-ONLY client per business (that business's read user, that business's database), and one
// insert-only client for the Service's own events. The database is always chosen from configuration, never from a Template.
import { createClient, type ClickHouseClient } from '@clickhouse/client';
import { businessConfig, getConfig, secret } from './config.ts';

const readClients = new Map<string, ClickHouseClient>();
let writerClient: ClickHouseClient | undefined;

export function readClient(business: string): ClickHouseClient {
  let c = readClients.get(business);
  if (!c) {
    const b = businessConfig(business);
    c = createClient({ url: getConfig().clickhouseUrl, username: b.readUser, password: secret(b.readPasswordEnv), database: b.database });
    readClients.set(business, c);
  }
  return c;
}

/** The writer for safi_dashboard.events (INSERT and SELECT on that one table). */
export function eventsWriter(): ClickHouseClient {
  if (!writerClient) {
    const s = getConfig().serviceEvents;
    writerClient = createClient({ url: getConfig().clickhouseUrl, username: s.writeUser, password: secret(s.writePasswordEnv), database: s.database });
  }
  return writerClient;
}

/** A fresh client for the sample writer on one business database. The caller closes it. Test mode only. */
export function sampleWriterClient(database: string): ClickHouseClient {
  const w = getConfig().sampleWriter;
  return createClient({ url: getConfig().clickhouseUrl, username: w.user, password: secret(w.passwordEnv), database });
}

export async function closeClients(): Promise<void> {
  const all = [...readClients.values(), ...(writerClient ? [writerClient] : [])];
  readClients.clear();
  writerClient = undefined;
  await Promise.all(all.map((c) => c.close()));
}
