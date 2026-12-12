// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
import { expect, test } from '@playwright/test';
import { signIn, sse } from './helpers.ts';

const ANSWER = [
  'This week there were 12 enquiries against 9 last week.',
  '',
  '```openui-lang',
  'root = Card([header, chart])',
  'header = CardHeader("Enquiries, this week and last")',
  'chart = BarChart(["2026-12-07", "2026-11-30"], [s1])',
  's1 = Series("Enquiries received", [12, 9])',
  '```',
].join('\n');

test('sign-in shows My dashboards and the chat', async ({ page }) => {
  await signIn(page);
  await expect(page.getByTestId('dashboard-list')).toBeAttached();
  await expect(page.getByTestId('chat')).toBeVisible();
  await expect(page.getByLabel('Your message')).toBeVisible();
});

test('a wrong password is refused with a readable message', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Email').fill('tester@lotus.test');
  await page.getByLabel('Password').fill('not-the-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
});

test('a streamed answer shows its words and an OpenUI chart (mocked /v1/ask)', async ({ page }) => {
  let body: { dashboard_guid: unknown; messages: { role: string; content: string }[] } | undefined;
  await page.route('**/v1/ask', async (route) => {
    body = route.request().postDataJSON();
    const events: object[] = [
      { type: 'tool-call', id: 't1', name: 'get_figures', arguments: {} },
      { type: 'tool-result', id: 't1', ok: true },
    ];
    for (let i = 0; i < ANSWER.length; i += 20) events.push({ type: 'text-delta', text: ANSWER.slice(i, i + 20) });
    events.push({ type: 'done' });
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse(events) });
  });
  await signIn(page);
  await page.getByLabel('Your message').fill('How many enquiries this week?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('This week there were 12 enquiries against 9 last week.')).toBeVisible();
  const chart = page.getByTestId('answer-chart');
  await expect(chart).toBeVisible();
  await expect(chart.getByText('Enquiries, this week and last')).toBeVisible();
  await expect(chart.locator('svg').first()).toBeVisible();
  expect(body?.dashboard_guid).toBeNull();
  expect(body?.messages.at(-1)).toEqual({ role: 'user', content: 'How many enquiries this week?' });
  await page.screenshot({ path: 'var/web-chart.png' });
  // The raw fence must not leak into the words.
  await expect(page.getByText('openui-lang')).toHaveCount(0);
});

test('an attached .json file is inlined into the message (mocked /v1/ask)', async ({ page }) => {
  let content = '';
  await page.route('**/v1/ask', async (route) => {
    content = (route.request().postDataJSON() as { messages: { content: string }[] }).messages.at(-1)!.content;
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse([{ type: 'text-delta', text: 'Got it.' }, { type: 'done' }]) });
  });
  await signIn(page);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Attach a .json file' }).click();
  await (await chooser).setFiles({ name: 'template.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":"world"}') });
  await page.getByLabel('Your message').fill('Set this up');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Got it.')).toBeVisible();
  expect(content).toContain('Set this up');
  expect(content).toContain('{"hello":"world"}');
});

test('an error from the Service is shown, not swallowed (mocked /v1/ask)', async ({ page }) => {
  await page.route('**/v1/ask', (route) =>
    route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse([{ type: 'error', message: 'The AI service failed or could not be reached.' }]) }),
  );
  await signIn(page);
  await page.getByLabel('Your message').fill('Hello');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('The AI service failed or could not be reached.')).toBeVisible();
});

// Real Service and model: set RUN_LIVE=1 with the Service running (the model is called once).
test('live: a question on a dashboard streams an answer from the Service', async ({ page }) => {
  test.skip(process.env.RUN_LIVE !== '1', 'needs the Service and the model: set RUN_LIVE=1');
  test.setTimeout(180_000);
  await signIn(page);
  await page.getByTestId('dashboard-list').locator('a', { hasText: /^Lotus AI Works dashboard\s*lotus-ai-works$/ }).first().click();
  await expect(page.getByTestId('chat')).toBeVisible();
  await page.getByLabel('Your message').fill('How many visits were there in the last two whole weeks? Show a chart.');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByTestId('answer-chart')).toBeVisible({ timeout: 150_000 });
  await expect(page.locator('.answer-words').first()).not.toBeEmpty();
});
