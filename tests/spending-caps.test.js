import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatSpendingCap, parseSpendingCap } from '../src/lib/spendingCaps.js';
import { formatRegionalSpendingCap, parseRegionalSpendingCap, readRegionalSpendingCaps } from '../src/lib/regionalSpendingCaps.js';

test('spending caps distinguish unlimited, blocked and fractional amounts', () => {
  for (const [input, amount] of [['', null], ['  ', null], ['0', 0], ['0.000001', 1], ['100.5', 100500000]]) {
    assert.equal(parseSpendingCap(input), amount);
    assert.equal(parseSpendingCap(formatSpendingCap(amount)), amount);
  }
});

test('spending caps reject malformed amounts and unsafe integer conversion', () => {
  assert.equal(parseSpendingCap('9007199254.740991'), Number.MAX_SAFE_INTEGER);
  assert.equal(formatSpendingCap('9223372036854775807'), '9223372036854.775807');
  for (const input of ['9007199254.740992', '-1', '1e2', '1,000', '.5', '1.0000001']) {
    assert.throws(() => parseSpendingCap(input));
  }
});


test('regional caps preserve exact eight-decimal and signed bigint limits separately from legacy caps', () => {
  for (const [input, amount] of [
    ['', null], ['  ', null], ['0', '0'], ['0.00000001', '1'], ['0.1', '10000000'],
    ['90071992.54740993', '9007199254740993'], ['92233720368.54775807', '9223372036854775807']
  ]) {
    assert.equal(parseRegionalSpendingCap(input), amount);
    assert.equal(parseRegionalSpendingCap(formatRegionalSpendingCap(amount)), amount);
  }
  for (const bad of ['92233720368.54775808', '-0.1', '1e-8', '1,000', '0.000000001', 'NaN']) {
    assert.throws(() => parseRegionalSpendingCap(bad));
  }
  assert.throws(() => formatRegionalSpendingCap(9007199254740992));
  assert.throws(() => formatRegionalSpendingCap('9223372036854775808'));
});

test('regional cap response fixes the reviewed currency, tariff and policy revision', () => {
  const initial = {
    currency: 'USD', usagePriceVersion: 'credit-recharge-usd-v1', policyRequestId: null,
    contractRequestId: '12425c05-6d6b-443a-ba44-4482b4c55e32', dailyCapSubminor: null,
    cycleCapSubminor: null, businessTimezone: null
  };
  assert.deepEqual(readRegionalSpendingCaps({ policy: initial }), initial);
  const stored = {
    ...initial, dailyCapSubminor: '9007199254740993', cycleCapSubminor: '0',
    policyRequestId: '22425c05-6d6b-443a-ba44-4482b4c55e32', businessTimezone: 'America/Sao_Paulo'
  };
  assert.deepEqual(readRegionalSpendingCaps({ policy: stored }), stored);
  for (const invalid of [
    { ...initial, cycleCapSubminor: '0' }, { ...stored, businessTimezone: null },
    { ...stored, currency: 'INR' }, { ...stored, policyRequestId: 'stale' }, { ...stored, dailyCapSubminor: 0 }
  ]) {
    assert.equal(readRegionalSpendingCaps({ policy: invalid }), null);
  }
});
