import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifiedInrMandateSetup } from '../src/lib/inrMandateSetup.js';

test('only current Test Mode INR checkout with the approved timestamp difference can open', () => {
  const now = Date.parse('2026-12-26T10:00:00Z');
  const result = {
    status: 'ready', checkoutAvailable: true, publicKeyId: 'rzp_test_India',
    subscriptionId: 'sub_TestIndia', authorizationBefore: '2026-12-26T16:00:00Z',
    firstDebitAt: '2026-12-29T10:00:00Z'
  };
  assert.equal(verifiedInrMandateSetup(result, now), result);
  for (const overrides of [
    { checkoutAvailable: false }, { publicKeyId: 'rzp_live_India' }, { status: 'pending' },
    { firstDebitAt: '2026-12-29T16:00:00Z' }, { authorizationBefore: '2026-12-26T10:00:00Z' },
    { subscriptionId: 'order_TestIndia' }
  ]) assert.equal(verifiedInrMandateSetup({ ...result, ...overrides }, now), null);
});
