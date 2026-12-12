// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Unit tests for the HTTP layer pieces that need no network: log redaction, the default get_figures window, Instance names,
// and the Problem shape. The live behaviour is in tests/acceptance/a01-a06-a21-service.test.ts.
import { describe, expect, it } from 'vitest';
import { redact } from '../src/app.ts';
import { defaultWindow, instanceName } from '../src/dashboards.ts';
import { HttpProblem } from '../src/problem.ts';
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

describe('default get_figures window', () => {
  it('is the Monday eight weeks back to the Monday after the current week', () => {
    expect(defaultWindow(new Date('2026-12-12T10:00:00Z'))).toEqual({ from: '2026-10-12', to: '2026-12-14' }); // Saturday; week of 2026-12-07
    expect(defaultWindow(new Date('2026-12-07T00:00:00Z'))).toEqual({ from: '2026-10-12', to: '2026-12-14' }); // Monday
    expect(defaultWindow(new Date('2026-12-13T23:59:59Z'))).toEqual({ from: '2026-10-12', to: '2026-12-14' }); // Sunday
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
