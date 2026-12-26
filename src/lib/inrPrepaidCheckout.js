const packagePattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

export function verifiedInrPrepaidCapability(response, balance) {
  const checkout = response?.checkout;
  return balance?.currency === 'INR' && checkout?.checkoutAvailable === true &&
    typeof checkout.packageVersion === 'string' && packagePattern.test(checkout.packageVersion)
    ? checkout : null;
}

export function verifiedInrPrepaidQuote(response, requestId, packageVersion, now = Date.now()) {
  const quote = response?.quote;
  return response?.checkoutAvailable === false && quote?.quoteId === requestId &&
    quote.packageVersion === packageVersion && quote.priceVersion === 'credit-recharge-inr-v2' &&
    quote.currency === 'INR' && quote.creditTokens === 1_000_000 && quote.netMinor === 20_000 &&
    quote.taxBasisPoints === 0 && quote.taxMinor === 0 && quote.totalMinor === 20_000 &&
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
