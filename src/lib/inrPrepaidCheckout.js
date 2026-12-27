const packagePattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const reviewedPriceMinor = new Map([
  ['credit-recharge-inr-v2', 20_000],
  ['credit-recharge-inr-v3', 19_900]
]);

export function verifiedInrPrepaidCapability(response, balance) {
  const checkout = response?.checkout;
  return balance?.currency === 'INR' && checkout?.checkoutAvailable === true &&
    typeof checkout.packageVersion === 'string' && packagePattern.test(checkout.packageVersion)
    ? checkout : null;
}

export function verifiedInrPrepaidQuote(response, requestId, packageVersion, now = Date.now()) {
  const quote = response?.quote;
  const amountMinor = reviewedPriceMinor.get(quote?.priceVersion);
  return response?.checkoutAvailable === false && quote?.quoteId === requestId &&
    quote.packageVersion === packageVersion && amountMinor !== undefined &&
    quote.currency === 'INR' && quote.creditTokens === 1_000_000 && quote.netMinor === amountMinor &&
    quote.taxBasisPoints === 0 && quote.taxMinor === 0 && quote.totalMinor === amountMinor &&
    typeof quote.expiresAt === 'string' && Date.parse(quote.expiresAt) > now ? quote : null;
}

export function verifiedInrPrepaidWindow(result, quote, now = Date.now()) {
  return result?.checkoutAvailable === true && ['paid', 'grace'].includes(result.accessMode) &&
    /^order_[a-zA-Z0-9]+$/.test(result.orderId || '') &&
    /^rzp_test_[a-zA-Z0-9]+$/.test(result.publicKeyId || '') &&
    result.currency === quote.currency && result.amountMinor === quote.totalMinor &&
    Date.parse(result.checkoutBefore) > now && Date.parse(result.checkoutBefore) <= Date.parse(quote.expiresAt)
    ? result : null;
}
