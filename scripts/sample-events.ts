// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Writes the sample events (docs/plan.md D10) into both business databases and prints, for each business, the table of
// counts per figure per week. Also writes the tables to var/sample-counts.json. Re-running truncates and rewrites.
// Running this script is itself the explicit test-mode act, so it sets SAFI_TEST_MODE=1 for its own process only.
// Run: node --env-file=.env scripts/sample-events.ts   (Node 22)
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { closeClients } from '../packages/service/src/clickhouse.ts';
import { getConfig, repoRoot } from '../packages/service/src/config.ts';
import { formatSampleTable, loadSampleEvents } from '../packages/service/src/sample.ts';

process.env.SAFI_TEST_MODE = '1';

const tables = [];
for (const business of Object.keys(getConfig().businesses)) {
  const table = await loadSampleEvents(business);
  tables.push(table);
  console.log(`${formatSampleTable(table)}\n(written: ${JSON.stringify(table.written)})\n`);
}
await closeClients();

const out = resolve(repoRoot, 'var', 'sample-counts.json');
mkdirSync(resolve(repoRoot, 'var'), { recursive: true });
writeFileSync(out, `${JSON.stringify({ tables }, null, 2)}\n`);
console.log('wrote var/sample-counts.json');
