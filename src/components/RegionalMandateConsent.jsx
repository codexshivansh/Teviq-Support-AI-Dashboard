import { useEffect, useRef, useState } from 'react';
import { startWorkspaceAccessCheck } from '../lib/workspaceAccessCheck';
import { api } from '../services/api';
import { InrMandateCheckout } from './InrMandateCheckout';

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

function reviewedTerms(response) {
  const terms = response?.terms;
  const isInrV2 = terms?.consentVersion === 'regional-mandate-inr-72h-v2';
  const timingFields = isInrV2 ? ['minimumTrialHoursFromVerifiedAuthorization', 'maximumTrialHoursFromVerifiedAuthorization']
    : ['trialHoursFromVerifiedAuthorization'];
  const expectedFields = [...consentFields, ...timingFields];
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
      typeof terms.validUntil !== 'string' || !(Date.parse(terms.validUntil) > Date.now())) return null;
  return terms;
}

export function RegionalMandateConsent({ brandId, onOwnerAccessDenied }) {
  const [terms, setTerms] = useState(null);
  const [accepted, setAccepted] = useState(false);
  const [setupAvailable, setSetupAvailable] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const pendingSave = useRef(null);

  useEffect(() => {
    const request = startWorkspaceAccessCheck(() => setNotice('Could not load the reviewed terms.'), 10000);
    api.regionalMandateConsent(brandId, request.signal).then(response => {
      if (request.signal.aborted) return;
      const verified = reviewedTerms(response);
      if (verified && (response.accepted === undefined || typeof response.accepted === 'boolean')) {
        setAccepted(response.accepted === true);
        setSetupAvailable(response.setupAvailable === true);
        setTerms(verified);
      } else {
        setNotice('The reviewed terms are unavailable.');
      }
    }).catch(error => {
      if (request.signal.aborted) return;
      if ([401, 403].includes(error.status)) onOwnerAccessDenied();
      else if (error.status !== 404) setNotice('Could not load the reviewed terms.');
    }).finally(request.finish);
    return () => {
      request.abort();
      pendingSave.current?.abort();
    };
  }, [brandId, onOwnerAccessDenied, revision]);

  useEffect(() => {
    if (!terms || accepted) return;
    const expiresAt = Date.parse(terms.validUntil);
    let timer;
    function checkExpiry() {
      const remaining = expiresAt - Date.now();
      if (remaining > 0) {
        timer = window.setTimeout(checkExpiry, Math.min(remaining, 2147483647));
      } else if (!pendingSave.current) {
        setTerms(null);
        setConfirmed(false);
        setNotice('The reviewed terms expired. Load the latest terms to continue.');
      }
    }
    checkExpiry();
    return () => window.clearTimeout(timer);
  }, [terms, accepted]);

  function reload() {
    setAccepted(false);
    setSetupAvailable(false);
    setTerms(null);
    setConfirmed(false);
    setNotice('');
    setRevision(value => value + 1);
  }

  async function accept(event) {
    event.preventDefault();
    if (!terms || !confirmed || accepted || pendingSave.current) return;
    if (Date.parse(terms.validUntil) <= Date.now()) {
      reload();
      return;
    }
    const request = startWorkspaceAccessCheck(() => {
      if (Date.parse(terms.validUntil) <= Date.now()) {
        setTerms(null);
        setConfirmed(false);
        setNotice('The reviewed terms expired. Load the latest terms to continue.');
      } else {
        setNotice('Consent could not be confirmed. Retry with the same reviewed terms.');
      }
      setSaving(false);
      pendingSave.current = null;
    }, 10000);
    pendingSave.current = request;
    setSaving(true);
    setNotice('');
    try {
      const result = await api.acceptRegionalMandateConsent(brandId, terms, request.signal);
      if (request.signal.aborted) return;
      if (result?.checkoutAvailable !== false || !['accepted', 'already_accepted'].includes(result.status)) {
        throw new Error('Invalid consent response');
      }
      setAccepted(true);
      setSetupAvailable(result.setupAvailable === true);
    } catch (error) {
      if (request.signal.aborted) return;
      if ([401, 403].includes(error.status)) onOwnerAccessDenied();
      else if ([404, 409].includes(error.status) || Date.parse(terms.validUntil) <= Date.now()) {
        setTerms(null);
        setConfirmed(false);
        setNotice('The reviewed terms changed or are unavailable. Load the latest terms to continue.');
      } else {
        setNotice('Consent could not be confirmed. Retry with the same reviewed terms.');
      }
    } finally {
      request.finish();
      if (pendingSave.current === request) {
        pendingSave.current = null;
        setSaving(false);
      }
    }
  }

  if (!terms && !notice) return null;

  const isInrV2 = terms?.consentVersion === 'regional-mandate-inr-72h-v2';
  const expires = terms && new Intl.DateTimeFormat(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short'
  }).format(Date.parse(terms.validUntil));
  const money = terms && new Intl.NumberFormat(terms.currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency', currency: terms.currency, currencyDisplay: 'code'
  });
  return <section aria-labelledby="regional-mandate-consent-title" className="space-y-4 rounded-2xl border border-line bg-panel p-5">
    <h2 id="regional-mandate-consent-title" className="text-lg font-semibold">Reviewed regional subscription terms</h2>
    {terms && <form onSubmit={accept} className="space-y-4">
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="text-muted">Reviewed billing country</dt><dd>{terms.countryCode}</dd></div>
        <div><dt className="text-muted">Monthly price before tax</dt><dd>{money.format(terms.netMinor / 100)}</dd></div>
        <div><dt className="text-muted">Monthly tax</dt><dd>{money.format(terms.taxMinor / 100)}</dd></div>
        <div><dt className="text-muted">Total per month</dt><dd className="font-semibold">{money.format(terms.totalMinor / 100)}</dd></div>
        <div><dt className="text-muted">Authorization amount</dt><dd>{money.format(terms.authorizationMinor / 100)}</dd></div>
      </dl>
      <p className="text-sm">{isInrV2
        ? 'Includes 1,000 monthly credits. Each credit represents 1,000 tokens.'
        : 'Includes 1,000 monthly credits and Website, WhatsApp and Instagram. Each credit represents 1,000 tokens. External messaging charges may apply.'}</p>
      <p className="text-sm">{isInrV2
        ? 'Authorize AutoPay within six hours of setup. Your free trial starts after verified authorization and lasts 66 to 72 hours. The first ₹999 monthly debit is scheduled 72 hours after setup.'
        : 'Authorize AutoPay within six hours of setup for 72 hours of trial access from verified authorization. The first monthly debit is scheduled 78 hours after setup.'}</p>
      {!accepted && <p className="text-sm text-muted">Terms expire <time dateTime={terms.validUntil}>{expires}</time>.</p>}
      <p className="text-sm text-muted">{setupAvailable
        ? 'Saving consent does not start setup or the trial.'
        : 'Checkout is unavailable. Saving consent does not start setup or the trial.'}</p>
      {accepted ? <p role="status" className="text-sm font-semibold">Reviewed terms accepted.</p> : <>
        <label className="flex gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={confirmed} disabled={saving}
            onChange={event => setConfirmed(event.target.checked)} />
          <span>I accept these regional subscription and AutoPay terms.</span>
        </label>
        <button type="submit" disabled={!confirmed || saving} className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {saving ? 'Saving consent…' : 'Accept reviewed terms'}
        </button>
      </>}
    </form>}
    {isInrV2 && accepted && setupAvailable &&
      <InrMandateCheckout key={terms.reviewId} brandId={brandId} reviewId={terms.reviewId} onOwnerAccessDenied={onOwnerAccessDenied} />}
    {notice && <p role="alert" className="text-sm">{notice}</p>}
    {!terms && <button type="button" className="rounded-xl border border-line px-4 py-2 text-sm" onClick={reload}>
      Load reviewed terms
    </button>}
  </section>;
}
