const numbers = new Intl.NumberFormat('en-IN');
const indiaDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
const dateTime = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

export function creditUnits(credits) {
  const [whole, fraction = ''] = credits.split('.');
  return BigInt(whole) * 1_000n + BigInt(fraction.padEnd(3, '0'));
}

export function formatCredits(credits) {
  const [whole, fraction] = credits.split('.');
  return numbers.format(BigInt(whole)) + (fraction ? `.${fraction}` : '');
}

export function formatCreditUnits(units) {
  const whole = numbers.format(units / 1_000n);
  const fraction = (units % 1_000n).toString().padStart(3, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

export function includedUsagePercentage({ used, allowance }) {
  const total = creditUnits(allowance);
  return total > 0n ? Number(creditUnits(used) * 10_000n / total) / 100 : 0;
}

const exactCreditAmount = /^(?:0|[1-9]\d{0,37})(?:\.\d{1,3})?$/;
const graceLowCreditUnits = 50_000n;

export function creditBalanceWarning(balance) {
  if (!["trial", "paid", "grace"].includes(balance?.mode)) return null;
  const available = balance.totalAvailableCredits;
  const includedHeld = balance.includedCredits?.reserved ?? "0";
  const purchasedHeld = balance.mode === "trial" ? "0" : balance.purchasedCredits?.reserved;
  if (![available, includedHeld, purchasedHeld].every(value => typeof value === "string" && exactCreditAmount.test(value))) {
    return null;
  }
  if (balance.paymentReview && balance.mode !== "trial") return "payment-review";
  const spendable = creditUnits(available);
  const held = creditUnits(includedHeld) + creditUnits(purchasedHeld);
  if (spendable === 0n) return held > 0n ? "reserved" : "exhausted";

  const settledRemaining = spendable + held;
  if (balance.mode === "grace") return settledRemaining <= graceLowCreditUnits ? "low" : null;
  const allowance = balance.includedCredits?.allowance;
  if (typeof allowance !== "string" || !exactCreditAmount.test(allowance)) return null;
  return settledRemaining * 4n <= creditUnits(allowance) ? "low" : null;
}

export function formatRupees(paise) {
  const units = BigInt(paise);
  const fraction = units % 100n;
  return `₹${numbers.format(units / 100n)}${fraction ? `.${fraction.toString().padStart(2, '0')}` : ''}`;
}

export function estimateConversations(credits, averageCredits) {
  const units = creditUnits(credits);
  if (units === 0n) return null;
  const average = averageCredits ? creditUnits(averageCredits) : 0n;
  if (average > 0n) {
    const estimate = units / average;
    if (estimate === 0n) return 'Fewer than 1 conversation estimated';
    return `About ${numbers.format(estimate)} conversation${estimate === 1n ? '' : 's'}`;
  }
  const low = units / 10_000n;
  const high = units / 5_000n;
  if (high === 0n) return 'Fewer than 1 conversation estimated';
  if (low === high) return `About ${numbers.format(high)} conversation${high === 1n ? '' : 's'}`;
  return `About ${numbers.format(low)}–${numbers.format(high)} conversations`;
}

export function billingRange(days, now = new Date()) {
  const day = value => {
    const parts = Object.fromEntries(indiaDay.formatToParts(value).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  return { from: day(new Date(now.getTime() - (days - 1) * 86400000)), to: day(now) };
}

export function formatBillingDate(value) {
  return `${dateTime.format(new Date(value))} IST`;
}

export function upcomingDebitLabel(debit, now = Date.now()) {
  if (!debit || !(Date.parse(debit.at) > now)) return null;
  if (debit.kind === 'first_charge') return 'First scheduled charge';
  if (debit.kind === 'renewal') return 'Next scheduled renewal';
  return null;
}

export function groupCreditUsage(daily, interval) {
  const groups = new Map();
  for (const { day, credits } of daily) {
    let start = day;
    if (interval === 'week') {
      const monday = new Date(`${day}T00:00:00Z`);
      monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
      start = monday.toISOString().slice(0, 10);
    } else if (interval === 'month') {
      start = `${day.slice(0, 7)}-01`;
    }
    groups.set(start, (groups.get(start) ?? 0n) + creditUnits(credits));
  }
  return Array.from(groups, ([start, units]) => ({ start, units }));
}
