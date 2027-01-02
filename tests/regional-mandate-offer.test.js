import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewedTerms } from '../src/lib/regionalMandateTerms.js';
import { verifiedInrMandateSetup } from '../src/lib/inrMandateSetup.js';
const T = Date.parse('2027-01-02T12:00:00Z');
const iso = offset => new Date(T + offset * 3600000).toISOString();
const terms = { consentVersion: 'regional-mandate-inr-offer-v3', reviewId: '150fd2e5-b275-469b-9d86-5e52db149b05',
  countryCode: 'IN', countryPolicyVersion: 'india-billing-country-v1', priceVersion: 'credit-subscription-inr-v2', currency: 'INR',
  netMinor: 99900, taxMinor: 0, totalMinor: 99900, authorizationMinor: 50, billingInterval: 'month', billingIntervalCount: 1,
  monthlyCredits: 1000, channels: ['widget', 'whatsapp', 'instagram'], authorizationWindowHours: 6,
  firstDebitHoursFromSetup: 72, validUntil: iso(6), minimumTrialHoursFromVerifiedAuthorization: 66,
  maximumTrialHoursFromVerifiedAuthorization: 72, offerAt: iso(0), firstDebitAt: iso(72), authorizationBefore: iso(6),
  timingAnchor: 'teviq-offer-v3', minimumUsableTrialHours: 66 };
test('exact dated offer is accepted and stale, altered or shortened terms fail closed', () => {
  const response = { terms, checkoutAvailable: false };
  assert.equal(reviewedTerms(response, T + 1000), terms);
  for (const patch of [{ firstDebitAt: iso(73) }, { authorizationBefore: iso(7) }, { offerAt: iso(1) },
    { minimumUsableTrialHours: 65 }, { timingAnchor: 'provider' }, { totalMinor: 100000 }, { validUntil: iso(7) }]) {
    assert.equal(reviewedTerms({ ...response, terms: { ...terms, ...patch } }, T + 1000), null);
  }
  assert.equal(reviewedTerms(response, T + 6 * 3600000), null);
});
test('checkout must match accepted absolute dates, even if a shifted schedule still has a 66h gap', () => {
  const result = { status: 'ready', checkoutAvailable: true, publicKeyId: 'rzp_test_India', subscriptionId: 'sub_Offer',
    authorizationBefore: iso(6), firstDebitAt: iso(72) };
  assert.equal(verifiedInrMandateSetup(result, T + 1000, terms), result);
  assert.equal(verifiedInrMandateSetup({ ...result, authorizationBefore: iso(7), firstDebitAt: iso(73) }, T + 1000, terms), null);
});
test('historical 72h consent remains accepted with no new offer fields', () => {
  const legacy = { ...terms, consentVersion: 'regional-mandate-inr-72h-v2' };
  for (const field of ['offerAt','firstDebitAt','authorizationBefore','timingAnchor','minimumUsableTrialHours']) delete legacy[field];
  assert.equal(reviewedTerms({ terms: legacy, checkoutAvailable: false }, T + 1000), legacy);
});
