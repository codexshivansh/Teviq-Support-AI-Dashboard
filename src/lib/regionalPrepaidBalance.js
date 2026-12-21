const contracts = new Map([
  ['INR', { commercialVersion: 'credit-subscription-inr-v2', usagePriceVersion: 'credit-recharge-inr-v2' }],
  ['USD', { commercialVersion: 'credit-subscription-usd-v1', usagePriceVersion: 'credit-recharge-usd-v1' }]
]);
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const tokenFields = [
  'availableTokens', 'heldTokens', 'consumedTokens', 'adjustmentBlockedTokens', 'reviewBlockedTokens'
];

export function readRegionalPrepaidBalance(response) {
  const balance = response?.balance;
  const contract = contracts.get(balance?.currency);
  if (!contract || typeof balance.contractRequestId !== 'string' || !uuidPattern.test(balance.contractRequestId) ||
      balance.commercialVersion !== contract.commercialVersion || balance.usagePriceVersion !== contract.usagePriceVersion) return null;

  const fields = ['postedTokens', ...tokenFields];
  if (!fields.every(field => typeof balance[field] === 'string' &&
      balance[field] === balance[field].trim() && /^(?:0|[1-9][0-9]*)$/.test(balance[field]))) return null;
  const tokens = Object.fromEntries(fields.map(field => [field, BigInt(balance[field])]));
  if (tokens.postedTokens !== tokenFields.reduce((sum, field) => sum + tokens[field], 0n)) return null;
  return { currency: balance.currency, ...tokens };
}
