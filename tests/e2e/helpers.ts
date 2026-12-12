// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
import type { Page } from '@playwright/test';
import { env } from '../helpers/env.ts';

/** Sign in as the tester from .env. The password is typed into the form and never printed. */
export async function signIn(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Email').fill(env('TESTER_EMAIL'));
  await page.getByLabel('Password').fill(env('TESTER_PASSWORD'));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('heading', { name: 'My dashboards' }).waitFor();
}

export function sse(events: object[]): string {
  return events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
}
