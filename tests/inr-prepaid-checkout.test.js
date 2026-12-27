import assert from 'node:assert/strict';
import test from 'node:test';
import { verifiedInrPrepaidQuote, verifiedInrPrepaidWindow } from '../src/lib/inrPrepaidCheckout.js';

test('INR prepaid checkout accepts only matched historical and current amounts', () => {
  const now = Date.parse('2026-12-27T17:00:00Z');
  const quote = {
    quoteId: '49974132-b1eb-45ee-a1e4-38633a140864',
    packageVersion: 'reviewed-package',
    currency: 'INR',
    creditTokens: 1_000_000,
    taxBasisPoints: 0,
    taxMinor: 0,
    expiresAt: '2026-12-27T17:15:00Z'
  };
  const parse = terms =>
    verifiedInrPrepaidQuote({ checkoutAvailable: false, quote: terms }, quote.quoteId, quote.packageVersion, now);
  const historical = { ...quote, priceVersion: 'credit-recharge-inr-v2', netMinor: 20_000, totalMinor: 20_000 };
  const current = { ...quote, priceVersion: 'credit-recharge-inr-v3', netMinor: 19_900, totalMinor: 19_900 };

  assert.deepEqual(parse(historical), historical);
  assert.deepEqual(parse(current), current);
  assert.equal(parse({ ...historical, netMinor: 19_900, totalMinor: 19_900 }), null);
  assert.equal(parse({ ...current, netMinor: 20_000, totalMinor: 20_000 }), null);
  assert.equal(parse({ ...current, priceVersion: 'credit-recharge-inr-unknown' }), null);

  const window = {
    checkoutAvailable: true,
    accessMode: 'paid',
    orderId: 'order_QaFixture',
    publicKeyId: 'rzp_test_QaFixture',
    currency: 'INR',
    amountMinor: 19_900,
    checkoutBefore: '2026-12-27T17:10:00Z'
  };
  assert.deepEqual(verifiedInrPrepaidWindow(window, current, now), window);
  assert.equal(verifiedInrPrepaidWindow(window, historical, now), null);
});
