import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';

let server;
let browser;
let url;
before(async () => {
  server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  await server.listen();
  url = new URL('/tests/fixtures/paid-upgrade.html', server.resolvedUrls.local[0]).href;
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
});
after(async () => {
  try { await browser?.close(); } finally { await server?.close(); }
});

async function openQuote(t, scenario) {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.clock.install();
  await page.goto(scenario ? `${url}?scenario=${scenario}` : url);
  await page.getByRole('button', { name: 'Get exact quote for Standard' }).click();
  await page.getByRole('checkbox').waitFor();
  return page;
}

async function authorize(page) {
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Continue to AutoPay' }).click();
  await page.getByRole('heading', { name: 'AutoPay verified' }).waitFor();
}

test('an expired draft requires a fresh quote and fresh consent', async t => {
  const page = await openQuote(t);
  await page.getByText('1,080', { exact: true }).waitFor();
  await page.getByText('2,078.5', { exact: true }).waitFor();
  await page.getByText('1 used, 0.5 reserved, 998.5 available now', { exact: true }).waitFor();
  assert.doesNotMatch(await page.locator('body').innerText(), /\btokens?\b/i);
  await page.getByRole('checkbox').check();
  await page.clock.fastForward(600_001);
  await page.getByRole('button', { name: 'Get fresh quote for Standard' }).click();
  await page.getByRole('checkbox').waitFor();
  assert.equal(await page.getByRole('checkbox').isChecked(), false);
  assert.equal(await page.getByRole('button', { name: 'Continue to AutoPay' }).isDisabled(), true);
});

test('verified AutoPay alone cannot open a payment after the quote deadline', async t => {
  const page = await openQuote(t);
  await authorize(page);
  await page.getByRole('checkbox').check();
  await page.clock.fastForward(600_001);
  await page.getByRole('heading', { name: 'Checking the upgrade deadline' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Prepare Razorpay payment' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Check upgrade status' }).isEnabled(), true);
});

test('an issued link uses its own deadline and disappears at expiry', async t => {
  const page = await openQuote(t);
  await authorize(page);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Prepare Razorpay payment' }).click();
  const link = page.getByRole('link', { name: 'Open Razorpay in a new tab' });
  await link.waitFor();
  await page.clock.fastForward(600_001);
  assert.equal(await link.isVisible(), true);
  await page.clock.fastForward(360_001);
  await page.getByRole('heading', { name: 'Checking the upgrade deadline' }).waitFor();
  assert.equal(await link.count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Recover Razorpay payment link' }).count(), 0);
});

test('a slow authorization response unlocks payment only after read-back and cannot undo a verified state', async t => {
  const page = await openQuote(t, 'slow-authorization');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Continue to AutoPay' }).click();
  await page.getByText('Checking with Razorpay…').waitFor();
  await page.clock.runFor(16_000);
  assert.equal(await page.getByRole('button', { name: 'Prepare Razorpay payment' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Check upgrade status' }).isEnabled(), true);
  await page.clock.runFor(15_000);
  await page.getByRole('heading', { name: 'AutoPay verified' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Prepare Razorpay payment' }).isDisabled(), true);
  assert.equal(await page.getByRole('checkbox').isChecked(), false);
});

test('a failed initial status read exposes an in-place retry', async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.goto(`${url}?scenario=initial-status-error`);
  await page.getByRole('button', { name: 'Retry loading upgrade status' }).click();
  await page.getByRole('button', { name: 'Get exact quote for Standard' }).waitFor();
});
