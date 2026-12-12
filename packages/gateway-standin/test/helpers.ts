// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
import type { FastifyInstance } from 'fastify';
import { canonicalJson, sha256Hex, uuidv7 } from '../src/canonical.ts';

export const templateBody = (over: Record<string, unknown> = {}) => ({
  name: 'T',
  parent_template_guid: null,
  schema: { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', required: ['name'], properties: { name: { type: 'string' } } },
  template: { name: 'T' },
  source_uri: null,
  ...over,
});

export const instanceBody = (templateGuid: string, over: Record<string, unknown> = {}) => {
  const configuration = { language: 'en-IN', retries: 3 };
  return {
    name: 'I',
    template_guid: templateGuid,
    configuration,
    configuration_hash: sha256Hex(canonicalJson(configuration)),
    location: 'https://agents.example.com/a/1',
    ...over,
  };
};

export async function call(app: FastifyInstance, method: 'GET' | 'POST', url: string, token: string | null, body?: unknown, key: string | null = uuidv7()) {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (key && method === 'POST') headers['idempotency-key'] = key;
  const res = await app.inject({ method, url, headers, payload: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.statusCode, type: String(res.headers['content-type'] ?? ''), json: res.json() as any };
}
