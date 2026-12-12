// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Checks the OpenAPI contracts parse as OpenAPI 3.1, every spec/*.schema.json compiles (Ajv 2020),
// the two supplied JSON files pass their schemas, and three bad Templates are refused.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import SwaggerParser from '@apidevtools/swagger-parser';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const spec = join(root, 'spec');
const readJson = (f) => JSON.parse(readFileSync(join(spec, f), 'utf8'));
let failures = 0;
const check = (ok, label) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures += 1;
};

// 1. OpenAPI documents
for (const f of ['instantiation.openapi.yaml', 'safi-dashboard.openapi.yaml']) {
  try {
    const api = await SwaggerParser.validate(join(spec, f));
    check(String(api.openapi).startsWith('3.1'), `${f} is valid OpenAPI ${api.openapi}`);
  } catch (e) {
    check(false, `${f}: ${e.message}`);
  }
}
try {
  const api = await SwaggerParser.validate(join(spec, 'safi-dashboard.openapi.yaml'));
  const ids = Object.values(api.paths)
    .flatMap((p) => Object.values(p).map((o) => o.operationId))
    .filter(Boolean)
    .sort();
  const want = ['ask_dashboard', 'create_dashboard', 'get_dashboard', 'get_figures', 'get_page_ticket', 'load_sample_events', 'refresh_dashboard'];
  check(JSON.stringify(ids) === JSON.stringify(want), `safi-dashboard operations: ${ids.join(', ')}`);
  const names = Object.keys(api.components.schemas);
  const need = ['CreateDashboardRequest', 'Dashboard', 'Figures', 'AskRequest', 'SampleCountsTable', 'Problem'];
  check(need.every((n) => names.includes(n)), `safi-dashboard has schemas ${need.join(', ')}`);
} catch (e) {
  check(false, `operation check: ${e.message}`);
}

// 2. every spec/*.schema.json compiles under Ajv 2020
const validators = {};
for (const f of readdirSync(spec).filter((x) => x.endsWith('.schema.json')).sort()) {
  try {
    const ajv = new Ajv2020({ strict: true, allowUnionTypes: true, allErrors: true });
    addFormats(ajv);
    validators[f] = ajv.compile(readJson(f));
    check(true, `${f} compiles (Ajv 2020, strict)`);
  } catch (e) {
    check(false, `${f} compile: ${e.message}`);
  }
}

// 3. supplied JSON files pass their schemas
const pairs = [
  ['lotus-ai-works.business.json', 'business.schema.json'],
  ['lotus-dashboard.dashboard-template.json', 'dashboard-template.schema.json'],
];
for (const [data, schema] of pairs) {
  const v = validators[schema];
  const ok = v ? v(readJson(data)) : false;
  check(ok, `${data} passes ${schema}${ok || !v ? '' : ' - ' + JSON.stringify(v.errors)}`);
}

// 4. three bad Templates are refused
const good = readJson('lotus-dashboard.dashboard-template.json');
const noFigures = structuredClone(good);
delete noFigures.figures;
const badVersion = { ...structuredClone(good), schema_version: '2.0.0' };
const unknownField = { ...structuredClone(good), colour: 'blue' };
const tv = validators['dashboard-template.schema.json'];
for (const [label, t] of [
  ['Template with no figures', noFigures],
  ['Template with schema_version 2.0.0', badVersion],
  ['Template with an unknown field', unknownField],
]) {
  check(tv ? tv(t) === false : false, `${label} is refused`);
}

console.log(failures === 0 ? '\nvalidate:spec OK' : `\nvalidate:spec FAILED (${failures})`);
process.exit(failures === 0 ? 0 : 1);
