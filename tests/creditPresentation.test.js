import { readRegionalPrepaidBalance } from '../src/lib/regionalPrepaidBalance.js';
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


test('regional prepaid balance validates exact original contract terms and partitions BigInt tokens', () => {
  const balance = {
    contractRequestId: '12425c05-6d6b-443a-ba44-4482b4c55e32',
    commercialVersion: 'credit-subscription-usd-v1', usagePriceVersion: 'credit-recharge-usd-v1', currency: 'USD',
    postedTokens: '9007199254741999', availableTokens: '9007199254740993',
    heldTokens: '1', consumedTokens: '2', adjustmentBlockedTokens: '1000', reviewBlockedTokens: '3'
  };
  const expected = {
    currency: 'USD', postedTokens: 9007199254741999n, availableTokens: 9007199254740993n,
    heldTokens: 1n, consumedTokens: 2n, adjustmentBlockedTokens: 1000n, reviewBlockedTokens: 3n
  };
  assert.deepEqual(readRegionalPrepaidBalance({ balance }), expected);
  assert.deepEqual(readRegionalPrepaidBalance({ balance: {
    ...balance, commercialVersion: 'credit-subscription-inr-v2', usagePriceVersion: 'credit-recharge-inr-v2', currency: 'INR'
  } }), { ...expected, currency: 'INR' });
  const projected = { ...balance };
  for (const field of Object.keys(expected).filter(field => field.endsWith('Tokens'))) {
    delete projected[field];
  }
  Object.assign(projected, {
    postedCredits: '9007199254741.999', availableCredits: '9007199254740.993', heldCredits: '0.001',
    consumedCredits: '0.002', adjustmentBlockedCredits: '1', reviewBlockedCredits: '0.003'
  });
  assert.deepEqual(readRegionalPrepaidBalance({ balance: projected }), expected);
  assert.equal(readRegionalPrepaidBalance({ balance: { ...projected, heldCredits: '0.0001' } }), null);
  assert.equal(readRegionalPrepaidBalance({ balance: { ...projected, postedCredits: '9007199254741.998' } }), null);
  for (const patch of [
    { availableTokens: '9007199254741999' }, { postedTokens: '9007199254741998' },
    { heldTokens: 1 }, { heldTokens: '01' }, { heldTokens: '1\n' }, { heldTokens: '1.0' },
    { heldTokens: '-1' }, { heldTokens: null }, { reviewBlockedTokens: undefined },
    { contractRequestId: 'foreign' }, { currency: 'INR' }, { commercialVersion: 'credit-subscription-inr-v2' },
    { usagePriceVersion: 'credit-recharge-inr-v2' }
  ]) assert.equal(readRegionalPrepaidBalance({ balance: { ...balance, ...patch } }), null);
});
