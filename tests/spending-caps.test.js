import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatSpendingCap, parseSpendingCap } from '../src/lib/spendingCaps.js';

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
