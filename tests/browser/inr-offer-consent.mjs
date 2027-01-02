import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
test('dated INR offer is visible before consent and disabled execution cannot open checkout', async t => {
  const server = await createServer({ configFile: false, plugins: [react()], logLevel: 'error',
    define: { 'import.meta.env.VITE_API_BASE_URL': 'window.location.origin' }, server: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.close()); await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close()); const page = await browser.newPage();
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  const T = Math.floor(Date.now()/1000)*1000 - 1000;
  const iso = n => new Date(T+n*3600000).toISOString();
  const terms = { consentVersion: 'regional-mandate-inr-offer-v3', reviewId: '150fd2e5-b275-469b-9d86-5e52db149b05',
    countryCode: 'IN', countryPolicyVersion: 'india-billing-country-v1', priceVersion: 'credit-subscription-inr-v2', currency: 'INR',
    netMinor: 99900, taxMinor: 0, totalMinor: 99900, authorizationMinor: 50, billingInterval: 'month', billingIntervalCount: 1,
    monthlyCredits: 1000, channels: ['widget','whatsapp','instagram'], authorizationWindowHours: 6, firstDebitHoursFromSetup: 72,
    validUntil: iso(6), minimumTrialHoursFromVerifiedAuthorization: 66, maximumTrialHoursFromVerifiedAuthorization: 72,
    offerAt: iso(0), firstDebitAt: iso(72), authorizationBefore: iso(6), timingAnchor: 'teviq-offer-v3', minimumUsableTrialHours: 66 };
  await page.addInitScript(data => { window.offerTerms = data; }, terms);
  await page.goto(new URL('/tests/fixtures/inr-offer-consent.html', server.resolvedUrls.local[0]).href);
  await page.getByText('Authorize before (IST)', { exact: true }).waitFor();
  assert.equal(await page.locator(`time[datetime="${terms.firstDebitAt}"]`).count(), 1);
  assert.match(await page.locator('body').innerText(), /500 trial credits/);
  assert.match(await page.locator('body').innerText(), /at least 66 usable hours/);
  const accept = page.getByRole('button', { name: 'Accept reviewed terms' });
  assert.equal(await accept.isDisabled(), true);
  await page.getByRole('checkbox').check(); await accept.click();
  await page.getByText('Reviewed terms accepted.', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.acceptedOffer), terms);
  assert.equal(await page.getByRole('button', { name: /Prepare Test Mode|Open Razorpay/ }).count(), 0);
});
