const fractionDigits = 8;
const maxSubminor = 9223372036854775807n;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const versions = new Map([['INR', 'credit-recharge-inr-v2'], ['USD', 'credit-recharge-usd-v1']]);

function exactCap(value) {
  return value === null || (typeof value === 'string' && /^(0|[1-9]\d{0,18})$/.test(value) &&
    BigInt(value) <= maxSubminor);
}

export function formatRegionalSpendingCap(value) {
  if (value === null) return '';
  if (!exactCap(value)) throw new Error('Invalid regional spending cap.');
  const digits = value.padStart(fractionDigits + 1, '0');
  const fraction = digits.slice(-fractionDigits).replace(/0+$/, '');
  return `${digits.slice(0, -fractionDigits)}${fraction ? `.${fraction}` : ''}`;
}

export function parseRegionalSpendingCap(input) {
  const value = input.trim();
  if (!value) return null;
  const match = /^(\d{1,11})(?:\.(\d{1,8}))?$/.exec(value);
  if (!match) throw new Error('Enter a non-negative amount with up to eight decimal places.');
  const amount = BigInt(match[1] + (match[2] || '').padEnd(fractionDigits, '0'));
  if (amount > maxSubminor) throw new Error('This spending cap is too large.');
  return amount.toString();
}

export function readRegionalSpendingCaps(response) {
  const policy = response?.policy;
  if (!policy || !versions.has(policy.currency) || policy.usagePriceVersion !== versions.get(policy.currency) ||
      typeof policy.contractRequestId !== 'string' || !uuid.test(policy.contractRequestId) ||
      !exactCap(policy.dailyCapSubminor) || !exactCap(policy.cycleCapSubminor)) return null;
  if (policy.policyRequestId === null) {
    if (policy.dailyCapSubminor !== null || policy.cycleCapSubminor !== null || policy.businessTimezone !== null) return null;
  } else if (typeof policy.policyRequestId !== 'string' || !uuid.test(policy.policyRequestId) ||
      typeof policy.businessTimezone !== 'string' || !policy.businessTimezone.trim() ||
      policy.businessTimezone.length > 64) return null;
  return policy;
}
