import assert from 'node:assert/strict';
import { test } from 'node:test';
import { billingRange, creditUnits, estimateConversations, formatCredits, formatCreditUnits, formatRupees, groupCreditUsage } from '../src/lib/creditPresentation.js';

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
