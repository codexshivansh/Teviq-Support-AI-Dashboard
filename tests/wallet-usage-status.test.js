import assert from 'node:assert/strict';
import { test } from 'node:test';
import { walletUsageStatus } from '../src/lib/walletUsageStatus.js';

const wallet = {
  mode: 'active', prepaidUsageEligible: true, prepaidSpendHold: false,
  cycle: { includedAllowance: '1000', includedUsed: '0', includedReserved: '0' },
  balance: { availableSubpaise: '100000000', reservedSubpaise: '0' }
};

test('included warnings are keyed to settled usage at approved thresholds', () => {
  for (const [used, threshold] of [[499, null], [500, 50], [799, 50], [800, 80], [900, 90], [950, 95], [1000, 100]]) {
    const status = walletUsageStatus({ ...wallet, cycle: { ...wallet.cycle, includedUsed: String(used) } });
    assert.equal(status.includedThreshold, threshold);
  }
  const reserved = walletUsageStatus({ ...wallet, cycle: { ...wallet.cycle, includedUsed: '499', includedReserved: '501' } });
  assert.equal(reserved.includedFullyReserved, true);
  assert.equal(reserved.includedThreshold, null);
});

test('prepaid balance status distinguishes temporary reservations from empty credit', () => {
  assert.equal(walletUsageStatus(wallet).prepaidStatus, null);
  for (const [available, reserved, status] of [['99999999', '0', 'low'], ['0', '1', 'reserved'], ['0', '0', 'empty']]) {
    const sample = { ...wallet, balance: { availableSubpaise: available, reservedSubpaise: reserved } };
    assert.equal(walletUsageStatus(sample).prepaidStatus, status);
    assert.equal(walletUsageStatus({ ...sample, prepaidSpendHold: true }).prepaidStatus, null);
    assert.equal(walletUsageStatus({ ...sample, prepaidUsageEligible: false }).prepaidStatus, null);
    assert.equal(walletUsageStatus({ ...sample, mode: 'inactive' }).prepaidStatus, null);
    assert.equal(walletUsageStatus({ ...sample, mode: 'grace', cycle: null }).prepaidStatus, status);
  }
});

test('a reached cap takes precedence over a prepaid balance warning', () => {
  const sample = { ...wallet, balance: { availableSubpaise: '1', reservedSubpaise: '0' },
    spendingCapacity: { dailyRemainingSubpaise: '0', cycleRemainingSubpaise: '1' } };
  const status = walletUsageStatus(sample);
  assert.equal(status.dailyCapReached, true);
  assert.equal(status.cycleCapReached, false);
  assert.equal(status.prepaidStatus, null);
});
