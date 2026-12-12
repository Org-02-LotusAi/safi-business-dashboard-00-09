// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// A02 in the browser: sign in as the tester, attach spec/lotus-dashboard.dashboard-template.json to the setup conversation, ask the
// AI to register it and create the dashboard for Lotus AI Works; the reply gives the dashboard's address and GUID.
// Runs against the Service on BASE_URL (it serves the built web app) and the real model (one call).
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { env, repoRoot } from '../helpers/env.ts';
import { signIn } from './helpers.ts';

const templatePath = resolve(repoRoot, 'spec', 'lotus-dashboard.dashboard-template.json');
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g;

test('A02: a dashboard is created by conversation alone (attach the Template, ask, get the address and GUID)', async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Attach a .json file' }).click();
  await (await chooser).setFiles(templatePath);
  await expect(page.getByTestId('chat').getByText('lotus-dashboard.dashboard-template.json')).toBeVisible();
  await page.getByLabel('Your message').fill('Please register this Template and create the dashboard for Lotus AI Works.');
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/v1/ask', { timeout: 200_000 });
  await page.getByRole('button', { name: 'Send' }).click();
  const events = (await (await answered).text())
    .split(/\r?\n\r?\n/)
    .filter((b) => b.startsWith('data: '))
    .map((b) => JSON.parse(b.slice(6)) as { type: string; name?: string; ok?: boolean });
  const tools = events.filter((e) => e.type === 'tool-call').map((e) => e.name);
  expect(tools).toContain('register_template');
  expect(tools).toContain('create_dashboard');
  expect(events.filter((e) => e.type === 'tool-result').every((e) => e.ok === true)).toBe(true);

  const reply = page.locator('.msg-assistant').last();
  await expect(reply.locator('.answer-words')).toContainText('/d/', { timeout: 30_000 });
  const text = await reply.innerText();
  const address = /https?:\/\/[^\s)]+\/d\/([0-9a-f-]{36})/.exec(text);
  expect(address, 'the reply gives the dashboard address').not.toBeNull();
  const guids = [...text.matchAll(UUID)].map((m) => m[0]).filter((g) => g !== address![1]);
  expect(guids.length, 'the reply gives the dashboard GUID').toBeGreaterThan(0);

  // The GUID is a real dashboard of the signed-in person whose address is the one given.
  const c = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
  const { data } = await c.auth.signInWithPassword({ email: env('TESTER_EMAIL'), password: env('TESTER_PASSWORD') });
  const r = await fetch(new URL(`/v1/dashboards/${guids[0]}`, page.url()), { headers: { authorization: `Bearer ${data.session!.access_token}` } });
  expect(r.status).toBe(200);
  const dash = (await r.json()) as { location: string; business: string; figures: unknown[] };
  expect(dash.location).toBe(address![0]);
  expect(dash.business).toBe('lotus-ai-works');
  expect(dash.figures).toHaveLength(6);

  // It is in the person's list.
  await page.goto('/');
  await expect(page.getByTestId('dashboard-list').locator(`a[href="/d/${address![1]}"]`)).toBeVisible();
});
