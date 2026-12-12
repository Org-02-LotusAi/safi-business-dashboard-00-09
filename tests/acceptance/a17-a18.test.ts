// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Live tests against the running ClickHouse (scripts/up.sh). Credentials come from .env and are never printed.
// A17 (second part): a business's read user cannot read another business's events.
// A18: every read user is refused INSERT, ALTER UPDATE, ALTER DELETE, DROP and TRUNCATE on its own database.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClient, type ClickHouseClient } from '@clickhouse/client';
import { afterAll, describe, expect, it } from 'vitest';
import { env, repoRoot } from '../helpers/env.ts';

interface Business {
  database: string;
  read_user: string;
  read_password_env: string;
}
const config = JSON.parse(readFileSync(resolve(repoRoot, 'config', 'businesses.json'), 'utf8')) as {
  businesses: Record<string, Business>;
};

const clients: ClickHouseClient[] = [];
function readClient(b: Business): ClickHouseClient {
  const c = createClient({ url: env('CLICKHOUSE_URL'), username: b.read_user, password: env(b.read_password_env), database: b.database });
  clients.push(c);
  return c;
}
afterAll(async () => {
  await Promise.all(clients.map((c) => c.close()));
});

// ClickHouse error codes: 497 ACCESS_DENIED, 164 READONLY.
const REFUSED = new Set(['497', '164']);
async function expectRefused(promise: Promise<unknown>): Promise<void> {
  const err = await promise.then(
    () => undefined,
    (e: unknown) => e as { code?: string; message?: string },
  );
  expect(err, 'statement was accepted but must be refused').toBeDefined();
  expect(REFUSED.has(String(err?.code)), `expected ACCESS_DENIED or READONLY, got code ${String(err?.code)}`).toBe(true);
}

const ids = Object.keys(config.businesses);

describe('A17 (part 2): businesses are separated', () => {
  it('each read user can read its own events (positive control)', async () => {
    for (const id of ids) {
      const b = config.businesses[id]!;
      const rs = await readClient(b).query({ query: 'SELECT count() AS n FROM events', format: 'JSONEachRow' });
      const rows = await rs.json<{ n: string }>();
      expect(rows).toHaveLength(1);
    }
  });

  it('dash_lotus_ai_works reading biz_harbour_kettles.events is refused', async () => {
    const lotus = config.businesses['lotus-ai-works']!;
    const harbour = config.businesses['harbour-kettles']!;
    expect(lotus.read_user).toBe('dash_lotus_ai_works');
    await expectRefused(readClient(lotus).query({ query: `SELECT count() FROM ${harbour.database}.events`, format: 'JSONEachRow' }));
  });

  it('every read user is refused every other business database', async () => {
    for (const a of ids) {
      for (const b of ids) {
        if (a === b) continue;
        await expectRefused(
          readClient(config.businesses[a]!).query({ query: `SELECT count() FROM ${config.businesses[b]!.database}.events`, format: 'JSONEachRow' }),
        );
      }
    }
  });
});

describe('A18: read users cannot change anything', () => {
  for (const id of ids) {
    const b = config.businesses[id]!;
    const statements: Record<string, string> = {
      INSERT: `INSERT INTO ${b.database}.events (event_guid, time, service, name, outcome, data) VALUES (generateUUIDv4(), now64(3), 's', 'n', 'ok', '{}')`,
      'ALTER UPDATE': `ALTER TABLE ${b.database}.events UPDATE data = '{}' WHERE 1`,
      'ALTER DELETE': `ALTER TABLE ${b.database}.events DELETE WHERE 1`,
      DROP: `DROP TABLE ${b.database}.events`,
      TRUNCATE: `TRUNCATE TABLE ${b.database}.events`,
    };
    for (const [kind, sql] of Object.entries(statements)) {
      it(`${b.read_user} is refused ${kind} on ${b.database}`, async () => {
        await expectRefused(readClient(b).command({ query: sql }));
      });
    }
  }
});
