import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { confirmedCheckoutState, watchTrialCheckout, refreshedSubscriptionMessage } from '../src/lib/trialCheckoutStatus.js';

const providerSubscriptionId = 'sub_current';
const trial = { providerSubscriptionId, status: 'created' };

test('checkout confirmation requires persisted evidence for the same mandate', () => {
  assert.equal(confirmedCheckoutState(trial, providerSubscriptionId), null);
  assert.equal(confirmedCheckoutState({ ...trial, status: 'authenticated' }, providerSubscriptionId), null);
  assert.equal(confirmedCheckoutState({ ...trial, accessStartedAt: 'now' }, 'sub_other'), null);
  assert.equal(confirmedCheckoutState({ ...trial, accessStartedAt: 'now' }, providerSubscriptionId), 'authorized');
  assert.equal(confirmedCheckoutState({ ...trial, paidUntil: 'later' }, providerSubscriptionId), 'authorized');
  assert.equal(confirmedCheckoutState({ ...trial, accessStartedAt: 'now', cancelled: true }, providerSubscriptionId), 'closed');
  assert.equal(confirmedCheckoutState({ ...trial, reviewRequired: true }, providerSubscriptionId), 'review');
});

test('recovers verified authorization without a checkout callback', { timeout: 1000 }, async () => {
  let attempts = 0;
  const verified = { ...trial, status: 'authenticated', accessStartedAt: 'now' };
  const confirmation = await new Promise(resolve => {
    watchTrialCheckout({
      providerSubscriptionId,
      intervalMs: 1,
      durationMs: 900,
      async readStatus() {
        attempts += 1;
        if (attempts === 1) throw new Error('transient failure');
        return { subscription: attempts === 2 ? trial : verified };
      },
      onConfirmed: (subscription, state) => resolve({ subscription, state })
    });
  });
  await delay(10);
  assert.equal(attempts, 3);
  assert.deepEqual(confirmation, { subscription: verified, state: 'authorized' });
});

test('the deadline aborts a stuck read and ignores a late confirmation', { timeout: 1000 }, async () => {
  let signal;
  let resolveRead;
  let confirmed = false;
  await new Promise(resolve => {
    watchTrialCheckout({
      providerSubscriptionId,
      intervalMs: 1,
      durationMs: 100,
      readStatus(receivedSignal) {
        signal = receivedSignal;
        signal.addEventListener('abort', resolve, { once: true });
        return new Promise(finish => { resolveRead = finish; });
      },
      onConfirmed() { confirmed = true; }
    });
  });
  assert.equal(signal.aborted, true);
  resolveRead({ subscription: { ...trial, accessStartedAt: 'now' } });
  await delay(0);
  assert.equal(confirmed, false);
});

test('expired trial refresh does not present a prior mandate as current paid access', () => {
  const end = '2026-12-10T12:12:00Z';
  const now = Date.parse(end);
  const authorized = { ...trial, status: 'authenticated', accessStartedAt: '2026-12-07T12:12:00Z', trialAccessEndsAt: end, trialEndsAt: '2026-12-10T18:10:04Z' };
  assert.match(refreshedSubscriptionMessage(authorized, now - 1), /Authorization recorded/);
  assert.match(refreshedSubscriptionMessage(authorized, now), /trial has ended.*not verified.*paused/);
  assert.match(refreshedSubscriptionMessage(authorized, now + 3 * 86400000), /trial has ended.*not verified/);
  assert.match(refreshedSubscriptionMessage({ ...authorized, paidUntil: new Date(now + 1).toISOString() }, now), /paid access dates/);
  assert.match(refreshedSubscriptionMessage({ ...authorized, paidUntil: end }, now), /not verified a new paid period/);
  assert.match(refreshedSubscriptionMessage({ ...authorized, reviewRequired: true }, now), /review this payment/);
  assert.match(refreshedSubscriptionMessage({ ...authorized, cancelled: true }, now), /cancellation confirmed/);
});
