import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { confirmedCheckoutState, watchTrialCheckout } from '../src/lib/trialCheckoutStatus.js';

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
