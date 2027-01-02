const channels = ['widget', 'whatsapp', 'instagram'];
const versions = { INR: 'credit-subscription-inr-v2', USD: 'credit-subscription-usd-v1' };
const consentFields = [
  'consentVersion', 'reviewId', 'countryCode', 'countryPolicyVersion', 'priceVersion', 'currency',
  'netMinor', 'taxMinor', 'totalMinor', 'authorizationMinor', 'billingInterval', 'billingIntervalCount',
  'monthlyCredits', 'channels', 'authorizationWindowHours',
  'firstDebitHoursFromSetup', 'validUntil'
];
const versionPattern = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function reviewedTerms(response, now = Date.now()) {
  const terms = response?.terms;
  const isOffer = terms?.consentVersion === 'regional-mandate-inr-offer-v3';
  const isInrV2 = isOffer || terms?.consentVersion === 'regional-mandate-inr-72h-v2';
  const timingFields = isInrV2 ? ['minimumTrialHoursFromVerifiedAuthorization', 'maximumTrialHoursFromVerifiedAuthorization']
    : ['trialHoursFromVerifiedAuthorization'];
  const expectedFields = [...consentFields, ...timingFields, ...(isOffer
    ? ['offerAt', 'firstDebitAt', 'authorizationBefore', 'timingAnchor', 'minimumUsableTrialHours'] : [])];
  if (response?.checkoutAvailable !== false || !terms ||
      Object.keys(terms).length !== expectedFields.length || !expectedFields.every(field => Object.hasOwn(terms, field)) ||
      (!isInrV2 && terms.consentVersion !== 'regional-mandate-v1') || !uuidPattern.test(terms.reviewId) ||
      !/^[A-Z]{2}$/.test(terms.countryCode) || !versionPattern.test(terms.countryPolicyVersion) ||
      terms.currency !== (terms.countryCode === 'IN' ? 'INR' : 'USD') ||
      terms.priceVersion !== versions[terms.currency] ||
      ![terms.netMinor, terms.taxMinor, terms.totalMinor, terms.authorizationMinor].every(Number.isSafeInteger) ||
      terms.netMinor <= 0 || terms.taxMinor < 0 || terms.totalMinor !== terms.netMinor + terms.taxMinor ||
      terms.authorizationMinor <= 0 || terms.billingInterval !== 'month' || terms.billingIntervalCount !== 1 ||
      terms.monthlyCredits !== 1000 || !Array.isArray(terms.channels) || terms.channels.length !== channels.length ||
      !channels.every(channel => terms.channels.includes(channel)) || terms.authorizationWindowHours !== 6 ||
      (isInrV2 ? (terms.countryCode !== 'IN' || terms.countryPolicyVersion !== 'india-billing-country-v1' ||
        terms.totalMinor !== 99900 || terms.taxMinor !== 0 || terms.minimumTrialHoursFromVerifiedAuthorization !== 66 ||
        terms.maximumTrialHoursFromVerifiedAuthorization !== 72 || terms.firstDebitHoursFromSetup !== 72)
        : (terms.trialHoursFromVerifiedAuthorization !== 72 || terms.firstDebitHoursFromSetup !== 78)) ||
      typeof terms.validUntil !== 'string' || !(Date.parse(terms.validUntil) > now)) return null;
  if (isOffer) {
    const offer = Date.parse(terms.offerAt), debit = Date.parse(terms.firstDebitAt), deadline = Date.parse(terms.authorizationBefore);
    if (![offer, debit, deadline].every(value => Number.isSafeInteger(value / 1000)) || offer > now ||
        debit - offer !== 72 * 3600000 || deadline - offer !== 6 * 3600000 ||
        Date.parse(terms.validUntil) > deadline || terms.minimumUsableTrialHours !== 66 ||
        terms.timingAnchor !== 'teviq-offer-v3') return null;
  }
  return terms;
}

