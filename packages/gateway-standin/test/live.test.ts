// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Live test: real Supabase sign-in of the two seeded users against the stand-in (needs `scripts/up.sh`). Credentials come from .env and are never printed.
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { supabaseAuthenticator } from '../src/auth.ts';
import { canonicalJson, sha256Hex, uuidv7 } from '../src/canonical.ts';
import { env } from '../../../tests/helpers/env.ts';
import { call, instanceBody, templateBody } from './helpers.ts';

const url = env('SUPABASE_URL');
const anon = env('SUPABASE_ANON_KEY');
const { app } = buildApp({ authenticate: supabaseAuthenticator(url, anon), dataFile: null });

async function signIn(email: string, password: string): Promise<{ token: string; id: string }> {
  const c = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`sign-in failed for a seeded user: ${error?.name ?? 'no session'}`);
  return { token: data.session.access_token, id: data.user.id };
}

let tester: { token: string; id: string };
let second: { token: string; id: string };
beforeAll(async () => {
  tester = await signIn(env('TESTER_EMAIL'), env('TESTER_PASSWORD'));
  second = await signIn(env('SECOND_EMAIL'), env('SECOND_PASSWORD'));
  await app.ready();
});
afterAll(() => app.close());

describe('gateway stand-in with real Supabase tokens', () => {
  it('no token -> 401 not-signed-in; a garbage token -> 401', async () => {
    expect((await call(app, 'POST', '/v1/templates', null, templateBody())).json.type).toBe('not-signed-in');
    expect((await call(app, 'POST', '/v1/templates', 'not.a.token', templateBody())).status).toBe(401);
  });

  it('register_template 201, repeat key 200, owner is the token user, other user reads it (200)', async () => {
    const key = uuidv7();
    const a = await call(app, 'POST', '/v1/templates', tester.token, templateBody(), key);
    expect(a.status).toBe(201);
    expect(a.json.owner_guid).toBe(tester.id);
    const b = await call(app, 'POST', '/v1/templates', tester.token, templateBody(), key);
    expect(b.status).toBe(200);
    expect(b.json).toEqual(a.json);
    const g = await call(app, 'GET', `/v1/templates/${a.json.guid}`, second.token);
    expect(g.status).toBe(200);
    expect(g.json).toEqual(a.json);
  });

  it('refusals: template-fails-schema, secret-found, hash-mismatch', async () => {
    const f = await call(app, 'POST', '/v1/templates', tester.token, templateBody({ template: { nope: true } }));
    expect([f.status, f.json.type]).toEqual([400, 'template-fails-schema']);
    const s = await call(app, 'POST', '/v1/templates', tester.token, templateBody({ template: { name: 'T', password: 'x' } }));
    expect([s.status, s.json.type]).toEqual([400, 'secret-found']);
    const t = await call(app, 'POST', '/v1/templates', tester.token, templateBody());
    const h = await call(app, 'POST', '/v1/instances', tester.token, instanceBody(t.json.guid, { configuration_hash: sha256Hex('wrong') }));
    expect([h.status, h.json.type]).toEqual([400, 'hash-mismatch']);
  });

  it('register_instance 201; another user gets 404 on get_instance, the owner gets 200', async () => {
    const t = await call(app, 'POST', '/v1/templates', tester.token, templateBody());
    const cfg = { language: 'en-IN' };
    const i = await call(app, 'POST', '/v1/instances', tester.token, instanceBody(t.json.guid, { configuration: cfg, configuration_hash: sha256Hex(canonicalJson(cfg)) }));
    expect(i.status).toBe(201);
    expect(i.json.owner_guid).toBe(tester.id);
    expect((await call(app, 'GET', `/v1/instances/${i.json.guid}`, second.token)).status).toBe(404);
    expect((await call(app, 'GET', `/v1/instances/${i.json.guid}`, tester.token)).status).toBe(200);
  });
});
