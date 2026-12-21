import assert from 'node:assert/strict';
import { test } from 'node:test';
import { billingRange, creditBalanceWarning, creditUnits, estimateConversations, formatCredits, formatCreditUnits, formatRupees, groupCreditUsage } from '../src/lib/creditPresentation.js';

test('credit and rupee displays keep exact fractional amounts', () => {
  assert.equal(creditUnits('750.001'), 750001n);
  assert.equal(formatCredits('12345678901234567.001'), '12,34,56,78,90,12,34,567.001');
  assert.equal(formatCreditUnits(251733n), '251.733');
  assert.equal(formatCreditUnits(250000n), '250');
  assert.equal(formatRupees('9950'), '₹99.50');
  assert.equal(formatRupees(11741), '₹117.41');
});

test('credit capacity uses the estimated range and local billing date boundaries', () => {
  assert.equal(estimateConversations('750.501'), 'About 75–150 conversations');
  assert.equal(estimateConversations('0.001'), 'Fewer than 1 conversation estimated');
  assert.equal(estimateConversations('0'), null);
  assert.equal(estimateConversations('50', '2.001'), 'About 24 conversations');
  assert.equal(estimateConversations('0.5', '1.1'), 'Fewer than 1 conversation estimated');
  assert.deepEqual(billingRange(7, new Date('2026-12-21T20:00:00Z')), { from: '2026-12-16', to: '2026-12-22' });
});

test('usage groups preserve exact credits at week, month and year boundaries', () => {
  const daily = [
    { day: '2026-12-27', credits: '1.499' },
    { day: '2026-12-28', credits: '0.002' },
    { day: '2027-01-01', credits: '12345678901234567.009' }
  ];
  assert.deepEqual(groupCreditUsage(daily, 'week'), [
    { start: '2026-12-21', units: 1499n }, { start: '2026-12-28', units: 12345678901234567011n }
  ]);
  assert.deepEqual(groupCreditUsage(daily, 'month'), [
    { start: '2026-12-01', units: 1501n }, { start: '2027-01-01', units: 12345678901234567009n }
  ]);
});

test('credit warnings count reserved funds and distinguish trial, grace and payment review', () => {
  const paid = {
    mode: 'paid', totalAvailableCredits: '250', includedCredits: { allowance: '1000', reserved: '0' },
    purchasedCredits: { reserved: '0' }, paymentReview: false
  };
  assert.equal(creditBalanceWarning(paid), 'low');
  assert.equal(creditBalanceWarning({ ...paid, totalAvailableCredits: '250.001' }), null);
  assert.equal(creditBalanceWarning({ ...paid, includedCredits: { ...paid.includedCredits, reserved: '0.001' } }), null);
  assert.equal(creditBalanceWarning({ ...paid, totalAvailableCredits: '0.000' }), 'exhausted');
  const held = { ...paid, totalAvailableCredits: '0', purchasedCredits: { reserved: '0.001' } };
  assert.equal(creditBalanceWarning(held), 'reserved');
  assert.equal(creditBalanceWarning({ ...held, paymentReview: true }), 'payment-review');
  assert.equal(creditBalanceWarning({ ...held, mode: 'trial' }), 'exhausted');
  const grace = { ...paid, mode: 'grace', totalAvailableCredits: '50', includedCredits: null };
  assert.equal(creditBalanceWarning(grace), 'low');
  assert.equal(creditBalanceWarning({ ...grace, totalAvailableCredits: '50.001' }), null);
  assert.equal(creditBalanceWarning({ ...paid, totalAvailableCredits: '0.0001' }), null);
  assert.equal(creditBalanceWarning({ ...paid, mode: 'inactive' }), null);
});
