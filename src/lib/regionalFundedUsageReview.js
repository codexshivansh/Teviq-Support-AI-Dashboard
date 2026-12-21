const currencies = new Map([
  ["INR", { priceVersion: "credit-recharge-inr-v2", subminorPerToken: 20000n }],
  ["USD", { priceVersion: "credit-recharge-usd-v1", subminorPerToken: 399n }]
]);
const fundingModes = new Set(["prepaid_grace", "paid_included", "paid_included_prepaid"]);
const channelNames = new Map([["whatsapp", "WhatsApp"], ["instagram", "Instagram"]]);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function exactInteger(value) {
  return typeof value === "string" && /^(?:0|[1-9]\d{0,37})$/.test(value) ? BigInt(value) : null;
}

function readHeldAmounts(entry) {
  const terms = currencies.get(entry?.currency);
  if (!terms) return null;
  const includedTokensHeld = exactInteger(entry.includedTokensHeld);
  const prepaidTokensHeld = exactInteger(entry.prepaidTokensHeld);
  const prepaidSubminorHeld = exactInteger(entry.prepaidSubminorHeld);
  const adjustedPrepaidTokensHeld = exactInteger(entry.adjustedPrepaidTokensHeld);
  if ([includedTokensHeld, prepaidTokensHeld, prepaidSubminorHeld, adjustedPrepaidTokensHeld].includes(null) ||
      adjustedPrepaidTokensHeld > prepaidTokensHeld || prepaidSubminorHeld !== prepaidTokensHeld * terms.subminorPerToken) return null;
  return { currency: entry.currency, includedTokensHeld, prepaidTokensHeld, prepaidSubminorHeld, adjustedPrepaidTokensHeld };
}

function readReviewItem(item) {
  const amounts = readHeldAmounts(item);
  const channel = channelNames.get(item?.channel);
  if (!amounts || !channel || !fundingModes.has(item.fundingMode) ||
      currencies.get(item.currency).priceVersion !== item.usagePriceVersion ||
      typeof item.id !== "string" || !uuid.test(item.id) ||
      typeof item.createdAt !== "string" || !Number.isFinite(Date.parse(item.createdAt)) ||
      !Number.isSafeInteger(item.maximumTokens) || item.maximumTokens <= 0 ||
      (item.recordedTokens !== null && (!Number.isSafeInteger(item.recordedTokens) || item.recordedTokens < 0)) ||
      ![item.outcomeUnknown, item.overCeiling, item.adjustmentBlocksReturn].every(value => typeof value === "boolean") ||
      item.overCeiling !== (item.recordedTokens !== null && item.recordedTokens > item.maximumTokens) ||
      (item.outcomeUnknown && item.recordedTokens !== null) ||
      !(item.outcomeUnknown || item.overCeiling || item.adjustmentBlocksReturn || amounts.adjustedPrepaidTokensHeld > 0n)) return null;
  return {
    ...amounts, id: item.id, createdAt: item.createdAt, channel, maximumTokens: item.maximumTokens,
    recordedTokens: item.recordedTokens, outcomeUnknown: item.outcomeUnknown, overCeiling: item.overCeiling,
    adjustmentBlocksReturn: item.adjustmentBlocksReturn
  };
}

function readReviewTotal(total) {
  const amounts = readHeldAmounts(total);
  const holdCount = exactInteger(total?.holdCount);
  return amounts && holdCount > 0n ? { ...amounts, holdCount } : null;
}

export function readRegionalFundedUsageReview(response) {
  if (!Array.isArray(response?.items) || response.items.length > 20 ||
      !Array.isArray(response?.totalsByCurrency) || response.totalsByCurrency.length > currencies.size ||
      (response.next !== null && (typeof response.next !== "string" || !response.next))) return null;
  const items = response.items.map(readReviewItem);
  const totals = response.totalsByCurrency.map(readReviewTotal);
  if (items.includes(null) || totals.includes(null) ||
      new Set(totals.map(total => total.currency)).size !== totals.length ||
      items.some(item => !totals.some(total => total.currency === item.currency))) return null;
  return { items, totals, next: response.next };
}
