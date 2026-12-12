// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Unit tests: the stand-in in process, with a fake sign-in (token name -> user id).
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { canonicalJson, isGuid, sha256Hex, uuidv7 } from '../src/canonical.ts';
import { findSecrets } from '../src/secrets.ts';
import { call, instanceBody, templateBody } from './helpers.ts';

const ALICE = '0b8f6c0e-1a2b-4c3d-8e4f-5a6b7c8d9e0f';
const BOB = '1c9a7d1f-2b3c-4d4e-9f50-6b7c8d9e0f1a';
const users: Record<string, string> = { alice: ALICE, bob: BOB };
const dir = mkdtempSync(join(tmpdir(), 'standin-'));
const file = join(dir, 'store.json');
const { app } = buildApp({ authenticate: async (t) => users[t] ?? null, dataFile: file });
beforeAll(() => app.ready());
afterAll(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('helpers', () => {
  it('canonicalJson follows RFC 8785 ordering and number form', () => {
    expect(canonicalJson({ b: 1, a: [true, null, 1.5e21, 'x'], 'é': 2, '\u20ac': 3 })).toBe('{"a":[true,null,1.5e+21,"x"],"b":1,"é":2,"€":3}');
  });
  it('uuidv7 makes valid, distinct, time-ordered v7 GUIDs', () => {
    const ids = Array.from({ length: 50 }, uuidv7);
    expect(ids.every((i) => isGuid(i) && i[14] === '7')).toBe(true);
    expect(new Set(ids).size).toBe(50);
    expect([...ids].sort()).toEqual(ids);
  });
  it('findSecrets flags secret-named keys with values and secret-shaped values, not empty or innocent ones', () => {
    expect(findSecrets({ password: 'x', nested: { api_key: 'k' }, list: [{ 'Private-Key': 'v' }] }).sort()).toEqual(['/list/0/Private-Key', '/nested/api_key', '/password']);
    expect(
      findSecrets({ note: 'sk-ant-abcdefghijklmnopqrstuv', jwt: 'eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.SflKxwRJSMeKKF2QT4', pem: '-----BEGIN RSA PRIVATE KEY-----\nabc' }).sort(),
    ).toEqual(['/jwt', '/note', '/pem']);
    expect(findSecrets({ token: '', password: null, name: 'Harbour', keys: ['a'], properties: { password: { type: 'string' } } })).toEqual([]);
  });
});

describe('auth', () => {
  it.each([
    ['POST', '/v1/templates'],
    ['GET', `/v1/templates/${uuidv7()}`],
    ['POST', '/v1/instances'],
    ['GET', `/v1/instances/${uuidv7()}`],
  ] as const)('%s %s without a token is 401 not-signed-in', async (m, u) => {
    const r = await call(app, m, u, null, m === 'POST' ? {} : undefined);
    expect(r.status).toBe(401);
    expect(r.type).toMatch(/application\/problem\+json/);
    expect(r.json).toMatchObject({ type: 'not-signed-in', status: 401 });
  });
  it('an unknown token is 401', async () => {
    expect((await call(app, 'POST', '/v1/templates', 'mallory', templateBody())).status).toBe(401);
  });
});

describe('register_template / get_template', () => {
  it('stores (201), repeats the key (200, same record, nothing new), any signed-in user reads it', async () => {
    const key = uuidv7();
    const a = await call(app, 'POST', '/v1/templates', 'alice', templateBody(), key);
    expect(a.status).toBe(201);
    expect(isGuid(a.json.guid) && a.json.guid[14] === '7').toBe(true);
    expect(a.json).toMatchObject({ owner_guid: ALICE, status: 'registered', parent_template_guid: null, source_uri: null });
    expect(a.json.receipt.record_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(a.json.receipt.archived_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    const b = await call(app, 'POST', '/v1/templates', 'alice', templateBody({ name: 'different' }), key);
    expect(b.status).toBe(200);
    expect(b.json).toEqual(a.json);
    const g = await call(app, 'GET', `/v1/templates/${a.json.guid}`, 'bob');
    expect(g.status).toBe(200);
    expect(g.json).toEqual(a.json);
  });
  it('the same key from another owner is a different record', async () => {
    const key = uuidv7();
    const a = await call(app, 'POST', '/v1/templates', 'alice', templateBody(), key);
    const b = await call(app, 'POST', '/v1/templates', 'bob', templateBody(), key);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.json.guid).not.toBe(a.json.guid);
  });
  it('receipt hash is the SHA-256 of the canonical record without the receipt', async () => {
    const r = await call(app, 'POST', '/v1/templates', 'alice', templateBody());
    const { receipt, ...rest } = r.json;
    expect(receipt.record_sha256).toBe(sha256Hex(canonicalJson(rest)));
  });
  it('a child names its parent, which is left unchanged', async () => {
    const p = await call(app, 'POST', '/v1/templates', 'alice', templateBody());
    const c = await call(app, 'POST', '/v1/templates', 'alice', templateBody({ parent_template_guid: p.json.guid }));
    expect(c.status).toBe(201);
    expect(c.json.parent_template_guid).toBe(p.json.guid);
    expect((await call(app, 'GET', `/v1/templates/${p.json.guid}`, 'alice')).json).toEqual(p.json);
  });
  it('unknown parent is 404 not-found', async () => {
    const r = await call(app, 'POST', '/v1/templates', 'alice', templateBody({ parent_template_guid: uuidv7() }));
    expect(r.status).toBe(404);
    expect(r.json.type).toBe('not-found');
  });
  it('template failing its own schema is 400 template-fails-schema with a path, nothing stored', async () => {
    const before = Object.keys(JSON.parse(readFileSync(file, 'utf8')).templates).length;
    const r = await call(app, 'POST', '/v1/templates', 'alice', templateBody({ template: { other: 1 } }));
    expect(r.status).toBe(400);
    expect(r.json.type).toBe('template-fails-schema');
    expect(r.json.errors[0].path).toBe('/template/name');
    expect(Object.keys(JSON.parse(readFileSync(file, 'utf8')).templates).length).toBe(before);
  });
  it('a schema that is not valid JSON Schema is 400 invalid-request', async () => {
    const r = await call(app, 'POST', '/v1/templates', 'alice', templateBody({ schema: { type: 'nonsense' } }));
    expect(r.status).toBe(400);
    expect(r.json.type).toBe('invalid-request');
  });
  it('a secret in the template is 400 secret-found', async () => {
    const r = await call(app, 'POST', '/v1/templates', 'alice', templateBody({ template: { name: 'T', api_key: 'abc' } }));
    expect(r.status).toBe(400);
    expect(r.json.type).toBe('secret-found');
    expect(r.json.errors[0].path).toBe('/template/api_key');
  });
  it('a request off its schema is 400 invalid-request (missing field, extra field, bad name, bad uri)', async () => {
    const { source_uri: _s, ...missing } = templateBody();
    for (const body of [missing, templateBody({ extra: 1 }), templateBody({ name: '' }), templateBody({ source_uri: 'not a uri' })]) {
      const r = await call(app, 'POST', '/v1/templates', 'alice', body);
      expect(r.status).toBe(400);
      expect(r.json.type).toBe('invalid-request');
    }
  });
  it('a missing Idempotency-Key is 400; malformed JSON is 400 problem+json', async () => {
    expect((await call(app, 'POST', '/v1/templates', 'alice', templateBody(), null)).json.type).toBe('invalid-request');
    const res = await app.inject({
      method: 'POST',
      url: '/v1/templates',
      headers: { authorization: 'Bearer alice', 'content-type': 'application/json', 'idempotency-key': uuidv7() },
      payload: '{nope',
    });
    expect(res.statusCode).toBe(400);
    expect(String(res.headers['content-type'])).toMatch(/problem\+json/);
  });
  it('unknown template is 404; a non-GUID is 400', async () => {
    expect((await call(app, 'GET', `/v1/templates/${uuidv7()}`, 'alice')).json.type).toBe('not-found');
    expect((await call(app, 'GET', '/v1/templates/xyz', 'alice')).status).toBe(400);
  });
});

describe('register_instance / get_instance', () => {
  let tg = '';
  beforeAll(async () => {
    tg = (await call(app, 'POST', '/v1/templates', 'alice', templateBody())).json.guid;
  });

  it('stores (201), repeats the key (200), and only the owner can read it', async () => {
    const key = uuidv7();
    const a = await call(app, 'POST', '/v1/instances', 'alice', instanceBody(tg), key);
    expect(a.status).toBe(201);
    expect(a.json).toMatchObject({ owner_guid: ALICE, status: 'registered', template_guid: tg });
    const { receipt, ...rest } = a.json;
    expect(receipt.record_sha256).toBe(sha256Hex(canonicalJson(rest)));
    const b = await call(app, 'POST', '/v1/instances', 'alice', instanceBody(tg), key);
    expect(b.status).toBe(200);
    expect(b.json).toEqual(a.json);
    expect((await call(app, 'GET', `/v1/instances/${a.json.guid}`, 'alice')).json).toEqual(a.json);
    const other = await call(app, 'GET', `/v1/instances/${a.json.guid}`, 'bob');
    expect(other.status).toBe(404);
    expect(other.json.type).toBe('not-found');
  });
  it('any signed-in user may register an instance of another owner template', async () => {
    expect((await call(app, 'POST', '/v1/instances', 'bob', instanceBody(tg))).status).toBe(201);
  });
  it('unknown template is 404', async () => {
    expect((await call(app, 'POST', '/v1/instances', 'alice', instanceBody(uuidv7()))).json.type).toBe('not-found');
  });
  it('hash mismatch is 400 hash-mismatch; the hash is over canonical JSON (key order irrelevant)', async () => {
    const r = await call(app, 'POST', '/v1/instances', 'alice', instanceBody(tg, { configuration_hash: 'a'.repeat(64) }));
    expect(r.status).toBe(400);
    expect(r.json.type).toBe('hash-mismatch');
    const configuration = { z: 1, a: { y: 2, b: 3 } };
    const ok = await call(app, 'POST', '/v1/instances', 'alice', instanceBody(tg, { configuration, configuration_hash: sha256Hex('{"a":{"b":3,"y":2},"z":1}') }));
    expect(ok.status).toBe(201);
  });
  it('a secret in the configuration is 400 secret-found', async () => {
    const configuration = { password: 'hunter2' };
    const r = await call(app, 'POST', '/v1/instances', 'alice', instanceBody(tg, { configuration, configuration_hash: sha256Hex(canonicalJson(configuration)) }));
    expect(r.status).toBe(400);
    expect(r.json.type).toBe('secret-found');
    expect(r.json.errors[0].path).toBe('/configuration/password');
  });
  it('a request off its schema is 400 invalid-request (bad location, missing field)', async () => {
    expect((await call(app, 'POST', '/v1/instances', 'alice', instanceBody(tg, { location: 'nope' }))).json.type).toBe('invalid-request');
    const { location: _l, ...missing } = instanceBody(tg);
    expect((await call(app, 'POST', '/v1/instances', 'alice', missing)).json.type).toBe('invalid-request');
  });
  it('unknown instance is 404', async () => {
    expect((await call(app, 'GET', `/v1/instances/${uuidv7()}`, 'alice')).status).toBe(404);
  });
});

describe('persistence and routes', () => {
  it('records survive a restart from the data file', async () => {
    const t = await call(app, 'POST', '/v1/templates', 'alice', templateBody());
    const again = buildApp({ authenticate: async (x) => users[x] ?? null, dataFile: file });
    expect((await call(again.app, 'GET', `/v1/templates/${t.json.guid}`, 'bob')).json).toEqual(t.json);
    await again.app.close();
  });
  it('anything else is a 404 Problem (no extra operations)', async () => {
    const r = await call(app, 'GET', '/v1/other', 'alice');
    expect(r.status).toBe(404);
    expect(r.type).toMatch(/problem\+json/);
  });
});
