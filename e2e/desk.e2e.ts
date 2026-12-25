import { expect, test as base } from '@playwright/test';
import type { Page } from '@playwright/test';

interface ScriptedWallet {
  stopped: number;
}

const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      const connectionWasCut = message.text().startsWith('Failed to load resource: net::ERR_');
      if (message.type() === 'error' && !connectionWasCut) {
        errors.push(message.text());
      }
    });
    await use(errors);
    expect(errors).toEqual([]);
  }, { auto: true }],
});

const card = (page: Page) => page.locator('.aic-approval');
const pendingCard = (page: Page) => page.locator('.aic-approval[data-state="pending"]');
const answer = (page: Page) => page.locator('.aic-answer').last();
const lastTurn = (page: Page) => page.locator('.aic-turn').last();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const dropSwitch = (page: Page) => page.getByRole('switch', { name: 'Drop the connection after the next refund' });

async function deskState(page: Page) {
  return (await page.request.get('/api/desk')).json();
}

async function openScripted(page: Page) {
  await page.goto('/?demo=scripted');
  await expect(page.locator('#orders tr')).toHaveCount(5);
}

async function ask(page: Page, question: string) {
  await page.getByRole('textbox', { name: 'Ask about an order' }).fill(question);
  await page.keyboard.press('Enter');
}

async function approveRefund(page: Page) {
  await ask(page, 'Refund A-1001, it arrived broken');
  await button(page, 'Approve').click();
}

async function expectOneRefund(page: Page) {
  expect((await deskState(page)).refunds).toHaveLength(1);
  await expect(page.locator('#refund-count')).toHaveText('1');
  await expect(page.locator('#refunds li')).toHaveCount(1);
}

test('a read tool runs with no card and the answer streams', async ({ page }) => {
  await openScripted(page);
  await ask(page, 'Which orders are there?');
  await expect(answer(page)).toHaveText(/^There are 5/);
  const partial = await answer(page).innerText();
  await expect(answer(page)).toContainText('can be refunded.');
  expect(partial.length).toBeLessThan((await answer(page).innerText()).length);
  await expect(card(page)).toHaveCount(0);
});

test('Stop ends the answer and reaches the wallet', async ({ page }) => {
  await openScripted(page);
  await ask(page, 'Which orders are there?');
  await expect(answer(page)).toContainText('5 orders');
  await button(page, 'Stop').click();
  await expect(lastTurn(page)).toContainText('Answer stopped');
  const stopped = await page.evaluate(() => (window as unknown as { aiwallet: ScriptedWallet }).aiwallet.stopped);
  expect(stopped).toBe(1);
  await page.waitForTimeout(1500);
  await expect(lastTurn(page)).not.toContainText('can be refunded.');
});

test('Approve refunds once and the page shows it', async ({ page }) => {
  await openScripted(page);
  await ask(page, 'Refund A-1001, it arrived broken');
  await expect(pendingCard(page)).toContainText('Refund an order');
  expect((await deskState(page)).received).toHaveLength(0);
  await button(page, 'Approve').click();
  await expect(answer(page)).toContainText('A-1001 is refunded: $18.00');
  await expectOneRefund(page);
  await expect(page.locator('#orders tr').first()).toContainText('refunded');
});

test('Decline sends nothing to the server', async ({ page }) => {
  await openScripted(page);
  await ask(page, 'Refund A-1001, it arrived broken');
  await button(page, 'Decline').click();
  await expect(answer(page)).toContainText('I did not refund A-1001');
  expect((await deskState(page)).received).toHaveLength(0);
});

test('Stop while the card waits sends nothing to the server', async ({ page }) => {
  await openScripted(page);
  await ask(page, 'Refund A-1001, it arrived broken');
  await expect(pendingCard(page)).toBeVisible();
  await button(page, 'Stop').click();
  await expect(card(page)).toContainText('Not answered');
  await expect(button(page, 'Approve')).toHaveCount(0);
  expect((await deskState(page)).received).toHaveLength(0);
});

test('a connection dropped before the answer leaves one refund', async ({ page }) => {
  await openScripted(page);
  await page.request.post('/api/fault?mode=drop-once');
  await approveRefund(page);
  await expect(answer(page)).toContainText('A-1001 has one refund');
  await expectOneRefund(page);
  expect((await deskState(page)).received[0].answered).toBe(false);
});

test('a connection cut inside the answer leaves one refund', async ({ page }) => {
  await openScripted(page);
  await page.request.post('/api/fault?mode=cut-body');
  await approveRefund(page);
  await expect(answer(page)).toContainText('A-1001 has one refund');
  await expectOneRefund(page);
  expect((await deskState(page)).received[0].answered).toBe(false);
});

test('a fully lost answer leaves one refund, and the assistant reads the order', async ({ page }) => {
  await openScripted(page);
  await page.request.post('/api/fault?mode=drop-always');
  await approveRefund(page);
  await expect(answer(page)).toContainText('The answer to the refund got lost, so I read the order again.');
  await expectOneRefund(page);
  const { received } = await deskState(page);
  expect(received.some((request: { answered: boolean }) => request.answered)).toBe(false);
});

test('the same approved request sent again leaves one refund', async ({ page }) => {
  await openScripted(page);
  const refundRequest = page.waitForRequest((request) => (request.postData() ?? '').includes('"refund_order"'));
  await approveRefund(page);
  const approved = await refundRequest;
  await expect(answer(page)).toContainText('A-1001 is refunded');
  const copy = await page.request.post('/api/mcp', {
    data: approved.postData()!,
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
  });
  expect(await copy.text()).toContain('already refunded, nothing changed');
  expect((await deskState(page)).received).toHaveLength(2);
  await expectOneRefund(page);
});

test('the switch drops one connection, turns itself off and leaves one refund', async ({ page }) => {
  await openScripted(page);
  await dropSwitch(page).check();
  await expect.poll(async () => (await deskState(page)).fault).toBe('drop-once');
  await approveRefund(page);
  await expect(answer(page)).toContainText('A-1001 has one refund');
  await expect(dropSwitch(page)).not.toBeChecked();
  await expect(page.locator('#received li').first()).toContainText('Connection dropped before the answer');
  await expectOneRefund(page);
});

test('the scripted label stays on screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openScripted(page);
  const label = page.getByText('Scripted demo. No AI model answers here.');
  await expect(label).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(label).toBeInViewport({ ratio: 1 });
});

test('without a wallet the page offers the connect step and calls no other site', async ({ page, baseURL }) => {
  const outside: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith(baseURL!)) {
      outside.push(request.url());
    }
  });
  await page.goto('/');
  await expect(page.locator('#mode')).toHaveText('Answers come from your own AI account.');
  await expect(page.locator('aiconnect-chat')).toContainText('OpenRouter');
  expect(outside).toEqual([]);
});
