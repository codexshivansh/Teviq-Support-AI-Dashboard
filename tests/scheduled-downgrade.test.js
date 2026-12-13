import assert from 'node:assert/strict';
import test from 'node:test';
import { awaitingDowngradePayment, scheduledDowngradeOptions, downgradeRenewalFailed } from '../src/lib/scheduledDowngrade.js';

const now = Date.parse('2026-12-08T06:00:00Z');
const subscription = {
  status: 'completed',
  amount: 249900,
  currency: 'INR',
  planId: 'standard-test-v1',
  accessStartedAt: '2026-11-08T06:00:00Z',
  paidUntil: '2026-12-12T06:00:00Z'
};
const starter = { id: 'starter-test-v1', amount_paise: 99900, currency: 'INR' };
const plans = [
  starter,
  { id: 'currency-mismatch', amount_paise: 3000, currency: 'USD' },
  { id: 'standard-test-v1', amount_paise: 249900, currency: 'INR' },
  { id: 'growth-test-v1', amount_paise: 319900, currency: 'INR' }
];

test('offers only a lower INR plan before the cutoff on a verified closed paid mandate', () => {
  const options = (patch = {}, renewal = null, consent = 'staged-consent') =>
    scheduledDowngradeOptions({ ...subscription, ...patch }, renewal, plans, consent, now);
  assert.deepEqual(options(), [starter]);
  assert.deepEqual(options({ status: 'cancelled', cancelled: true, cancelRequested: true }), [starter]);
  assert.deepEqual(options({ status: 'active' }), []);
  const active = { ...subscription, status: 'active' };
  assert.deepEqual(scheduledDowngradeOptions(active, null, plans, 'closed', now, 'active-consent'), [starter]);
  assert.deepEqual(scheduledDowngradeOptions({ ...active, cancelRequested: true }, null, plans, 'closed', now, 'active-consent'), []);
  assert.deepEqual(options({ paidUntil: '2026-12-11T06:00:00Z' }), []);
  assert.deepEqual(options({ subscriptionRefundReviewRequired: true }), []);
  assert.deepEqual(options({ renewalChargeReviewRequired: true }), []);
  assert.deepEqual(options({}, { providerSubscriptionId: 'sub_pending' }), []);
  assert.deepEqual(options({}, null, ''), []);
});

test('distinguishes a scheduled authorization from the next verified payment', () => {
  const scheduled = { scheduledDowngrade: true };
  assert.equal(awaitingDowngradePayment({ ...scheduled, status: 'created' }), false);
  assert.equal(awaitingDowngradePayment({ ...scheduled, mandateAuthorized: true }), true);
  assert.equal(awaitingDowngradePayment({ ...scheduled, status: 'halted' }), true);
  assert.equal(awaitingDowngradePayment({ ...scheduled, mandateAuthorized: true, authorized: true }), false);
  assert.equal(awaitingDowngradePayment({ ...scheduled, mandateAuthorized: true, cancelRequested: true }), false);
  assert.equal(awaitingDowngradePayment({ mandateAuthorized: true }), false);
});

test('a failed successor is recoverable only while it is the outstanding mandate', () => {
  const failure = { scheduledDowngrade: true, paymentFailed: true, status: 'pending' };
  assert.equal(downgradeRenewalFailed(failure), true);
  assert.equal(downgradeRenewalFailed({ ...failure, status: 'halted' }), true);
  assert.equal(downgradeRenewalFailed({ ...failure, status: 'active' }), false);
  assert.equal(downgradeRenewalFailed({ ...failure, cancelRequested: true }), false);
  assert.equal(downgradeRenewalFailed({ ...failure, authorized: true }), false);
  assert.equal(downgradeRenewalFailed({ ...failure, closed: true }), false);
  assert.equal(downgradeRenewalFailed({ ...failure, paymentFailed: false }), false);
});
