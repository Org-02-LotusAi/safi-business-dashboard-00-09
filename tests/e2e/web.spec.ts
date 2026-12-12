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

test('CRLF framing and a last frame without a blank line are read (mocked /v1/ask)', async ({ page }) => {
  const frames = [{ type: 'text-delta', text: 'Windows framing ok.' }, { type: 'done' }].map((e) => `data: ${JSON.stringify(e)}`);
  await page.route('**/v1/ask', (route) =>
    route.fulfill({ status: 200, contentType: 'text/event-stream', body: `${frames[0]}\r\n\r\n${frames[1]}` }),
  );
  await signIn(page);
  await page.getByLabel('Your message').fill('Hello');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Windows framing ok.')).toBeVisible();
});

test('a malformed stream frame shows a readable error (mocked /v1/ask)', async ({ page }) => {
  await page.route('**/v1/ask', (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'data: {not json\n\n' }));
  await signIn(page);
  await page.getByLabel('Your message').fill('Hello');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('The answer could not be read')).toBeVisible();
});

test('each page reload uses a fresh page ticket (mocked Service)', async ({ page }) => {
  const guid = '11111111-1111-4111-8111-111111111111';
  const slug = '22222222-2222-4222-8222-222222222222';
  let polls = 0;
  let tickets = 0;
  const pageTickets: (string | null)[] = [];
  await signIn(page);
  await page.route('**/rest/v1/dashboards*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ instance_guid: guid, name: 'Ticket test' }) }),
  );
  await page.route(`**/v1/dashboards/${guid}`, (route) => {
    polls += 1;
    // The first polls see one refresh time; later polls see a newer one, which makes the page reload.
    const last = polls <= 2 ? '2026-12-12T10:00:00Z' : '2026-12-12T10:01:00Z';
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ guid, name: 'Ticket test', last_refreshed_at: last, refresh_seconds: 60 }) });
  });
  await page.route(`**/v1/dashboards/${guid}/page-ticket`, (route) => {
    tickets += 1;
    const ticket = `ticket-${tickets}`;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ticket, page_url: `/pages/${slug}/?ticket=${ticket}`, expires_at: '2099-01-01T00:00:00Z' }) });
  });
  await page.route(`**/pages/${slug}/**`, (route) => {
    pageTickets.push(new URL(route.request().url()).searchParams.get('ticket'));
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>page</body></html>' });
  });
  // Navigate inside the app (as a click on a dashboard does) so the signed-in session is kept.
  await page.evaluate((path) => {
    history.pushState(null, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, `/d/${slug}`);
  await expect(page.getByTestId('page-frame')).toHaveAttribute('src', /ticket=ticket-1/);
  await expect(page.getByTestId('page-frame')).toHaveAttribute('src', /ticket=ticket-2/, { timeout: 30_000 });
  await expect.poll(() => pageTickets).toEqual(['ticket-1', 'ticket-2']);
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
