export function verifiedInrMandateSetup(result, now = Date.now(), offerTerms) {
  const deadline = Date.parse(result?.authorizationBefore);
  const firstDebit = Date.parse(result?.firstDebitAt);
  if (result?.status !== 'ready' || result.checkoutAvailable !== true ||
      !/^rzp_test_[a-zA-Z0-9]+$/.test(result.publicKeyId || '') ||
      !/^sub_[a-zA-Z0-9]+$/.test(result.subscriptionId || '') ||
      !(deadline > now) || firstDebit - deadline !== 66 * 3600_000) return null;
  if (offerTerms && (offerTerms.consentVersion !== 'regional-mandate-inr-offer-v3' ||
      deadline !== Date.parse(offerTerms.authorizationBefore) || firstDebit !== Date.parse(offerTerms.firstDebitAt))) return null;
  return result;
}
