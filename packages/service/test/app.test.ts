// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Unit tests for the HTTP layer pieces that need no network: log redaction, the default get_figures window, Instance names,
// and the Problem shape. The live behaviour is in tests/acceptance/a01-a06-a21-service.test.ts.
import { describe, expect, it } from 'vitest';
import { redact } from '../src/app.ts';
import { instanceName } from '../src/dashboards.ts';
import { GatewayError } from '../src/gateway.ts';
import { HttpProblem } from '../src/problem.ts';
import { gatewayProblem } from '../src/templates.ts';
import type { DashboardTemplate } from '../src/types.ts';
import { loadDotEnvIntoProcess } from '../../../tests/helpers/env.ts';

loadDotEnvIntoProcess(); // instanceName reads the business config, which needs the environment

describe('log redaction', () => {
  it('replaces the value of any key that looks like a secret, at any depth, and keeps the rest', () => {
    const out = redact({ msg: 'x', password: 'p', nested: { apiKey: 'k', Authorization: 'Bearer abc', list: [{ token: 't', ok: 1 }] }, secret_value: 's' });
    expect(out).toEqual({
      msg: 'x',
      password: '[redacted]',
      nested: { apiKey: '[redacted]', Authorization: '[redacted]', list: [{ token: '[redacted]', ok: 1 }] },
      secret_value: '[redacted]',
    });
  });
});

describe('instanceName', () => {
  const t = { name: 'N'.repeat(70), business: 'lotus-ai-works' } as DashboardTemplate;
  it('is the Template name for the Template business', () => {
    expect(instanceName(t, 'lotus-ai-works')).toBe('N'.repeat(70));
  });
  it('adds the business name for another business and never exceeds 80 characters', () => {
    const n = instanceName(t, 'harbour-kettles');
    expect(n.length).toBeLessThanOrEqual(80);
    expect(n.startsWith('N'.repeat(70))).toBe(true);
    expect(instanceName({ name: 'Short', business: 'lotus-ai-works' } as DashboardTemplate, 'harbour-kettles')).toBe('Short — Harbour Kettles');
  });
});

describe('HttpProblem', () => {
  it('has the contract shape and omits empty errors', () => {
    expect(new HttpProblem(404, 'not-found', 'No such dashboard.').body()).toEqual({ type: 'not-found', title: 'No such dashboard.', status: 404 });
    expect(new HttpProblem(400, 'invalid-request', 'Bad.', [{ path: '/a', message: 'm' }]).body().errors).toEqual([{ path: '/a', message: 'm' }]);
  });
});

describe('gatewayProblem', () => {
  it('maps an unexpected 409 or 422 to a 502 upstream-failed that names the status and echoes no body', () => {
    for (const status of [409, 422]) {
      const p = gatewayProblem(new GatewayError(status, null, 'SECRET-BODY-TEXT', [{ path: '/x', message: 'SECRET-BODY-TEXT' }]));
      expect([p.status, p.type]).toEqual([502, 'upstream-failed']);
      expect(p.title).toContain(String(status));
      expect(JSON.stringify(p.body()).includes('SECRET-BODY-TEXT')).toBe(false);
    }
    expect(gatewayProblem(new GatewayError(500, null, 'x')).title).toContain('500');
    expect(gatewayProblem(new GatewayError(404, 'not-found', 'No such template.')).status).toBe(404);
  });
});
