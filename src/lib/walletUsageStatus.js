import { creditUnits } from "./creditPresentation.js";

const usageThresholds = [100, 95, 90, 80, 50];
const lowBalanceSubpaise = 100_000_000n;

export function walletUsageStatus(wallet) {
  const cycle = wallet.cycle;
  const allowance = cycle?.allowanceCredits == null ? BigInt(cycle?.includedAllowance || '0') : creditUnits(cycle.allowanceCredits);
  const used = cycle?.consumedCredits == null ? BigInt(cycle?.includedUsed || '0') : creditUnits(cycle.consumedCredits);
  const includedPercent = allowance > 0n ? Number(used * 100n / allowance) : null;
  const includedThreshold = usageThresholds.find(threshold => includedPercent >= threshold) ?? null;
  const includedReserved = cycle?.reservedCredits == null ? BigInt(cycle?.includedReserved || '0') : creditUnits(cycle.reservedCredits);
  const availableCredit = BigInt(wallet.balance.availableSubpaise);
  const reservedCredit = BigInt(wallet.balance.reservedSubpaise);
  const showPrepaidStatus = wallet.mode !== 'inactive' && wallet.prepaidUsageEligible && !wallet.prepaidSpendHold;
  const dailyCapReached = showPrepaidStatus && wallet.spendingCapacity?.dailyRemainingSubpaise === '0';
  const cycleCapReached = showPrepaidStatus && wallet.spendingCapacity?.cycleRemainingSubpaise === '0';

  let prepaidStatus = null;
  if (showPrepaidStatus && !dailyCapReached && !cycleCapReached && availableCredit < lowBalanceSubpaise) {
    prepaidStatus = availableCredit > 0n ? 'low' : reservedCredit > 0n ? 'reserved' : 'empty';
  }

  return {
    includedPercent, includedThreshold, prepaidStatus, dailyCapReached, cycleCapReached,
    includedFullyReserved: allowance > 0n && used < allowance && used + includedReserved >= allowance
  };
}
